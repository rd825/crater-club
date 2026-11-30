// Owns the engine, renderer, rAF loop, input, settings persistence and the resume bridge.
// The single bridge between the imperative game and the React shell.

import { Engine } from '../engine/engine.ts';
import type { Scheduler, UIBridge } from '../engine/bridge.ts';
import { H, AMIN, AMAX } from '../engine/constants.ts';
import { SHAPES, type ShapeTool } from '../data/shapes.ts';
import type { MatchConfig, DraftView, GameOverResult, Tank } from '../engine/types.ts';
import { WebAudio, VOLUMES, type Volume } from '../audio/sound.ts';
import { Renderer } from '../render/draw.ts';
import { Store } from './store.ts';
import { DEFAULT_SETTINGS, validateSettings, type Settings } from '../data/options.ts';
import { WEAPONS } from '../data/weapons.ts';
import { clamp } from '../engine/math.ts';
import { Glow } from '../render/glow.ts';
import { addMatch, shareText, validateRecord } from './record.ts';

const SETTINGS_KEY = 'craterclub.settings.v3';
const SOUND_KEY = 'craterclub.sound';
const RESUME_KEY = 'craterclub.resume.v5';
const RECORD_KEY = 'craterclub.record.v1';
const HELP_KEY = 'craterclub.help';

export class GameController {
  readonly store = new Store();
  readonly audio = new WebAudio();
  readonly engine: Engine;
  settings: Settings;

  private renderer: Renderer | null = null;
  private glow: Glow | null = null;
  /** What was showing when How to play was opened, to go back to. */
  private helpFrom: Store['overlay'] = null;
  private cv: HTMLCanvasElement | null = null;
  private stage: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  private dragging = false;
  private attached = false;
  /** Keyboard-highlighted shaping tool (A/D cycle it, Enter applies it). */
  selTool: ShapeTool = 'dig';
  /** The tool a touch user tapped once (previewing); a second tap on it applies. */
  private touchTool: string | null = null;
  private booted = false;
  private lastPersisted: unknown = null;

  constructor() {
    this.settings = this.loadSettings();
    // Restore the saved sound on/off preference before any audio starts.
    // (The key used to hold just 'on' / 'off'; 'on' and anything unrecognised mean full volume.)
    try { const v = localStorage.getItem(SOUND_KEY) as Volume | null; if (v && VOLUMES.includes(v)) this.audio.volume = v; } catch { /* ignore */ }
    this.store.soundState = this.audio.state;
    try { this.store.record = validateRecord(JSON.parse(localStorage.getItem(RECORD_KEY) || 'null')); } catch { /* ignore */ }
    try { this.store.helpSeen = localStorage.getItem(HELP_KEY) === 'seen'; } catch { /* ignore */ }
    const ui: UIBridge = {
      onSync: () => this.store.bump(),
      onAim: () => this.store.bump(),
      onScores: () => this.store.bump(),
      onBuildCards: () => this.store.bump(),
      onDraft: (v: DraftView | null) => { this.store.draftView = v; this.store.overlay = v ? 'draft' : this.store.overlay === 'draft' ? null : this.store.overlay; this.store.bump(); },
      onGameOver: (r: GameOverResult) => { this.clearResume(); this.noteResult(r); this.store.overResult = r; this.store.overlay = 'over'; this.store.bump(); },
      closeOverlays: () => { this.store.overlay = null; this.store.bump(); },
    };
    // Turn steps (AI thinking, the result screen) run from timers, outside the frame loop: guard
    // them too, or an error there would silently leave the match waiting forever.
    const scheduler: Scheduler = { set: (fn, ms) => { setTimeout(() => this.safely(fn), ms); } };
    this.engine = new Engine(ui, this.audio, scheduler);
    // Follow the OS "reduce motion" setting, including when it is switched mid-session.
    const motion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.engine.reduced = !!motion?.matches;
    motion?.addEventListener?.('change', (e) => { this.engine.reduced = e.matches; });
    this.audio.gate = () => !!this.engine.S && !this.engine.S.demo;
    this.audio.onState = () => { this.store.soundState = this.audio.state; this.store.bump(); };
  }

  // ---- settings ----
  private loadSettings(): Settings {
    try {
      return validateSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'));
    } catch {
      return { ...DEFAULT_SETTINGS, players: DEFAULT_SETTINGS.players.map((p) => ({ ...p })) };
    }
  }
  saveSettings(s: Settings): void {
    this.settings = s;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
    this.store.bump();
  }

  // ---- boot / resume ----
  boot(): void {
    if (this.booted) return;
    this.booted = true;
    this.store.hasResume = !!this.loadResume();
    const hot = (window as unknown as { claude?: { hot?: { snapshot?: (fn: () => unknown) => void; ready?: (cb: (d: unknown) => void) => void; data?: unknown } } }).claude?.hot;
    if (hot?.snapshot) hot.snapshot(() => this.engine.stable);
    const start = (data: unknown) => this.startFrom(data);
    if (hot?.ready) hot.ready(start);
    else start(hot?.data || {});
  }

  // ---- offline ----
  /** Register the service worker that keeps the app shell for offline play. main.tsx calls this in
   *  production builds only: in dev a worker would serve stale modules, and the e2e build leaves it
   *  off so the match specs always hit the network (the offline spec turns it on itself). */
  enableOffline(): void {
    if (!('serviceWorker' in navigator)) return;
    const go = (): void => {
      navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((reg) => {
        // Hand the worker everything this page loaded, so one visit is enough to go offline: those
        // requests went out before the worker was in control, so it never saw them.
        const urls = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin));
        reg.active?.postMessage({ type: 'shell', urls: [location.origin + '/', ...urls] });
      }).catch(() => { /* offline support is a bonus; the game runs fine without it */ });
    };
    if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  }

  // ---- crash handling ----
  /** Run a piece of engine work; if it throws, stop play and show the crash screen instead of
   *  leaving a frozen field. (The resume snapshot from the start of the turn is left in place.) */
  private safely(fn: () => void): void {
    try { fn(); } catch (e) { this.fail(e); }
  }
  private fail(e: unknown): void {
    console.error('Crater Club stopped on an error', e);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.store.crash = e instanceof Error ? e.message : String(e);
    this.store.overlay = 'crash';
    this.store.bump();
  }
  /** Leave the crash screen: back into the saved match, or to setup. */
  recover(resume: boolean): void {
    this.store.crash = null;
    if (resume && this.store.hasResume) { this.resumeLast(); return; }
    this.safely(() => { this.showMenu(); this.startLoop(); });
  }

  // ---- how to play ----
  /** Open the guide over whatever is showing. Over a live match it pauses play underneath. */
  openHelp(): void {
    if (this.store.overlay === 'help') return;
    this.helpFrom = this.store.overlay;
    if (this.helpFrom === null && this.inLiveMatch()) { this.engine.unarm(); this.engine.paused = true; }
    if (!this.store.helpSeen) { this.store.helpSeen = true; try { localStorage.setItem(HELP_KEY, 'seen'); } catch { /* ignore */ } }
    this.store.overlay = 'help'; this.store.bump();
  }
  closeHelp(): void {
    if (this.store.overlay !== 'help') return;
    if (this.helpFrom === null) this.engine.paused = false;
    this.store.overlay = this.helpFrom; this.store.bump();
  }

  // ---- record & sharing ----
  private noteResult(r: GameOverResult): void {
    const next = addMatch(this.store.record, r);
    if (next === this.store.record) return;
    this.store.record = next;
    try { localStorage.setItem(RECORD_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  }
  /** Share the final result: the system share sheet where there is one, the clipboard otherwise.
   *  Resolves to what happened so the button can say so. */
  async shareResult(): Promise<'shared' | 'copied' | 'failed'> {
    const r = this.store.overResult;
    if (!r) return 'failed';
    const url = location.origin + location.pathname, text = shareText(r, url);
    try {
      if (navigator.share) { await navigator.share({ title: 'Crater Club', text }); return 'shared'; }
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch (e) {
      // Dismissing the share sheet is not a failure worth reporting.
      return e instanceof DOMException && e.name === 'AbortError' ? 'shared' : 'failed';
    }
  }

  // ---- sound ----
  /** Step the volume (high → mid → low → off → high) and persist the choice. */
  cycleSound(): void {
    this.audio.cycleVolume();
    try { localStorage.setItem(SOUND_KEY, this.audio.volume); } catch { /* ignore */ }
  }

  // ---- local resume (persist the last saveStable snapshot to localStorage) ----
  private loadResume(): Record<string, unknown> | null {
    try {
      const d = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null');
      if (d && d.v === 5 && d.grid && d.tanks && d.env) return d;
    } catch { /* ignore */ }
    return null;
  }
  /** Called each frame: mirror the engine's latest turn snapshot into localStorage. */
  private persistResume(): void {
    const st = this.engine.stable as { v?: number } | undefined;
    const S = this.engine.S;
    if (st && st.v === 5 && S && !S.demo && !S.sandbox && st !== this.lastPersisted) {
      this.lastPersisted = st;
      try { localStorage.setItem(RESUME_KEY, JSON.stringify(st)); } catch { /* ignore */ }
      if (!this.store.hasResume) { this.store.hasResume = true; this.store.bump(); }
    }
  }
  clearResume(): void {
    this.lastPersisted = null;
    try { localStorage.removeItem(RESUME_KEY); } catch { /* ignore */ }
    if (this.store.hasResume) { this.store.hasResume = false; this.store.bump(); }
  }
  /** Resume the last persisted match from the menu. */
  resumeLast(): void {
    const d = this.loadResume();
    if (!d) { this.clearResume(); return; }
    this.audio.wake();
    try {
      this.engine.restore(d);
      this.store.overResult = null;
      this.store.overlay = null;
      this.store.bump();
      this.startLoop();
    } catch {
      // Unreadable snapshot: drop it. restore() checks a save before touching the live game, but
      // rebuild the menu's demo match anyway so the field behind the menu is never left half-built.
      this.clearResume();
      this.safely(() => { this.showMenu(); this.startLoop(); });
    }
  }

  private startFrom(data: unknown): void {
    const d = data as Record<string, unknown> | null;
    if (d && d.v === 5 && d.grid && d.tanks && d.env) {
      try { this.engine.restore(d); this.store.overlay = null; this.store.bump(); this.startLoop(); return; } catch { /* fall through */ }
    }
    this.showMenu();
    this.startLoop();
  }

  /** A real match (not the menu demo, not finished) is on the field, so leaving it loses progress. */
  inLiveMatch(): boolean {
    const S = this.engine.S;
    return !!S && !S.demo && S.phase !== 'over';
  }

  showMenu(): void {
    // a live demo match plays behind the menu
    this.engine.newGame(this.engine.demoCfg(), true);
    this.store.overlay = 'menu';
    this.store.bump();
  }

  startMatch(): void {
    this.audio.wake();
    this.safely(() => { this.engine.newGame(this.buildConfig(), false); this.store.overResult = null; this.startLoop(); });
  }
  startPlayground(): void {
    this.audio.wake();
    this.safely(() => { this.engine.newGame(this.engine.playCfg(this.settings), false); this.startLoop(); });
  }
  newMap(): void {
    if (this.engine.S && this.engine.S.sandbox) this.safely(() => this.engine.newGame(this.engine.S.cfg, false));
  }
  rematch(): void {
    this.store.overResult = null;
    this.safely(() => this.engine.newGame(this.engine.S.cfg, false));
  }

  private buildConfig(): MatchConfig {
    const s = this.settings;
    return {
      players: s.players.map((p) => ({ type: p.type, name: p.name })),
      mode: s.mode, volleys: s.volleys, health: s.health, teams: s.teams, deal: s.deal, tracer: s.tracer,
      wind: s.wind, size: s.size, biome: s.biome, time: s.time, weather: s.weather,
    };
  }

  // ---- canvas / loop ----
  attach(cv: HTMLCanvasElement, stage: HTMLElement, glowCv?: HTMLCanvasElement | null): void {
    if (this.attached) return;
    this.attached = true;
    this.cv = cv; this.stage = stage;
    this.renderer = new Renderer(cv);
    if (glowCv) { this.glow = new Glow(glowCv); this.store.glowOk = this.glow.supported; }
    this.resize();
    const ro = new ResizeObserver(() => this.resize());
    ro.observe(stage);
    window.addEventListener('resize', this.resize);
    for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, () => this.audio.wake(), { capture: true, passive: true });
    // Interface tick on any button / select / disclosure press. Fire has its own sound, and the
    // Sound button is skipped so stepping the volume down isn't answered at the old level.
    window.addEventListener('click', (e) => {
      const el = (e.target as Element | null)?.closest?.('button, select, summary');
      if (el && !el.matches('.fire, .sound')) this.audio.click();
    }, { capture: true, passive: true });
    window.addEventListener('keydown', this.onKey);
    cv.addEventListener('pointerdown', this.onPointerDown);
    cv.addEventListener('pointermove', this.onPointerMove);
    cv.addEventListener('pointerup', this.endDrag);
    cv.addEventListener('pointercancel', this.endDrag);
  }

  resize = (): void => {
    const cv = this.cv, stage = this.stage;
    if (!cv || !stage) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = stage.clientWidth || 960;
    const W = this.engine.W || 1200;
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round((cssW * dpr * H) / W);
    cv.style.width = '100%';
    cv.style.height = 'auto';
  };

  private startLoop(): void {
    if (this.raf) return;
    this.last = 0;
    const frame = (now: number) => {
      const real = Math.min(0.05, (now - this.last) / 1000 || 0);
      this.last = now;
      // keep canvas backing in sync with world width (it changes per match)
      if (this.cv && this.engine.W && Math.abs(this.cv.height / this.cv.width - H / this.engine.W) > 0.001) this.resize();
      try {
        this.engine.advance(real);
        this.persistResume();
        if (this.renderer && this.engine.S) this.renderer.draw(this.engine);
      } catch (e) { this.fail(e); return; } // stop the loop; the crash screen offers the ways out
      // Optional bloom over the finished frame. Purely cosmetic, so a GPU hiccup here must never
      // take the match down with it: on any error, switch the effect off for the session.
      if (this.glow && this.cv) {
        try { if (this.settings.glow === 'on') this.glow.render(this.cv); else this.glow.hide(); }
        catch { this.glow.hide(); this.glow = null; this.store.glowOk = false; this.store.bump(); }
      }
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  // ---- input (port of src/f_ui.js) ----
  private canHuman(): boolean { return this.engine.canHuman(); }

  nudge(dA: number, dP: number): void {
    if (!this.canHuman()) return;
    this.unarm();
    const t = this.engine.cur();
    t.angle = clamp(Math.round(t.angle) + dA, AMIN, AMAX);
    t.power = clamp(Math.round(t.power) + dP, 5, 100);
    this.store.bump();
  }
  setAngle(v: number): void { if (!this.canHuman()) return; this.unarm(); this.engine.cur().angle = 180 - v; this.store.bump(); }
  setPower(v: number): void { if (!this.canHuman()) return; this.unarm(); this.engine.cur().power = v; this.store.bump(); }
  cycle(d: number): void {
    if (!this.canHuman() || this.engine.S.tracerRound) return;
    const t = this.engine.cur(), n = t.weapons.length;
    if (!n) return;
    this.engine.unarm();
    if (this.engine.S.sandbox) {
      // In the playground the picker lists weapons alphabetically, so Q/E should step through
      // them in that same order (t.weapons itself is stored in internal order, not by name).
      const order = t.weapons.map((_id, i) => i).sort((a, b) => WEAPONS[t.weapons[a]].name.localeCompare(WEAPONS[t.weapons[b]].name));
      const pos = order.indexOf(t.sel);
      t.sel = order[((pos < 0 ? 0 : pos) + d + n) % n];
    } else {
      t.sel = (t.sel + d + n) % n;
    }
    this.store.bump();
  }
  selectWeapon(i: number): void { if (!this.canHuman()) return; this.engine.unarm(); this.engine.cur().sel = i; this.store.bump(); }
  drive(d: number): void { if (!this.canHuman()) return; this.unarm(); this.safely(() => { if (this.engine.startMove(this.engine.cur(), d)) this.store.bump(); }); }
  shapeNow(tool: string): void {
    if (!this.canHuman()) return;
    this.selTool = tool as ShapeTool;
    this.unarm(); this.safely(() => { this.engine.doShape(this.engine.cur(), tool); });
  }
  /** Touch has no hover, so a tap can't preview-then-commit the way a mouse does: the first tap
   *  highlights the tool and draws its preview, a second tap on the same tool applies it. */
  tapTool(tool: string): void {
    if (!this.canHuman()) return;
    if (this.touchTool === tool && this.engine.preview === tool) { this.touchTool = null; this.shapeNow(tool); return; }
    this.selTool = tool as ShapeTool;
    this.touchTool = tool;
    this.unarm(); this.engine.setPreview(tool);
    this.store.bump();
  }
  /** True while a touch-selected tool is showing its preview and waiting for the confirming tap. */
  toolPending(tool: string): boolean { return this.touchTool === tool && this.engine.preview === tool; }
  /** A/D: move the highlight across the shaping tools (does not apply). */
  cycleTool(d: number): void {
    if (!this.canHuman()) return;
    const keys = Object.keys(SHAPES) as ShapeTool[];
    const i = (keys.indexOf(this.selTool) + d + keys.length) % keys.length;
    this.selTool = keys[i];
    this.engine.setPreview(this.engine.S.sandbox || !this.engine.cur().usedShapes.includes(this.selTool) ? this.selTool : null);
    this.store.bump();
  }
  /** Enter: apply the highlighted shaping tool. */
  applyTool(): void { this.shapeNow(this.selTool); }
  hoverTool(tool: string | null): void {
    if (tool && this.canHuman() && (this.engine.S.sandbox || !this.engine.cur().usedShapes.includes(tool))) this.engine.setPreview(tool);
    else if (!tool) this.engine.setPreview(null);
    this.store.bump();
  }
  pressFire(): void {
    this.audio.wake();
    if (!this.canHuman()) return;
    if (this.settings.confirm === 'off' || this.engine.isArmed()) this.safely(() => this.engine.fire());
    else this.engine.arm();
    this.store.bump();
  }
  unarm(): void { this.engine.unarm(); this.store.bump(); }

  openPicker(): void {
    if (!this.engine.S?.sandbox || !this.canHuman()) return;
    this.engine.unarm(); this.engine.paused = true; this.store.overlay = 'picker'; this.store.bump();
  }
  closePicker(): void {
    if (this.store.overlay !== 'picker') return;
    this.engine.paused = false; this.store.overlay = null; this.store.bump();
  }
  pickDraft(i: number): void { this.safely(() => this.engine.pick(i)); }

  private onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.store.overlay === 'picker') { this.closePicker(); return; }
    if (!this.canHuman() || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('input, select, button, .overlay')) return;
    // Lowercase the whole key name: multi-char keys arrive capitalised ('Enter', 'ArrowUp'),
    // so comparing against lowercase names only works if we fold the case here.
    const big = e.shiftKey ? 5 : 1, k = e.key.toLowerCase();
    let used = true;
    // Arrows: left/right aim the barrel, up/down set power.
    if (k === 'arrowleft') this.nudge(big, 0);
    else if (k === 'arrowright') this.nudge(-big, 0);
    else if (k === 'arrowup') this.nudge(0, big);
    else if (k === 'arrowdown') this.nudge(0, -big);
    // Q/E swap weapon, A/D swap shaping tool, Enter shapes, Space fires.
    else if (k === 'q' || k === '[') this.cycle(-1);
    else if (k === 'e' || k === ']') this.cycle(1);
    else if (k === 'a') this.cycleTool(-1);
    else if (k === 'd') this.cycleTool(1);
    else if (k === 'enter') { if (!e.repeat) this.applyTool(); }
    else if (k === ' ') { if (!e.repeat) this.pressFire(); }
    // Drive the tank with Z / X.
    else if (k === 'z') this.drive(-1);
    else if (k === 'x') this.drive(1);
    else if (k === 'b') this.openPicker();
    else if (k === 'escape') this.unarm();
    else used = false;
    if (used) e.preventDefault();
  };

  private worldPt(e: PointerEvent): { x: number; y: number } {
    const cv = this.cv!, r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * this.engine.W, y: ((e.clientY - r.top) / r.height) * H };
  }
  private nearHandle(e: PointerEvent): boolean {
    const q = this.worldPt(e), t = this.engine.cur(), a = (t.angle * Math.PI) / 180, px = t.x, py = t.y - 12;
    return Math.hypot(q.x - px, q.y - py) < 70 || Math.hypot(q.x - (px + Math.cos(a) * t.power * 3.2), q.y - (py - Math.sin(a) * t.power * 3.2)) < 46;
  }
  private aimAt(e: PointerEvent): void {
    const q = this.worldPt(e), t: Tank = this.engine.cur(), dx = q.x - t.x, dy = t.y - 12 - q.y;
    let a = (Math.atan2(dy, dx) * 180) / Math.PI;
    // atan2 gives (-180,180]; fold the down-left quadrant into our >180 convention so you
    // can drag the barrel below horizontal on either side.
    if (a < -90) a += 360;
    this.unarm();
    t.angle = Math.round(clamp(a, AMIN, AMAX));
    t.power = Math.round(clamp(Math.hypot(dx, dy) / 3.2, 5, 100));
    this.store.bump();
  }
  private onPointerDown = (e: PointerEvent): void => {
    if (!this.canHuman() || !this.nearHandle(e)) return;
    this.dragging = true;
    try { this.cv!.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  private onPointerMove = (e: PointerEvent): void => {
    if (this.dragging && this.canHuman()) this.aimAt(e);
    else if (this.cv) this.cv.style.cursor = this.canHuman() && this.nearHandle(e) ? 'grab' : 'default';
  };
  private endDrag = (): void => { this.dragging = false; };
}

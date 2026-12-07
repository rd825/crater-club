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
import { clamp, aimEnd } from '../engine/math.ts';
import { lockAxis, relAim, uiScale, uprightStep, type AimAxis } from './touch.ts';
import { backAction, wantsGuard } from './back.ts';
import { Glow } from '../render/glow.ts';
import { addMatch, addGame, seriesWinners, shareText, validateRecord, seedFromCode, randomCode } from './record.ts';
import { Music } from '../audio/music.ts';
import { GamepadInput } from './gamepad.ts';

const SETTINGS_KEY = 'craterclub.settings.v3';
const SOUND_KEY = 'craterclub.sound';
const RESUME_KEY = 'craterclub.resume.v5';
const RECORD_KEY = 'craterclub.record.v1';
const HELP_KEY = 'craterclub.help';
/** Heights (CSS px) of the console rail and of its optional row of hand chips; see resize(). */
const RAIL_H = 78;
/** Widest the canvas backing store may be, in device pixels (see resize()). */
const MAX_BACKING_W = 2560;
const HAND_ROW_H = 46;

export class GameController {
  readonly store = new Store();
  readonly audio = new WebAudio();
  readonly engine: Engine;
  settings: Settings;

  private renderer: Renderer | null = null;
  private glow: Glow | null = null;
  private music: Music;
  private pad: GamepadInput;
  /** What was showing when a sheet (How to play, Pause, Codex) was opened, to go back to. */
  private sheetFrom: Store['overlay'] = null;
  /** The map code the player typed for this match, or '' when each game rolls a fresh one. */
  private fixedCode = '';
  /** Damage the human tanks had taken as of the last frame (drives the hit vibration). */
  private lastTaken = 0;
  private frameN = 0;
  private cv: HTMLCanvasElement | null = null;
  private stage: HTMLElement | null = null;
  private raf = 0;
  private last = 0;
  /** The pointer aiming on the field, if any. 'abs' drags the end of the aim line (a mouse near
   *  the tank, or a finger on the line's end); a finger anywhere else is a swipe, 'pending' until
   *  it has moved far enough to lock to one axis (see touch.ts). Only this pointer is followed, so
   *  a thumb holding a stepper on the rail can't hijack it. */
  private drag: { id: number; mode: 'abs' | 'pending' | AimAxis; x0: number; y0: number; a0: number; p0: number } | null = null;
  /** An upright phone (see checkUpright). */
  private upMq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(orientation: portrait) and (pointer: coarse)') : null;
  /** The match is paused because the phone is upright (and by nothing else). */
  private uprightHeld = false;
  /** Closers for the console popovers that are open (the newest last): Back shuts the newest. */
  private backHandlers: (() => void)[] = [];
  /** Our history "guard" entry is the current one, so the next Back is ours (see back.ts). */
  private guarded = false;
  /** When we called history.back() ourselves to drop the guard (0: we haven't); the next
   *  popstate is that one. */
  private unwinding = 0;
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
    this.music = new Music(this.audio);
    this.pad = new GamepadInput({
      nudge: (a, p) => this.nudge(a, p), cycle: (d) => this.cycle(d), cycleTool: (d) => this.cycleTool(d), applyTool: () => this.applyTool(),
      drive: (d) => this.drive(d), pressFire: () => this.pressFire(), unarm: () => this.unarm(),
      pause: () => { if (this.store.overlay === 'pause') this.closeSheet(); else if (this.store.overlay === null && this.inLiveMatch()) this.openPause(); },
    });
    this.applyPrefs();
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
    this.applyPrefs();
    this.store.bump();
  }
  /** Make the look-and-sound preferences take effect: interface text size and the music bed. */
  private applyPrefs(): void {
    document.documentElement.classList.toggle('big-text', this.settings.text === 'large');
    // (Music follows the Sound volume; with sound off there is nothing to hear, so don't run it.)
    if (this.settings.music === 'on' && this.audio.soundOn) this.music.start(); else this.music.stop();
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

  // ---- how to play / pause / codex: sheets that sit over whatever is showing ----
  /** Open a sheet over the current screen. Over a live match it pauses play underneath. */
  private openSheet(which: 'help' | 'pause' | 'codex'): void {
    const cur = this.store.overlay;
    if (cur === which) return;
    // Sheets can be opened from one another (Pause → How to play); remember only the real origin.
    if (cur !== 'help' && cur !== 'pause' && cur !== 'codex') this.sheetFrom = cur;
    if (this.sheetFrom === null && this.inLiveMatch()) { this.engine.unarm(); this.engine.paused = true; }
    this.store.overlay = which; this.store.bump();
  }
  /** Close the open sheet and go back to where it was opened from. */
  closeSheet(): void {
    const cur = this.store.overlay;
    if (cur !== 'help' && cur !== 'pause' && cur !== 'codex') return;
    if (this.sheetFrom === null) this.engine.paused = false;
    this.store.overlay = this.sheetFrom; this.store.bump();
  }
  openHelp(): void {
    if (!this.store.helpSeen) { this.store.helpSeen = true; try { localStorage.setItem(HELP_KEY, 'seen'); } catch { /* ignore */ } }
    this.openSheet('help');
  }
  closeHelp(): void { this.closeSheet(); }
  /** The pause sheet during a match; the same sheet serves as Settings from the setup screen. */
  openPause(): void { this.openSheet('pause'); }
  openCodex(): void { this.openSheet('codex'); }
  /** Abandon the match in progress (from the pause sheet) and go to setup. */
  leaveMatch(): void {
    this.engine.paused = false; this.sheetFrom = null;
    this.safely(() => this.showMenu());
  }

  // ---- record, series & sharing ----
  private noteResult(r: GameOverResult): void {
    if (this.store.series) this.store.series = addGame(this.store.series, r);
    const next = addMatch(this.store.record, r, Date.now());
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
    this.applyPrefs();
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
    this.fixedCode = this.settings.mapCode;
    const games = +this.settings.series || 1;
    this.store.series = games > 1 ? { target: (games + 1) / 2, wins: this.settings.players.map(() => 0), game: 1 } : null;
    this.safely(() => { this.engine.newGame(this.buildConfig(), false); this.store.overResult = null; this.startLoop(); });
  }
  startPlayground(): void {
    this.audio.wake();
    this.store.series = null;
    this.safely(() => { this.engine.newGame(this.engine.playCfg(this.settings), false); this.startLoop(); });
  }
  newMap(): void {
    if (this.engine.S && this.engine.S.sandbox) this.safely(() => this.engine.newGame(this.engine.S.cfg, false));
  }
  /** Play again with the same rules: the next game of a series still in progress, otherwise a
   *  fresh match (and a fresh series). A typed map code is kept; a random one is re-rolled. */
  rematch(): void {
    const sr = this.store.series, live = !!sr && seriesWinners(sr).length === 0;
    if (sr) this.store.series = live ? { ...sr, game: sr.game + 1 } : { ...sr, wins: sr.wins.map(() => 0), game: 1 };
    const game = this.store.series ? this.store.series.game : 1;
    this.store.overResult = null;
    this.safely(() => this.engine.newGame({ ...this.engine.S.cfg, ...this.mapFor(game) }, false));
  }

  /** The map for game `n` of the match being set up: the typed code (game 2 of a series becomes
   *  CODE-2, so every game is a different, still reproducible, battlefield) or a new random one. */
  private mapFor(game: number): { code: string; seed: number } {
    const base = this.fixedCode || randomCode(), code = game > 1 ? `${base}-${game}` : base;
    return { code, seed: seedFromCode(code) };
  }

  private buildConfig(): MatchConfig {
    const s = this.settings;
    return {
      players: s.players.map((p) => ({ type: p.type, name: p.name, ...(s.teams === 'teams' && p.team != null ? { team: p.team } : {}) })),
      mode: s.mode, volleys: s.volleys, health: s.health, teams: s.teams, deal: s.deal, tracer: s.tracer, timer: +s.timer || 0,
      wind: s.wind, size: s.size, biome: s.biome, time: s.time, weather: s.weather, ...this.mapFor(1),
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
    // The field's hints speak to the last input used: "tap Fire" for a finger, "Esc" for a keyboard.
    window.addEventListener('pointerdown', (e) => { if (this.renderer) this.renderer.touch = e.pointerType !== 'mouse'; }, { capture: true, passive: true });
    window.addEventListener('keydown', () => { if (this.renderer) this.renderer.touch = false; }, { capture: true, passive: true });
    document.addEventListener('fullscreenchange', () => { this.store.fullscreen = !!document.fullscreenElement; this.store.bump(); });
    // Back closes what's open, or pauses the match, instead of leaving the page (see back.ts).
    // A reload lands on the guard an earlier load of the page pushed. Make it a plain entry: the
    // entry under it belongs to that earlier load, so stepping back to it would load the page
    // again. The next frame pushes a guard of this page's own.
    try { if ((history.state as { crater?: string } | null)?.crater === 'guard') history.replaceState(null, ''); } catch { /* ignore */ }
    window.addEventListener('popstate', this.onPop);
    // Interface tick on any button / select / disclosure press. Fire has its own sound, and the
    // Sound button is skipped so stepping the volume down isn't answered at the old level.
    window.addEventListener('click', (e) => {
      const el = (e.target as Element | null)?.closest?.('button, select, summary');
      if (el && !el.matches('.fire, .sound')) this.audio.click();
    }, { capture: true, passive: true });
    window.addEventListener('keydown', this.onKey);
    // Mouse wheel over the field: power; with Shift, the barrel angle.
    cv.addEventListener('wheel', (e) => {
      if (!this.canHuman()) return;
      e.preventDefault();
      const d = e.deltaY < 0 ? 1 : -1;
      if (e.shiftKey) this.nudge(d, 0); else this.nudge(0, d);
    }, { passive: false });
    cv.addEventListener('pointerdown', this.onPointerDown);
    cv.addEventListener('pointermove', this.onPointerMove);
    cv.addEventListener('pointerup', this.endDrag);
    cv.addEventListener('pointercancel', this.endDrag);
    cv.addEventListener('lostpointercapture', this.endDrag);
  }

  resize = (): void => {
    const cv = this.cv, stage = this.stage;
    if (!cv || !stage) return;
    const W = this.engine.W || 1200;
    // Fit the field inside the stage at its true proportions. (It used to take the full width and
    // let CSS cap the height, which squashed the picture whenever the window was short.)
    const availW = stage.clientWidth || 960, availH = stage.clientHeight || 0;
    const cssW = Math.max(120, availH > 0 ? Math.min(availW, (availH * W) / H) : availW);
    // Device pixels per CSS pixel, up to 2x, but never more than MAX_BACKING_W across: the field now
    // fills the window and is repainted in full every frame, so a big or high-DPI window would
    // otherwise paint far more pixels than the game ever did when the field sat in a smaller box.
    const dpr = Math.min(window.devicePixelRatio || 1, 2, MAX_BACKING_W / cssW);
    cv.width = Math.round(cssW * dpr);
    cv.height = Math.round((cssW * dpr * H) / W);
    // The canvas fills its box (.fieldbox), which also carries the glow overlay and the scoreboard.
    const box = cv.parentElement as HTMLElement;
    box.style.width = Math.round(cssW) + 'px';
    box.style.height = Math.round((cssW * H) / W) + 'px';
    // Is there height to spare? Judged from the window alone (never from the rail's current
    // height, which this decision changes), so it cannot flip back and forth: a full-width field
    // plus the rail plus one row of chips must all fit.
    const app = stage.parentElement;
    const roomy = !!app && app.clientWidth >= 1100 && app.clientHeight - RAIL_H - HAND_ROW_H >= (app.clientWidth * H) / W;
    if (roomy !== this.store.roomy) { this.store.roomy = roomy; this.store.bump(); }
    // Text and markers painted on the field grow when the field is drawn small (a phone).
    if (this.renderer) this.renderer.ui = uiScale(cssW, W);
    this.measureHud();
    this.checkUpright();
  };

  /** Tell the renderer how much of the field's top corners the HUD covers (in world px): the
   *  name-plates on the left and the round readout (+ Menu) on the right, so it can keep the aim
   *  readout, the wind pennant and the banner out from under them. */
  private measureHud(): void {
    const cv = this.cv, box = cv?.parentElement, seats = box?.querySelector('.seats');
    if (!cv || !box || !seats || !this.renderer) return;
    const f = cv.getBoundingClientRect(), s = seats.getBoundingClientRect(), k = (this.engine.W || 1200) / (f.width || 1);
    this.renderer.plates = { w: (s.right - f.left) * k, h: (s.bottom - f.top) * k };
    let left = Infinity, bottom = f.top;
    for (const el of box.querySelectorAll('.meta, .barbtns')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0) { left = Math.min(left, r.left); bottom = Math.max(bottom, r.bottom); }
    }
    this.renderer.meta = left < Infinity ? { x: (left - f.left) * k, h: (bottom - f.top) * k } : { x: Infinity, h: 0 };
  }

  /** A phone held upright can't show the field at a playable size, so during a live match it
   *  pauses play behind a "turn your phone sideways" card (the Rotate overlay). See uprightStep. */
  private checkUpright(): void {
    const upright = !!this.upMq?.matches && Math.min(screen.width, screen.height) < 600;
    const r = uprightStep({ upright, live: this.inLiveMatch(), overlay: this.store.overlay !== null, paused: this.engine.paused, held: this.uprightHeld });
    if (r.paused !== this.engine.paused) {
      if (r.paused) { this.engine.unarm(); this.drag = null; }
      this.engine.paused = r.paused;
    }
    this.uprightHeld = r.held;
    if (r.show !== this.store.upright) { this.store.upright = r.show; this.store.bump(); }
  }

  /** Register a console popover's closer for the Back button; returns the unregister call. */
  onBack(close: () => void): () => void {
    this.backHandlers.push(close);
    return () => { const i = this.backHandlers.lastIndexOf(close); if (i >= 0) this.backHandlers.splice(i, 1); };
  }
  /** What Back does in the game (see back.ts): close the newest thing open, or pause the match. */
  back(): void {
    switch (backAction({ popover: this.backHandlers.length > 0, overlay: this.store.overlay, live: this.inLiveMatch() })) {
      case 'popover': this.backHandlers[this.backHandlers.length - 1](); break;
      case 'closeSheet': this.closeSheet(); break;
      case 'closePicker': this.closePicker(); break;
      case 'menu': this.showMenu(); break;
      case 'pause': this.openPause(); break;
      case 'none': break;
    }
  }
  /** Keep one guard entry on top of the page's history while Back has something to do, and drop
   *  it when it hasn't (on the setup screen), so Back from there leaves as it normally would. */
  private syncGuard(): void {
    // (should our own Back never come back, e.g. there was no entry under the guard, stop waiting)
    if (this.unwinding && performance.now() - this.unwinding > 1000) { this.unwinding = 0; this.guarded = false; }
    if (this.unwinding) return;
    const want = wantsGuard({ popover: this.backHandlers.length > 0, overlay: this.store.overlay });
    try {
      if (want && !this.guarded) { history.pushState({ crater: 'guard' }, ''); this.guarded = true; }
      else if (!want && this.guarded) { this.unwinding = performance.now(); history.back(); }
    } catch { /* history unavailable (sandboxed frame): Back just behaves as usual */ }
  }
  private onPop = (): void => {
    if (this.unwinding) { this.unwinding = 0; this.guarded = false; return; }
    if (!this.guarded) return; // a history move that isn't ours (the guard was already gone)
    this.guarded = false; // the next frame puts it back if Back still has work to do
    this.safely(() => this.back());
  };

  /** Full screen (where the browser allows it: Android, desktop; not iPhone), turned sideways. */
  toggleFullscreen(): void {
    const orient = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void>; unlock?: () => void };
    if (document.fullscreenElement) {
      try { orient?.unlock?.(); } catch { /* ignore */ }
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => orient?.lock?.('landscape'))
      .catch(() => { /* not allowed here: stay as we are */ });
  }

  private startLoop(): void {
    if (this.raf) return;
    this.last = 0;
    const frame = (now: number) => {
      const real = Math.min(0.05, (now - this.last) / 1000 || 0);
      this.last = now;
      this.pad.poll(now);
      this.buzz();
      if ((this.frameN = (this.frameN + 1) % 45) === 0) this.measureHud(); // plates wrap as names and counts change
      this.checkUpright();
      this.syncGuard();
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

  /** Haptics, where the device has them: a short buzz when a human tank takes damage. */
  private buzz(): void {
    const S = this.engine.S;
    if (!S || S.demo || !navigator.vibrate) return;
    let taken = 0;
    for (const t of S.tanks) if (!t.isAI) taken += S.taken[t.id] || 0;
    if (taken > this.lastTaken) navigator.vibrate(Math.min(140, 24 + (taken - this.lastTaken) * 3));
    this.lastTaken = taken;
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
    this.engine.setPreview(this.engine.shapeLeft(this.engine.cur(), this.selTool) > 0 ? this.selTool : null);
    this.store.bump();
  }
  /** Enter: apply the highlighted shaping tool. */
  applyTool(): void { this.shapeNow(this.selTool); }
  hoverTool(tool: string | null): void {
    if (tool && this.canHuman() && this.engine.shapeLeft(this.engine.cur(), tool) > 0) this.engine.setPreview(tool);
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
    // P, or Escape with no shot armed, pauses a live match (Escape with a shot armed cancels it).
    if (this.store.overlay === null && this.inLiveMatch() && !e.repeat && (e.key === 'p' || e.key === 'P' || (e.key === 'Escape' && !this.engine.isArmed()))) {
      const t = e.target as HTMLElement | null;
      if (!t?.closest?.('input, select')) { e.preventDefault(); this.openPause(); return; }
    }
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
  /** A mouse grabs the aim near the tank or the end of its aim line (world px radii). */
  private nearHandle(e: PointerEvent): boolean {
    const q = this.worldPt(e), t = this.engine.cur(), end = aimEnd(t);
    return Math.hypot(q.x - t.x, q.y - (t.y - 12)) < 70 || Math.hypot(q.x - end.x, q.y - end.y) < 46;
  }
  /** A finger grabs the end of the aim line within `cssR` CSS px, whatever the field's size. */
  private nearEnd(e: PointerEvent, cssR: number): boolean {
    const q = this.worldPt(e), end = aimEnd(this.engine.cur()), w = this.cv!.getBoundingClientRect().width || 1;
    return Math.hypot(q.x - end.x, q.y - end.y) < (cssR * this.engine.W) / w;
  }
  /** Set the aim, cancelling an armed shot, and redraw the HUD only if a whole value changed. */
  private setAim(v: { angle: number; power: number }): void {
    const t = this.engine.cur();
    if (Math.round(t.angle) === v.angle && Math.round(t.power) === v.power) return;
    this.engine.unarm();
    t.angle = v.angle; t.power = v.power;
    this.store.bump();
  }
  private aimAt(e: PointerEvent): void {
    const q = this.worldPt(e), t: Tank = this.engine.cur(), dx = q.x - t.x, dy = t.y - 12 - q.y;
    let a = (Math.atan2(dy, dx) * 180) / Math.PI;
    // atan2 gives (-180,180]; fold the down-left quadrant into our >180 convention so you
    // can drag the barrel below horizontal on either side.
    if (a < -90) a += 360;
    this.setAim({ angle: Math.round(clamp(a, AMIN, AMAX)), power: Math.round(clamp(Math.hypot(dx, dy) / 3.2, 5, 100)) });
  }
  private onPointerDown = (e: PointerEvent): void => {
    if (this.drag || !this.canHuman()) return;
    const mode = e.pointerType !== 'mouse' ? (this.nearEnd(e, 30) ? 'abs' : 'pending') : this.nearHandle(e) ? 'abs' : null;
    if (!mode) return;
    const t = this.engine.cur();
    this.drag = { id: e.pointerId, mode, x0: e.clientX, y0: e.clientY, a0: t.angle, p0: t.power };
    try { this.cv!.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };
  private onPointerMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) {
      if (!d && e.pointerType === 'mouse' && this.cv) this.cv.style.cursor = this.canHuman() && this.nearHandle(e) ? 'grab' : 'default';
      return;
    }
    if (!this.canHuman()) { this.drag = null; return; } // the turn ended under the finger
    if (d.mode === 'abs') { this.aimAt(e); return; }
    const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
    if (d.mode === 'pending') { const ax = lockAxis(dx, dy); if (!ax) return; d.mode = ax; }
    this.setAim(relAim(d.a0, d.p0, dx, dy, d.mode));
  };
  private endDrag = (e: PointerEvent): void => { if (this.drag && e.pointerId === this.drag.id) this.drag = null; };
}

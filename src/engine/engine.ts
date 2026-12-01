// The stateful game engine: a faithful port of src/c_play.js (turn flow, shaping, firing,
// projectiles, impact, damage, tanks, save/restore) + src/d_ai_loop.js (AI + sim loop) +
// the setup pieces from src/b_world.js (baseGame, mkTank, newGame, rollWind, draft).
//
// Kept as one class to mirror the original single-shared-scope IIFE (minimizes translation
// bugs). The pure, separately-tested world layer (grid/sim/mapgen/rng/color) is imported.
// No DOM, canvas, or WebAudio: side effects go through the injected UI/Audio/Scheduler bridges.

import {
  H, REF, CELL, SIZES, ARSENAL, SEATS, HAZ, WATERC, LAVAC, AMIN, AMAX, GAME_SPEED, MAXP, TYPES,
  AIR, DIRT, LOOSE, WATER, LAVA, TURF, BUILT, ROCK, STONE, ICE, SOLID,
  OOB, GROUND, LIQ, type PlayerType,
} from './constants.ts';
import { clamp, lerp, listNames } from './math.ts';
import { mix } from './color.ts';
import { createRng, timeSeed, type Rng } from './rng.ts';
import type { UIBridge, AudioBridge, Scheduler } from './bridge.ts';
import * as grid from './grid.ts';
import { simStep } from './sim.ts';
import { genHeight, flatten, ease, dropFloaters, raster, features, makeSources, dryPads, waterfall, rockFace } from './mapgen.ts';
import { traceStream, onStream, collapse, setSea } from './flow.ts';
import { WEAPONS, WEAPON_IDS, KINDS, MYSTERY_POOL, TRACER, ID_ALIASES, type WeaponSpec } from '../data/weapons.ts';
import { BIOMES } from '../data/biomes.ts';
import { TIMES } from '../data/times.ts';
import { WEATHER } from '../data/weather.ts';
import { LEVELS, type Level } from '../data/levels.ts';
import type {
  Game, Grid, Tank, Projectile, MatchConfig, Env, DraftView, GameOverResult, Preview, Part, TankStats, Stream,
} from './types.ts';

/** A no-damage "support" weapon (bubble, hop, dirt): useful, but it can't finish a
 *  kill. The deal and the resupply cap how many of these one tank can be handed. */
const isSupportWeapon = (id: string): boolean => WEAPONS[id].spec.dmg === 0;

type Fog = { x: number; y: number; w: number; h: number; v: number };
type Cloud = { x: number; y: number; v: number; parts: { dx: number; dy: number; w: number; h: number }[] };
type Solve = { a: number; p: number; miss: number };
/** Seconds a zero-gravity guided beam may fly before it burns out: over twice the longest straight
 *  flight across the largest map at beam speed (900 px/s), so only a beam caught orbiting hits it. */
const BEAM_LIFE = 4;
/** Seconds a beam needs for the longest direct flight (corner to corner of the largest map is about
 *  1,700px at 900 px/s, plus slack). Past this it must have missed, and its guidance tightens. */
const BEAM_DIRECT = 1.2;
/** Seconds any other shot may stay airborne. Far beyond a real flight (a parachute bomb opened at
 *  the top of the sky drifts down in under 30s); it only ends a shot that would never land. */
const SHOT_LIFE = 40;
/** How far past its blast radius Danger Rope and Magnablobs still catch a rival (px, to the tank's
 *  centre): about a tank's half-width, so the blast has to touch the tank. */
const SNARE_REACH = 14;
/** Steepest a Bridge may be laid, in degrees above or below level: about the steepest a tank climbs. */
const BRIDGE_TILT = 35;
/** Drives a tank gets each turn, and how far each one carries it (less in snow). */
/** Uses of each shaping tool in a last-tank-standing match (which has no round count to divide). */
const HEALTH_SHAPES = 2;
const MOVES = 3, MOVE_PX = 48, MOVE_SNOW = 30;
/** How far a charge runs through water from an electric strike to a rival standing in it. */
const CONDUCT = 300;
/** Arc Coil's jump and Electric Putty's trigger reach this many times farther when water is involved. */
const WET_REACH = 1.5;
/** The Islands' tide, in cells above the mean sea line, by round: out, back, in, back. 6 cells is
 *  12px, well short of the 42px every pad stands above the sea, so the tide alone never floods a
 *  seat: it bares sandbars to drive across, then fills the craters dug since. */
const TIDE = [0, -6, 0, 6];
/** The Caldera erupts at the end of every third round, and rumbles a round ahead as a warning. */
const ERUPT_EVERY = 3;
/** An eruption's lava bombs come down at least this far (px) from every tank still in the match. */
const ERUPT_CLEAR = 70;
const newStats = (): TankStats => ({ shots: 0, hits: 0, best: 0, kills: 0, taken: 0, cur: 0 });

export class Engine {
  S!: Game;
  G!: Grid;
  W = REF;
  rng: Rng = createRng(1);
  /** Cosmetic-only randomness (extra blast debris). Never used for anything that affects play, so
   *  tuning effects can't shift the gameplay RNG sequence and with it every seeded match. */
  private fx: Rng = createRng(97);
  armed = false;
  preview: Preview = null;
  paused = false;
  reduced = false;
  stable: Record<string, unknown> = {};
  gen = 0; // bumps when the terrain is (re)built, so the renderer rebuilds its cache
  /** Running water (springs' streams and waterfalls), retraced from the grid as the ground changes. */
  streams: Stream[] = [];
  /** The ground has been cut into since the last cave-in check (see caveIn()). */
  private unsound = false;

  private acc = 0;
  readonly FOG: Fog[];
  readonly CLOUDS: Cloud[];

  // Particle freelist: `parts` is the most numerous transient (capped at 480 live) and is
  // allocated and culled every frame, so reused Part objects cut per-frame GC in heavy scenes
  // (backlog: "object-pool particles / bits / booms"). `bits` already compacts in place
  // (stepBits) and booms/puffs/bolts/floats are now compacted in place too (see update()).
  private partPool: Part[] = [];
  private allocPart(x: number, y: number, vx: number, vy: number, life: number, c: string, s: number, spark: boolean): Part {
    const q = this.partPool.pop();
    if (q) { q.x = x; q.y = y; q.vx = vx; q.vy = vy; q.t = 0; q.life = life; q.c = c; q.s = s; q.spark = spark; return q; }
    return { x, y, vx, vy, t: 0, life, c, s, spark };
  }
  private freePart(q: Part): void { if (this.partPool.length < 600) this.partPool.push(q); }

  constructor(
    readonly ui: UIBridge,
    readonly audio: AudioBridge,
    readonly scheduler: Scheduler,
  ) {
    const r = createRng(1234);
    this.FOG = Array.from({ length: 9 }, () => ({ x: r.rand(0, SIZES.large), y: r.rand(250, 520), w: r.rand(440, 720), h: r.rand(120, 200), v: r.rand(6, 16) * (r.random() < 0.5 ? -1 : 1) }));
    this.CLOUDS = Array.from({ length: 8 }, () => ({ x: r.rand(0, SIZES.large), y: r.rand(40, 200), v: r.rand(3, 9), parts: Array.from({ length: 4 }, (_q, i) => ({ dx: (i - 1.5) * r.rand(48, 72), dy: r.rand(-14, 12), w: r.rand(150, 250), h: r.rand(50, 88) })) }));
  }

  // ---- rng shortcuts ----
  private rand(a: number, b: number) { return this.rng.rand(a, b); }
  private pickOne<T>(a: readonly T[]) { return this.rng.pick(a); }
  private shuffle<T>(a: T[]) { return this.rng.shuffle(a); }
  private gauss() { return this.rng.gauss(); }
  private rnd() { return this.rng.random(); }

  // ---- grid wrappers (so ported bodies read like the original) ----
  private cellAt(x: number, y: number) { return grid.cellAt(this.G, x, y); }
  private solidAt(x: number, y: number) { return grid.solidAt(this.G, x, y); }
  private liquidAt(x: number, y: number) { return grid.liquidAt(this.G, x, y); }
  private floorBelow(x: number, y: number) { return grid.floorBelow(this.G, x, y); }
  private solidTop(x: number) { return grid.solidTop(this.G, x); }
  private solidBelow(x: number, y: number) { return grid.solidBelow(this.G, x, y); }
  private surfaceY(x: number) { return grid.surfaceY(this.G, x); }
  private carve(cx: number, cy: number, r: number, ej: number, crumble?: boolean) { this.unsound = true; return grid.carve(this.G, this.rng, this.S.bits, cx, cy, r, ej, crumble); }
  private blob(cx: number, cy: number, rx: number, ry: number, t: number, only: (c: number) => boolean) { if (t === AIR) this.unsound = true; grid.blob(this.G, cx, cy, rx, ry, t, only); }
  private fillCells(x0: number, y0: number, x1: number, y1: number, t: number, only: (c: number) => boolean) { grid.fillCells(this.G, x0, y0, x1, y1, t, only); }
  private deposit(x: number, y: number, t: number) { grid.deposit(this.G, x, y, t); }

  // ---- helpers (src/a_core.js:151-156) ----
  cur(): Tank { return this.S.tanks[this.S.turn]; }
  colorOf(o: number): string { return o < 0 ? HAZ : this.S.tanks[o].color; }
  sameTeam(a: number, b: number): boolean { return this.S.teamOf[a] === this.S.teamOf[b]; }
  canHuman(): boolean { const S = this.S; return !!S && !S.demo && !this.paused && S.phase === 'aim' && !this.cur().isAI && !this.cur().dead && !(this.cur().moveLeft > 0); }
  nearestRival(o: number, x: number): Tank | null {
    let best: Tank | null = null, bd = 1e9;
    for (const k of this.S.live) if (o < 0 || !this.sameTeam(k.id, o)) { const d = Math.abs(k.x - x); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  private floatText(k: Tank, text: string, c: string) { this.S.floats.push({ x: k.x + this.rand(-10, 10), y: k.y - 30 - this.rand(0, 14), t: 0, text, c }); }
  private facing(t: Tank): number { return t.angle <= 90 ? 1 : -1; }
  private holds(t: Tank, id: string): number { return t.weapons.reduce((n, w) => n + (w === id ? 1 : 0), 0); }
  private teamTotal(k: number): number { return this.S.tanks.reduce((n, t) => n + (this.S.teamOf[t.id] === k ? this.S.scores[t.id] : 0), 0); }
  private teamNames(k: number): string { return listNames(this.S.tanks.filter((t) => this.S.teamOf[t.id] === k).map((t) => t.name)); }

  // ---- setup (src/b_world.js:324-401) ----
  private mkTank(id: number, x: number, type: PlayerType, hp: number, name?: string): Tank {
    const ai = type !== 'human';
    return {
      id, name: name || SEATS[id].name, color: SEATS[id].c, x, y: 0, vy: 0, falling: false, afloat: false,
      angle: x < this.W / 2 ? 60 : 120, power: 60, weapons: [], sel: 0, fuel: MOVES, moveLeft: 0, moveDir: 0,
      isAI: ai, level: ai && type !== 'target' ? type : null, hitLast: 0, rangeN: 0, lastFoe: -1,
      hp, dead: false, shield: 0, hiccup: false, rooted: 0, burning: 0, pending: null, recoil: 0, usedShapes: [], fallT: 0,
      hi: mix(SEATS[id].c, '#ffffff', 0.42), lo: mix(SEATS[id].c, '#120d1c', 0.4),
    };
  }

  private baseGame(cfg: MatchConfig, demo: boolean, env: Env): Game {
    const sandbox = !demo && !!cfg.sandbox;
    const b = BIOMES[env.biome], n = cfg.players.length;
    const health = cfg.mode === 'health' && !sandbox;
    // Two teams: each seat's chosen side, or (where none is set) the left half against the right.
    // It needs three or more tanks with both sides represented; otherwise everyone plays alone.
    const side = cfg.players.map((p, i) => (p.team === 0 || p.team === 1 ? p.team : i < Math.ceil(n / 2) ? 0 : 1));
    const teams = !demo && !sandbox && cfg.teams === 'teams' && n >= 3 && side.includes(0) && side.includes(1);
    const W = this.W;
    const g: Game = {
      demo, sandbox, taken: [], shotDmg: 0, stats: cfg.players.map(newStats), log: [], logOpen: false, turnT: -1, embers: [], cfg, env, pal: b, sky: TIMES[env.time], g: b.space ? 150 : 300, vel: b.space ? 7 * Math.SQRT1_2 : 7,
      health, per: health ? ARSENAL : cfg.volleys, teams, teamOf: cfg.players.map((_p, i) => (teams ? side[i] : i)),
      tanks: [], live: [], scores: [], shots: [], turn: 0, round: 1, phase: 'aim', wind: 0, lastId: null,
      projs: [], events: [], parts: [], floats: [], booms: [], bolts: [], props: [], drops: [], holes: [], bombs: [], goos: [], puffs: [], bits: [], sources: [],
      flash: 0, shake: 0, time: 0, tickN: 0, settleT: 0, flowT: 0, hazardDone: true, burnDone: true, slowT: 0, z: 1, zx: W / 2, zy: H / 2, dramaAt: 0,
      traces: [], marks: [], tracerRound: !demo && !sandbox && cfg.tracer !== 'off', curTrace: [], pool: [], pickTurn: 0, aiPlan: null, banner: null,
      maxHold: 1, precip: null,
    };
    g.maxHold = Math.ceil(g.per / KINDS);
    const w = env.weather;
    g.precip = w === 'rain' || w === 'storm' ? 'rain' : w === 'snow' ? 'snow' : b.embers ? 'embers' : null;
    const count = (g.precip === 'rain' ? (w === 'storm' ? 190 : 130) : g.precip === 'snow' ? 110 : g.precip === 'embers' ? 36 : 0) * W / REF;
    for (let i = 0; i < count; i++) g.drops.push({ x: this.rand(0, W), y: this.rand(0, H), s: this.rnd() });
    return g;
  }

  newGame(cfgIn: MatchConfig, demo = false): void {
    const cfg: MatchConfig = JSON.parse(JSON.stringify(cfgIn));
    this.rng = createRng(cfg.seed != null ? cfg.seed >>> 0 : timeSeed());
    const n = cfg.players.length, size = cfg.size === 'auto' ? (n <= 4 ? 'medium' : 'large') : cfg.size;
    const biome = cfg.biome === 'random' ? this.pickOne(Object.keys(BIOMES)) : cfg.biome, space = !!BIOMES[biome].space;
    let time = cfg.time === 'random' ? this.pickOne(['dawn', 'noon', 'dusk', 'night']) : cfg.time;
    let weather = cfg.weather === 'random' ? this.pickOne(space ? ['clear', 'meteors'] : Object.keys(WEATHER)) : cfg.weather;
    if (space) { time = 'space'; if (weather !== 'meteors') weather = 'clear'; }
    this.W = (SIZES as Record<string, number>)[size] || REF;
    const W = this.W;
    this.S = this.baseGame(cfg, !!demo, { biome, time, weather, size, W });
    this.paused = false; this.armed = false; this.preview = null; this.stable = {};
    const S = this.S;
    const { h, coneX } = genHeight(this.rng, biome, W);
    // Ground stands at 90% of the height the biome's field asks for: more sky to lob through.
    for (let x = 0; x < W; x++) h[x] = clamp(H - (H - (h[x] - 36)) * 0.9, 150, 512);
    const pitch = (W - 200) / (n - 1);
    cfg.players.forEach((p, i) => {
      let x = clamp(100 + i * pitch + this.rand(-18, 18), 60, W - 60);
      // Caldera: the crater at the cone holds a lava lake about 70px to each side. Stand a seat that
      // falls inside it on the rim instead (as far as its neighbours leave room; dryPads() below
      // covers whatever is left).
      if (biome === 'caldera' && Math.abs(x - coneX) < 96) {
        // ...but never within 64px of where the next seat on that side can be (its slot ± jitter).
        const side = x >= coneX ? 1 : -1, slot = 100 + i * pitch, room = slot + side * (pitch - 18 - 64);
        const rim = coneX + side * 96;
        x = clamp(side > 0 ? Math.max(x, Math.min(rim, room)) : Math.min(x, Math.max(rim, room)), 60, W - 60);
      }
      flatten(h, x, S.pal.sea || 0, W);
      S.tanks.push(this.mkTank(i, x, p.type, cfg.health, p.name));
      S.scores.push(0); S.shots.push(cfg.volleys); S.traces.push(null); S.marks.push(null);
    });
    S.live = S.tanks.slice();
    // Gentle, drivable ground around every seat. (The pads are level already and stay so: easing
    // starts at each pad's edge.)
    ease(h, W, S.tanks.map((t) => t.x));
    // Islands need a sea. On a small or crowded map every valley can end up above the waterline
    // (the hills are low and each tank's pad is lifted clear of it), so sink the lowest ground that
    // is off the pads until it is under water.
    const sea = S.pal.sea || 0;
    if (sea) {
      const offPad = (x: number): boolean => S.tanks.every((t) => Math.abs(t.x - x) > 36);
      let xm = -1, wet = false;
      for (let x = 0; x < W; x++) { if (h[x] > sea + 6) wet = true; if (offPad(x) && (xm < 0 || h[x] > h[xm])) xm = x; }
      if (!wet && xm >= 0) {
        const need = sea + 26 - h[xm];
        for (let x = Math.max(0, xm - 150); x < Math.min(W, xm + 150); x++) if (offPad(x)) h[x] += need * Math.cos((((x - xm) / 150) * Math.PI) / 2) ** 2;
      }
    }
    // A bluff at the pond's edge for its spring to fall from (where there is room for one).
    const ledge = waterfall(h, W, biome, S.tanks);
    // The ground as the pond / river was placed on it: before caves and bridges change `h`, and
    // before any pad is raised. makeSources() must find the same low point features() flooded.
    const hFeat = h.slice();
    this.G = grid.makeGrid(W, H); raster(this.G, h); if (ledge) rockFace(this.G, ledge);
    features(this.G, this.rng, biome, h, S.tanks, S.pal.sea || 0, coneX); dropFloaters(this.G, h);
    dryPads(this.G, h, S.tanks);
    S.sources = makeSources(this.G, biome, hFeat, S.tanks, coneX, ledge);
    this.G.act = [0, 0, this.G.cols - 1, this.G.rows - 1]; this.G.dirty = null;
    this.unsound = false; this.retrace();
    for (const t of S.tanks) t.y = Math.round(h[Math.round(t.x)] / CELL) * CELL;
    const np = Math.round((13 * W) / REF);
    for (let i = 0; i < np * 2 && S.props.length < np; i++) {
      const x = Math.round(this.rand(16, W - 16)), y0 = Math.round(h[x] / CELL) * CELL;
      if (S.tanks.some((t) => Math.abs(t.x - x) < 46) || this.cellAt(x, y0 - 3) !== AIR || S.props.some((p) => Math.abs(p.x - x) < 22)) continue;
      S.props.push({ x, y0, s: this.rand(0.8, 1.3), f: this.rnd() < 0.5 ? -1 : 1 });
    }
    this.gen++; // renderer rebuilds its terrain cache
    const need = n * S.per;
    let bag: string[] = [];
    while (bag.length < need) bag = bag.concat(this.shuffle(WEAPON_IDS.slice()));
    S.pool = this.shuffle(bag.slice(0, need)).map((id) => ({ id, by: -1 }));
    this.rollWind(true);
    if (!demo) this.ui.closeOverlays();
    this.ui.onBuildCards();
    if (S.sandbox) {
      for (const t of S.tanks) if (!t.isAI) t.weapons = WEAPON_IDS.slice();
      S.turn = Math.max(0, S.tanks.findIndex((t) => !t.isAI));
      this.startAim();
      return;
    }
    if (cfg.deal === 'draft' && !demo) {
      S.phase = 'draft'; this.renderDraft(); this.ui.onSync(); this.maybeAIPick();
    } else {
      this.dealRandom();
      this.startAim();
    }
  }

  private rollWind(newRound: boolean): void {
    const m = this.S.pal.space ? 'calm' : this.S.env.weather === 'storm' ? 'gusty' : this.S.cfg.wind;
    if (m === 'calm') this.S.wind = 0;
    else if (m === 'breeze') { if (newRound) this.S.wind = Math.round(this.rand(-20, 20)); }
    else this.S.wind = Math.round(this.rand(-45, 45));
  }

  // ---- draft (src/base.html:553-596) ----
  private legalPick(t: Tank, i: number): boolean { return this.S.pool[i].by === -1 && this.holds(t, this.S.pool[i].id) < this.S.maxHold; }
  private anyLegal(t: Tank): boolean { return this.S.pool.some((_c, i) => this.legalPick(t, i)); }
  private renderDraft(): void {
    const S = this.S, who = S.tanks[S.pickTurn], free = !this.anyLegal(who);
    const view: DraftView = {
      whoName: who.name, whoColor: who.color, whoIsAI: who.isAI, per: S.per, whoCount: who.weapons.length,
      pool: S.pool.map((c) => ({ id: c.id, by: c.by })),
      legal: S.pool.map((c, i) => c.by === -1 && (free || this.legalPick(who, i))),
      colors: S.tanks.map((t) => t.color), names: S.tanks.map((t) => t.name),
    };
    this.ui.onDraft(view);
  }
  pick(i: number): void {
    const S = this.S;
    if (!S || S.phase !== 'draft') return;
    const c = S.pool[i], who = S.tanks[S.pickTurn];
    if (c.by !== -1 || (!this.legalPick(who, i) && this.anyLegal(who))) return;
    c.by = S.pickTurn; who.weapons.push(c.id); this.audio.pick();
    S.pickTurn = (S.pickTurn + 1) % S.tanks.length;
    if (S.tanks.every((t) => t.weapons.length >= S.per)) { this.ui.onDraft(null); this.startAim(); return; }
    this.renderDraft(); this.maybeAIPick();
  }
  private maybeAIPick(): void {
    const S = this.S, who = S.tanks[S.pickTurn];
    if (!who.isAI) return;
    const L = LEVELS[who.level!];
    this.later(S, 380, () => {
      const free = !this.anyLegal(who), open = S.pool.map((c, i) => (c.by === -1 && (free || this.legalPick(who, i)) ? i : -1)).filter((i) => i >= 0);
      let bi = open[0], bv = -1e9;
      for (const i of open) {
        const v = L.smart === 0 ? this.rnd() : WEAPONS[S.pool[i].id].rating! + this.rand(0, 3.2 - 2.9 * L.smart);
        if (v > bv) { bv = v; bi = i; }
      }
      this.pick(bi);
    }, 'draft');
  }

  // ---- turn flow (src/c_play.js:1-108) ----
  private later(g: Game, ms: number, fn: () => void, phase?: string): void {
    // Turn/AI pauses are wall-clock, so shorten them by GAME_SPEED to match the faster sim.
    this.scheduler.set(() => { if (this.S === g && g.phase === (phase || 'aim')) fn(); }, ms / GAME_SPEED);
  }

  /** Random deal: hand every tank exactly `S.per` weapons from the shuffled pool while keeping the
   *  deal fair and sensible —
   *   (a) Fairness: the total rating ("points") of each tank's hand is kept as even across all
   *       parties as possible (greedy longest-processing-time: biggest cards first, each to the
   *       hand with the lowest running total).
   *   (b) Support cap: the no-damage support weapons (bubble, hop, dirt) are capped per hand so no
   *       one is saddled with a pile of them and too few ways to deal damage.
   *   (c) Barrier-Be-Gone rule: a tank is never dealt `purge` (Barrier-Be-Gone) unless one of its
   *       opponents holds a Soap Bubble — the shield it exists to strip. If a purge card has no
   *       valid home it is left unplaced and that slot is filled with a legal damage weapon.
   *  Deterministic (no RNG draws): a seeded pool reproduces the same hands. */
  private dealRandom(): void {
    const S = this.S;
    const rating = (id: string) => WEAPONS[id].rating!;
    const supCap = Math.max(1, Math.floor(S.per / 4));
    const supCount = (t: Tank) => { let s = 0; for (const id of t.weapons) if (isSupportWeapon(id)) s++; return s; };
    const totals = S.tanks.map(() => 0);
    const give = (id: string, t: Tank) => { t.weapons.push(id); totals[t.id] += rating(id); };
    // Barrier-Be-Gone only earns its slot if a rival can raise the shield it strips.
    const oppHasBubble = (t: Tank) =>
      S.tanks.some((u) => S.teamOf[u.id] !== S.teamOf[t.id] && u.weapons.includes('bubble'));
    const canHold = (t: Tank, id: string) =>
      t.weapons.length < S.per &&
      this.holds(t, id) < S.maxHold &&
      (!isSupportWeapon(id) || supCount(t) < supCap) &&
      (id !== 'purge' || oppHasBubble(t));
    // The eligible tank with the lowest running point total (ties: smaller hand, then seat order).
    const lowestFor = (id: string): Tank | null => {
      let best: Tank | null = null;
      for (const t of S.tanks) {
        if (!canHold(t, id)) continue;
        if (!best || totals[t.id] < totals[best.id] ||
            (totals[t.id] === totals[best.id] && t.weapons.length < best.weapons.length)) best = t;
      }
      return best;
    };
    // Deal order: bubbles first (so the purge rule can already see them), then every other card by
    // rating high→low (LPT, which balances the sums well), and purge last of all.
    const rank = (id: string) => (id === 'bubble' ? 0 : id === 'purge' ? 2 : 1);
    const order = S.pool
      .map((_c, i) => i)
      .sort((a, b) => rank(S.pool[a].id) - rank(S.pool[b].id) || rating(S.pool[b].id) - rating(S.pool[a].id));
    for (const idx of order) {
      const c = S.pool[idx];
      const best = lowestFor(c.id);
      if (best) { c.by = best.id; give(c.id, best); }
      // else: unplaced (a purge with no valid home, or a capped-out support card) — the fill below
      // tops that hand up with a legal substitute instead, so no rule is ever violated.
    }
    // Fill any still-open slot: repeatedly give the lowest-total short hand the legal non-support,
    // non-purge weapon whose rating pulls its total closest to the richest hand's, keeping it fair.
    for (;;) {
      let t: Tank | null = null;
      for (const k of S.tanks) if (k.weapons.length < S.per && (!t || totals[k.id] < totals[t.id])) t = k;
      if (!t) break;
      const target = Math.max(...totals);
      let pick = 'shell', bestGap = Infinity;
      for (const id of WEAPON_IDS) {
        if (id === 'purge' || isSupportWeapon(id) || this.holds(t, id) >= S.maxHold) continue;
        const gap = Math.abs(target - (totals[t.id] + rating(id)));
        if (gap < bestGap) { bestGap = gap; pick = id; }
      }
      give(pick, t);
    }
  }

  /** A fresh hand of `n` weapons with at most ~a quarter being no-damage support weapons, so a
   *  resupply can't leave a tank unable to finish anyone off. Draws the same single shuffle the
   *  old `shuffle(...).slice(0, n)` did, so the RNG sequence is unchanged. */
  private dealArsenal(n: number): string[] {
    const cap = Math.max(1, Math.floor(n / 4)), bag = this.shuffle(WEAPON_IDS.slice());
    const out: string[] = []; let sup = 0;
    for (const id of bag) { if (out.length >= n) break; if (isSupportWeapon(id)) { if (sup >= cap) continue; sup++; } out.push(id); }
    for (const id of bag) { if (out.length >= n) break; if (!out.includes(id)) out.push(id); }
    return out;
  }

  startAim(): void {
    const S = this.S;
    this.regenSources();
    S.phase = 'aim'; S.settleT = 0; S.aiPlan = null; this.armed = false; this.preview = null;
    const t = this.cur(); t.fuel = MOVES; // usedShapes is NOT reset here — shaping is capped per match, not per turn (see shapeUses())
    // Fire damage-over-time (Barrier-Be-Gone) bites at the start of the victim's turn.
    if (t.burning && t.burning > 0 && !t.dead) {
      // Rain puts fires out; otherwise the burn bites for 8 and ticks down.
      if (S.precip === 'rain' || this.inStream(t.x, t.y - 6, 14)) { t.burning = 0; this.floatText(t, 'doused', '#9fd4f0'); this.smokePuff(t.x, t.y - 12, 10, true); }
      else { t.burning--; this.hurt(t, 8, -1); this.smokePuff(t.x, t.y - 12, 10, true); this.audio.sizzle(); }
    }
    if (S.health && !t.weapons.length) { t.weapons = this.dealArsenal(ARSENAL); t.sel = 0; this.floatText(t, 'resupplied', t.color); }
    t.sel = clamp(t.sel, 0, Math.max(0, t.weapons.length - 1));
    S.banner = S.sandbox ? (S.shotDmg > 0 ? { text: S.shotDmg + ' damage', t: 0, c: t.color } : null) : { text: t.isAI ? t.name + ' takes aim' : t.name + "'s turn", t: 0, c: t.color };
    // A human's turn clock (see tick()): only real matches, and only when the match set one.
    S.turnT = !t.isAI && !S.sandbox && !S.demo && (S.cfg.timer || 0) > 0 ? S.cfg.timer! : -1;
    this.ui.onSync(); this.saveStable();
    if (t.isAI) this.planAI();
  }

  endTurn(): void {
    const S = this.S;
    S.traces[S.turn] = S.curTrace; S.curTrace = []; this.cur().hitLast = 0;
    // Fold this turn's damage into each tank's tally. Every tank, not just the shooter: a Sticky
    // Bomb or a mine pays off on a later turn, and still counts as a hit for whoever fired it.
    if (S.logOpen) { S.log[S.log.length - 1].dmg = S.stats[S.turn].cur; S.logOpen = false; }
    for (const st of S.stats) if (st.cur > 0) { st.hits = Math.min(st.shots, st.hits + 1); st.best = Math.max(st.best, st.cur); st.cur = 0; }
    const n = S.tanks.length, prev = S.turn;
    { const pk = S.tanks[prev]; if (pk.rooted && pk.rooted > 0) pk.rooted--; if (pk.jammed && pk.jammed > 0) pk.jammed--; } // glue and a Wrecker jam wear off after the tank's own turn
    if (S.sandbox) {
      S.goos = S.goos.filter((g) => --g.turns > 0);
      for (let i = 1; i <= n; i++) { const k = (prev + i) % n; if (!S.tanks[k].isAI) { S.turn = k; break; } }
      S.round++; this.rollWind(true); this.startAim(); return;
    }
    if (S.tracerRound) {
      if (prev + 1 < n) S.turn = prev + 1;
      else { S.tracerRound = false; S.turn = 0; }
      this.startAim(); return;
    }
    S.goos = S.goos.filter((g) => --g.turns > 0);
    if (S.health ? new Set(S.live.map((t) => S.teamOf[t.id])).size <= 1 : S.shots.every((v) => v === 0)) return this.gameOver();
    let next = -1;
    for (let i = 1; i <= n; i++) { const k = (prev + i) % n; if (!S.tanks[k].dead && (S.health || S.shots[k] > 0)) { next = k; break; } }
    if (next < 0) return this.gameOver();
    S.turn = next; if (next <= prev) { S.round++; this.turnTide(); }
    this.rollWind(next <= prev); this.startAim();
  }

  /** Is the shot now settling the last of its round (nobody after the shooter still has a turn)? */
  private lastOfRound(): boolean {
    const S = this.S;
    return !S.tanks.some((k, i) => i > S.turn && !k.dead && (S.health || S.shots[i] > 0));
  }

  /** The Islands' tide turns with the round (see TIDE): the sea is drawn down or let back in. */
  private turnTide(): void {
    const S = this.S, sea = S.pal.sea;
    if (!sea || S.sandbox) return;
    const base = Math.round(sea / CELL), was = TIDE[(S.round - 2) & 3], now = TIDE[(S.round - 1) & 3];
    if (was === now) return;
    setSea(this.G, base - was, base - now);
    S.floats.push({ x: this.W / 2, y: sea - 70, t: 0, text: now > 0 ? 'High tide' : now < 0 ? 'Low tide' : was > 0 ? 'The tide goes out' : 'The tide comes in', c: WATERC });
    for (const k of S.tanks) k.rangeN = 0;
  }

  /**
   * The Caldera's mountain. At the end of the round before an eruption it rumbles (a warning, no
   * more); at the end of the next it throws two lava bombs out of the crater. They do no damage
   * where they land, and they are thrown only at hollows that will hold them (a dip in the flank,
   * a side cone's crater, a crater a shot has dug) at least ERUPT_CLEAR px from every tank, so the
   * lava stays where it falls instead of running down onto a pad: ground to avoid, and to use.
   * Returns true when it erupted (the match then waits for the lava to land).
   */
  private mountain(): boolean {
    const S = this.S, W = this.W, v = S.sources.find((s) => s.vent);
    if (!v || S.sandbox || S.tracerRound || !this.lastOfRound()) return false;
    const k = S.round % ERUPT_EVERY, x0 = v.x, y0 = Math.max(20, this.surfaceY(x0) - 8), fx = this.fx;
    if (k !== ERUPT_EVERY - 1 && k !== ERUPT_EVERY - 2) return false;
    const erupt = k === ERUPT_EVERY - 1;
    S.shake = Math.min(18, S.shake + (erupt ? 14 : 7)); this.audio.thunder();
    S.floats.push({ x: x0, y: y0 - 56, t: 0, text: erupt ? 'Eruption!' : 'The mountain rumbles', c: LAVAC });
    for (let i = 0; i < (erupt ? 10 : 5) && S.puffs.length < 90; i++) S.puffs.push({ x: x0 + fx.rand(-26, 26), y: y0 - fx.rand(0, 30), vx: fx.rand(-16, 16), vy: -fx.rand(26, 70), t: 0, life: fx.rand(1.4, 2.6), r: fx.rand(12, 24), dark: true });
    for (let i = 0; i < (erupt ? 60 : 16) && S.embers.length < 260; i++) { const a = fx.rand(Math.PI * 1.15, Math.PI * 1.85), sp = fx.rand(120, erupt ? 520 : 260); S.embers.push({ x: x0 + fx.rand(-18, 18), y: y0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: fx.rand(0.8, 2), c: i % 2 ? '#ffb866' : '#ff7a3c', s: fx.rand(2, 3.4), spark: true }); }
    if (!erupt) return false;
    S.flash = Math.max(S.flash, 0.35); this.audio.boom(90);
    const gr = S.g * 1.25; // what stepBits pulls a flying bit down with
    // Hollows within range: low points with ground at least 6px higher inside 44px on both sides.
    const hollows: number[] = [], rim = (x: number, dir: number, y: number): boolean => { for (let d = 4; d <= 44; d += 4) if (this.surfaceY(x + dir * d) <= y - 6) return true; return false; };
    for (let x = 34; x < W - 34; x += 4) {
      const d = Math.abs(x - x0), y = this.surfaceY(x);
      if (d < 84 || d > 560 || y > H - 20 || this.surfaceY(x - 4) > y || this.surfaceY(x + 4) > y) continue;
      if (rim(x, -1, y) && rim(x, 1, y) && S.live.every((t) => Math.abs(t.x - x) > ERUPT_CLEAR)) hollows.push(x);
    }
    for (let b = 0; b < 2 && hollows.length; b++) {
      const tx = hollows[Math.min(hollows.length - 1, (this.rnd() * hollows.length) | 0)];
      const T = this.rand(1.5, 2), vx = (tx - x0) / T, vy = (this.surfaceY(tx) - y0) / T - (gr * T) / 2;
      for (let i = 0; i < 22; i++) S.bits.push({ x: x0 + this.rand(-4, 4), y: y0 - this.rand(0, 6), vx: vx + this.rand(-8, 8), vy: vy + this.rand(-8, 8), t: LAVA });
    }
    for (const t of S.tanks) t.rangeN = 0;
    return true;
  }

  /**
   * Let go of any ground that has lost its footing (see flow.collapse): the rubble falls, piles up,
   * and buries whoever is under it. Returns true when something came down.
   */
  private caveIn(): boolean {
    this.unsound = false;
    const hit = collapse(this.G);
    if (!hit) return false;
    if (hit.n >= 40) {
      const S = this.S, fx = this.fx, bx = hit.box, x = ((bx[0] + bx[2]) / 2) * CELL, y = bx[3] * CELL, w = (bx[2] - bx[0]) * CELL;
      S.shake = Math.min(18, S.shake + 3 + hit.n / 90); this.audio.thud();
      for (let i = 0; i < 4 && S.puffs.length < 90; i++) S.puffs.push({ x: x + fx.rand(-0.5, 0.5) * w, y: y + fx.rand(-6, 6), vx: fx.rand(-14, 14), vy: -fx.rand(8, 22), t: 0, life: fx.rand(0.9, 1.6), r: fx.rand(8, 16), dark: false });
      for (const k of S.tanks) k.rangeN = 0;
    }
    return true;
  }

  /** Re-trace every spring's stream from the ground as it is now (see flow.traceStream). */
  private retrace(): void {
    const S = this.S, out: Stream[] = [], frozen = S.env.weather === 'snow';
    for (const s of S.sources) {
      if (s.vent) continue;
      // A spring whose ground has been blown out from under it comes out of the rock lower down.
      while (s.y < H - 14 && this.cellAt(s.x, s.y) === AIR && this.cellAt(s.x, s.y + CELL) === AIR) s.y += CELL;
      const st = traceStream(this.G, s.x, s.y, s.t);
      if (st) { st.frozen = frozen; st.sx = s.x; out.push(st); }
    }
    this.streams = out;
  }

  private streamOf(s: { x: number }): Stream | undefined { return this.streams.find((q) => q.sx === s.x); }

  /** Is (x, y) in running water: a stream's bed or the foot of its falls (within `pad` px)? */
  inStream(x: number, y: number, pad = 10): boolean {
    for (const st of this.streams) if (!st.frozen && onStream(st, x, y, pad)) return true;
    return false;
  }

  private hazard(): boolean {
    const S = this.S;
    S.hazardDone = true;
    const w = S.env.weather, W = this.W;
    if (this.mountain()) return true;
    if (w === 'storm' && this.rnd() < 0.4) {
      const x = this.rand(40, W - 40), y = this.surfaceY(x);
      this.bolt(x + this.rand(-90, 90), -10, x, y, '#ffffff'); S.flash = 1;
      this.explode(x, y, 38, 18, -1); this.audio.thunder(); return true;
    }
    if (w === 'meteors' && this.rnd() < 0.55) {
      const n = 1 + ((this.rnd() * 3) | 0);
      for (let i = 0; i < n; i++) this.after(i * 0.25, () => this.spawn({ x: this.rand(80, W - 80), y: -30, vx: this.rand(-130, 130), vy: this.rand(160, 240), owner: -1, age: 1, r: 36, dmg: 18 }));
      return true;
    }
    if (w === 'snow') {
      const g = this.G.g, cols = this.G.cols, rows = this.G.rows;
      // Freeze the exposed surface of standing water into a solid ice crust (a couple of cells deep
      // per turn, so lakes crust over the course of a match). Lava nearby thaws ice back to water.
      for (let c = 0; c < cols; c++) {
        let r = 0; while (r < rows && !SOLID[g[r * cols + c]] && g[r * cols + c] !== WATER && g[r * cols + c] !== ICE && g[r * cols + c] !== LAVA) r++;
        const i = r * cols + c;
        if (r < rows && g[i] === WATER) for (let k = 0; k < 2 && r + k < rows && g[(r + k) * cols + c] === WATER; k++) g[(r + k) * cols + c] = ICE;
        else if (r < rows && g[i] === ICE) { const near = (c > 0 && g[i - 1] === LAVA) || (c < cols - 1 && g[i + 1] === LAVA) || (r > 0 && g[i - cols] === LAVA) || (r < rows - 1 && g[i + cols] === LAVA); if (near) g[i] = WATER; }
      }
      // A little loose snow drifts down and piles into the dips (shows as white drifts; can bury a
      // tank that sits in a low spot too long).
      for (let i = 0; i < 12; i++) { const x = this.rand(2, W - 2); this.deposit(x, Math.max(2, this.surfaceY(x) - 4), LOOSE); }
      grid.touch(this.G, 0, 0, cols - 1, rows - 1);
      return true;
    }
    return false;
  }

  private gameOver(): void {
    const S = this.S;
    S.phase = 'over'; this.stable = {}; this.armed = false; this.ui.onSync();
    const g = S;
    if (g.demo) { this.scheduler.set(() => { if (this.S === g) this.newGame(this.demoCfg(), true); }, 2600); return; }
    let order: Tank[], title: string, color = '';
    // Who won: one tank, a whole team, or nobody (a draw / no survivors).
    let won = (_t: Tank): boolean => false;
    const team = (k: number) => (t: Tank): boolean => g.teamOf[t.id] === k;
    if (g.health) {
      order = g.tanks.slice().sort((a, b) => a.dead === b.dead ? (b.hp - a.hp) || (g.scores[b.id] - g.scores[a.id]) : (a.dead ? 1 : 0) - (b.dead ? 1 : 0));
      if (!g.live.length) title = 'Nobody is left standing';
      else if (g.teams) { const k = g.teamOf[g.live[0].id]; title = this.teamNames(k) + ' win'; color = g.live[0].color; won = team(k); }
      else { const w = g.live[0]; title = w.name + ' wins'; color = w.color; won = (t) => t === w; }
    } else {
      order = g.tanks.slice().sort((a, b) => g.scores[b.id] - g.scores[a.id]);
      if (g.teams) {
        const a = this.teamTotal(0), b = this.teamTotal(1);
        if (a === b) title = 'Dead heat';
        else { const k = a > b ? 0 : 1; title = this.teamNames(k) + ' win ' + Math.max(a, b) + ' to ' + Math.min(a, b); color = g.tanks.find((t) => g.teamOf[t.id] === k)!.color; won = team(k); }
      } else if (g.scores[order[0].id] === g.scores[order[1].id]) title = 'Dead heat';
      else { const w = order[0]; title = w.name + ' wins'; color = w.color; won = (t) => t === w; }
    }
    const result: GameOverResult = {
      title, color,
      rows: order.map((t) => ({
        id: t.id, name: t.name, color: t.color, isAI: t.isAI,
        sub: (t.isAI ? 'computer' : 'player') + (g.health ? ' · ' + g.scores[t.id] + ' damage dealt' : ''),
        score: g.health ? (t.dead ? 'out' : Math.ceil(t.hp)) : g.scores[t.id],
        stats: g.stats[t.id], won: won(t), dealt: g.scores[t.id],
      })),
      log: g.log, code: g.cfg.code,
    };
    this.scheduler.set(() => { if (this.S === g) { this.audio.over(!!color); this.ui.onGameOver(result); } }, 900);
  }

  saveStable(): void {
    const S = this.S;
    if (S.demo) { this.stable = {}; return; }
    this.stable = {
      v: 5, seed: S.cfg.seed, cfg: S.cfg, env: S.env, tracer: S.tracerRound, marks: S.marks, grid: grid.encodeGrid(this.G),
      scores: S.scores.slice(), turn: S.turn, round: S.round, shots: S.shots.slice(), wind: S.wind, props: S.props, bombs: S.bombs, goos: S.goos, lastId: S.lastId,
      stats: S.stats.map((s) => ({ ...s })), sources: S.sources, log: S.log.slice(),
      tanks: S.tanks.map((t) => ({ x: t.x, y: t.y, angle: t.angle, power: t.power, weapons: t.weapons.slice(), sel: t.sel, fuel: t.fuel, hp: t.hp, dead: t.dead, shield: t.shield, hiccup: t.hiccup, rooted: t.rooted || 0, jammed: t.jammed || 0, burning: t.burning || 0, usedShapes: t.usedShapes.slice() })),
    };
  }

  /** Throw unless `d` is a snapshot restore() can rebuild completely. Saves come back from
   *  localStorage (possibly written by an older build, or edited), so nothing in one is trusted —
   *  and restore() must not start replacing the live game until the whole thing has been checked. */
  private checkSnapshot(d: Record<string, unknown>): void {
    const bad = (why: string): never => { throw new Error('Unreadable saved match (' + why + ')'); };
    const cfg = d.cfg as MatchConfig | undefined, env = d.env as Env | undefined;
    if (d.v !== 5) bad('version');
    const players = cfg && Array.isArray(cfg.players) ? cfg.players : [], n = players.length;
    if (!cfg || n < 2 || n > MAXP || !players.every((p) => p && (p.type === 'target' || (TYPES as readonly string[]).includes(p.type)))) bad('players');
    if (!env || !BIOMES[env.biome] || !TIMES[env.time] || !WEATHER[env.weather] || !(env.W > 0)) bad('battlefield');
    const tanks = d.tanks as Partial<Tank>[] | undefined;
    if (!Array.isArray(tanks) || tanks.length !== n) bad('tanks');
    for (const t of tanks!) {
      if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y) || !Array.isArray(t.weapons)) bad('tank');
      // A weapon this build doesn't know would crash the moment it was selected.
      // (An id renamed since the save was written is fine: restore() maps it through ID_ALIASES.)
      if (!t.weapons!.every((id) => typeof id === 'string' && !!WEAPONS[ID_ALIASES[id] ?? id])) bad('weapons');
    }
    for (const k of ['scores', 'shots']) { const a = d[k]; if (!Array.isArray(a) || a.length !== n || !a.every((v) => Number.isFinite(v))) bad(k); }
    if (!Number.isInteger(d.turn) || (d.turn as number) < 0 || (d.turn as number) >= n) bad('turn');
    const rle = d.grid as number[] | undefined;
    let cells = 0;
    if (Array.isArray(rle)) for (let i = 1; i < rle.length; i += 2) cells += rle[i];
    if (!Array.isArray(rle) || cells !== grid.makeGrid(env!.W, H).g.length) bad('terrain');
  }

  restore(d: Record<string, unknown>): void {
    this.checkSnapshot(d);
    const env = d.env as Env;
    this.W = env.W || REF;
    this.S = this.baseGame(d.cfg as MatchConfig, false, env); this.paused = false; this.armed = false;
    const S = this.S;
    S.tracerRound = !!d.tracer;
    this.G = grid.makeGrid(this.W, H); grid.decodeGrid(this.G, d.grid as number[]); this.G.act = [0, 0, this.G.cols - 1, this.G.rows - 1];
    S.scores = d.scores as number[]; S.turn = d.turn as number; S.round = (d.round as number) || 1; S.shots = d.shots as number[]; S.wind = d.wind as number;
    S.props = (d.props as Game['props']) || []; S.bombs = (d.bombs as Game['bombs']) || []; S.goos = (d.goos as Game['goos']) || []; S.lastId = (d.lastId as string) || null;
    const cfg = d.cfg as MatchConfig, savedTanks = d.tanks as Partial<Tank>[];
    // Springs and vents, so a resumed pond or lava lake keeps refilling. (`sources` and `stats` joined
    // the v5 snapshot later: an older save has no springs and starts its tallies from zero.)
    if (Array.isArray(d.sources)) S.sources = d.sources as Game['sources'];
    const known = (id: string): string => ID_ALIASES[id] ?? id; // weapon ids renamed since the save
    if (Array.isArray(d.log)) S.log = (d.log as Game['log']).map((e) => ({ ...e, id: known(e.id) }));
    if (S.lastId) S.lastId = known(S.lastId);
    const stats = d.stats as Partial<TankStats>[] | undefined;
    if (Array.isArray(stats) && stats.length === S.stats.length) S.stats = stats.map((s) => ({ ...newStats(), ...s }));
    S.tanks = savedTanks.map((t, i) => Object.assign(this.mkTank(i, t.x!, cfg.players[i].type, cfg.health, cfg.players[i].name), t, { weapons: t.weapons!.map(known) }));
    S.live = S.tanks.filter((t) => !t.dead);
    S.traces = S.tanks.map(() => null);
    const marks = d.marks as Game['marks'] | undefined;
    S.marks = S.tanks.map((_t, i) => (marks && Array.isArray(marks[i]) ? marks[i] : null));
    this.gen++; this.unsound = false; this.retrace();
    this.ui.closeOverlays(); this.ui.onBuildCards(); this.startAim();
  }

  playCfg(settings: { players: { type: PlayerType; name?: string }[]; wind: string; size: string; biome: string; time: string; weather: string }): MatchConfig {
    // The playground is always a solo range: exactly one human, the rest stationary targets to
    // practise on — regardless of how many players the menu is set up for.
    const targets = clamp(Math.max(2, settings.players.length - 1), 0, 7);
    const me = settings.players.find((p) => p.type === 'human');
    const players: MatchConfig['players'] = [{ type: 'human', name: me?.name }, ...Array.from({ length: targets }, () => ({ type: 'target' as PlayerType }))];
    return { sandbox: true, players, mode: 'volleys', volleys: 99, health: 150, teams: 'ffa', deal: 'random', wind: settings.wind, size: settings.size, biome: settings.biome, time: settings.time, weather: settings.weather };
  }
  demoCfg(): MatchConfig {
    return { players: [{ type: 'veteran' }, { type: 'regular' }, { type: 'ace' }, { type: 'regular' }], mode: 'volleys', volleys: 5, health: 150, teams: 'ffa', deal: 'random', wind: 'breeze', size: 'medium', biome: 'random', time: 'random', weather: 'random' };
  }

  // ---- shaping (src/c_play.js:110-132) ----
  shapeBox(t: Tank, tool: string): [number, number, number, number] {
    const d = this.facing(t);
    // Wall: set well forward of the barrel so it shields without blocking your own shot.
    if (tool === 'wall') { const x0 = t.x + d * 46, f = Math.min(t.y + 60, this.solidBelow(x0 + d * 7, t.y - 30)); return [Math.min(x0, x0 + d * 14), f - 54, Math.max(x0, x0 + d * 14), f + 1]; }
    if (tool === 'bridge') { const [x0, y0, x1, y1] = this.bridgeLine(t); return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1) + 5]; }
    // Burrow: the mound it raises (used for the preview); the dig/doShape build it directly.
    if (tool === 'burrow') return [t.x - 26, t.y - 64, t.x + 26, t.y + 2];
    return [t.x - 17, t.y, t.x + 17, t.y + 46];
  }
  /**
   * The Bridge's deck line: from the foot of the tank, 176px out along the barrel. It follows the
   * aim up or down, but no steeper than BRIDGE_TILT either way, so a tank can always drive it.
   */
  bridgeLine(t: Tank): [number, number, number, number] {
    const d = this.facing(t), up = clamp(d > 0 ? t.angle : 180 - t.angle, -BRIDGE_TILT, BRIDGE_TILT) * (Math.PI / 180);
    return [t.x, t.y, t.x + d * Math.cos(up) * 176, t.y - Math.sin(up) * 176];
  }
  /** The two brick walls the Wall tool raises, one to each side of the tank (the old Bunker shape). */
  wallBoxes(t: Tank): [number, number, number, number][] {
    const out: [number, number, number, number][] = [];
    for (const d of [-1, 1]) {
      const x0 = t.x + d * 34, f = Math.min(t.y + 60, this.solidBelow(x0 + d * 6, t.y - 30));
      out.push([Math.min(x0, x0 + d * 12), f - 52, Math.max(x0, x0 + d * 12), f + 1]);
    }
    return out;
  }
  /**
   * Uses of each shaping tool a tank gets in this match: one for every three rounds, rounded down
   * (7 rounds = 2 each; under 3 rounds = none). A last-tank-standing match has no round count, so
   * it gets HEALTH_SHAPES. Unlimited in the playground.
   */
  shapeUses(): number { const S = this.S; return S.sandbox ? Infinity : S.cfg.mode === 'health' ? HEALTH_SHAPES : Math.floor(S.cfg.volleys / 3); }
  /** Uses of one tool this tank still has (`usedShapes` holds one entry per use). */
  shapeLeft(t: Tank, tool: string): number { let n = 0; for (const u of t.usedShapes) if (u === tool) n++; return Math.max(0, this.shapeUses() - n); }
  doShape(t: Tank, tool: string): boolean {
    const S = this.S;
    if (this.shapeLeft(t, tool) <= 0 || S.phase !== 'aim' || S.tracerRound || t.moveLeft > 0 || (!!t.jammed && t.jammed > 0)) return false;
    // A buried tank can only Dig (to free itself) — no Mound/Wall/Bridge while entombed.
    if (tool !== 'dig' && this.isBuried(t)) return false;
    if (tool === 'dig') {
      // A longer, conically-widening tunnel along the barrel line.
      const a = (t.angle * Math.PI) / 180;
      for (let s = 0; s <= 150; s += 5) this.carve(t.x + Math.cos(a) * s, t.y - 9 - Math.sin(a) * s, 11 + s * 0.12, 0.1);
    } else if (tool === 'burrow') {
      // Raise a pillar of earth under the tank: take the high ground.
      const ny = Math.max(70, t.y - 64), g = this.G.g, cols = this.G.cols, rows = this.G.rows, r0 = Math.round(ny / CELL);
      for (let c = Math.max(0, ((t.x - 26) / CELL) | 0); c <= Math.min(cols - 1, ((t.x + 26) / CELL) | 0); c++)
        for (let r = r0; r < rows - 5 && !SOLID[g[r * cols + c]]; r++) g[r * cols + c] = r < r0 + 3 ? TURF : DIRT;
      grid.touch(this.G, ((t.x - 28) / CELL) | 0, r0 - 1, ((t.x + 28) / CELL) | 0, rows - 1);
      t.y = r0 * CELL; this.debris(t.x, t.y + 28, 40, S.pal.dust);
    } else if (tool === 'wall') {
      // The Wall tool now raises Bunker-style brick walls on BOTH sides of the tank.
      for (const b of this.wallBoxes(t)) this.fillCells(b[0], b[1], b[2], b[3], BUILT, grid.notSolid);
    } else {
      // Bridge: a 5px deck laid column by column along bridgeLine().
      const [x0, y0, x1, y1] = this.bridgeLine(t), n = Math.ceil(Math.abs(x1 - x0));
      for (let i = 0; i <= n; i++) { const x = lerp(x0, x1, i / n), y = lerp(y0, y1, i / n); this.fillCells(x, y, x + 1, y + 5, BUILT, grid.notSolid); }
    }
    if (!S.sandbox) t.usedShapes.push(tool);
    this.preview = null;
    for (const k of S.tanks) k.rangeN = 0;
    if (S.puffs.length < 60) this.smokePuff(t.x, t.y - 8, 12, false);
    this.audio.thud(); this.ui.onSync(); return true;
  }

  /** Springs and vents well their liquid back up each turn so blasted-out ponds and lava lakes refill. */
  private regenSources(): void {
    const S = this.S;
    if (!S.sources.length) return;
    const g = this.G.g, cols = this.G.cols, rows = this.G.rows;
    this.retrace();
    for (const s of S.sources) {
      let n = 0;
      for (let r = Math.max(0, s.box[1]); r <= Math.min(rows - 1, s.box[3]); r++)
        for (let c = Math.max(0, s.box[0]); c <= Math.min(cols - 1, s.box[2]); c++) if (g[r * cols + c] === s.t) n++;
      if (n >= s.target) continue; // feature already full — rest quietly
      const pulse = Math.min(s.vent ? 24 : 42, (s.target - n)); // cells welled up this turn; the solver carries them down
      if (!s.vent) {
        // A spring's water arrives where its stream ends: the old pool, or wherever it has been
        // turned to. Nothing arrives from a buried or frozen spring, or once the map holds its fill.
        const st = this.streamOf(s);
        if (!st || st.frozen) continue;
        if (s.cap != null) { let all = 0; for (let i = 0; i < g.length; i++) if (g[i] === s.t) all++; if (all >= s.cap) continue; }
        // (spread over the open columns around where it lands: the cliff face beside a fall takes none)
        const open = [0, -1, 1, -2, 2, -3, 3].map((o) => st.ex + o * CELL).filter((x) => !this.solidAt(x, st.ey));
        for (let k = 0; k < pulse && open.length; k++) this.deposit(open[k % open.length], st.ey, s.t);
        continue;
      }
      for (let k = 0; k < pulse; k++) this.deposit(s.x + ((k % 7) - 3) * CELL, s.y, s.t);
      if (s.vent) { this.smokePuff(s.x, s.y - 10, 14, true); if (S.puffs.length < 60) this.debris(s.x, s.y, 10, LAVAC); }
    }
  }

  /** Loose sediment sliding onto a tank slumps over it and buries it until it digs out. */
  private burySlides(): void {
    const S = this.S;
    for (const t of S.live) {
      if (t.dead || t.falling || t.afloat || this.isBuried(t)) continue;
      // fresh loose dirt only appears from blasts/carving, so finding it on the deck means a slide landed
      const onDeck = this.cellAt(t.x, t.y - 7) === LOOSE || this.cellAt(t.x, t.y - 11) === LOOSE;
      const shoulders = this.cellAt(t.x - 12, t.y - 6) === LOOSE && this.cellAt(t.x + 12, t.y - 6) === LOOSE;
      if (!onDeck && !shoulders) continue;
      this.fillCells(t.x - 10, t.y - 15, t.x + 10, t.y - 1, DIRT, (c) => c === AIR || c === LOOSE);
      grid.touch(this.G, ((t.x - 12) / CELL) | 0, ((t.y - 17) / CELL) | 0, ((t.x + 12) / CELL) | 0, (t.y / CELL) | 0);
      this.smokePuff(t.x, t.y - 8, 12, false); this.floatText(t, 'buried!', '#d8c08a'); this.audio.thud();
      t.moveLeft = 0; t.moveDir = 0;
    }
  }

  // ---- firing & projectiles (src/c_play.js:134-202) ----
  private launch(t: Tank, ang: number, pw: number, spec: WeaponSpec, id?: string): Projectile {
    const a = (ang * Math.PI) / 180, sp = spec.straight ? 900 : pw * this.S.vel;
    const p = Object.assign({ x: t.x + Math.cos(a) * 18, y: t.y - 12 - Math.sin(a) * 18, vx: Math.cos(a) * sp, vy: -Math.sin(a) * sp, owner: t.id, age: 0, startX: t.x, trail: [] as number[], wid: id }, spec) as Projectile;
    if (spec.homing) p.tgt = this.aimedRival(p)?.id;
    return p;
  }

  /** Which rival a guided round was fired AT: the one its flight would pass closest to if it had no
   *  guidance at all. Guidance then pulls the round toward that rival for the whole flight, rather
   *  than toward whoever happens to be nearest at each instant — so a shot lobbed over a near tank at
   *  a far one is not dragged down onto the near one. Called from launch(), so the AI's solver
   *  (simShot) flies its imagined shots at the same target the real one will pick. No RNG. */
  private aimedRival(q: Projectile): Tank | null {
    const S = this.S, W = this.W, rivals = S.live.filter((k) => !this.sameTeam(k.id, q.owner));
    if (rivals.length < 2) return rivals[0] || null;
    // The unguided flight in closed form (fly(): gravity and wind are constant accelerations; a
    // `straight` round feels neither), sampled every 1/30 s, up to where it would come down.
    const DT = 1 / 30, ax = q.straight ? 0 : S.wind, ay = q.straight ? 0 : S.g;
    let x = q.x, y = q.y, vx = q.vx, vy = q.vy, best: Tank | null = null, bd = 1e18;
    for (let i = 0; i < 360; i++) {
      const nx = x + vx * DT + 0.5 * ax * DT * DT, ny = y + vy * DT + 0.5 * ay * DT * DT, sx = nx - x, sy = ny - y, len2 = sx * sx + sy * sy || 1;
      for (const k of rivals) {
        const u = clamp(((k.x - x) * sx + (k.y - 7 - y) * sy) / len2, 0, 1), dx = k.x - (x + sx * u), dy = k.y - 7 - (y + sy * u), d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = k; }
      }
      x = nx; y = ny; vx += ax * DT; vy += ay * DT;
      if (x < -150 || x > W + 150 || y > H + 50 || y < -1500) break;
      if (!q.ghost && i > 1 && y >= 0 && this.solidAt(clamp(x, 0, W - 1), y)) break;
    }
    return best;
  }
  private spawn(p: Projectile, primary?: boolean): Projectile { p.primary = !!primary; if (!p.trail) p.trail = []; this.S.projs.push(p); return p; }
  private after(delay: number, fn: () => void): void { this.S.events.push({ t: this.S.time + delay, fn }); }

  fire(): void {
    const S = this.S;
    if (!S || S.phase !== 'aim') return;
    const t = this.cur();
    if (t.moveLeft > 0 || !t.weapons.length) return;
    this.armed = false; this.preview = null; S.burnDone = false; S.flowT = 0;
    if (S.tracerRound) {
      S.phase = 'flight'; S.settleT = 0; S.curTrace = []; S.aiPlan = null; S.hazardDone = true; S.burnDone = true;
      S.marks[t.id] = []; t.recoil = 1;
      const up = this.facing(t);
      for (const d of TRACER.fan!) this.spawn(this.launch(t, clamp(t.angle + d * up, AMIN, AMAX), t.power, Object.assign({ lab: d }, TRACER.spec)), d === 0);
      this.audio.pop(); S.banner = { text: 'Tracer', t: 0.5, c: t.color }; this.ui.onSync(); return;
    }
    S.marks[t.id] = null;
    for (const b of S.bombs) b.fuse--;
    let id = S.sandbox ? t.weapons[t.sel] : t.weapons.splice(t.sel, 1)[0], via = '';
    S.shotDmg = 0;
    if (id === 'mystery') { via = 'Mystery Box: '; id = t.pending || this.pickOne(MYSTERY_POOL); }
    if (id === 'encore') { via = 'Encore: '; id = S.lastId || 'shell'; }
    t.pending = null; S.lastId = id;
    const w = WEAPONS[id], sp = w.spec;
    t.sel = clamp(t.sel, 0, Math.max(0, t.weapons.length - 1));
    if (!sp.self) S.stats[t.id].shots++;
    S.log.push({ by: t.id, id, dmg: 0 }); S.logOpen = true; S.turnT = -1;
    if (!S.health && !S.sandbox) S.shots[t.id]--;
    S.phase = 'flight'; S.settleT = 0; S.curTrace = []; S.aiPlan = null; S.hazardDone = false;
    const off = 0;
    // Hiccup Gas: the next shot comes out inverted — angle mirrored across vertical (180 - angle),
    // power flipped within its range (105 - power). A nasty surprise the shooter can't see coming.
    if (t.hiccup) { t.hiccup = false; t.angle = clamp(180 - t.angle, AMIN, AMAX); t.power = clamp(105 - t.power, 5, 100); this.floatText(t, 'hic!', '#a6e86a'); }
    if (sp.self === 'bubble') {
      t.shield = 1; S.booms.push({ x: t.x, y: t.y - 8, r: 26, t: 0, c: '#bfe8ff', soft: true }); this.audio.pop();
    } else {
      if (sp.rise) this.raiseFirer(t); // Upheaval: climb out of cover before the beam
      if (sp.wall) { this.raiseFirer(t); for (const b of this.wallBoxes(t)) this.fillCells(b[0], b[1], b[2], b[3], BUILT, grid.notSolid); this.audio.thud(); } // Rampart: wall up, then fire a shell
      const shoot = (first: boolean) => {
        if (t.dead) return;
        const j = off + (first ? 0 : this.rand(-1, 1) * (w.jitter || 0));
        const ma = ((t.angle + j) * Math.PI) / 180, mx = t.x + Math.cos(ma) * 24, my = t.y - 12.5 - Math.sin(ma) * 24;
        S.booms.push({ x: mx, y: my, r: 12, t: 0.3, c: '#fff1c4', soft: true }); this.smokePuff(mx, my, 9, false); t.recoil = 1;
        if (w.fan) w.fan.forEach((o) => this.spawn(this.launch(t, t.angle + j + o, t.power, sp, id), first && o === w.fan![w.fan!.length >> 1]));
        else if (w.pellets) for (let i = 0; i < w.pellets; i++) this.spawn(this.launch(t, t.angle + j + (i ? this.rand(-5, 5) : 0), t.power * (i ? this.rand(0.94, 1.06) : 1), sp, id), i === 0);
        else if (sp.line) {
          // Flying Wall: a line of shells launched in formation, offset across the line of fire.
          const a = ((t.angle + j) * Math.PI) / 180, px = Math.sin(a), py = Math.cos(a);
          for (let i = 0; i < sp.line; i++) { const o2 = (i - (sp.line - 1) / 2) * 15, pr = this.launch(t, t.angle + j, t.power, sp, id); pr.x += px * o2; pr.y += py * o2; this.spawn(pr, i === (sp.line >> 1)); }
        } else this.spawn(this.launch(t, t.angle + j, t.power, sp, id), first);
        this.audio.fire();
      };
      shoot(true);
      for (let i = 1; i < (w.repeat || 1); i++) this.after(i * w.gap!, () => shoot(false));
    }
    S.banner = { text: via + w.name, t: 0.5, c: t.color };
    this.ui.onSync();
  }

  /** Raise a pillar of earth under the firer and lift it onto the high ground (Rampart, Upheaval). */
  private raiseFirer(t: Tank): void {
    const S = this.S, g = this.G.g, cols = this.G.cols, rows = this.G.rows;
    const ny = Math.max(70, t.y - 58), r0 = Math.round(ny / CELL);
    for (let c = Math.max(0, ((t.x - 22) / CELL) | 0); c <= Math.min(cols - 1, ((t.x + 22) / CELL) | 0); c++)
      for (let r = r0; r < rows - 5 && !SOLID[g[r * cols + c]]; r++) g[r * cols + c] = r < r0 + 3 ? TURF : DIRT;
    grid.touch(this.G, ((t.x - 24) / CELL) | 0, r0 - 1, ((t.x + 24) / CELL) | 0, rows - 1);
    t.y = r0 * CELL; t.vy = 0; t.falling = false; this.debris(t.x, t.y + 24, 36, S.pal.dust);
  }

  private fly(p: Projectile, spec: WeaponSpec, wind: number, g: number): void {
    const DT = 1 / 120;
    if (!spec.straight) { p.vy += g * DT; p.vx += wind * DT; }
    if (spec.chute && p.vy > 0) { if (p.vy > 75) p.vy = 75; p.vx += wind * 2 * DT; p.vx *= 1 - 0.8 * DT; }
    p.x += p.vx * DT; p.y += p.vy * DT;
    // Spin reflects the actual flight: faster as the shot speeds up (gravity), in the travel
    // direction, reversing whenever the horizontal velocity flips (a bounce).
    p.rot = (p.rot || 0) + Math.sign(p.vx || 1) * Math.hypot(p.vx, p.vy) * DT / 50;
    if (spec.walls) { const e = spec.laser ? -1 : -0.9; if (p.x < 0 && p.vx < 0) { p.x = -p.x; p.vx *= e; } else if (p.x > this.W && p.vx > 0) { p.x = 2 * this.W - p.x; p.vx *= e; } if (p.y < 0 && p.vy < 0) { p.y = -p.y; p.vy *= e; } } // bounce off side walls AND the ceiling (a laser loses nothing)
    if (spec.warp) { if (p.x < 0 || p.x > this.W) { p.x = (p.x + this.W) % this.W; if (p.trail) p.trail.length = 0; } } // Warp Missiles: wrap the screen edges
  }

  private hitAt(x: number, y: number, age: number, owner: number, safeAll?: boolean, tankR2 = 144): typeof OOB | typeof GROUND | typeof LIQ | Tank | null {
    if (x < -150 || x > this.W + 150 || y > H + 50 || y < -1500) return OOB;
    for (const k of this.S.live) {
      if (safeAll ? age < 0.35 : k.id === owner && age < 0.25) continue;
      const dx = x - k.x, dy = y - (k.y - 7);
      if (dx * dx + dy * dy < tankR2) return k;
    }
    if (x >= 0 && x < this.W && y >= 0) {
      const t = y >= H ? ROCK : this.G.g[((y / CELL) | 0) * this.G.cols + ((x / CELL) | 0)];
      if (SOLID[t]) return GROUND;
      if (t !== AIR) return LIQ;
    }
    return null;
  }

  private normalAt(x: number, y: number): [number, number] {
    let nx = 0, ny = 0;
    for (let a = 0; a < 8; a++) { const dx = Math.cos(a * 0.7854), dy = Math.sin(a * 0.7854); if (this.solidAt(x + dx * 7, y + dy * 7)) { nx -= dx; ny -= dy; } }
    const l = Math.hypot(nx, ny);
    return l < 0.01 ? [0, -1] : [nx / l, ny / l];
  }

  /** Homing: turn a guided round's velocity toward its target, preserving its speed. The target is
   *  the rival the shot was aimed at (`tgt`, chosen at launch by aimedRival); only once that tank is
   *  out, or a ghost beam has already gone through it, does the round fall back to the nearest
   *  rival. Shared by the live projectile step and the AI's shot solver, so the AI aims with the
   *  real guidance. */
  private steer(p: Projectile): void {
    const DT = 1 / 120;
    let k: Tank | null = p.tgt != null ? this.S.tanks[p.tgt] : null;
    if (!k || k.dead || (p.ghost && p.hitIds?.includes(k.id))) k = this.nearestRival(p.owner, p.x);
    // Don't chase a tank this ghost round has already pierced (or it would orbit it forever).
    if (!k || (p.ghost && p.hitIds && p.hitIds.includes(k.id))) return;
    // Two tiers (see weapons.ts `lock`). LOCK-ON beams (turbo cannon, neutron, howitzer, upheaval)
    // aim dead-centre and turn firmly for a reliable connect. ASSIST homers (homer, icicles,
    // mineshaft) aim ABOVE the target's head and steer gently, so they crest hills and drop in
    // rather than plowing the near slope; mineshaft aims highest, then drills on landing.
    const aimAbove = p.lock ? 0 : p.kind === 'drill' ? 58 : 20;
    const dx = k.x - p.x, dy = k.y - 7 - aimAbove - p.y, dist = Math.hypot(dx, dy);
    if (dist <= 6 || dist >= (p.lock ? 720 : 520)) return;
    // Steer the whole velocity vector toward the aim point, preserving speed. Lock-on uses a firm
    // but spike-free turn (the old close-range 90/dist boost made fast beams whip/orbit); assist
    // uses a light, constant nudge that a well-positioned target can still dodge.
    const sp = Math.hypot(p.vx, p.vy) || 1;
    let turn = p.lock ? Math.min(0.2, 5.6 * DT * (1 + 30 / Math.max(150, dist))) : 2.9 * DT;
    // A zero-gravity beam that misses its first pass would otherwise circle the target at the
    // radius this turn rate allows (~130px) and never connect. Once it has flown longer than any
    // direct shot takes, its turn tightens steadily, so the circle spirals in onto the target. The
    // ramp is on flight TIME, not distance: a first pass is untouched, and there is no close-range
    // spike to make a beam whip (see the note above). It only helps a beam land its FIRST hit — one
    // that has already pierced a tank flies on with ordinary guidance, so the fix doesn't turn every
    // beam into a chain through the whole field.
    if (p.lock && p.straight && !p.hitIds?.length) turn = Math.min(0.5, turn * (1 + Math.max(0, (p.flown || 0) - BEAM_DIRECT) * 6));
    const nvx = p.vx + (dx / dist * sp - p.vx) * turn, nvy = p.vy + (dy / dist * sp - p.vy) * turn, ns = Math.hypot(nvx, nvy) || 1;
    p.vx = (nvx / ns) * sp; p.vy = (nvy / ns) * sp;
  }

  /** Leave a surface after a skip / bounce / hop (the counters are already decremented): a frog-style
   *  hopper springs toward the nearest rival, anything else reflects off the surface normal `n`.
   *  Shared by impact() and the AI's shot solver. */
  private rebound(p: Projectile, n: number[], dot: number): void {
    if (p.hops != null && !p.skip && !p.bounce) {
      const k = this.nearestRival(p.owner, p.x), dx = k ? k.x - p.x : 0;
      p.vx = clamp(dx * 0.6, -80, 80); p.vy = -0.83 * this.S.g;
    } else if (p.laser) {
      // A laser is a true mirror bounce: angle out = angle in, nothing lost, no hop.
      if (dot < 0) { p.vx -= 2 * dot * n[0]; p.vy -= 2 * dot * n[1]; }
    } else {
      const e = p.skip != null ? 0.74 : 0.62;
      if (dot < 0) { p.vx -= 2 * dot * n[0]; p.vy -= 2 * dot * n[1]; }
      p.vx *= e; p.vy *= e; if (p.vy > -130) p.vy = -130;
    }
    p.x += n[0] * 5; p.y += n[1] * 5; p.age = 1;
  }

  /** A roller touches down: it keeps part of its horizontal speed and starts following the ground. */
  private startRoll(p: Projectile): void { p.rolling = true; p.rollT = 0; p.rv = clamp(p.vx * 0.6, -280, 280); p.y = this.floorBelow(p.x, p.y - 8) - 3; }

  private stepProj(p: Projectile): void {
    const DT = 1 / 120, S = this.S;
    p.age += DT;
    if (p.rolling) return this.rollStep(p);
    if (p.moling) return this.moleStep(p);
    if (p.seek) return this.seekStep(p);
    if (p.wormT != null) return this.wormStep(p);
    if (p.kind === 'spinlaser') return this.spinStep(p);
    // Backstop against a shot that never comes down, which would hold the match in its flight
    // phase forever. A zero-gravity lock-on beam (Turbo Cannon, Neutron Beam) that fails to connect
    // can settle into an orbit around its target at the radius its turn rate allows — it burns out
    // after BEAM_LIFE. Anything else still airborne after SHOT_LIFE fizzles too. (`age` can't be
    // the clock here: a bounce resets it.)
    p.flown = (p.flown || 0) + DT;
    if (p.flown > (p.straight && (p.homing || p.laser) ? BEAM_LIFE : SHOT_LIFE)) { p.dead = true; S.booms.push({ x: p.x, y: p.y, r: 16, t: 0, c: this.colorOf(p.owner), soft: true }); this.audio.pop(); return; }
    const pvy = p.vy;
    if (p.homing) this.steer(p);
    if (p.laser && p.bx == null) { p.bx = p.x; p.by = p.y; }
    this.fly(p, p, S.wind, S.g);
    // A Bombardment missile cruises in from its corner, then tips over and dives straight down the
    // moment it is above its target, so it lands on that spot however deep the crater there now is.
    if (p.diveX != null && (p.vx >= 0 ? p.x >= p.diveX : p.x <= p.diveX)) { p.x = p.diveX; p.vy = Math.max(420, Math.hypot(p.vx, p.vy)); p.vx = 0; p.diveX = undefined; }
    // A laser draws its whole zig-zag: each stretch since the last vertex, in a bolt that lingers.
    if (p.laser) { if (S.tickN % 3 === 0) this.laserLeg(p); }
    // Energy/beam weapons trace a bright bolt along their path so they read as a beam, not a shell.
    else if (p.beam && S.tickN % 2 === 0) S.bolts.push({ pts: [p.x - p.vx / 40, p.y - p.vy / 40, p.x, p.y], t: 0, c: p.ghost ? '#cfeaff' : '#ffe39a', straight: true });
    if (p.primary && S.tickN % 4 === 0) S.curTrace.push(p.x, p.y);
    if (p.split && pvy < 0 && p.vy >= 0) {
      p.dead = true; S.booms.push({ x: p.x, y: p.y, r: 20, t: 0, c: this.colorOf(p.owner), soft: true });
      for (const o of [-95, -57, -19, 19, 57, 95]) this.spawn({ x: p.x, y: p.y, vx: p.vx + o, vy: p.vy, owner: p.owner, age: p.age, r: p.r, dmg: p.dmg }, o === 19);
      this.audio.pop(); return;
    }
    if (p.burst && p.vy > 0 && p.age > 0.3 && p.x >= 0 && p.x < this.W && this.floorBelow(p.x, Math.max(0, p.y)) - p.y < 70) {
      p.dead = true; S.booms.push({ x: p.x, y: p.y, r: 22, t: 0, c: this.colorOf(p.owner), soft: true });
      for (let i = -4; i <= 4; i++) this.spawn({ x: p.x, y: p.y, vx: p.vx * 0.35 + i * 38, vy: Math.max(130, p.vy * 0.5), owner: p.owner, age: 1, r: p.r, dmg: p.dmg });
      this.audio.pop(); return;
    }
    // Gravity Grenade bursts in the air, just above the surface, so it flings tanks and earth skyward
    // rather than digging in first.
    if (p.wl === 'gravity' && p.vy > 0 && p.age > 0.3 && p.x >= 0 && p.x < this.W && this.floorBelow(p.x, Math.max(0, p.y)) - p.y < 56) {
      p.dead = true; this.impact(p, GROUND); return;
    }
    // Phantom (ghost) gets a bigger, taller tank hitbox (20px vs 12px) so it connects more readily.
    let hit = this.hitAt(p.x, p.y, p.age, p.owner, p.safeAll, p.ghost ? 400 : 144);
    if (hit === OOB) { p.dead = true; return; }
    // A guided shot never strikes its own firer — if its arc loops back, it passes through you.
    if (p.homing && hit && hit !== GROUND && hit !== LIQ && (hit as Tank).id === p.owner) hit = null;
    if (p.ghost && (hit === GROUND || hit === LIQ)) hit = null;
    // Phantom: a tank it has already pierced on this flight is passed through, not re-hit.
    if (p.ghost && hit && hit !== GROUND && hit !== LIQ && p.hitIds?.includes((hit as Tank).id)) hit = null;
    if (hit === GROUND && (p.bore || 0) > 0) { this.carve(p.x, p.y, p.boreR || 5, 0.2); p.bore = (p.bore || 0) - Math.hypot(p.vx, p.vy) * DT; return; }
    if ((p.pierceT || 0) > 0) {
      p.pierceT = (p.pierceT || 0) - DT; this.carve(p.x, p.y, 7, 0.15);
      if (hit && hit !== GROUND && hit !== LIQ) this.impact(p, hit);
      else if ((p.pierceT || 0) <= 0) { p.dead = true; this.explode(p.x, p.y, p.r, p.dmg, p.owner); }
      return;
    }
    if (hit) this.impact(p, hit);
  }

  /** Draw a laser's path from its last vertex to where it is now (cosmetic; live shots only). */
  private laserLeg(p: Projectile): void {
    if (p.bx == null || p.by == null) return;
    this.S.bolts.push({ pts: [p.bx, p.by, p.x, p.y], t: 0, c: '#ff5f8f', straight: true, slow: true });
    p.bx = p.x; p.by = p.y;
  }

  /** One tick of a roller's ground travel. Returns where it goes off (with the tank it ran into, if
   *  any; `dud` = it rolled off the map and just vanishes), or null while it is still rolling.
   *  Shared by the live step and the AI's shot solver. */
  private rollMove(p: Projectile): { x: number; y: number; tank: Tank | null; dud?: boolean } | null {
    const DT = 1 / 120, S = this.S, W = this.W;
    p.rollT = (p.rollT || 0) + DT;
    const f0 = this.floorBelow(clamp(p.x - 3, 0, W - 1), p.y - 8), f1 = this.floorBelow(clamp(p.x + 3, 0, W - 1), p.y - 8), slope = clamp((f1 - f0) / 6, -2.5, 2.5);
    p.rv = (p.rv || 0) + slope * 520 * DT; p.rv *= 1 - (S.env.weather === 'snow' ? 2.4 : 0.6) * DT;
    const nx = p.x + p.rv * DT, dir = Math.sign(p.rv) || 1;
    if (nx < 2 || nx > W - 3) return { x: p.x, y: p.y, tank: null, dud: true };
    if (this.solidAt(nx + dir * 4, p.y - 7)) p.rv *= -0.4; else { p.rollDist = (p.rollDist || 0) + Math.abs(nx - p.x); p.x = nx; }
    p.rot = (p.rot || 0) + (p.rv || 0) * DT / 14; // roll without slipping: spin tracks ground speed, reverses on a bounce
    const f = this.floorBelow(p.x, p.y - 8);
    if (this.liquidAt(p.x, f + 1)) return { x: p.x, y: f, tank: null };
    p.y = f - 3 < p.y ? f - 3 : Math.min(f - 3, p.y + 340 * DT);
    for (const k of S.live) if (Math.abs(p.x - k.x) < 13 && Math.abs(p.y - (k.y - 7)) < 14) return { x: k.x, y: k.y - 7, tank: k };
    if ((p.rollT || 0) > (p.life || 4) || ((p.rollT || 0) > 0.6 && Math.abs(p.rv || 0) < 6 && p.y >= f - 4)) return { x: p.x, y: p.y, tank: null };
    return null;
  }

  private rollStep(p: Projectile): void {
    const end = this.rollMove(p);
    if (!end) return;
    p.dead = true;
    if (end.dud) return;
    // Bumper Bowling (rollpow): the farther it has rolled — building momentum down hills — the harder
    // it hits, from 0.45× at a dud roll up to 2.4× after a long descent.
    const dmg = p.rollpow ? Math.round(p.dmg * clamp(0.45 + (p.rollDist || 0) / 240, 0.45, 2.4)) : p.dmg;
    this.explode(end.x, end.y, p.r, dmg, p.owner);
  }

  private moleStep(p: Projectile): void {
    const DT = 1 / 120, S = this.S, W = this.W;
    const saw = p.kind === 'saw';
    if (saw) p.rot = (p.rot || 0) + (p.dir || 1) * DT * 22; // the blade whirs in its travel direction
    p.moleT = (p.moleT || 0) + DT; p.x += (p.dir || 1) * (saw ? 200 : 230) * DT;
    if (p.x < 3 || p.x > W - 4) { p.dead = true; return; }
    if (saw) {
      if (this.solidAt(p.x + (p.dir || 1) * 6, p.y - 6)) this.carve(p.x + (p.dir || 1) * 6, p.y - 4, 12, 0.3);
      else { const f = this.floorBelow(clamp(p.x + (p.dir || 1) * 14, 0, W - 1), p.y - 14); p.y = f - 4 < p.y ? f - 4 : Math.min(f - 4, p.y + 300 * DT); }
      if (S.tickN % 2 === 0) this.carve(p.x - (p.dir || 1) * 2, p.y + 8, 11, 0.35);
    } else {
      if (p.y < (p.deep || 0)) p.y = Math.min(p.deep || 0, p.y + 130 * DT);
      this.carve(p.x, p.y, 8, 0.12);
    }
    if (this.liquidAt(p.x + (p.dir || 1) * 4, p.y)) { p.dead = true; this.explode(p.x, p.y, saw ? 20 : p.r, saw ? 10 : p.dmg, p.owner); return; }
    if (S.tickN % 4 === 0 && S.parts.length < 420) S.parts.push({ x: p.x, y: saw ? p.y : this.surfaceY(p.x), vx: this.rand(-30, 30) - (p.dir || 1) * 40, vy: -this.rand(40, 120), t: 0, life: 0.4, c: saw ? '#ffe9a8' : S.pal.dust, s: 2.5, spark: saw });
    for (const k of S.live) {
      if (k.id === p.owner && (p.moleT || 0) < 0.3) continue;
      if (Math.abs(p.x - k.x) < (saw ? 13 : 8) && Math.abs(p.y - (k.y - 6)) < (saw ? 20 : 46)) {
        // Flywheel (grind): chew through the tank and keep going, hitting each rival once.
        if (saw && p.grind) { if (!p.hitIds) p.hitIds = []; if (!p.hitIds.includes(k.id)) { p.hitIds.push(k.id); this.hurt(k, p.dmg, p.owner); this.carve(k.x, k.y - 6, 14, 0.3); S.booms.push({ x: k.x, y: k.y - 7, r: 20, t: 0, c: this.colorOf(p.owner), soft: true }); this.audio.boom(40); } continue; }
        p.dead = true; this.explode(saw ? k.x : p.x, saw ? k.y - 6 : Math.min(p.y, k.y + 14), p.r, p.dmg, p.owner); return;
      }
    }
    if ((p.moleT || 0) > (saw ? 1.6 : 1.3)) { p.dead = true; this.explode(p.x, p.y, saw ? 20 : p.r, saw ? 10 : p.dmg, p.owner); }
  }

  private seekStep(p: Projectile): void {
    const DT = 1 / 120, S = this.S;
    p.life = (p.life || 0) - DT;
    let tg: Tank | null = null, bd = 1e9;
    for (const k of S.live) if (!this.sameTeam(k.id, p.owner)) { const d = Math.hypot(k.x - p.x, k.y - 7 - p.y); if (d < bd) { bd = d; tg = k; } }
    if (tg) { let da = Math.atan2(tg.y - 7 - p.y, tg.x - p.x) - (p.ang || 0); while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; p.ang = (p.ang || 0) + clamp(da, -3.4 * DT, 3.4 * DT); }
    const a = (p.ang || 0) + Math.sin(p.age * 13 + (p.ph || 0)) * 0.6;
    p.x += Math.cos(a) * (p.sp || 0) * DT; p.y += Math.sin(a) * (p.sp || 0) * DT;
    const hit = this.hitAt(p.x, p.y, p.age, p.owner, true);
    if (hit === OOB || (p.life || 0) <= 0) { p.dead = true; return; }
    if (!hit) return;
    p.dead = true;
    if (hit !== GROUND && hit !== LIQ) this.explode((hit as Tank).x, (hit as Tank).y - 7, p.r, p.dmg, p.owner, true);
  }

  private impact(p: Projectile, hit: typeof GROUND | typeof LIQ | Tank): void {
    const S = this.S, W = this.W;
    const tank = hit !== GROUND && hit !== LIQ ? (hit as Tank) : null, wet = hit === LIQ;
    const x = tank ? tank.x : p.x, y = tank ? tank.y - 7 : p.y, o = p.owner;
    if (p.tracer) {
      p.dead = true; (S.marks[o] || (S.marks[o] = [])).push({ x, y: tank ? tank.y : y, lab: p.lab! });
      this.debris(x, y, 6, this.colorOf(o)); if (p.lab === 0) this.audio.pop();
      if (tank && !this.sameTeam(tank.id, o)) S.floats.push({ x: tank.x, y: tank.y - 40 - (S.floats.length % 3) * 18, t: 0, text: this.offsetLabel(p.lab!) + ' on target', c: this.colorOf(o) });
      return;
    }
    if (!tank) {
      if ((p.skip || 0) > 0 || ((p.bounce || 0) > 0 && !wet) || ((p.hops || 0) > 0 && !wet)) {
        // A laser covers 7px a tick, so back it out to the surface it struck before reading the
        // surface normal there: the reflection is only as true as that normal.
        if (p.laser && !wet) { const sp = Math.hypot(p.vx, p.vy) || 1; for (let i = 0; i < 10 && this.solidAt(p.x, p.y); i++) { p.x -= p.vx / sp; p.y -= p.vy / sp; } this.laserLeg(p); this.audio.zap(); }
        const n = wet ? [0, -1] : this.normalAt(p.x, p.y), dot = p.vx * n[0] + p.vy * n[1];
        if ((p.bounce || 0) > 0) { this.explode(x, y, p.r, p.dmg, o); p.bounce = (p.bounce || 0) - 1; p.r += p.grow || 0; p.dmg += 2; }
        else if ((p.hops || 0) > 0) { this.explode(x, y, 18, 6, o); p.hops = (p.hops || 0) - 1; }
        else { p.skip = (p.skip || 0) - 1; if (wet) this.debris(x, y, 12, WATERC); else this.carve(x, y, 16, 0.5); this.audio.pop(); }
        if (p.battery) { this.bolt(x, y - 70, x, y, '#bfe8ff'); this.explode(x, y, 18, 7, o, true); this.conduct(x, y, 5, o); this.audio.zap(); } // Battery: lightning at each hop
        if (p.zap) { const zk = this.nearestRival(o, x); if (zk) { this.bolt(x, y, zk.x, zk.y - 7, '#bfe8ff'); this.hurt(zk, 6, o); } this.conduct(x, y, 4, o, zk); this.audio.zap(); } // Zap Stix / Sparkatron / Rebound
        this.rebound(p, n, dot); if (p.laser) { p.bx = p.x; p.by = p.y; } return;
      }
      if (!wet) {
        if (p.roll) { this.startRoll(p); return; }
        if (p.pierce && !p.pierced) { p.pierced = true; p.pierceT = 0.2; p.vx *= 0.6; p.vy *= 0.6; return; }
        if (p.kind === 'mole' || p.kind === 'saw') { p.moling = true; p.moleT = 0; p.dir = Math.sign(p.vx) || 1; p.deep = p.y + 26; if (p.kind === 'saw') p.y -= 4; return; }
        if (p.kind === 'worm') { p.wormT = 0; p.dir = Math.sign(p.vx) || 1; p.deep = p.y + 24; return; }
      }
    }
    if (p.ghost && tank) {
      // Phantom: wound this tank, then keep flying straight through to the next rival on the line.
      (p.hitIds || (p.hitIds = [])).push(tank.id);
      this.explode(x, y, p.r, p.dmg, o, true);
      this.audio.boom(55);
      return;
    }
    p.dead = true;
    if (p.laser) this.laserLeg(p);
    // Coin Toss: it flips on impact — landing golden triples the hit, otherwise an honest shot.
    if (p.coin && this.rnd() < 0.5) { p.dmg *= 3; S.floats.push({ x, y: y - 24, t: 0, text: 'Jackpot!', c: '#ffc56b' }); }
    const boom = () => this.explode(x, y, p.r, p.dmg, o, p.ghost);
    const lightning = (bx: number, r: number, d: number) => { const by = this.surfaceY(bx); this.bolt(bx + this.rand(-60, 60), -10, bx, by, '#ffffff'); S.flash = Math.max(S.flash, 0.6); this.explode(bx, by, r, d, o); this.conduct(bx, by, Math.round(d * 0.6), o); this.audio.thunder(); };
    switch (p.kind) {
      case 'drill':
        if (wet) { boom(); break; }
        // A real blast where it lands (without it the weapon barely scratched a tank standing on the
        // surface), then the shaft, then the cave.
        this.explode(x, y, Math.round(p.r * 0.75), p.dmg, o);
        for (let i = 0; i < 14; i++) this.after(i * 0.07, () => this.explode(x, y + i * 15, 11, 5, o));
        this.after(14 * 0.07 + 0.12, () => this.explode(x, Math.min(H - 30, y + 14 * 15), p.r, p.dmg, o));
        break;
      case 'dirt':
        this.blob(x, Math.max(40, y - 74), 50, 46, LOOSE, (t) => t === AIR); this.debris(x, y - 60, 40, S.pal.dust); this.audio.thud();
        break;
      case 'strike':
        boom();
        for (let i = -3; i <= 3; i++) this.after(0.3 + (i + 3) * 0.11, () => this.spawn({ x: clamp(x + i * 38 + this.rand(-8, 8), 4, W - 4), y: -20, vx: 0, vy: 300, owner: o, age: 1, r: 34, dmg: 15 }));
        break;
      case 'fountain':
        boom();
        for (let i = 0; i < 8; i++) this.spawn({ x, y: y - 8, vx: this.rand(-150, 150), vy: -this.rand(260, 420), owner: o, age: 0, safeAll: true, r: 28, dmg: 11 });
        break;
      case 'cracker': {
        const dir = Math.sign(p.vx) || 1;
        for (let i = 0; i < 7; i++) this.after(i * 0.1, () => { const ex = clamp(x + dir * i * 34, 0, W - 1); this.explode(ex, i === 0 ? y : this.floorBelow(ex, Math.max(0, y - 60)), p.r, p.dmg, o); });
        break;
      }
      case 'sauce': {
        boom();
        // Lava thrown scales with the shell's size (Hot Sauce, r30, is the full splash; Magma Mortar's
        // three small shells throw less each).
        const n = Math.round((S.precip === 'rain' ? 110 : 200) * clamp((p.r / 30) ** 2, 0.3, 1));
        for (let i = 0; i < n; i++) S.bits.push({ x: x + this.rand(-8, 8), y: y - 6 - this.rand(0, 10), vx: this.rand(-130, 130), vy: -this.rand(60, 260), t: LAVA });
        this.audio.sizzle();
        break;
      }
      case 'sink':
        this.blob(x, y + 14, 92, 62, AIR, () => true); this.explode(x, y, p.r, p.dmg, o, true); this.audio.thud();
        break;
      case 'thump':
        this.explode(x, y, p.r, p.dmg, o, true);
        for (const k of S.live) { const d = Math.abs(k.x - x); if (d < 180 && !this.isBuried(k)) { k.moveDir = k.x >= x ? 1 : -1; k.moveLeft = Math.max(k.moveLeft, 14 + 46 * (1 - d / 180)); S.traces[k.id] = null; } }
        for (const k of S.tanks) k.rangeN = 0;
        break;
      case 'level': {
        const g = this.G.g, cols = this.G.cols, rows = this.G.rows, c0 = Math.max(0, ((x - 150) / CELL) | 0), c1 = Math.min(cols - 1, ((x + 150) / CELL) | 0), tops: number[] = [];
        let s = 0;
        for (let c = c0; c <= c1; c++) { let r = 0; while (r < rows && !SOLID[g[r * cols + c]]) r++; tops.push(r); s += r; }
        const avg = s / tops.length;
        for (let c = c0; c <= c1; c++) {
          const top = tops[c - c0], k = 0.9 * (0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, Math.abs(c * CELL - x) / 150))), tgt = Math.round(top + (avg - top) * k);
          if (top < tgt) { for (let r = top; r < tgt; r++) if (g[r * cols + c] !== ROCK) g[r * cols + c] = AIR; }
          else for (let r = tgt; r < top && r < rows - 5; r++) g[r * cols + c] = DIRT;
        }
        grid.touch(this.G, c0 - 1, 0, c1 + 1, rows - 1);
        this.explode(x, y, p.r, p.dmg, o, true); this.audio.thud();
        break;
      }
      case 'berm': {
        // Leveler (repurposed): heave up a wide three-hump berm of fresh earth as instant cover.
        const g = this.G.g, cols = this.G.cols, rows = this.G.rows, half = 54;
        for (const cx of [x - 82, x, x + 82]) {
          const c0 = Math.max(0, ((cx - half) / CELL) | 0), c1 = Math.min(cols - 1, ((cx + half) / CELL) | 0);
          for (let c = c0; c <= c1; c++) {
            const u = (c * CELL - cx) / half, h = Math.round(62 * (1 - u * u));
            if (h <= 4) continue;
            const top = this.surfaceY(clamp(c * CELL, 0, W - 1)), r0 = Math.max(2, (Math.max(60, top - h) / CELL) | 0), r1 = Math.min(rows - 6, (top / CELL) | 0);
            for (let r = r0; r <= r1; r++) if (!SOLID[g[r * cols + c]]) g[r * cols + c] = r < r0 + 3 ? TURF : DIRT;
          }
        }
        grid.touch(this.G, ((x - 150) / CELL) | 0, 0, ((x + 150) / CELL) | 0, rows - 1);
        this.explode(x, y, p.r, p.dmg, o, true); this.audio.thud();
        break;
      }
      case 'concuss': {
        // Haymaker: a heavy blast that knocks every nearby rival clean off its footing (→ fall damage).
        this.explode(x, y, p.r, p.dmg, o);
        for (const k of S.live) {
          if (k.id === o || this.sameTeam(k.id, o) || this.isBuried(k)) continue;
          const d = Math.hypot(k.x - x, k.y - 7 - y);
          if (d >= p.r + 54) continue;
          const f = 1 - d / (p.r + 54), dir = k.x >= x ? 1 : -1;
          this.launchTank(k, -(150 + 170 * f), dir * (160 + 190 * f), o);
        }
        break;
      }
      case 'uppercut': {
        // Uppercut: a solid blast that punches the nearest rival nearly straight up — the fall hurts.
        this.explode(x, y, p.r, p.dmg, o);
        const kk = tank && !this.sameTeam(tank.id, o) ? tank : this.nearestRival(o, x);
        if (kk && !this.sameTeam(kk.id, o) && !this.isBuried(kk) && Math.hypot(kk.x - x, kk.y - 7 - y) < p.r + 40) this.launchTank(kk, -this.rand(560, 680), this.rand(-45, 45), o);
        break;
      }
      case 'arc': {
        boom();
        const done = new Set([o]); if (tank) done.add(tank.id);
        let fx = x, fy = y;
        for (let j = 0; j < 2; j++) {
          // the spark jumps 380px, or half as far again when either end of the jump is in water
          let best: Tank | null = null, bd = 1e9; const wetHere = this.wetAt(fx, fy);
          for (const k of S.live) { if (done.has(k.id)) continue; const d = Math.hypot(k.x - fx, k.y - 7 - fy); if (d < bd && d > 20 && d < (wetHere || this.wetAt(k.x, k.y - 2) ? 380 * WET_REACH : 380)) { bd = d; best = k; } }
          if (!best) break;
          done.add(best.id);
          const ax = fx, ay = fy, amt = j ? 10 : 14; fx = best.x; fy = best.y - 7;
          const bb = best;
          this.after(0.16 + j * 0.2, () => { if (bb.dead) return; this.bolt(ax, ay, bb.x, bb.y - 7, '#bfe8ff'); this.hurt(bb, amt, o); this.audio.zap(); });
        }
        break;
      }
      case 'steal':
        if (tank && !this.sameTeam(tank.id, o)) {
          const me = S.tanks[o];
          if (S.health) { if (!me.dead) { me.hp = Math.min(S.cfg.health, me.hp + 15); this.floatText(me, '+15', me.color); } this.hurt(tank, 15, o); }
          else { S.scores[tank.id] -= 15; S.scores[o] += 15; S.floats.push({ x: tank.x, y: tank.y - 52, t: 0, text: '15 swiped', c: this.colorOf(o) }); this.ui.onScores(); }
        }
        boom();
        break;
      case 'hop': {
        const me = S.tanks[o]; if (me.dead) break;
        S.booms.push({ x: me.x, y: me.y - 7, r: 26, t: 0, c: me.color, soft: true });
        if (tank && tank !== me) { [me.x, tank.x] = [tank.x, me.x]; [me.y, tank.y] = [tank.y, me.y]; S.traces[tank.id] = null; }
        else if (!tank) {
          let nx = clamp(x, 20, W - 20);
          for (const k of S.live) if (k !== me && Math.abs(nx - k.x) < 30) nx = clamp(k.x + (nx >= k.x ? 32 : -32), 20, W - 20);
          this.carve(nx, y - 8, 15, 0);
          me.x = nx; me.y = y - 6; me.vy = 0;
        }
        S.booms.push({ x: me.x, y: me.y - 7, r: 26, t: 0, c: me.color, soft: true });
        for (const k of S.tanks) k.rangeN = 0;
        S.traces[o] = null; this.audio.pop();
        break;
      }
      case 'hole':
        S.holes.push({ x, y: y - 6, t: 0, owner: o, r: p.r, dmg: p.dmg }); this.audio.zap();
        break;
      case 'swarm':
        boom();
        for (let i = 0; i < 8; i++) this.spawn({ x, y: y - 10, vx: 0, vy: 0, seek: true, ang: -Math.PI / 2 + this.rand(-1.2, 1.2), sp: this.rand(135, 170), life: this.rand(2.4, 3.1), ph: this.rand(0, 6.28), owner: o, age: 0, r: 14, dmg: 5 });
        break;
      case 'hiccup':
        boom(); S.booms.push({ x, y, r: 70, t: 0, c: '#a6e86a', soft: true });
        for (const k of S.live) if (Math.hypot(k.x - x, k.y - 7 - y) < 72) { k.hiccup = true; this.floatText(k, 'hic!', '#a6e86a'); }
        break;
      case 'geyser':
        boom();
        for (const k of S.live) if (Math.abs(k.x - x) < 44 && Math.abs(k.y - 7 - y) < 54 && !this.isBuried(k)) {
          k.y -= 3; k.vy = -this.rand(320, 390); k.moveDir = Math.abs(k.x - x) < 2 ? (this.rnd() < 0.5 ? -1 : 1) : Math.sign(k.x - x); k.moveLeft = this.rand(60, 110); S.traces[k.id] = null;
        }
        for (const k of S.tanks) k.rangeN = 0;
        for (let j = 0; j < 5; j++) this.after(j * 0.09, () => { for (let i = 0; i < 46; i++) S.bits.push({ x: x + this.rand(-8, 8), y: y - 4 - this.rand(0, 8), vx: this.rand(-70, 70), vy: -this.rand(220, 520), t: WATER }); });
        this.audio.splash();
        break;
      case 'thunder':
        boom();
        for (let i = 0; i < 4; i++) this.after(0.3 + i * 0.3, () => lightning(clamp(x + this.rand(-125, 125), 6, W - 6), 34, 15));
        break;
      case 'prism': {
        const ex = x, ey = Math.max(30, y - 90);
        S.booms.push({ x: ex, y: ey, r: 18, t: 0, c: this.colorOf(o), soft: true }); this.audio.zap();
        for (let i = 0; i < 9; i++) this.after(0.25 + i * 0.06, () => {
          const a = ((200 + (i * 140) / 8) * Math.PI) / 180, cx = Math.cos(a), cy = -Math.sin(a);
          let rx = ex, ry = ey, ht: ReturnType<Engine['hitAt']> = null;
          for (let d = 0; d < 480 && !ht; d += 4) { rx += cx * 4; ry += cy * 4; ht = this.hitAt(rx, ry, 1, -1, false); }
          this.bolt(ex, ey, rx, ry, this.colorOf(o), true);
          if (ht && ht !== OOB) { const tk = ht !== GROUND && ht !== LIQ ? (ht as Tank) : null; this.explode(tk ? tk.x : rx + cx * 6, tk ? tk.y - 7 : ry + cy * 6, p.r, p.dmg, o); }
        });
        break;
      }
      case 'sticky':
        S.bombs.push({ x, y, tank: tank ? tank.id : -1, fuse: 1, owner: o, r: p.r, dmg: p.dmg }); this.audio.pop();
        break;
      // ---- second-fifty kinds ----
      case 'shove': {
        if (p.sh === 'bump') {
          for (const k of S.live) { const dd = Math.hypot(k.x - x, k.y - 7 - y); if (dd < p.r + 44 && !this.isBuried(k)) { k.moveDir = k.x >= x ? 1 : -1; k.moveLeft = Math.max(k.moveLeft, 28 + 42 * (1 - dd / (p.r + 44))); k.vy = Math.min(k.vy, -80); S.traces[k.id] = null; } }
          boom(); for (const k of S.tanks) k.rangeN = 0; break;
        }
        const me = S.tanks[o];
        let kk = tank && !this.sameTeam(tank.id, o) ? tank : this.nearestRival(o, x);
        // Danger Rope only catches a rival its blast actually reaches. (It used to lasso the nearest
        // rival from anywhere on the map, however wide the miss.)
        if (p.sh === 'rope' && kk && Math.hypot(kk.x - x, kk.y - 7 - y) > p.r + SNARE_REACH) kk = null;
        if (p.sh === 'sinker') {
          if (kk && !this.sameTeam(kk.id, o)) { this.hurt(kk, p.dmg, o); this.fillCells(kk.x - 11, kk.y - 34, kk.x + 11, kk.y - 2, DIRT, (c) => c === AIR || c === LOOSE); grid.touch(this.G, ((kk.x - 12) / CELL) | 0, ((kk.y - 36) / CELL) | 0, ((kk.x + 12) / CELL) | 0, ((kk.y) / CELL) | 0); this.floatText(kk, 'sunk!', '#d8c08a'); }
          S.booms.push({ x, y, r: p.r, t: 0, c: this.colorOf(o) }); this.audio.thud(); for (const k of S.tanks) k.rangeN = 0; break;
        }
        if (kk && !this.isBuried(kk)) {
          if (p.sh === 'fling') { this.launchTank(kk, -this.rand(210, 280), (kk.x >= x ? 1 : -1) * this.rand(270, 350), o); } // slingshot off across the terrain
          else if (p.sh === 'vacuum') {
            // Sucks rivals in toward where it landed: its target from any distance, and every other
            // rival within 240px. Nobody is dragged past the spot.
            for (const v of S.live) {
              if (v !== kk && (v.id === o || this.sameTeam(v.id, o) || Math.abs(v.x - x) > 240 || this.isBuried(v))) continue;
              v.moveDir = Math.sign(x - v.x) || 1; v.moveLeft = Math.min(this.rand(90, 150), Math.abs(x - v.x)); v.vy = -this.rand(320, 400);
              if (v !== kk) this.floatText(v, 'pulled in!', this.colorOf(o));
            }
          }
          else if (p.sh === 'push') { kk.moveDir = kk.x >= me.x ? 1 : -1; kk.moveLeft = this.rand(70, 120); }
          else if (p.sh === 'rope') { kk.moveDir = Math.sign(me.x - kk.x) || 1; kk.moveLeft = clamp(Math.abs(me.x - kk.x) - 30, 20, 220); kk.vy = -70; kk.tetherFrom = o; }
          else if (p.sh === 'flip') { this.launchTank(kk, -this.rand(470, 560), (kk.x >= x ? 1 : -1) * this.rand(70, 130), o); } // send it tumbling end-over-end through the air
          else if (p.sh === 'wreck') { const dir = kk.x >= x ? 1 : -1, kb = kk; kk.jammed = 1; kk.moveDir = dir; kk.moveLeft = 70; this.after(0.55, () => { if (!kb.dead && !this.isBuried(kb)) { kb.moveDir = -dir; kb.moveLeft = 70; S.traces[kb.id] = null; } }); }
          else if (p.sh === 'knock') { this.carve(kk.x, kk.y + 12, 18, 0.3); kk.vy = Math.max(kk.vy, 120); }
          const lab: Record<string, string> = { fling: 'flung!', vacuum: 'pulled in!', push: 'shoved', rope: 'roped!', wreck: 'wrecked!', knock: 'slammed!', flip: 'flipped!' };
          if (lab[p.sh || '']) { this.floatText(kk, lab[p.sh || ''], this.colorOf(o)); S.booms.push({ x: kk.x, y: kk.y - 8, r: 22, t: 0, c: this.colorOf(o), soft: true }); }
          S.traces[kk.id] = null;
        }
        boom(); for (const k of S.tanks) k.rangeN = 0;
        break;
      }
      case 'quake': {
        // A LOCAL heave, not a whole-map shake: only tanks within the radius are affected, and they
        // are thrown STRAIGHT UP (harder the nearer they are) to come down for fall damage.
        const QR = 230;
        this.explode(x, y, Math.min(34, p.r), p.dmg, o, true);
        for (const k of S.live) { if (k.id === o || this.isBuried(k)) continue; const f = 1 - Math.abs(k.x - x) / QR; if (f <= 0) continue; this.launchTank(k, -(300 + 300 * f), this.rand(-26, 26) * f, o); }
        for (const k of S.tanks) k.rangeN = 0;
        // a wave of dust rolling out only within the shaken radius
        for (let i = 0; i < 90 && S.parts.length < 470; i++) { const sx = clamp(x + this.rand(-QR, QR), 0, W - 1); S.parts.push(this.allocPart(sx, this.surfaceY(sx) - 3, this.rand(-30, 30), -this.rand(60, 170), this.rand(0.4, 0.95), S.pal.dust, this.rand(1.8, 3.4), false)); }
        S.booms.push({ x, y: this.surfaceY(clamp(x, 0, W - 1)), r: QR * 0.7, t: 0, c: this.colorOf(o), soft: true });
        S.shake = Math.min(18, S.shake + 11); S.flash = Math.max(S.flash, 0.3); this.audio.boom(80);
        break;
      }
      case 'build': {
        const tc = (x0: number, y0: number, x1: number, y1: number) => grid.touch(this.G, (x0 / CELL) | 0, (y0 / CELL) | 0, (x1 / CELL) | 0, (y1 / CELL) | 0);
        if (p.bd === 'sandstone') { this.blob(x, y, 34, 24, STONE, (c) => c === AIR || c === LOOSE); tc(x - 36, y - 26, x + 36, y + 26); boom(); }
        else if (p.bd === 'towers') { for (const dd of [-40, 40]) { this.fillCells(x + dd - 9, y - 52, x + dd + 9, y + 4, BUILT, grid.notSolid); tc(x + dd - 11, y - 54, x + dd + 11, y + 6); this.spawn({ x: x + dd, y: y - 54, vx: this.rand(-20, 20), vy: -this.rand(180, 240), owner: o, age: 0, safeAll: true, r: 24, dmg: p.dmg }); } boom(); }
        break;
      }
      case 'carve': {
        const g = this.G.g, cols = this.G.cols, rows = this.G.rows;
        if (p.cv === 'strip') {
          // A wide sheet of sand peels the top off the ground and scours every tank standing on it.
          const c0 = Math.max(0, ((x - 150) / CELL) | 0), c1 = Math.min(cols - 1, ((x + 150) / CELL) | 0);
          for (let c = c0; c <= c1; c++) { let r = 0; while (r < rows && !SOLID[g[r * cols + c]]) r++; for (let k = r; k < r + 14 && k < rows; k++) if (g[k * cols + c] !== ROCK) g[k * cols + c] = AIR; }
          grid.touch(this.G, c0 - 1, 0, c1 + 1, rows - 1);
          for (const k of S.live) if (Math.abs(k.x - x) < 150 && !this.sameTeam(k.id, o)) this.hurt(k, p.dmg, o);
          for (let i = 0; i < 100 && S.parts.length < 470; i++) { const sx = clamp(x + this.rand(-150, 150), 0, W - 1); S.parts.push(this.allocPart(sx, this.surfaceY(sx) - 4, this.rand(-50, 50), -this.rand(70, 200), this.rand(0.35, 0.85), S.pal.dust, this.rand(1.8, 3.2), false)); }
          S.booms.push({ x, y, r: 70, t: 0, c: this.colorOf(o), soft: true }); S.shake = Math.min(18, S.shake + 7); this.audio.thud();
        }
        else { const dir = Math.sign(p.vx) || 1; for (let s = 0; s < 110; s += 10) { const ex = clamp(x + dir * s, 0, W - 1); this.carve(ex, this.surfaceY(ex) + 4, 12, 0.3); } for (const k of S.live) if (Math.sign(k.x - x) === dir && Math.abs(k.x - x) < 120 && !this.sameTeam(k.id, o)) this.hurt(k, p.dmg * 0.7, o); boom(); }
        break;
      }
      case 'well':
        if (p.wl === 'chasm') { for (let dy = 0; dy < 40; dy += 8) this.carve(x, y + dy, 12, 0.1); S.holes.push({ x, y: y + 30, t: 0, owner: o, r: p.r, dmg: p.dmg }); }
        else {
          // Gravity Grenade: the air-burst flings the nearest rival and tears a plume of earth skyward,
          // then the torn dirt collapses into a floating well of rubble.
          const kk = this.nearestRival(o, x), sy = this.surfaceY(clamp(x, 0, W - 1));
          if (kk && !this.isBuried(kk)) this.launchTank(kk, -this.rand(340, 430), (kk.x >= x ? 1 : -1) * this.rand(70, 170), o);
          for (let i = 0; i < 44 && S.parts.length < 470; i++) { const px = clamp(x + this.rand(-26, 26), 0, W - 1); S.parts.push(this.allocPart(px, this.surfaceY(px) - this.rand(0, 16), this.rand(-130, 130), -this.rand(180, 440), this.rand(0.5, 1.1), S.pal.dust, this.rand(2, 3.8), false)); }
          this.carve(x, sy, 22, 0.3); S.booms.push({ x, y: sy, r: p.r, t: 0, c: this.colorOf(o), soft: true });
          S.holes.push({ x, y: sy - 4, t: 0, owner: o, r: p.r, dmg: p.dmg }); this.after(1.6, () => { this.blob(x, sy - 4, 20, 18, LOOSE, (c) => c === AIR); grid.touch(this.G, ((x - 22) / CELL) | 0, ((sy - 22) / CELL) | 0, ((x + 22) / CELL) | 0, ((sy + 14) / CELL) | 0); });
        }
        this.audio.zap();
        break;
      case 'elem':
        if (p.el === 'goo') {
          boom(); // melt a crater
          const gx = clamp(x, 0, W - 1); S.goos.push({ x: gx, y: this.surfaceY(gx), r: p.r + 20, turns: S.live.length * 2 });
          for (let i = 0; i < 46 && S.parts.length < 470; i++) S.parts.push(this.allocPart(x + this.rand(-16, 16), y - this.rand(0, 14), this.rand(-130, 130), -this.rand(60, 230), this.rand(0.4, 1), '#9be86a', this.rand(2, 3.6), true));
          this.audio.sizzle();
        }
        else if (p.el === 'spark') { boom(); for (let i = 0; i < 60; i++) S.bits.push({ x: x + this.rand(-6, 6), y: y - 6, vx: this.rand(-180, 180), vy: -this.rand(120, 320), t: LAVA }); for (let i = 0; i < 16 && S.parts.length < 480; i++) S.parts.push(this.allocPart(x, y, this.rand(-160, 160), -this.rand(120, 260), this.rand(0.3, 0.7), '#ffd98a', 1.8, true)); this.audio.sizzle(); }
        else if (p.el === 'putty') { boom(); S.bombs.push({ x, y, tank: -1, fuse: 9999, owner: o, r: p.r, dmg: p.dmg, prox: true, zap: true }); this.audio.pop(); }
        else if (p.el === 'mud') { boom(); for (let dy = 0; dy < 30; dy += 8) this.carve(x, y + dy, 12, 0.1); for (let j = 0; j < 5; j++) this.after(j * 0.09, () => { for (let i = 0; i < 40; i++) S.bits.push({ x: x + this.rand(-10, 10), y: y - this.rand(0, 8), vx: this.rand(-80, 80), vy: -this.rand(200, 460), t: WATER }); }); this.audio.splash(); }
        else if (p.el === 'matter') {
          // Matter Blaster: draw the nearby ground into a bright core, then let go in one huge blast.
          for (let i = 0; i < 46 && S.parts.length < 470; i++) { const a = this.rand(0, 6.28), d = this.rand(36, 96); S.parts.push(this.allocPart(x + Math.cos(a) * d, y + Math.sin(a) * d, -Math.cos(a) * d * 1.7, -Math.sin(a) * d * 1.7, this.rand(0.26, 0.55), '#cfeaff', 2.4, true)); }
          this.carve(x, y, 46, 0.2, true);
          S.booms.push({ x, y, r: 26, t: 0, c: '#dff2ff', soft: true });
          this.after(0.3, () => { this.explode(x, y, p.r, p.dmg, o); S.flash = Math.max(S.flash, 0.6); });
          this.audio.zap();
        }
        else { boom(); for (const k of S.live) if (Math.hypot(k.x - x, k.y - 7 - y) < p.r + 20 && !this.sameTeam(k.id, o)) { k.shield = 0; k.burning = 2; this.floatText(k, 'exposed', '#ff9a6b'); } }
        break;
      case 'glue': {
        boom();
        // Like the rope, the goo only sticks to a rival the blast reaches, not the nearest one anywhere.
        const kk = tank && !this.sameTeam(tank.id, o) ? tank : this.nearestRival(o, x);
        if (kk && !this.sameTeam(kk.id, o) && Math.hypot(kk.x - x, kk.y - 7 - y) <= p.r + SNARE_REACH) { kk.rooted = 1; kk.moveLeft = 0; this.floatText(kk, 'stuck!', '#9fd4f0'); S.booms.push({ x: kk.x, y: kk.y - 8, r: 20, t: 0, c: '#9fd4f0', soft: true }); for (let i = 0; i < 16 && S.parts.length < 470; i++) S.parts.push(this.allocPart(kk.x + this.rand(-11, 11), kk.y - this.rand(0, 14), this.rand(-24, 24), -this.rand(10, 50), this.rand(0.4, 0.9), '#7fd0ff', this.rand(2, 3.4), false)); }
        break;
      }
      case 'bombard':
        boom();
        // The opening shell marks the spot; six cruise missiles then come down ON it (within a few
        // px), each blast deepening the same crater, which is how the volley digs out a dug-in
        // rival. Each launch is solved, gravity and wind included, for a flight that arrives over the
        // strike after `ft` seconds; there the missile dives straight down (see stepProj). The old
        // version flew a straight-line guess that fell short, and a missile that met the ground at a
        // slant then bored on sideways for 130px, so the volley scattered.
        for (let i = 0; i < 6; i++) this.after(0.2 + i * 0.12, () => {
          const from = this.pickOne([0, W]), tx = clamp(x + this.rand(-8, 8), 6, W - 6), ty = Math.max(0, this.surfaceY(tx) - 170), ft = 1.25;
          this.spawn({ x: from, y: -20, vx: (tx - from) / ft - 0.5 * S.wind * ft, vy: (ty + 20) / ft - 0.5 * S.g * ft, owner: o, age: 1, r: p.r, dmg: p.dmg, diveX: tx });
        });
        break;
      default:
        boom();
    }
  }

  /** Underground travellers: Wiggle Worm (seeks), Boring Missiles (burrow then erupt), Booster Worm (flies + digs). */
  private wormStep(p: Projectile): void {
    const DT = 1 / 120, S = this.S, W = this.W;
    p.wormT = (p.wormT || 0) + DT;
    const tgt = this.nearestRival(p.owner, p.x), dir = p.dir || 1;
    if (p.wm === 'boring') {
      // Gentle nudge: a limited pull toward the target rides on top of the fixed burrow speed, so a
      // near-miss curves in to erupt under the rival without turning into an inescapable seeker.
      if (!p.erupt) { p.x += (dir * 150 + (tgt ? clamp(tgt.x - p.x, -70, 70) : 0)) * DT; if (tgt && Math.abs(tgt.x - p.x) < 18) p.erupt = true; p.y = Math.min((p.deep || p.y) + 44, p.y + 90 * DT); this.carve(p.x, p.y, 8, 0.12); if ((p.wormT || 0) > 1.2) p.erupt = true; }
      else { p.y -= 210 * DT; this.carve(p.x, p.y, 9, 0.2); if (p.y <= this.surfaceY(clamp(p.x, 0, W - 1)) - 2) { p.dead = true; this.explode(p.x, p.y, p.r, p.dmg, p.owner); return; } }
    } else if (p.wm === 'wiggle') {
      p.x += (tgt ? Math.sign(tgt.x - p.x) : dir) * 160 * DT;
      const surf = this.surfaceY(clamp(p.x, 0, W - 1)); p.y = Math.max(surf + 14, Math.min(surf + 60, p.y + Math.sin((p.wormT || 0) * 10) * 60 * DT + 20 * DT));
      this.carve(p.x, p.y, 8, 0.12);
      if (tgt && Math.abs(tgt.x - p.x) < 12) { p.dead = true; this.explode(tgt.x, tgt.y - 6, p.r, p.dmg, p.owner); return; }
    } else { p.x += (dir * 240 + (tgt ? clamp(tgt.x - p.x, -90, 90) : 0)) * DT; p.y += Math.sin((p.wormT || 0) * 6) * 120 * DT; if (p.y > this.surfaceY(clamp(p.x, 0, W - 1))) this.carve(p.x, p.y, 10, 0.2); }
    if (p.x < 3 || p.x > W - 4) { p.dead = true; this.explode(clamp(p.x, 4, W - 4), p.y, p.r, p.dmg, p.owner); return; }
    if (S.tickN % 3 === 0 && S.parts.length < 430) S.parts.push({ x: p.x, y: p.y, vx: this.rand(-30, 30), vy: -this.rand(40, 120), t: 0, life: 0.4, c: S.pal.dust, s: 2.5, spark: false });
    for (const k of S.live) { if (k.id === p.owner && (p.wormT || 0) < 0.3) continue; if (Math.abs(k.x - p.x) < 11 && Math.abs(k.y - 6 - p.y) < 34) { p.dead = true; this.explode(p.x, Math.min(p.y, k.y + 12), p.r, p.dmg, p.owner); return; } }
    if ((p.wormT || 0) > 2.2) { p.dead = true; this.explode(p.x, p.y, p.r, p.dmg, p.owner); }
  }

  /** Spin Lasers: bouncing spheres that laser a rival the moment the line of sight is clear. */
  private spinStep(p: Projectile): void {
    const DT = 1 / 120, S = this.S;
    if (p.life == null) { p.life = 2.1; p.zaps = 0; }
    p.life -= DT;
    this.fly(p, p, S.wind, S.g);
    if (this.solidAt(p.x, p.y)) { const n = this.normalAt(p.x, p.y), dot = p.vx * n[0] + p.vy * n[1]; if (dot < 0) { p.vx -= 2 * dot * n[0]; p.vy -= 2 * dot * n[1]; } p.vx *= 0.82; p.vy *= 0.82; p.x += n[0] * 6; p.y += n[1] * 6; if (p.vy > -120) p.vy = -120; }
    // Lasers the nearest rival on a clear line of sight. Un-nerfed from its over-corrected low: fires
    // more often, reaches a touch farther, and bites harder — but still needs line of sight each time.
    if (S.tickN % 16 === 0 && (p.zaps || 0) < 7) {
      const k = this.nearestRival(p.owner, p.x), d = k ? Math.hypot(k.x - p.x, k.y - 7 - p.y) : 1e9;
      if (k && d < 210) { const steps = Math.max(1, d / 6); let clear = true, rx = p.x, ry = p.y; const sx = (k.x - p.x) / steps, sy = (k.y - 7 - p.y) / steps; for (let i = 0; i < steps; i++) { rx += sx; ry += sy; if (this.solidAt(rx, ry)) { clear = false; break; } } if (clear) { this.bolt(p.x, p.y, k.x, k.y - 7, '#ff6b93', true); this.hurt(k, Math.max(7, Math.round(p.dmg * 0.75)), p.owner); p.zaps = (p.zaps || 0) + 1; this.audio.zap(); } }
    }
    if ((p.life || 0) <= 0 || p.x < 2 || p.x > this.W - 2) { p.dead = true; this.explode(p.x, p.y, 14, 5, p.owner); }
  }

  offsetLabel(d: number): string { return d === 0 ? '0°' : (d > 0 ? '+' : '−') + Math.abs(d) + '°'; }

  private drama(x: number, y: number): void {
    const S = this.S;
    if (this.reduced || S.time < S.dramaAt) return;
    S.slowT = 0.55; S.zx = clamp(x, this.W * 0.2, this.W * 0.8); S.zy = clamp(y, H * 0.3, H * 0.8); S.dramaAt = S.time + 1.2;
  }

  private kill(k: Tank): void {
    const S = this.S;
    if (k.dead) return;
    k.dead = true; k.hp = 0; k.shield = 0; k.moveLeft = 0; S.live = S.tanks.filter((t) => !t.dead); S.marks[k.id] = null;
    S.booms.push({ x: k.x, y: k.y - 7, r: 60, t: 0, c: k.color }); this.debris(k.x, k.y - 7, 70, k.color); this.debris(k.x, k.y - 7, 50, '#3a3340');
    for (let i = 0; i < 6; i++) this.smokePuff(k.x + this.rand(-14, 14), k.y - 10 - this.rand(0, 16), this.rand(12, 22), true);
    S.floats.push({ x: k.x, y: k.y - 56, t: 0, text: k.name + ' is out', c: k.color });
    S.shake = Math.min(18, S.shake + 9); S.flash = Math.max(S.flash, 0.5); this.audio.boom(90); this.drama(k.x, k.y);
  }

  private hurt(k: Tank, amt: number, owner: number): void {
    const S = this.S;
    if (k.dead) return;
    amt = Math.max(1, Math.round(amt));
    // Soap Bubble: a one-hit shield. It swallows the whole incoming hit, whatever its size, then pops.
    if (k.shield > 0) { k.shield = 0; this.floatText(k, 'blocked', '#bfe8ff'); S.booms.push({ x: k.x, y: k.y - 8, r: 26, t: 0, c: '#bfe8ff', soft: true }); this.audio.pop(); return; }
    k.hitLast += amt;
    if (amt >= 30) this.drama(k.x, k.y - 10);
    const friendly = owner >= 0 && this.sameTeam(k.id, owner);
    if (owner >= 0 && !friendly) S.shotDmg += amt;
    S.taken[k.id] = (S.taken[k.id] || 0) + amt;
    S.stats[k.id].taken += amt;
    if (owner >= 0 && !friendly) S.stats[owner].cur += amt;
    if (S.health) {
      k.hp -= amt; if (owner >= 0 && !friendly) S.scores[owner] += amt;
      this.floatText(k, '−' + amt, k.color);
      if (k.hp <= 0) { if (owner >= 0 && !friendly) S.stats[owner].kills++; this.kill(k); }
    } else {
      const who = owner < 0 ? k.id : owner, gain = owner >= 0 && !friendly;
      S.scores[who] += gain ? amt : -amt;
      this.floatText(k, (gain ? '+' : '−') + amt, S.tanks[who].color);
    }
    this.ui.onScores();
  }

  private explode(x: number, y: number, r: number, dmg: number, owner: number, noCarve?: boolean): void {
    const S = this.S;
    // Rain: wet ground absorbs the shock, so blasts carve and reach less.
    if (S.precip === 'rain' && r > 0) r = Math.max(1, Math.round(r * 0.82));
    const wet = this.liquidAt(x, y) || this.liquidAt(x, y + 4);
    if (!noCarve) this.carve(x, y, r, 0.3, r >= 20);
    if (dmg > 0) for (const k of S.live) {
      const d = Math.hypot(x - k.x, y - (k.y - 7)), reach = r + 12;
      if (d < reach) this.hurt(k, dmg * (1 - Math.pow(d / reach, 1.5)), owner);
    }
    S.booms.push({ x, y, r, t: 0, c: this.colorOf(owner) });
    this.debris(x, y, r, wet ? WATERC : S.pal.dust);
    for (let i = 0, n = clamp((r / 10) | 0, 2, 9); i < n; i++) this.smokePuff(x + this.rand(-r, r) * 0.5, y + this.rand(-r, r) * 0.3, this.rand(0.3, 0.6) * r + 6, !wet);
    if (!wet) for (let i = 0, n = Math.min(22, (r / 3) | 0); i < n && S.parts.length < 480; i++) {
      const a = this.rand(Math.PI, 2 * Math.PI), sp = this.rand(120, 200 + r * 4);
      S.parts.push(this.allocPart(x, y, Math.cos(a) * sp, Math.sin(a) * sp, this.rand(0.25, 0.7), '#ffd98a', 1.6, true));
    }
    // Bigger blasts throw extra debris: clods of the local dirt and a few glowing embers that hang
    // in the air longer. Kept in their own list and drawn from the cosmetic RNG (see `fx`).
    if (!wet && r >= 24) for (let i = 0, n = Math.min(28, (r / 2.4) | 0), fx = this.fx; i < n && S.embers.length < 220; i++) {
      const a = fx.rand(Math.PI * 1.08, Math.PI * 1.92), sp = fx.rand(90, 170 + r * 5), hot = i % 3 === 0;
      S.embers.push({ x: x + fx.rand(-r, r) * 0.3, y: y - 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: fx.rand(0.7, hot ? 1.7 : 1.3), c: hot ? '#ffb866' : S.pal.dust, s: fx.rand(2, hot ? 3 : 4.4), spark: hot });
    }
    if (r >= 40) S.flash = Math.max(S.flash, Math.min(0.7, r / 160));
    S.shake = Math.min(18, S.shake + r * 0.14);
    if (r >= 76) this.drama(x, y);
    if (wet) this.audio.splash();
    this.audio.boom(r);
  }

  private smokePuff(x: number, y: number, r: number, dark: boolean): void { if (this.S.puffs.length < 90) this.S.puffs.push({ x, y, vx: this.rand(-14, 14), vy: -this.rand(12, 32), t: 0, life: this.rand(0.9, 1.9), r, dark }); }

  private debris(x: number, y: number, r: number, c: string): void {
    const S = this.S, n = Math.min(18, 4 + ((r / 5) | 0));
    for (let i = 0; i < n && S.parts.length < 480; i++) {
      const a = this.rand(Math.PI, 2 * Math.PI), s = this.rand(40, 60 + r * 3);
      S.parts.push(this.allocPart(x + this.rand(-r, r) * 0.4, y + this.rand(-r, r) * 0.3, Math.cos(a) * s, Math.sin(a) * s, this.rand(0.4, 1), c, this.rand(1.5, 3.5), false));
    }
  }

  private bolt(x0: number, y0: number, x1: number, y1: number, c: string, straight?: boolean): void {
    const n = straight ? 1 : Math.max(4, (Math.hypot(x1 - x0, y1 - y0) / 26) | 0), pts = [x0, y0];
    for (let i = 1; i < n; i++) pts.push(lerp(x0, x1, i / n) + this.rand(-12, 12), lerp(y0, y1, i / n) + this.rand(-8, 8));
    pts.push(x1, y1); this.S.bolts.push({ pts, t: 0, c });
  }

  /** Water at or right beside a point: a pond's surface, its bank, or the feet of a tank wading in it. */
  wetAt(x: number, y: number): boolean {
    for (const dx of [-6, 0, 6]) for (const dy of [-6, 0, 6]) if (this.cellAt(clamp(x + dx, 0, this.W - 1), clamp(y + dy, 0, H - 1)) === WATER) return true;
    return this.inStream(x, y, 12); // ...or running water: a stream's bed, the curtain of a waterfall
  }
  /**
   * Water carries a charge. An electric strike that lands in or beside water also shocks every
   * rival standing in water within CONDUCT px, however far that is from the strike's own blast.
   */
  private conduct(x: number, y: number, dmg: number, o: number, skip?: Tank | null): void {
    if (!this.wetAt(x, y)) return;
    for (const k of this.S.live) {
      if (k === skip || k.id === o || this.sameTeam(k.id, o) || Math.hypot(k.x - x, k.y - 7 - y) > CONDUCT || !this.wetAt(k.x, k.y - 2)) continue;
      this.bolt(x, y, k.x, k.y - 7, '#bfe8ff'); this.hurt(k, dmg, o); this.floatText(k, 'shocked!', '#bfe8ff');
    }
  }

  // ---- tanks (src/c_play.js:543-581) ----
  isBuried(t: Tank): boolean { return this.solidAt(t.x, t.y - 9); }
  private solidFloor(x: number, y: number): number { let f = 1e9; for (const d of [-8, 0, 8]) { const v = this.solidBelow(x + d, y - 9); if (v < f) f = v; } return f; }
  restY(t: Tank): number {
    const f = this.solidFloor(t.x, t.y), g = this.G.g, cols = this.G.cols, c = clamp((t.x / CELL) | 0, 0, cols - 1), rEnd = Math.min(this.G.rows - 1, (f / CELL) | 0);
    const wet = (k: number) => { const v = g[k * cols + c]; return v === WATER || v === LAVA; };
    let r = clamp(((t.y - 6) / CELL) | 0, 0, this.G.rows - 1);
    if (wet(r)) { for (let up = 0; r > 0 && up < 30 && wet(r - 1); up++) r--; } else while (r < rEnd && !wet(r)) r++;
    let n = 0; while (r + n < rEnd && wet(r + n)) n++;
    t.afloat = n >= 5;
    return t.afloat ? Math.min(f, r * CELL + 4) : f;
  }
  tiltOf(t: Tank): number { return this.isBuried(t) || t.afloat || t.falling ? 0 : clamp(Math.atan2(this.solidBelow(t.x + 9, t.y - 9) - this.solidBelow(t.x - 9, t.y - 9), 18), -0.6, 0.6); }
  inLava(t: Tank): boolean { for (const dx of [-9, 0, 9]) for (const dy of [-3, 1]) if (this.cellAt(clamp(t.x + dx, 0, this.W - 1), t.y + dy) === LAVA) return true; return false; }
  /** Standing close to a lava pool (but not in it) — radiant heat still scorches. */
  nearLava(t: Tank): boolean { for (const dx of [-20, -15, 15, 20]) for (const dy of [-8, -2, 4]) if (this.cellAt(clamp(t.x + dx, 0, this.W - 1), t.y + dy) === LAVA) return true; return false; }
  inGoo(t: Tank): boolean { for (const g of this.S.goos) if (Math.abs(t.x - g.x) < g.r && t.y > g.y - 24 && t.y < g.y + 34) return true; return false; }
  startMove(t: Tank, dir: number): boolean {
    const S = this.S;
    if ((t.fuel <= 0 && !S.sandbox) || t.moveLeft > 0 || this.isBuried(t) || (!!t.rooted && t.rooted > 0) || (!!t.jammed && t.jammed > 0)) return false;
    if (!S.sandbox) t.fuel--;
    t.moveLeft = S.env.weather === 'snow' ? MOVE_SNOW : MOVE_PX; t.moveDir = dir; // deep snow bogs the treads
    for (const k of S.tanks) k.rangeN = 0;
    S.traces[t.id] = null;
    this.audio.drive();
    return true;
  }
  private stepTank(t: Tank): void {
    const DT = 1 / 120, S = this.S, W = this.W;
    if (t.moveLeft > 0) {
      const step = Math.min(t.moveLeft, 70 * DT), nx = t.x + t.moveDir * step;
      const blocked = S.live.some((o) => o !== t && Math.abs(nx - o.x) < 30 && Math.abs(nx - o.x) < Math.abs(t.x - o.x));
      if (nx < 20 || nx > W - 20 || blocked || this.isBuried(t) || this.solidAt(nx + t.moveDir * 9, t.y - 10)) { t.moveLeft = 0; this.ui.onSync(); }
      else { t.x = nx; const g = this.solidFloor(nx, t.y); if (g < t.y) t.y = g; t.moveLeft -= step; if (t.moveLeft <= 0) { t.moveLeft = 0; this.ui.onSync(); } }
    }
    if (t.tetherFrom != null && t.moveLeft <= 0) t.tetherFrom = undefined; // rope let go
    if (this.isBuried(t)) { t.vy = 0; t.vx = 0; t.falling = false; t.fallT = 0; t.afloat = false; return; }
    const g = this.restY(t);
    if (t.afloat && t.vy >= 0) {
      if (t.y > g + 0.5) { if (!this.solidAt(t.x, t.y - 20)) t.y = Math.max(g, t.y - 60 * DT); t.vy = 0; t.vx = 0; t.falling = false; t.fallT = 0; return; }
      if (t.y >= g - 8) { t.y = Math.min(g, t.y + 40 * DT); t.vy = 0; t.vx = 0; t.falling = false; t.fallT = 0; return; }
    }
    if (t.y < g - 0.5) {
      t.vy += 700 * DT;
      // Airborne horizontal travel: tanks thrown through the air (fling, backflip, earthquake,
      // gravity grenade) carry a vx. Stop it at the map edge, a head-height wall, or another tank.
      if (t.vx) {
        const dir = Math.sign(t.vx), nx = t.x + t.vx * DT;
        if (nx < 20 || nx > W - 20 || this.solidAt(nx + dir * 9, t.y - 16) || S.live.some((o) => o !== t && Math.abs(nx - o.x) < 24 && Math.abs(t.y - o.y) < 28)) t.vx = 0;
        else t.x = nx;
        t.vx *= 1 - 0.5 * DT; // light air drag
      }
      t.y = Math.min(g, t.y + t.vy * DT); t.falling = true; t.fallT += DT;
    } else {
      // Fall damage: a hard landing hurts, scaled by impact speed. The 360 px/s floor spares the
      // small drops of ordinary cratering; real throws and cliff falls land well above it. Deep snow
      // cushions the landing — a higher floor and a gentler scale.
      const fdFloor = S.env.weather === 'snow' ? 480 : 360, fdScale = S.env.weather === 'snow' ? 0.07 : 0.11;
      if (t.falling && t.vy > fdFloor) {
        this.hurt(t, clamp(Math.round((t.vy - fdFloor) * fdScale), 1, 42), t.thrownBy ?? -1);
        this.smokePuff(t.x, t.y - 6, 14, false); S.shake = Math.min(18, S.shake + 5); this.audio.thud();
      }
      if (g < t.y) t.y = g; t.vy = 0; t.vx = 0; t.falling = false; t.fallT = 0; t.thrownBy = undefined;
    }
  }

  /** Throw a tank through the air: lift it off the deck so the ballistic step engages, then set its
   *  airborne velocity. `by` credits any resulting fall damage to the thrower (−1 = environmental). */
  private launchTank(k: Tank, vy: number, vx: number, by: number): void {
    if (this.isBuried(k) || k.dead) return;
    k.y -= 5; k.vy = vy; k.vx = vx; k.falling = true; k.fallT = 0;
    k.moveLeft = 0; k.moveDir = Math.sign(vx) || k.moveDir; k.thrownBy = by; k.spin = 0.01;
    this.S.traces[k.id] = null;
  }

  // ---- AI (src/d_ai_loop.js:2-125) ----
  /** Fly one imagined shot for the AI and report where it ends up. It follows the weapon's real
   *  flight — guidance, wall bounces, boring, skips and hops, a roller's run along the ground — by
   *  calling the same helpers the live projectile step uses, on a scratch projectile. Nothing here
   *  touches the terrain or draws from the RNG. */
  private simShot(t: Tank, ang: number, pw: number, spec: WeaponSpec): { x: number; y: number; tank: Tank | null } | null {
    const DT = 1 / 120, wind = this.S.wind, g = this.S.g, q = this.launch(t, ang, pw, spec);
    const runner = spec.kind === 'mole' || spec.kind === 'saw' || spec.kind === 'worm';
    let bore = spec.bore || 0;
    // (A guided beam burns out after BEAM_LIFE — see stepProj — so don't imagine it flying longer.)
    for (let i = 0, n = spec.straight && (spec.homing || spec.laser) ? BEAM_LIFE * 120 : 2400; i < n; i++) {
      q.age += DT; q.flown = (q.flown || 0) + DT; // `flown` drives a beam's late-flight guidance in steer()
      if (q.rolling) { const end = this.rollMove(q); if (!end) continue; return end.dud ? null : end; }
      if (spec.homing) this.steer(q);
      this.fly(q, spec, wind, g);
      const hit = this.hitAt(q.x, q.y, q.age, t.id, false);
      if (hit === OOB) return null;
      if (hit === GROUND || hit === LIQ) {
        if (spec.ghost) continue;
        if (hit === GROUND && bore > 0) { bore -= Math.hypot(q.vx, q.vy) * DT; continue; }
        const wet = hit === LIQ;
        if ((q.skip || 0) > 0 || (!wet && (q.hops || 0) > 0)) {
          const n = wet ? [0, -1] : this.normalAt(q.x, q.y), dot = q.vx * n[0] + q.vy * n[1];
          if ((q.hops || 0) > 0 && !wet) q.hops = (q.hops || 0) - 1; else q.skip = (q.skip || 0) - 1;
          this.rebound(q, n, dot); continue;
        }
        if (!wet && spec.roll) { this.startRoll(q); continue; }
        if (!wet && runner) return this.simRunner(q, spec, t);
        return { x: q.x, y: q.y, tank: null };
      }
      // A guided round never strikes its own firer (see stepProj) — it passes through.
      if (hit && !(spec.homing && hit.id === t.id)) return { x: hit.x, y: hit.y - 7, tank: hit };
    }
    return null;
  }

  /** Where a burrowing / grinding round (mole, saw, the worms) ends up once it has touched down at
   *  `q`. Mostly an estimate of moleStep / wormStep rather than a replay (those carve as they go),
   *  but enough for the AI to land on the near side of its target and let the round run in. */
  private simRunner(q: Projectile, spec: WeaponSpec, me: Tank): { x: number; y: number; tank: Tank | null } {
    const dir = Math.sign(q.vx) || 1, x0 = q.x, y0 = q.y, wm = spec.wm, W = this.W;
    if (wm === 'wiggle' || wm === 'boring') {
      // Both steer for the rival nearest the landing point: Wiggle Worm from either side, Boring
      // Missiles only while that rival is still ahead of them.
      // (Boring Missiles could run ~250px, but they come as a loose barrage that erupts with a small
      // blast, so count on well under that.)
      const reach = wm === 'wiggle' ? 340 : 160, k = this.nearestRival(me.id, x0);
      const d = k ? (wm === 'wiggle' ? Math.abs(k.x - x0) : (k.x - x0) * dir) : -1;
      if (k && d >= 0 && d <= reach) return { x: k.x, y: k.y - 7, tank: k };
      const run = wm === 'wiggle' ? (k ? Math.sign(k.x - x0) : dir) * reach : dir * (d < 0 ? 96 : reach);
      return { x: clamp(x0 + run, 4, W - 4), y: y0, tank: null };
    }
    if (wm === 'booster') {
      // Booster Worm ignores the terrain (it flies and digs alike), so its weave can be replayed
      // exactly: wormStep's motion and tank test, minus the carving.
      const DT = 1 / 120;
      let x = x0, y = y0;
      for (let tt = DT; tt <= 2.2; tt += DT) {
        const tg = this.nearestRival(me.id, x);
        x += (dir * 240 + (tg ? clamp(tg.x - x, -90, 90) : 0)) * DT; y += Math.sin(tt * 6) * 120 * DT;
        if (x < 3 || x > W - 4) break;
        for (const k of this.S.live) if ((k.id !== me.id || tt >= 0.3) && Math.abs(k.x - x) < 11 && Math.abs(k.y - 6 - y) < 34) return { x: k.x, y: k.y - 7, tank: k };
      }
      return { x: clamp(x, 4, W - 4), y, tank: null };
    }
    // Mole and saw hold their heading, and each can only reach a tank inside its own height band:
    // the mole runs ~26px under where it landed, the saw rides the surface and can drop but not climb.
    const reach = spec.kind === 'mole' ? 290 : 310;
    let best: Tank | null = null, bd = reach;
    for (const k of this.S.live) {
      if (k.id === me.id) continue;
      const d = (k.x - x0) * dir, dy = k.y - y0;
      if (d < 0 || d > bd) continue;
      if (spec.kind === 'mole' ? dy > -14 && dy < 78 : dy > -24 && dy < 1.5 * d + 20) { bd = d; best = k; }
    }
    return best ? { x: best.x, y: best.y - 7, tank: best } : { x: clamp(x0 + dir * reach, 4, W - 4), y: y0, tank: null };
  }

  private aiSolve(me: Tank, tx: number, ty: number, foe: Tank | null, spec: WeaponSpec, robust = false): Solve {
    const S = this.S, hits: Solve[] = [], safe = (spec.danger || spec.r || 25) + 30;
    let best: Solve = { a: me.angle, p: me.power, miss: 1e9 };
    const consider = (a: number, p: number) => {
      const r = this.simShot(me, a, p, spec); let miss = 5000;
      if (r) {
        miss = foe && r.tank === foe ? 0 : Math.hypot(r.x - tx, r.y - ty);
        if (r.tank && r.tank !== foe && !this.sameTeam(r.tank.id, me.id)) miss = Math.min(miss, 2);
        if (spec.kind !== 'hop') for (const k of S.live) if (this.sameTeam(k.id, me.id) && Math.hypot(r.x - k.x, r.y - (k.y - 7)) < safe) miss += 800;
      }
      if (miss === 0) hits.push({ a, p, miss });
      if (miss < best.miss) best = { a, p, miss };
    };
    if (spec.straight) {
      const d = (Math.atan2(me.y - 12 - ty, tx - me.x) * 180) / Math.PI;
      for (let o = -4; o <= 4; o += 0.5) consider(clamp(d + o, 0, 180), 100);
      return best;
    }
    // NB (backlog "AI aiSolve speed"): coarsening this grid (3->4) and an early-out on the first
    // hits were both tried and reverted — they perturb match outcomes (changing which exact-hit
    // solution is picked) for negligible gain, since profiling (tests/e2e/perf.spec.ts) shows AI
    // planning frames peak at ~6ms and are not the e2e bottleneck; match length is. If AI solve
    // ever needs to come off the main thread, move it to a Web Worker (no outcome change).
    for (let a = 6; a <= 174; a += 3) for (let p = 16; p <= 100; p += 3) consider(a, p);
    if (hits.length) {
      if (!robust) return this.pickOne(hits);
      // A weapon with its own flight (guidance, a roll, a skip) hits from an irregular patch of
      // angle/power settings. Aim for the middle of that patch — the hits with the most hitting
      // neighbours on the search grid — so the AI's aiming error still lands inside it.
      const key = (h: Solve) => h.a * 1000 + h.p, set = new Set(hits.map(key));
      const near = hits.map((h) => { let n = 0; for (const da of [-3, 0, 3]) for (const dp of [-3, 0, 3]) if (set.has((h.a + da) * 1000 + h.p + dp)) n++; return n; });
      const top = Math.max(...near);
      return this.pickOne(hits.filter((_h, i) => near[i] === top));
    }
    const c = best;
    for (let a = c.a - 3; a <= c.a + 3; a += 0.5) for (let p = c.p - 3; p <= c.p + 3; p += 0.5) consider(clamp(a, 0, 180), clamp(p, 5, 100));
    return best;
  }

  private specOf(t: Tank, id: string): WeaponSpec { return WEAPONS[id === 'encore' ? this.S.lastId || 'shell' : id === 'mystery' ? t.pending || 'shell' : id].spec; }

  private aiPickWeapon(me: Tank, foe: Tank, L: Level): number {
    const S = this.S, W = this.W, inv = me.weapons;
    if (inv.length < 2) return 0;
    if (L.smart === 0) return (this.rnd() * inv.length) | 0;
    const sl = this.surfaceY(clamp(foe.x - 44, 0, W - 1)), sr = this.surfaceY(clamp(foe.x + 44, 0, W - 1));
    const pit = sl < foe.y - 24 && sr < foe.y - 24, hill = sl > foe.y + 16 && sr > foe.y + 16;
    const covered = this.isBuried(foe) || this.solidTop(foe.x) < foe.y - 26;
    const d = (Math.atan2(me.y - 12 - (foe.y - 7), foe.x - me.x) * 180) / Math.PI;
    const r = this.simShot(me, clamp(d, 0, 180), 100, WEAPONS.rail.spec), los = !!(r && r.tank === foe);
    const crowd = S.live.some((k) => k !== foe && !this.sameTeam(k.id, me.id) && Math.abs(k.x - foe.x) < 380);
    let bi = 0, bv = -1e9;
    inv.forEach((id, i) => {
      const s = this.specOf(me, id); let v = this.rand(0, 3 * (1.2 - L.smart) + 0.8);
      if (s.straight) v += los ? 4 : -6;
      if (s.kind === 'drill') v += pit || covered ? 3 : 0;
      if (s.roll || s.kind === 'sauce' || s.kind === 'geyser') v += pit ? 2 : hill ? -3 : 0;
      if (s.kind === 'dirt') v += covered ? -4 : 1.5;
      if (covered) v += s.kind === 'drill' || s.pierce || s.ghost || s.kind === 'mole' || s.bore ? 3 : (s.r >= 60 ? 1.5 : -1.5);
      if (s.ghost) v += pit ? 2.5 : 0;
      if (s.kind === 'arc' || s.kind === 'hole') v += crowd ? 2.5 : 0;
      if (s.kind === 'steal') v += S.health || S.scores[foe.id] >= 15 ? 1.5 : -1;
      if (s.self === 'bubble') v += me.hitLast >= 14 && !me.shield ? 4 : -3;
      else if (s.self || s.kind === 'hop') v -= 4;
      if (s.kind === 'shove' || s.kind === 'glue') v += 1.5; // reliable control weapons
      if (s.kind === 'well' || s.kind === 'bombard' || s.kind === 'quake') v += crowd ? 2.5 : 0.5;
      if (v > bv) { bv = v; bi = i; }
    });
    return bi;
  }

  private planAI(): void {
    const g = this.S, me = this.cur(), L = LEVELS[me.level!], W = this.W;
    const aimAtFoe = (foe: Tank, el: number) => { me.angle = foe.x >= me.x ? el : 180 - el; };
    const think = () => {
      const S = this.S, foes = S.live.filter((k) => !this.sameTeam(k.id, me.id)), shell = WEAPONS.shell.spec, tracer = S.tracerRound;
      const near = this.nearestRival(me.id, me.x) || foes[0] || me;
      if (!tracer) {
        // doShape self-gates per tool, so these only fire while the tool is still unspent this match.
        if (this.isBuried(me)) { aimAtFoe(near, 62); this.doShape(me, 'dig'); }
        else if (L.smart > 0 && me.hitLast >= 20 && this.rnd() < L.dodge * 0.7) { aimAtFoe(near, 60); this.doShape(me, 'wall'); }
      }
      const solveAll = (): [Tank, Solve] => {
        let foe = foes[0] || me, sol: Solve | null = null;
        if (L.smart === 0) { foe = this.pickOne(foes); sol = this.aiSolve(me, foe.x, foe.y - 7, foe, shell); }
        else { let bv = 1e9; for (const f of foes) { const s = this.aiSolve(me, f.x, f.y - 7, f, shell), v = s.miss - (S.health ? (S.cfg.health - f.hp) * 0.12 : S.scores[f.id] * 0.15) + this.rand(0, 10); if (v < bv) { bv = v; foe = f; sol = s; } } }
        return [foe, sol || this.aiSolve(me, foe.x, foe.y - 7, foe, shell)];
      };
      let [foe, sol] = solveAll();
      const boxed = this.solidTop(me.x) < me.y - 24 || (this.solidAt(me.x - 26, me.y - 22) && this.solidAt(me.x + 26, me.y - 22));
      if (!tracer && L.smart > 0 && sol.miss > 80 && boxed && !this.isBuried(me)) {
        aimAtFoe(foe, clamp(sol.a <= 90 ? sol.a : 180 - sol.a, 25, 75)); this.doShape(me, 'dig'); [foe, sol] = solveAll();
      }
      let a = me.angle, p = me.power;
      if (!tracer) {
        me.sel = this.aiPickWeapon(me, foe, L);
        if (me.weapons[me.sel] === 'mystery') me.pending = this.pickOne(MYSTERY_POOL);
      }
      const spec = tracer ? TRACER.spec : this.specOf(me, me.weapons[me.sel]);
      if (!spec.self) {
        if (spec.kind === 'hop') {
          let tx = this.rand(60, W - 60);
          for (let i = 0; i < 8 && S.live.some((k) => Math.abs(k.x - tx) < 90); i++) tx = this.rand(60, W - 60);
          sol = this.aiSolve(me, tx, this.surfaceY(tx), null, spec);
        } else if (spec.straight || spec.chute || spec.walls || spec.ghost || spec.bore || spec.homing || spec.roll || spec.skip || spec.hops || spec.warp || spec.kind === 'mole' || spec.kind === 'saw' || spec.kind === 'worm') {
          // These don't fly like the Shell the target was chosen with, so solve again with the
          // weapon's own flight (simShot models each of them).
          const s2 = this.aiSolve(me, foe.x, foe.y - 7, foe, spec, true); if (s2.miss < 4000) sol = s2;
        }
        if (me.lastFoe !== foe.id) { me.rangeN = 0; me.lastFoe = foe.id; }
        // Ranging: each shot at the same target tightens the spread. Fog hides where the last shot
        // went (as it hides a human's trace), so in fog the computer learns from it half as fast.
        const k = Math.max(L.floor, Math.pow(L.learn, me.rangeN * (S.env.weather === 'fog' ? 0.5 : 1)));
        a = clamp(sol.a + this.gauss() * (L.sa * k * (spec.straight ? 0.5 : 1)), 0, 180);
        p = clamp(sol.p + this.gauss() * (L.sp * k), 5, 100);
        me.rangeN++;
        // A hiccuping tank fires mirrored (see fire()). A sharp crew notices and pre-inverts its aim
        // so the shot comes out as planned; a green one is caught out. Rookies never notice.
        if (me.hiccup && this.rnd() < L.smart) { a = 180 - a; p = 105 - p; }
      }
      g.aiPlan = { a0: me.angle, p0: me.power, a, p, t: 0, dur: g.demo ? 0.6 : 1 };
      this.ui.onSync();
    };
    const step = (tries: number) => {
      const S = this.S;
      const bomb = L.smart > 0 && S.bombs.find((b) => b.tank !== me.id && Math.abs(b.x - me.x) < b.r + 14);
      const hot = this.inLava(me) || this.nearLava(me) || this.inGoo(me), flinch = tries === 0 && me.hitLast >= 16 && this.rnd() < L.dodge;
      if ((bomb || hot || flinch) && tries < 2 && me.fuel > 0 && !this.isBuried(me)) {
        const dir = bomb ? (me.x >= bomb.x ? 1 : -1) : me.x < 90 ? 1 : me.x > W - 90 ? -1 : this.rnd() < 0.5 ? -1 : 1;
        if (this.startMove(me, dir)) { this.ui.onSync(); this.later(g, 900, () => step(tries + 1)); return; }
      }
      think();
    };
    this.later(g, g.demo ? 350 : 700, () => step(0));
  }

  // ---- sim loop (src/d_ai_loop.js:127-239) ----
  private stepBits(): void {
    const DT = 1 / 120, S = this.S, W = this.W, bits = S.bits, gr = S.g * 1.25, holes = S.holes;
    let w = 0;
    for (let i = 0; i < bits.length; i++) {
      const b = bits[i]; b.vy += gr * DT; if (!b.rain) b.vx += S.wind * 0.3 * DT;
      let eaten = false;
      for (const hl of holes) { const dx = hl.x - b.x, dy = hl.y - b.y, d = Math.hypot(dx, dy); if (d < 16) { eaten = true; break; } if (d < 240) { b.vx += (dx / d) * 1500 * DT; b.vy += (dy / d) * 1500 * DT; } }
      if (eaten) continue;
      const nx = b.x + b.vx * DT, ny = b.y + b.vy * DT;
      if (nx < 0 || nx >= W || ny >= H) continue;
      if (ny >= 0 && this.cellAt(nx, ny) !== AIR) { this.deposit(b.x, b.y, b.t); continue; }
      b.x = nx; b.y = ny; bits[w++] = b;
    }
    bits.length = w;
  }

  private tick(): void {
    const DT = 1 / 120, S = this.S, W = this.W;
    S.time += DT; S.tickN++;
    // Turn clock: when a human's time runs out the shot goes as aimed. It counts real seconds (the
    // sim runs GAME_SPEED fast), stops with the sim when paused, and waits out a drive in progress.
    if (S.turnT > 0 && S.phase === 'aim') {
      const before = Math.ceil(S.turnT);
      S.turnT -= DT / GAME_SPEED;
      if (S.turnT <= 0) {
        if (this.cur().moveLeft > 0) S.turnT = 0.01;
        else { S.turnT = -1; this.armed = false; this.fire(); }
      } else if (Math.ceil(S.turnT) !== before) { if (S.turnT <= 5) this.audio.arm(); this.ui.onSync(); }
    }
    for (let i = S.events.length - 1; i >= 0; i--) if (S.events[i].t <= S.time) S.events.splice(i, 1)[0].fn();
    for (let i = S.projs.length - 1; i >= 0; i--) { const p = S.projs[i]; if (p && !p.dead) this.stepProj(p); }
    { const a = S.projs; let w = 0; for (let i = 0; i < a.length; i++) { const p = a[i]; if (p && !p.dead) a[w++] = p; } a.length = w; }
    if (S.holes.length) {
      for (const hl of S.holes) {
        hl.t += DT;
        if (S.tickN % 6 === 0) this.carve(hl.x, hl.y, 14 + hl.t * 23, 0);
        for (const k of S.live) { const dx = hl.x - k.x; if (Math.abs(dx) < 240 && Math.abs(dx) > 12 && !this.isBuried(k)) { k.moveDir = Math.sign(dx); k.moveLeft = Math.max(k.moveLeft, clamp((240 - Math.abs(dx)) / 28, 1.5, 9)); S.traces[k.id] = null; } } // haul them to the middle so the pop connects
        // A beat after it opens, the hole hauls every tank in reach off its feet and through the air
        // toward the centre, so they are in the pit for the final pop. (Dragging them along the
        // ground alone left most of them stuck behind the first bump.)
        if (hl.t >= 0.3) {
          const pulled = hl.pulled || (hl.pulled = []);
          for (const k of S.live) {
            const dx = hl.x - k.x;
            if (pulled.includes(k.id) || Math.abs(dx) >= 240 || Math.abs(dx) <= 12 || this.isBuried(k)) continue;
            pulled.push(k.id);
            this.launchTank(k, -250, clamp(dx / 0.75, -300, 300), hl.owner);
          }
        }
        if (S.tickN % 3 === 0 && S.parts.length < 480) { const a = this.rand(0, 6.28), d = this.rand(40, 130); S.parts.push(this.allocPart(hl.x + Math.cos(a) * d, hl.y + Math.sin(a) * d, -Math.cos(a) * d * 2.2, -Math.sin(a) * d * 2.2 - 120, 0.42, '#c4a1ff', 2.5, false)); }
      }
      const done = S.holes.filter((hl) => hl.t >= 2);
      if (done.length) {
        S.holes = S.holes.filter((hl) => hl.t < 2);
        // The pop goes off down in the pit the hole has eaten (about 60px deep by now), where the
        // tanks it hauled in have fallen. At the rim, where it used to be, it barely reached them.
        // No extra carving: the pit is already dug.
        for (const hl of done) this.explode(hl.x, hl.y + 44, hl.r, hl.dmg, hl.owner, true);
        for (const k of S.tanks) k.rangeN = 0;
      }
    }
    for (const b of S.bombs) { const k = b.tank >= 0 ? S.tanks[b.tank] : null; if (k && !k.dead) { b.x = k.x; b.y = k.y - 10; } else if (!b.prox) { b.tank = -1; b.y = this.floorBelow(clamp(b.x, 0, W - 1), Math.max(0, b.y - 6)) - 4; } }
    // Electric Putty / planted mines: detonate when a rival drives within range.
    if (S.bombs.some((b) => b.prox)) {
      const blown = S.bombs.filter((b) => b.prox && S.live.some((k) => k.id !== b.owner && !this.sameTeam(k.id, b.owner) && Math.hypot(k.x - b.x, k.y - 7 - b.y) < (b.zap && (this.wetAt(b.x, b.y) || this.wetAt(k.x, k.y - 2)) ? b.r * WET_REACH : b.r)));
      if (blown.length) { S.bombs = S.bombs.filter((b) => !blown.includes(b)); for (const b of blown) { if (b.zap) { this.bolt(b.x, b.y - 50, b.x, b.y, '#bfe8ff'); this.conduct(b.x, b.y, Math.round(b.dmg * 0.5), b.owner); } this.explode(b.x, b.y, b.r, b.dmg, b.owner); } for (const k of S.tanks) k.rangeN = 0; }
    }
    if (S.bits.length) this.stepBits();
    simStep(this.G, (sx, sy) => { if (S.puffs.length < 70) S.puffs.push({ x: sx, y: sy, vx: this.rand(-10, 10), vy: -this.rand(20, 44), t: 0, life: this.rand(0.6, 1.1), r: this.rand(6, 11), dark: false }); });
    if (this.unsound && S.tickN % 12 === 0) this.caveIn();
    if (S.tickN % 6 === 0 && S.sources.length) this.retrace();
    for (const t of S.tanks) this.stepTank(t);
    if (this.G.act && S.tickN % 3 === 0) this.burySlides();
    if (S.tickN % 30 === 0) S.props = S.props.filter((p) => this.solidAt(p.x, p.y0 + 2));
    if (S.precip === 'rain' && S.tickN % (S.env.weather === 'storm' ? 6 : 12) === 0 && S.bits.length < 1600) for (let i = 0; i < 2; i++) S.bits.push({ x: this.rand(4, W - 4), y: 1, vx: S.wind * 1.5, vy: 430, t: WATER, rain: true });
    if (S.phase === 'flight') {
      const busy = S.projs.length || S.events.length || S.holes.length || S.tanks.some((k) => (k.falling && k.fallT > 0.15) || k.moveLeft > 0) || S.bits.some((b) => !b.rain);
      if (busy) { S.settleT = 0; S.flowT = 0; }
      else if (this.G.act && (S.flowT += DT) < 1.6) S.settleT = 0;
      else if ((S.settleT += DT) > 0.7 && this.caveIn()) { S.settleT = 0; S.flowT = 0; } // one last look, with the liquids at rest
      else if (S.settleT > 0.7) {
        if (!S.health && !S.tracerRound && S.shots.every((v) => v === 0)) for (const b of S.bombs) b.fuse = 0;
        const due = S.bombs.filter((b) => b.fuse <= 0);
        if (due.length) { S.bombs = S.bombs.filter((b) => b.fuse > 0); for (const b of due) this.explode(b.x, b.y, b.r, b.dmg, b.owner); S.settleT = 0; }
        else if (!S.hazardDone && this.hazard()) S.settleT = 0;
        else if (!S.burnDone) {
          S.burnDone = true; const k = this.cur();
          if (!k.dead && this.inLava(k)) { this.hurt(k, 16, -1); this.smokePuff(k.x, k.y - 12, 12, true); this.audio.sizzle(); S.settleT = 0.2; }
          else if (!k.dead && this.nearLava(k)) { this.hurt(k, 7, -1); this.floatText(k, 'scorched', '#ff9a3d'); this.smokePuff(k.x, k.y - 12, 10, true); this.audio.sizzle(); S.settleT = 0.2; }
          else if (!k.dead && this.inGoo(k)) { this.hurt(k, 12, -1); this.smokePuff(k.x, k.y - 12, 12, true); this.floatText(k, 'irradiated', '#9be86a'); this.audio.sizzle(); S.settleT = 0.2; }
          else this.endTurn();
        } else this.endTurn();
      }
    }
  }

  update(dt: number): void {
    const S = this.S, W = this.W;
    for (const p of S.projs) { p.trail!.push(p.x, p.y); if (p.trail!.length > (p.seek ? 10 : 32)) p.trail!.splice(0, 2); }
    // In-place compaction (no per-frame array allocation); culled parts return to the freelist.
    { const a = S.parts; let w = 0; for (let i = 0; i < a.length; i++) { const q = a[i]; q.t += dt; q.vy += 520 * dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.t < q.life) a[w++] = q; else this.freePart(q); } a.length = w; }
    { const a = S.embers; let w = 0; for (let i = 0; i < a.length; i++) { const q = a[i]; q.t += dt; q.vy += 520 * dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.t < q.life) a[w++] = q; } a.length = w; }
    { const a = S.puffs; let w = 0; for (let i = 0; i < a.length; i++) { const q = a[i]; q.t += dt; q.x += (q.vx + S.wind * 0.3) * dt; q.y += q.vy * dt; q.r += 12 * dt; if (q.t < q.life) a[w++] = q; } a.length = w; }
    for (const t of S.tanks) {
      t.recoil *= Math.pow(0.002, dt);
      // Backflip: tumble end-over-end while airborne, then settle upright on landing.
      if (t.spin != null) { if (t.falling || t.vy < -30) t.spin += dt * 16 * (t.moveDir < 0 ? -1 : 1); else t.spin = undefined; }
      if (t.dead ? this.rnd() < dt * 2.5 : S.health && t.hp < S.cfg.health * 0.35 && this.rnd() < dt * 5) this.smokePuff(t.x + this.rand(-4, 4), t.y - 14, this.rand(5, 9), true);
    }
    { const a = S.booms; let w = 0; for (let i = 0; i < a.length; i++) { const b = a[i]; b.t += dt * 2.3; if (b.t < 1) a[w++] = b; } a.length = w; }
    { const a = S.bolts; let w = 0; for (let i = 0; i < a.length; i++) { const b = a[i]; b.t += dt * (b.slow ? 1.3 : 3.2); if (b.t < 1) a[w++] = b; } a.length = w; }
    { const a = S.floats; let w = 0; for (let i = 0; i < a.length; i++) { const f = a[i]; f.t += dt; f.y -= 26 * dt; if (f.t < 1.5) a[w++] = f; } a.length = w; }
    if (S.banner) { S.banner.t += dt; if (S.banner.t > 1.9) S.banner = null; }
    S.shake *= Math.pow(0.004, dt); S.flash *= Math.pow(0.004, dt);
    for (const d of S.drops) {
      if (S.precip === 'rain') { d.y += (600 + d.s * 220) * dt; d.x += (S.wind * 4 - 50) * dt; if (d.y > H) { d.y = -12; d.x = this.rand(0, W + 100); } }
      else if (S.precip === 'snow') { d.y += (48 + d.s * 44) * dt; d.x += (S.wind * 2 + Math.sin(S.time * 1.5 + d.s * 9) * 18) * dt; if (d.y > H) { d.y = -6; d.x = this.rand(0, W); } }
      else { d.y -= (28 + d.s * 40) * dt; d.x += Math.sin(S.time * 2 + d.s * 9) * 14 * dt; if (d.y < 150 + d.s * 200) { d.x = this.rand(0, W); d.y = this.surfaceY(d.x); } }
      if (d.x < -20) d.x += W + 40; else if (d.x > W + 20) d.x -= W + 40;
    }
    if (this.rnd() < dt * 16 && S.parts.length < 480) {
      const x = this.rand(0, W - 1), y = this.surfaceY(x);
      if (this.cellAt(x, y + 1) === LAVA) S.parts.push(this.allocPart(x, y, this.rand(-14, 14), -this.rand(50, 130), this.rand(0.5, 1), '#ffb347', 1.6, true));
    }
    for (const f of this.FOG) { f.x += f.v * dt; if (f.x < -400) f.x = W + 400; else if (f.x > W + 400) f.x = -400; }
    for (const c of this.CLOUDS) { c.x += c.v * dt; if (c.x > W + 340) c.x = -340; }
    const pl = S.aiPlan;
    if (pl && S.phase === 'aim' && !(this.cur().moveLeft > 0)) {
      pl.t += dt; const me = this.cur(), k = clamp(pl.t / pl.dur, 0, 1), e = k * k * (3 - 2 * k);
      me.angle = lerp(pl.a0, pl.a, e); me.power = lerp(pl.p0, pl.p, e); this.ui.onAim();
      if (pl.t > pl.dur + 0.3) this.fire();
    }
  }

  /** Advance the sim by `real` seconds of wall-clock time (fixed-step accumulator + slow-mo). */
  advance(real: number): void {
    const DT = 1 / 120, S = this.S;
    if (!S || this.paused) return;
    real = Math.min(0.05, real);
    let scale = 1;
    if (S.slowT > 0) { S.slowT -= real; scale = 0.3; }
    S.z += ((S.slowT > 0 ? 1.14 : 1) - S.z) * Math.min(1, real * 7);
    // GAME_SPEED runs the whole sim slightly faster; slow-mo (scale) still composes on top.
    const dt = real * scale * GAME_SPEED;
    this.acc += dt; let n = 0;
    while (this.acc >= DT && n++ < 12) { this.tick(); this.acc -= DT; }
    if (this.acc > DT) this.acc = 0;
    this.update(dt);
  }

  // expose a couple of input affordances used by the UI layer
  setPreview(preview: Preview): void { this.preview = preview; }
  isArmed(): boolean { return this.armed; }
  arm(): void { this.armed = true; this.audio.arm(); }
  unarm(): void { this.armed = false; }

  /** Test helper: load `id` on the current tank and (for ballistic weapons) aim a solving shot at
   *  `target`. Returns the solver's predicted miss distance (0 = it expects a direct hit), or null
   *  when nothing was aimed. */
  loadAndAim(id: string, target: Tank | null): number | null {
    const me = this.cur();
    me.weapons = [id]; me.sel = 0; me.pending = null;
    const spec = WEAPONS[id].spec;
    if (target && !spec.self && !spec.tracer) {
      const sol = this.aiSolve(me, target.x, target.y - 7, target, this.specOf(me, id));
      me.angle = clamp(sol.a, 0, 180); me.power = clamp(sol.p, 5, 100);
      return sol.miss;
    }
    return null;
  }
}

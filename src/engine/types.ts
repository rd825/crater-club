// Core engine data shapes. The two big state objects mirror the original globals:
// `Game` (S) and `Grid` (G). Ports src/b_world.js (mkGrid/baseGame/mkTank) + usage across c_play/d_ai_loop.

import type { Biome } from '../data/biomes.ts';
import type { TimeOfDay } from '../data/times.ts';
import type { WeaponSpec } from '../data/weapons.ts';
import type { PlayerType } from './constants.ts';

/** Simulation-only ground grid (no canvas / render caches — those live in the render layer). */
export interface Grid {
  W: number;
  H: number;
  cols: number;
  rows: number;
  g: Uint8Array; // material per cell
  stamp: Uint8Array; // per-cell "moved this step" dedup
  simN: number; // rolling sim step counter
  act: Box | null; // active-sim box (null = sim asleep)
  dirty: Box | null; // repaint box (consumed by the renderer)
  lavaBox: Box | null;
  needLevel: boolean;
}

/** [c0, r0, c1, r1] inclusive cell box. */
export type Box = [number, number, number, number];

export interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number; // material carried (WATER / LAVA / LOOSE)
  rain?: boolean; // a falling raindrop bit (doesn't block settling)
}

export interface MatchConfig {
  /** `name` overrides the seat's default name (Mint, Rose, …) when set. */
  players: { type: PlayerType; name?: string; team?: 0 | 1 }[];
  mode: 'volleys' | 'health';
  volleys: number;
  health: number;
  teams: 'ffa' | 'teams';
  deal: 'draft' | 'random';
  wind: string;
  size: string;
  biome: string;
  time: string;
  weather: string;
  /** 'off' skips the opening no-damage ranging round. */
  tracer?: 'on' | 'off';
  /** Seconds a human gets per turn before the shot fires as aimed (0 / absent = no limit). */
  timer?: number;
  /** The map code the seed was derived from, carried so results and saves can show it. */
  code?: string;
  sandbox?: boolean;
  seed?: number;
}

export interface Env {
  biome: string;
  time: string;
  weather: string;
  size: string;
  W: number;
}

export interface Tank {
  id: number;
  name: string;
  color: string;
  hi: string;
  lo: string;
  x: number;
  y: number;
  /** Horizontal air velocity while thrown (fling, backflip, earthquake, gravity grenade); 0/absent on the ground. */
  vx?: number;
  vy: number;
  falling: boolean;
  afloat: boolean;
  /** Who threw this tank into the air — credits fall damage to them (−1/absent = environmental). */
  thrownBy?: number;
  angle: number;
  power: number;
  weapons: string[];
  sel: number;
  fuel: number;
  moveLeft: number;
  moveDir: number;
  isAI: boolean;
  level: string | null;
  hitLast: number;
  rangeN: number;
  lastFoe: number;
  hp: number;
  dead: boolean;
  shield: number;
  hiccup: boolean;
  /** Turns the tank is glued in place and can't drive (Magnablobs). */
  rooted?: number;
  /** Turns the tank is too rattled to drive or shape the ground (Wrecker). */
  jammed?: number;
  /** Turns of fire damage-over-time remaining (Barrier-Be-Gone). */
  burning?: number;
  /** While being dragged by Danger Rope: the id of the tank reeling it in (drawn as a live rope). */
  tetherFrom?: number;
  /** Visual-only body rotation (radians) while flipping through the air after a Backflip. */
  spin?: number;
  pending: string | null;
  recoil: number;
  /** Every shaping-tool use this tank has made this match, one entry per use (see Engine.shapeUses()). */
  usedShapes: string[];
  fallT: number;
}

/** Projectiles carry the fired weapon's spec flags plus runtime state; hence many optionals. */
export interface Projectile extends WeaponSpec {
  x: number;
  y: number;
  vx: number;
  vy: number;
  owner: number;
  age: number;
  /** Seconds in free flight, never reset (unlike `age`); the engine retires a shot that flies too long. */
  flown?: number;
  /** Render-only: the fired weapon's id, so draw.ts can pick a flight icon. Never read by the
   *  sim (set after encore/mystery resolve), so it can't perturb determinism or the snapshot. */
  wid?: string;
  trail?: number[];
  primary?: boolean;
  dead?: boolean;
  safeAll?: boolean;
  lab?: number; // tracer fan offset label
  // special-mover runtime state
  rolling?: boolean;
  rollT?: number;
  rv?: number;
  rollDist?: number; // total distance rolled so far (Bumper Bowling momentum)
  rot?: number; // visual spin angle (radians), integrated from actual motion for spinning flight icons
  moling?: boolean;
  moleT?: number;
  dir?: number;
  deep?: number;
  seek?: boolean;
  ang?: number;
  sp?: number;
  ph?: number;
  life?: number;
  pierced?: boolean;
  pierceT?: number;
  /** Phantom: tank ids already pierced on this flight, so it passes through rather than re-hitting them. */
  hitIds?: number[];
  // worm / boring-missile runtime state
  wormT?: number; // seconds this worm/boring round has been travelling
  erupt?: boolean; // boring missile: burrowed, now surging back up to the surface
  startX?: number; // launch x, for travel-distance limits
  zaps?: number; // Spin Lasers: how many laser hits it has fired (capped)
  /** Guided rounds: id of the rival this shot was aimed at (see Engine.aimedRival); guidance steers
   *  for it rather than for whoever is nearest. */
  tgt?: number;
  /** Bombardment missiles: the x to tip over and dive straight down at (cleared once it has). */
  diveX?: number;
  /** Rebound Lasers: the last vertex of the drawn beam (cosmetic). */
  bx?: number;
  by?: number;
}

export interface Boom {
  x: number;
  y: number;
  r: number;
  t: number;
  c: string;
  soft?: boolean;
}
export interface Part {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  life: number;
  c: string;
  s: number;
  spark?: boolean;
}
export interface Puff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t: number;
  life: number;
  r: number;
  dark: boolean;
}
export interface Float {
  x: number;
  y: number;
  t: number;
  text: string;
  c: string;
}
export interface Bolt {
  pts: number[];
  t: number;
  c: string;
  straight?: boolean;
  /** Fades over most of a second instead of a blink (a laser's path, so the whole zig-zag shows). */
  slow?: boolean;
}
export interface Hole {
  x: number;
  y: number;
  t: number;
  owner: number;
  r: number;
  dmg: number;
  /** Tanks this hole has already hauled off their feet (each is thrown toward it once). */
  pulled?: number[];
}
export interface Bomb {
  x: number;
  y: number;
  tank: number;
  fuse: number;
  owner: number;
  r: number;
  dmg: number;
  /** Proximity mine / planted charge: detonate when a rival comes within `r` (not on a fuse). */
  prox?: boolean;
  /** Draw a lightning/zap flourish on detonation (Electric Putty, Grenade Towers). */
  zap?: boolean;
}
/** A Gamma Goo puddle: a radioactive green pool that burns a tank ending its turn in it. */
export interface Goo {
  x: number;
  y: number;
  r: number;
  turns: number;
}
export interface Prop {
  x: number;
  y0: number;
  s: number;
  f: number; // horizontal flip
}
export interface Drop {
  x: number;
  y: number;
  s: number; // size/seed 0..1
}
export interface Mark {
  x: number;
  y: number;
  lab: number;
}
export interface ShotLog {
  by: number;
  id: string;
  dmg: number;
}
/** One tank's running match tallies, shown on the final screen and carried in the resume snapshot. */
export interface TankStats {
  /** Real (non-tracer) shots fired with a weapon that launches something. */
  shots: number;
  /** Of those, how many damaged at least one rival (counted per turn, never more than `shots`). */
  hits: number;
  /** The most damage it did to rivals in a single turn. */
  best: number;
  /** Rivals it knocked out (health mode). */
  kills: number;
  /** Total damage it has taken, from any source. */
  taken: number;
  /** Damage it has done to rivals this turn (folded into hits / best when the turn ends). */
  cur: number;
}
export interface Banner {
  text: string;
  t: number;
  c: string;
}
export interface AimPlan {
  a0: number;
  p0: number;
  a: number;
  p: number;
  t: number;
  dur: number;
}

/** A spring / vent that keeps a biome's water or lava feature replenished turn to turn. */
export interface LiquidSource {
  x: number; // emit point, world px
  y: number;
  t: number; // WATER or LAVA
  target: number; // liquid-cell count to maintain within `box`
  box: [number, number, number, number]; // cell-space region measured + capped
  vent?: boolean; // volcano vent: throws embers and erupts a touch harder
  /** The most of its liquid the whole map may hold before the spring rests (a diverted stream never
   *  fills its old pool, so without this it would run forever). Absent in older saves. */
  cap?: number;
}

/**
 * Running water: the path a spring's water takes down to where it ends up, traced live from the
 * grid (see flow.ts). Derived state: rebuilt as the ground changes, never saved.
 */
export interface Stream {
  /** x,y pairs (world px) from the spring down. A vertical stretch is a waterfall. */
  pts: number[];
  t: number;
  /** Where it ends: the surface of the pool it joins, or the dry spot where it soaks in. */
  ex: number;
  ey: number;
  /** It ends in standing liquid. */
  pool: boolean;
  /** Snow has frozen it: it stands as ice, feeds nothing and wets nobody. */
  frozen?: boolean;
  /** The x of the spring it rises from (ties it back to its LiquidSource). */
  sx?: number;
}

export type Phase = 'draft' | 'aim' | 'flight' | 'over';
/** The shape tool currently hovered (ghost preview), or null. */
export type Preview = string | null;

/** The whole game state (the original `S`). */
export interface Game {
  demo: boolean;
  sandbox: boolean;
  taken: number[];
  shotDmg: number;
  /** Per-tank match tallies for the final screen (indexed by tank id). */
  stats: TankStats[];
  /** Every real shot fired this match, in order: who, which weapon, damage it did to rivals. */
  log: ShotLog[];
  /** The last `log` entry belongs to the turn in progress (its damage is filled in at end of turn). */
  logOpen: boolean;
  /** Seconds left on the current human turn's clock, or -1 when no clock is running. */
  turnT: number;
  /** Extra blast debris. Purely cosmetic and driven by its own RNG, so it can't disturb gameplay. */
  embers: Part[];
  cfg: MatchConfig;
  env: Env;
  pal: Biome;
  sky: TimeOfDay;
  g: number; // projectile gravity
  vel: number; // muzzle velocity scale
  health: boolean; // true = last-tank-standing mode
  per: number; // weapons per tank
  teams: boolean;
  teamOf: number[];
  tanks: Tank[];
  live: Tank[];
  scores: number[];
  shots: number[];
  turn: number;
  round: number;
  phase: Phase;
  wind: number;
  lastId: string | null;
  // transient object pools
  projs: Projectile[];
  events: { t: number; fn: () => void }[];
  parts: Part[];
  floats: Float[];
  booms: Boom[];
  bolts: Bolt[];
  props: Prop[];
  drops: Drop[];
  holes: Hole[];
  bombs: Bomb[];
  goos: Goo[];
  puffs: Puff[];
  bits: Bit[];
  sources: LiquidSource[];
  // fx / camera scalars
  flash: number;
  shake: number;
  time: number;
  tickN: number;
  settleT: number;
  flowT: number;
  hazardDone: boolean;
  burnDone: boolean;
  slowT: number;
  z: number;
  zx: number;
  zy: number;
  dramaAt: number;
  // per-tank round data
  traces: (number[] | null)[];
  marks: (Mark[] | null)[];
  tracerRound: boolean;
  curTrace: number[];
  pool: { id: string; by: number }[];
  pickTurn: number;
  aiPlan: AimPlan | null;
  banner: Banner | null;
  maxHold: number;
  precip: 'rain' | 'snow' | 'embers' | null;
}

export interface DraftView {
  whoName: string;
  whoColor: string;
  whoIsAI: boolean;
  per: number;
  whoCount: number;
  pool: { id: string; by: number }[];
  legal: boolean[]; // which pool cards the current picker may take
  colors: string[]; // per-tank colors, indexed by `by`
  names: string[];
}

export interface GameOverResult {
  title: string;
  color: string;
  /** One row per tank, best first. `won` marks the winning tank or team (nobody, on a draw);
   *  `dealt` is the damage it did to rivals over the match. */
  rows: { id: number; name: string; color: string; isAI: boolean; sub: string; score: string | number; stats: TankStats; won: boolean; dealt: number }[];
  /** Every real shot of the match (see Game.log). */
  log: ShotLog[];
  /** The match's map code, when it was started with one. */
  code?: string;
}

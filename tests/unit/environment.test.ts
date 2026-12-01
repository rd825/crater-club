// The land as something that moves: running water (streams and waterfalls), cave-ins, the
// Islands' tide and the Caldera's eruptions. The pure grid functions in src/engine/flow.ts are
// tested on small hand-built grids; the rest through the public engine with fixed seeds.

import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/engine/engine.ts';
import { silentUI, silentAudio } from '../../src/engine/bridge.ts';
import { makeGrid, fillCells, cellAt, anyCell, encodeGrid, solidTop } from '../../src/engine/grid.ts';
import { traceStream, onStream, tallestFall, collapse, setSea } from '../../src/engine/flow.ts';
import { simStep } from '../../src/engine/sim.ts';
import { AIR, DIRT, ROCK, LOOSE, WATER, LAVA, STONE, ICE, BUILT, CELL, H, SOLID } from '../../src/engine/constants.ts';
import { BIOMES } from '../../src/data/biomes.ts';
import { FakeClock, stepFrames } from '../helpers/harness.ts';
import type { MatchConfig, Grid, Tank, Game, Bit } from '../../src/engine/types.ts';

const SEEDS = [3, 14, 101, 2024, 99991];

/** The engine's private environment hooks, as the tests drive them. */
interface Inner {
  S: Game;
  turnTide(): void;
  hazard(): boolean;
  caveIn(): boolean;
  retrace(): void;
  regenSources(): void;
  carve(x: number, y: number, r: number, ej: number): number;
  startAim(): void;
}
const inner = (eng: Engine): Inner => eng as unknown as Inner;

function config(over: Partial<MatchConfig> & { n?: number } = {}): MatchConfig {
  const { n = 2, ...rest } = over;
  return {
    players: Array.from({ length: n }, () => ({ type: 'human' as const })),
    mode: 'volleys', volleys: 9, health: 150, teams: 'ffa', deal: 'random', tracer: 'off',
    wind: 'calm', size: 'medium', biome: 'hills', time: 'noon', weather: 'clear', seed: 3, ...rest,
  };
}
function world(over: Partial<MatchConfig> & { n?: number } = {}): { eng: Engine; clock: FakeClock } {
  const clock = new FakeClock(), eng = new Engine(silentUI, silentAudio, clock);
  eng.newGame(config(over));
  return { eng, clock };
}
const countOf = (G: Grid, t: number): number => G.g.reduce((k, c) => k + (c === t ? 1 : 0), 0);
const settle = (G: Grid): void => { for (let i = 0; i < 4000 && (G.act || G.needLevel); i++) simStep(G, () => {}); };

/** A 300x200 world: bedrock floor, a cliff on the left (top at y=60, x<120) and a pool at its foot. */
function cliff(): Grid {
  const G = makeGrid(300, 200);
  fillCells(G, 0, 190, 299, 199, ROCK, anyCell);
  G.g.fill(ROCK, (G.rows - 5) * G.cols); // fillCells never paints the bedrock rows
  fillCells(G, 0, 150, 299, 189, DIRT, anyCell); // the valley floor
  fillCells(G, 0, 60, 119, 149, DIRT, anyCell); // the cliff
  fillCells(G, 280, 100, 299, 149, DIRT, anyCell); // the far bank
  fillCells(G, 120, 130, 279, 149, WATER, anyCell); // the pool
  G.act = null; G.dirty = null;
  return G;
}

describe('traceStream', () => {
  it('runs off the lip, falls, and ends in the pool below', () => {
    const G = cliff(), st = traceStream(G, 100, 58, WATER)!;
    expect(st).not.toBeNull();
    expect(st.pool).toBe(true);
    expect(st.pts[0]).toBeCloseTo(101, 0);
    expect(st.ex).toBeGreaterThanOrEqual(120); // over the edge
    expect(st.ex).toBeLessThan(126);
    expect(st.ey).toBeGreaterThan(120); // down at the water
    expect(tallestFall(st)).toBeGreaterThanOrEqual(60);
    expect(onStream(st, st.ex, 100, 6)).toBe(true); // the curtain of the fall
    expect(onStream(st, st.ex + 40, 100, 6)).toBe(false);
  });

  it('takes the new way down when the ground is cut away', () => {
    const G = cliff();
    // a trench just behind the spring, down to the valley floor: the water drops into it instead
    fillCells(G, 84, 60, 96, 149, AIR, anyCell);
    const st = traceStream(G, 100, 58, WATER)!;
    expect(st.pool).toBe(false);
    expect(st.ex).toBeLessThan(100);
    expect(st.ey).toBeGreaterThan(140);
  });

  it('stops on level ground with nowhere lower in reach, and reports no pool', () => {
    const G = cliff();
    fillCells(G, 104, 40, 119, 59, DIRT, anyCell); // a wall between the spring and the lip
    const st = traceStream(G, 20, 58, WATER)!; // far from both edges of the (walled) cliff top
    expect(st.pool).toBe(false);
    expect(tallestFall(st)).toBe(0);
  });

  it('a spring under a little cover still rises; one buried deep is plugged', () => {
    const G = cliff();
    fillCells(G, 90, 52, 110, 59, DIRT, anyCell); // 8px of dirt on it
    expect(traceStream(G, 100, 58, WATER)).not.toBeNull();
    fillCells(G, 90, 20, 110, 59, DIRT, anyCell); // 40px
    expect(traceStream(G, 100, 58, WATER)).toBeNull();
  });

  it('a spring drowned in its own pool comes up at the surface', () => {
    const G = cliff(), st = traceStream(G, 200, 144, WATER)!;
    expect(st.pool).toBe(true);
    expect(st.ey).toBeLessThan(132);
    expect(tallestFall(st)).toBe(0);
  });
});

describe('collapse (cave-ins)', () => {
  /** Floor, a pillar, and a slab resting on the pillar. */
  function table(): Grid {
    const G = makeGrid(300, 200);
    G.g.fill(ROCK, (G.rows - 5) * G.cols);
    fillCells(G, 0, 150, 299, 189, DIRT, anyCell);
    fillCells(G, 140, 100, 159, 149, STONE, anyCell); // pillar
    fillCells(G, 100, 90, 199, 99, DIRT, anyCell); // slab
    G.act = null; G.dirty = null;
    return G;
  }

  it('leaves joined ground alone', () => {
    const G = table(), before = encodeGrid(G);
    expect(collapse(G)).toBeNull();
    expect(encodeGrid(G)).toEqual(before);
  });

  it('drops a slab whose pillar is gone, and the rubble comes to rest on the floor', () => {
    const G = table(), slab = 50 * 5;
    fillCells(G, 140, 100, 159, 149, AIR, anyCell);
    const hit = collapse(G)!;
    expect(hit.n).toBe(slab);
    expect(hit.box).toEqual([50, 45, 99, 49]);
    expect(cellAt(G, 150, 94)).toBe(LOOSE);
    expect(G.act).not.toBeNull(); // the solver has been woken to move it
    settle(G);
    expect(cellAt(G, 150, 94)).toBe(AIR);
    expect(cellAt(G, 150, 148)).toBe(LOOSE);
    expect(countOf(G, LOOSE)).toBe(slab); // nothing lost on the way down
    expect(collapse(G)).toBeNull();
  });

  it('never moves bedrock, and counts standing water as support (ice on a lake stays)', () => {
    const G = makeGrid(300, 200);
    G.g.fill(ROCK, (G.rows - 5) * G.cols);
    fillCells(G, 0, 150, 299, 189, DIRT, anyCell);
    fillCells(G, 0, 100, 39, 149, DIRT, anyCell); fillCells(G, 260, 100, 299, 149, DIRT, anyCell);
    fillCells(G, 40, 110, 259, 149, WATER, anyCell);
    fillCells(G, 60, 104, 239, 109, ICE, anyCell); // a floe that touches neither bank
    expect(collapse(G)).toBeNull();
    fillCells(G, 40, 110, 259, 149, AIR, anyCell); // drain the lake
    expect(collapse(G)!.n).toBe(90 * 3);
    expect(countOf(G, ROCK)).toBe(5 * G.cols);
  });
});

describe('cave-ins in a match', () => {
  it('a platform comes down when the post under it is blasted, taking the tank on it along', () => {
    const { eng, clock } = world(), I = inner(eng), G = eng.G, t = eng.S.tanks[0];
    // a brick post 90px tall beside the tank's pad, with a deck on top, and the tank set on the deck
    const x = t.x, y0 = t.y - 90;
    fillCells(G, x - 4, y0, x + 4, t.y - 1, BUILT, (c) => !SOLID[c]);
    fillCells(G, x - 30, y0 - 6, x + 30, y0 - 1, BUILT, (c) => !SOLID[c]);
    t.y = y0 - 6;
    stepFrames(eng, clock, 10);
    expect(t.y).toBe(y0 - 6); // it stands
    expect(I.caveIn()).toBe(false);
    for (let y = y0 + 8; y < y0 + 80; y += 8) I.carve(x, y, 9, 0);
    stepFrames(eng, clock, 60);
    expect(cellAt(G, x - 26, y0 - 4)).toBe(AIR); // the deck is gone from where it hung
    expect(t.y).toBeGreaterThan(y0 + 40); // and the tank went down with it
    expect(countOf(G, LOOSE)).toBeGreaterThan(60);
  });

  it('a fresh map of every biome is sound: nothing lets go before a shot is fired', () => {
    for (const biome of Object.keys(BIOMES)) for (const seed of SEEDS) {
      const { eng } = world({ biome, seed });
      expect(inner(eng).caveIn(), `${biome} seed ${seed}`).toBe(false);
    }
  });
});

describe('waterfalls', () => {
  const WET = ['hills', 'peaks', 'canyon'];

  it('nearly every 2-4 player map of a wet biome has a real fall into its pool, clear of the seats', () => {
    let maps = 0, falls = 0;
    const bad: string[] = [];
    for (const biome of WET) for (const size of ['medium', 'large']) for (const n of [2, 4]) for (const seed of SEEDS) {
      const { eng } = world({ biome, size, n, seed }), tag = `${biome}/${size}/${n}p/seed ${seed}`, st = eng.streams[0], src = eng.S.sources[0];
      maps++;
      if (!st) { bad.push(`${tag}: no stream`); continue; }
      if (tallestFall(st) < 36) continue;
      falls++;
      if (!st.pool) bad.push(`${tag}: the fall misses its pool`);
      if (cellAt(eng.G, st.ex, st.ey + CELL) !== WATER && cellAt(eng.G, st.ex, st.ey + 2 * CELL) !== WATER) bad.push(`${tag}: no water under the fall`);
      if (eng.S.tanks.some((t) => Math.abs(t.x - src.x) < 60)) bad.push(`${tag}: the bluff crowds a seat`);
    }
    expect(bad).toEqual([]);
    expect(falls / maps).toBeGreaterThan(0.85);
  });

  it('every wet map has a stream, falls or not, and dry biomes have none', () => {
    for (const biome of Object.keys(BIOMES)) for (const n of [2, 8]) for (const seed of SEEDS) {
      const { eng } = world({ biome, n, seed, size: 'small' });
      expect(eng.streams.length, `${biome}/${n}p/seed ${seed}`).toBe(WET.includes(biome) ? 1 : 0);
    }
  });

  it('running water is wet: it carries a charge and puts out a burning tank, but not when frozen', () => {
    const { eng } = world(), I = inner(eng), st = eng.streams[0], t = eng.S.tanks[0];
    const mid = st.ey - 20; // part-way up the fall
    expect(eng.wetAt(st.ex, mid)).toBe(true);
    expect(eng.wetAt(st.ex + 60, mid - 40)).toBe(false);
    t.x = st.ex; t.y = st.ey; t.burning = 3;
    I.startAim();
    expect(t.burning).toBe(0);
    const cold = world({ weather: 'snow' }).eng, ice = cold.streams[0];
    expect(ice.frozen).toBe(true);
    expect(cold.wetAt(ice.ex, ice.ey - 20)).toBe(false);
  });

  it('the spring refills a blasted pool through its stream, and a buried spring gives nothing', () => {
    const { eng } = world(), I = inner(eng), G = eng.G, s = eng.S.sources[0];
    const inBox = (): number => { let n = 0; for (let r = s.box[1]; r <= Math.min(G.rows - 1, s.box[3]); r++) for (let c = Math.max(0, s.box[0]); c <= Math.min(G.cols - 1, s.box[2]); c++) if (G.g[r * G.cols + c] === WATER) n++; return n; };
    expect(inBox()).toBe(s.target);
    // bail out a slice of the pool
    let out = 0;
    for (let r = s.box[1]; r < G.rows && out < 200; r++) for (let c = Math.max(0, s.box[0]); c <= Math.min(G.cols - 1, s.box[2]) && out < 200; c++) if (G.g[r * G.cols + c] === WATER && Math.abs(c * CELL - eng.streams[0].ex) > 30) { G.g[r * G.cols + c] = AIR; out++; }
    I.regenSources();
    // 42 cells a turn (a couple can be lost against the cliff face)
    expect(inBox()).toBeGreaterThanOrEqual(s.target - 200 + 38);
    expect(inBox()).toBeLessThanOrEqual(s.target - 200 + 42);
    // now bury the spring under 40px of earth
    fillCells(G, s.x - 12, s.y - 40, s.x + 12, s.y + 2, DIRT, (c) => c === AIR);
    const before = countOf(G, WATER);
    I.regenSources();
    expect(eng.streams.length).toBe(0);
    expect(countOf(G, WATER)).toBe(before);
  });

  it('blow the lip off and the water finds another way, still reaching the pool', () => {
    const { eng, clock } = world(), I = inner(eng), st = eng.streams[0], tall = tallestFall(st);
    expect(tall).toBeGreaterThan(40);
    I.carve(st.pts[2] - 2, st.pts[3] + 10, 24, 0);
    stepFrames(eng, clock, 40);
    const now = eng.streams[0];
    expect(now).toBeDefined();
    expect(tallestFall(now)).toBeLessThan(tall);
    expect(now.pts.join()).not.toBe(st.pts.join());
  });
});

describe('tides (Islands)', () => {
  const sea = BIOMES.islands.sea!, base = Math.round(sea / CELL);
  const surface = (G: Grid, c: number): number => { let r = 0; while (r < G.rows && G.g[r * G.cols + c] === AIR) r++; return r; };
  /** The surface row of every column that is under water (any depth). */
  const seaRows = (G: Grid): number[] => { const out: number[] = []; for (let c = 0; c < G.cols; c++) { const r = surface(G, c); if (r < G.rows && G.g[r * G.cols + c] === WATER) out.push(r); } return out; };

  it('setSea raises and lowers the open sea to an exact row', () => {
    const { eng } = world({ biome: 'islands', seed: 4 }), G = eng.G;
    expect(new Set(seaRows(G))).toEqual(new Set([base]));
    setSea(G, base, base + 6);
    expect(new Set(seaRows(G))).toEqual(new Set([base + 6]));
    setSea(G, base + 6, base - 6);
    expect(new Set(seaRows(G))).toEqual(new Set([base - 6]));
    // ...and it has come over the beaches: no ground open to the sky is left dry below the waterline
    for (let c = 0; c < G.cols; c++) expect(solidTop(G, c * CELL) > (base - 6) * CELL && G.g[surface(G, c) * G.cols + c] !== WATER, `column ${c}`).toBe(false);
  });

  it('goes out on round 2, comes back, comes in on round 4, and is level again on round 5', () => {
    for (const seed of SEEDS) {
      const { eng } = world({ biome: 'islands', seed }), I = inner(eng), G = eng.G, start = countOf(G, WATER);
      const at = (round: number): number[] => { I.S.round = round; I.turnTide(); return [...new Set(seaRows(G))]; };
      const first = encodeGrid(G);
      // (a shallow sea can drain right out at low tide: then there is no surface row to report)
      expect(at(2).every((r) => r === base + 6), `seed ${seed}`).toBe(true);
      expect(countOf(G, WATER)).toBeLessThan(start);
      expect(at(3)).toEqual([base]);
      expect(encodeGrid(G), `seed ${seed}: back to the map as it was laid`).toEqual(first);
      expect(at(4)).toEqual([base - 6]);
      expect(countOf(G, WATER)).toBeGreaterThan(start);
      expect(at(5)).toEqual([base]);
      expect(encodeGrid(G)).toEqual(first);
    }
  });

  it('high tide never reaches a starting pad', () => {
    for (const seed of SEEDS) for (const n of [2, 8]) {
      const { eng, clock } = world({ biome: 'islands', seed, n }), I = inner(eng), ys = eng.S.tanks.map((t) => t.y);
      I.S.round = 4; setSea(eng.G, base, base - 6);
      stepFrames(eng, clock, 30);
      eng.S.tanks.forEach((t, i) => { expect(t.afloat, `seed ${seed}, ${n}p, seat ${i}`).toBe(false); expect(t.y).toBe(ys[i]); });
    }
  });

  it('leaves the playground and other biomes alone', () => {
    const { eng } = world({ biome: 'islands', seed: 4, sandbox: true }), before = encodeGrid(eng.G);
    inner(eng).S.round = 2; inner(eng).turnTide();
    expect(encodeGrid(eng.G)).toEqual(before);
    const hills = world().eng, was = encodeGrid(hills.G);
    inner(hills).S.round = 2; inner(hills).turnTide();
    expect(encodeGrid(hills.G)).toEqual(was);
  });
});

describe('eruptions (Caldera)', () => {
  /** End the round's last shot: put the turn on the last tank and run the per-shot hazard. */
  const endRound = (eng: Engine, round: number): boolean => { const I = inner(eng); I.S.round = round; I.S.turn = I.S.tanks.length - 1; I.S.hazardDone = false; return I.hazard(); };
  const lavaBits = (S: Game): Bit[] => S.bits.filter((b) => b.t === LAVA);

  /** A seed whose fresh map has a hollow on the flanks for the lava to land in (most do). */
  const HOLLOW = [1, 2, 3, 4, 5, 6, 7, 8].find((seed) => { const { eng } = world({ biome: 'caldera', seed }); endRound(eng, 2); return lavaBits(eng.S).length > 0; })!;

  it('rumbles at the end of round 1, erupts at the end of round 2, and rests on round 3', () => {
    expect(HOLLOW).toBeDefined();
    const { eng } = world({ biome: 'caldera', seed: HOLLOW }), S = eng.S;
    expect(endRound(eng, 1)).toBe(false);
    expect(S.floats.some((f) => /rumbles/.test(f.text))).toBe(true);
    expect(lavaBits(S).length).toBe(0);
    expect(endRound(eng, 2)).toBe(true);
    expect(S.floats.some((f) => /Eruption/.test(f.text))).toBe(true);
    expect(lavaBits(S).length).toBeGreaterThan(20);
    S.bits.length = 0; S.floats.length = 0;
    expect(endRound(eng, 3)).toBe(false);
    expect(S.floats.length).toBe(0);
    expect(endRound(eng, 5)).toBe(true); // and again three rounds on
  });

  it('with no hollow to hold the lava it still erupts, but throws none', () => {
    const { eng } = world({ biome: 'caldera', seed: HOLLOW }), S = eng.S, G = eng.G;
    // bury the flanks under one level plain, as high as the highest ground on them: no hollow is left
    const top = (c: number): number => { let r = 0; while (r < G.rows && G.g[r * G.cols + c] === AIR) r++; return r; };
    const flank = (c: number): boolean => Math.abs(c * CELL - S.sources[0].x) > 80;
    let high = G.rows;
    for (let c = 0; c < G.cols; c++) if (flank(c)) high = Math.min(high, top(c));
    for (let c = 0; c < G.cols; c++) if (flank(c)) for (let r = high; r < G.rows && G.g[r * G.cols + c] === AIR; r++) G.g[r * G.cols + c] = DIRT;
    expect(endRound(eng, 2)).toBe(true);
    expect(S.floats.some((f) => /Eruption/.test(f.text))).toBe(true);
    expect(lavaBits(S).length).toBe(0);
  });

  it('only when the round is really over, and never in the playground or the tracer round', () => {
    const { eng } = world({ biome: 'caldera', seed: 2, n: 4 }), I = inner(eng);
    I.S.round = 2; I.S.turn = 1; I.S.hazardDone = false;
    expect(I.hazard()).toBe(false);
    expect(lavaBits(I.S).length).toBe(0);
    const play = world({ biome: 'caldera', seed: 2, sandbox: true }).eng;
    expect(endRound(play, 2)).toBe(false);
    const tr = world({ biome: 'caldera', seed: 2, tracer: 'on' }).eng;
    expect(inner(tr).S.tracerRound).toBe(true);
    expect(endRound(tr, 2)).toBe(false);
  });

  it('its lava comes down on the flanks, well clear of every tank, and hurts nobody on landing', () => {
    for (const seed of SEEDS) for (const n of [2, 4, 8]) {
      const { eng, clock } = world({ biome: 'caldera', seed, n }), S = eng.S, G = eng.G, tag = `seed ${seed}, ${n}p`;
      const had = new Uint8Array(G.g.length);
      for (let i = 0; i < had.length; i++) had[i] = G.g[i] === LAVA ? 1 : 0;
      const hp = S.tanks.map((t: Tank) => t.hp), scores = S.scores.slice();
      endRound(eng, 2);
      for (let k = 0; k < 200 && lavaBits(S).length; k++) stepFrames(eng, clock, 1);
      expect(lavaBits(S).length, tag).toBe(0);
      let fresh = 0;
      for (let i = 0; i < had.length; i++) {
        if (G.g[i] !== LAVA || had[i]) continue;
        const x = (i % G.cols) * CELL, y = ((i / G.cols) | 0) * CELL;
        if (Math.abs(x - S.sources[0].x) < 96 && y < S.sources[0].y + 40) continue; // the crater lake itself, stirred
        fresh++;
        for (const t of S.tanks) expect(Math.hypot(t.x - x, t.y - y), `${tag}: lava at ${x},${y}`).toBeGreaterThan(30);
      }
      expect(fresh, tag).toBeLessThan(60);
      expect(S.tanks.map((t: Tank) => t.hp)).toEqual(hp);
      expect(S.scores).toEqual(scores);
    }
  });

  it('other biomes have no mountain', () => {
    const { eng } = world({ biome: 'hills' });
    expect(endRound(eng, 2)).toBe(false);
    expect(eng.S.floats.length).toBe(0);
  });
});

describe('determinism', () => {
  it('the same seed gives the same streams, tide and eruption', () => {
    const run = (biome: string): string => {
      const { eng, clock } = world({ biome, seed: 77 }), I = inner(eng);
      I.S.round = 2; I.turnTide(); I.S.turn = 1; I.S.hazardDone = false; I.hazard();
      stepFrames(eng, clock, 80);
      return JSON.stringify([encodeGrid(eng.G), eng.streams, eng.S.sources]);
    };
    for (const biome of ['hills', 'islands', 'caldera']) expect(run(biome), biome).toBe(run(biome));
    expect(H).toBe(600);
  });
});

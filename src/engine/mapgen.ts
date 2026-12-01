// Map generation. Verbatim port of src/b_world.js:244-321.
// Height fields per biome, pad flattening under tanks, rasterizing to cells, and water/lava/cave features.

import { AIR, DIRT, WATER, LAVA, ROCK, TURF, STONE, SOLID, CELL, REF } from './constants.ts';
import { clamp } from './math.ts';
import { blob, onlyDirt } from './grid.ts';
import type { Grid, Tank, LiquidSource } from './types.ts';
import type { Rng } from './rng.ts';

interface Sine {
  a: number;
  f: number;
  p: number;
}

// f exactly matches src/b_world.js:244: (i+1)*rand(0.7,1.3)*Math.PI*2/REF*0.9*(fs||1)
const mkSines = (rng: Rng, amps: number[], fs?: number): Sine[] =>
  amps.map((a, i) => ({ a: a * rng.rand(0.5, 1), f: ((i + 1) * rng.rand(0.7, 1.3) * Math.PI * 2) / REF * 0.9 * (fs || 1), p: rng.rand(0, 6.283) }));

const sines = (x: number, cs: Sine[]): number => {
  let y = 0;
  for (const c of cs) y += c.a * Math.sin(x * c.f + c.p);
  return y;
};

/**
 * Raise (amt > 0) or sink (amt < 0) one landform centred on c: `flat` px of level top to each
 * side, then `slope` px of smooth shoulder. Narrow and tall makes a spire, wide and low a knoll.
 */
function landform(h: Float32Array, W: number, c: number, flat: number, slope: number, amt: number, slopeR = slope): void {
  for (let x = Math.max(0, Math.floor(c - flat - slope)); x <= Math.min(W - 1, Math.ceil(c + flat + slopeR)); x++) {
    const d = Math.abs(x - c), w = d <= flat ? 1 : 1 - (d - flat) / (x < c ? slope : slopeR);
    h[x] -= amt * w * w * (3 - 2 * w);
  }
}

/** Shoulder length that keeps a landform `amt` px tall gentle enough for a tank to drive up. */
const ramp = (amt: number): number => Math.abs(amt) * 2.2;

/**
 * A pit or a crag with one sheer face and one ramp, so it still blocks a shot and still reads as a
 * cliff, but a tank that ends up in it (or wants to stand on it) has a way.
 */
function oneWay(rng: Rng, h: Float32Array, W: number, c: number, flat: number, steep: number, amt: number): void {
  if (rng.rand(0, 1) < 0.5) landform(h, W, c, flat, steep, amt, ramp(amt));
  else landform(h, W, c, flat, ramp(amt), amt, steep);
}

/** Level a stretch to its own mean height: a bench or shelf cut into whatever slope is there. */
function bench(h: Float32Array, W: number, c: number, half: number): void {
  const x0 = Math.max(0, Math.floor(c - half)), x1 = Math.min(W - 1, Math.ceil(c + half));
  let s = 0;
  for (let x = x0; x <= x1; x++) s += h[x];
  const mean = s / (x1 - x0 + 1);
  for (let x = x0; x <= x1; x++) {
    const d = Math.abs(x - c) / half, w = d <= 0.7 ? 1 : clamp(1 - (d - 0.7) / 0.3, 0, 1), k = w * w * (3 - 2 * w);
    h[x] = h[x] * (1 - k) + mean * k;
  }
}

/**
 * Each biome's own landforms, laid over its base height field: knolls and hollows, spires, benches,
 * gulches. They are what makes two maps of the same biome play differently. Drawn after the base
 * field so its draws stay in order.
 */
function detail(rng: Rng, biome: string, h: Float32Array, W: number, coneX: number): void {
  const s = W / REF, n = (k: number): number => Math.max(1, Math.round(k * s)), at = (): number => rng.rand(60, W - 60);
  switch (biome) {
    case 'mesa': // hoodoos (sheer on one face, a climb on the other), and a slot gulch with one wall you can drive
      for (let i = 0; i < n(2); i++) oneWay(rng, h, W, at(), rng.rand(7, 13), rng.rand(7, 12), rng.rand(46, 88));
      oneWay(rng, h, W, at(), rng.rand(10, 18), rng.rand(10, 16), -rng.rand(40, 70));
      break;
    case 'peaks': // crags along the ridges (a cliff on one face, a climb on the other), and one alpine shelf
      for (let i = 0; i < n(5); i++) oneWay(rng, h, W, at(), 0, rng.rand(12, 26), rng.rand(22, 52));
      bench(h, W, at(), rng.rand(40, 70));
      break;
    case 'islands': // sea stacks, and a broad shoal
      for (let i = 0; i < n(3); i++) oneWay(rng, h, W, at(), rng.rand(6, 12), rng.rand(8, 14), rng.rand(50, 100));
      landform(h, W, at(), rng.rand(30, 60), rng.rand(60, 90), rng.rand(20, 40));
      break;
    case 'canyon': // benches stepped into the walls, and a butte standing in the gorge
      for (let i = 0; i < n(3); i++) bench(h, W, at(), rng.rand(36, 64));
      oneWay(rng, h, W, W / 2 + rng.rand(-90, 90), rng.rand(14, 26), rng.rand(14, 22), rng.rand(70, 120));
      break;
    case 'caldera': // parasitic cones on the flanks, each with its own shallow crater
      for (let i = 0; i < n(2); i++) {
        const c = clamp(coneX + (i % 2 ? 1 : -1) * W * rng.rand(0.22, 0.4), 60, W - 60), up = rng.rand(36, 64), dip = rng.rand(14, 24);
        landform(h, W, c, 0, ramp(up), up);
        landform(h, W, c, 0, ramp(dip), -dip);
      }
      break;
    case 'moon': // rilles (collapsed lava channels, one wall fallen in) and lone massifs between the craters
      for (let i = 0; i < n(2); i++) oneWay(rng, h, W, at(), rng.rand(8, 14), rng.rand(6, 10), -rng.rand(22, 40));
      for (let i = 0; i < n(2); i++) oneWay(rng, h, W, at(), rng.rand(4, 10), rng.rand(18, 40), rng.rand(26, 60));
      break;
    default: // hills: knolls and hollows, and one level shelf
      for (let i = 0; i < n(3); i++) { const c = at(), flat = rng.rand(6, 26), amt = rng.rand(-34, 44); landform(h, W, c, flat, Math.max(rng.rand(26, 60), ramp(amt)), amt); }
      bench(h, W, at(), rng.rand(45, 80));
  }
}

export interface Height {
  h: Float32Array;
  coneX: number;
}

/**
 * Make the ground around each seat drivable. Walking outward from the edge of a pad, no column
 * may stand more than `cap` px above or below the one before it: 0.6 (about 30°) for the first
 * 130px, then loosening steadily until the biome's own ground fits under it and is left alone.
 * Tanks reposition locally, so this is where gentle ground matters; the far country keeps its drama.
 * Deterministic (no rng). Run on the height field after the pads are flattened.
 */
export function ease(h: Float32Array, W: number, seats: number[]): void {
  for (const sx of seats) for (const dir of [-1, 1]) {
    const c = Math.round(sx);
    let prev = h[clamp(c + dir * 18, 0, W - 1)];
    for (let d = 19; ; d++) {
      const x = c + dir * d;
      if (x < 0 || x >= W || seats.some((o) => o !== sx && Math.abs(o - x) <= 60)) break; // a neighbour's pad is its own
      const cap = d <= 130 ? 0.6 : 0.6 + ((d - 130) / 100) * 2.4, was = h[x];
      h[x] = prev = clamp(was, prev - cap, prev + cap);
      if (d > 130 && h[x] === was) break; // the real ground has taken over
    }
  }
}

/** Build the raw height field for a biome. Returns coneX (used by caldera features). */
export function genHeight(rng: Rng, biome: string, W: number): Height {
  const h = new Float32Array(W);
  let coneX = 0;
  switch (biome) {
    case 'hills': {
      const b = rng.rand(268, 318),
        cs = mkSines(rng, [104, 62, 36, 20, 11, 6]);
      for (let x = 0; x < W; x++) h[x] = b + sines(x, cs);
      break;
    }
    case 'mesa': {
      const b = rng.rand(278, 312),
        cs = mkSines(rng, [124, 70, 36]),
        n = mkSines(rng, [0, 0, 0, 4, 3, 2]),
        q = 58;
      for (let x = 0; x < W; x++) {
        const t = sines(x, cs) / q,
          f = Math.floor(t),
          s = clamp((t - f - 0.36) / 0.28, 0, 1);
        h[x] = b + (f + s * s * (3 - 2 * s)) * q + sines(x, n);
      }
      break;
    }
    case 'peaks': {
      const cs = mkSines(rng, [1, 1, 1], 1.6),
        amps = [205, 94, 40];
      for (let x = 0; x < W; x++) {
        let y = 500;
        cs.forEach((c, i) => {
          y -= amps[i] * c.a * (1 - Math.abs(Math.sin(x * c.f * 0.5 + c.p)));
        });
        h[x] = y;
      }
      break;
    }
    case 'islands': {
      const b = rng.rand(452, 474),
        cs = mkSines(rng, [102, 64, 34, 16, 8]);
      for (let x = 0; x < W; x++) h[x] = b + sines(x, cs);
      break;
    }
    case 'canyon': {
      const cs = mkSines(rng, [0, 28, 18, 11, 6]),
        c = W / 2 + rng.rand(-60, 60),
        half = W * rng.rand(0.125, 0.167);
      for (let x = 0; x < W; x++) {
        const s = clamp((Math.abs(x - c) - half) / 110, 0, 1);
        h[x] = 466 - s * s * (3 - 2 * s) * 258 + sines(x, cs);
      }
      break;
    }
    case 'caldera': {
      const cs = mkSines(rng, [18, 15, 11, 7, 5]),
        c = (coneX = W / 2 + rng.rand(-90, 90)),
        kk = (57800 * W * W) / (REF * REF);
      for (let x = 0; x < W; x++) {
        const d = x - c;
        h[x] = 446 - 300 * Math.exp((-d * d) / kk) + 96 * Math.exp((-d * d) / 3200) + sines(x, cs);
      }
      break;
    }
    case 'moon': {
      const b = rng.rand(300, 344),
        cs = mkSines(rng, [66, 44, 20, 9]);
      for (let x = 0; x < W; x++) h[x] = b + sines(x, cs);
      for (let i = 0; i < Math.round((9 * W) / REF); i++) {
        const c = rng.rand(40, W - 40),
          R = rng.rand(22, 58),
          dep = R * rng.rand(0.35, 0.55);
        for (let x = Math.max(0, Math.floor(c - 1.35 * R)); x <= Math.min(W - 1, Math.ceil(c + 1.35 * R)); x++) {
          const d = Math.abs(x - c) / R;
          if (d < 1) h[x] += dep * (1 - d * d);
          else if (d < 1.35) h[x] -= dep * 0.28 * (1 - (d - 1) / 0.35);
        }
      }
      break;
    }
    default: {
      const b = rng.rand(268, 318),
        cs = mkSines(rng, [104, 62, 36, 20, 11, 6]);
      for (let x = 0; x < W; x++) h[x] = b + sines(x, cs);
    }
  }
  detail(rng, biome, h, W, coneX);
  return { h, coneX };
}

/** Smooth a flat pad under a tank column. */
export function flatten(h: Float32Array, c: number, sea: number, W: number): void {
  c = Math.round(c);
  let s = 0,
    n = 0;
  for (let x = c - 18; x <= c + 18; x++) {
    s += h[clamp(x, 0, W - 1)];
    n++;
  }
  let avg = s / n;
  if (sea && avg > sea - 42) avg = sea - 42;
  for (let x = c - 60; x <= c + 60; x++) {
    if (x < 0 || x >= W) continue;
    const d = Math.abs(x - c),
      w = d <= 18 ? 1 : 1 - (d - 18) / 42,
      k = w * w * (3 - 2 * w);
    h[x] = h[x] * (1 - k) + avg * k;
  }
}

/** Write the height field into the cell grid: bedrock at the bottom, 3 rows of turf, dirt below. */
export function raster(G: Grid, h: Float32Array): void {
  const g = G.g,
    cols = G.cols,
    rows = G.rows;
  for (let c = 0; c < cols; c++) {
    const top = Math.round(h[c * CELL] / CELL);
    for (let r = Math.max(0, top); r < rows; r++) g[r * cols + c] = r >= rows - 5 ? ROCK : r < top + 3 ? TURF : DIRT;
  }
}

/**
 * Where a biome's pond / lake / river goes: the lowest ground that keeps clear of every tank.
 * It asks for 90px of clearance first. On a crowded map no column has that, so it settles for
 * less and less rather than give up (the original fell back to x=100, which put the water at
 * seat 0's pad height). Shared by `features` and `makeSources` so both agree on the spot.
 */
function lowestClear(h: Float32Array, W: number, tanks: { x: number }[]): number {
  for (const pad of [90, 64, 44, 28, 0]) {
    let bx = -1, by = 0;
    for (let x = 80; x < W - 80; x += 4) {
      if (h[x] > by && tanks.every((t) => Math.abs(t.x - x) > pad)) { by = h[x]; bx = x; }
    }
    if (bx >= 0) return bx;
  }
  return W >> 1;
}

/** A wet biome's pond, lake or river: how far (px) its surface stands above the lowest ground, and its half-width. */
const pond = (biome: string, W: number): [number, number] | null =>
  biome === 'hills' ? [16, 150] : biome === 'peaks' ? [28, 190] : biome === 'canyon' ? [18, W * 0.2] : null;

/** The head of a waterfall: where its spring wells up (world px), and which way the bluff runs back from the pool. */
export interface Ledge {
  x: number;
  y: number;
  dir: number;
  /** The pool's surface (world px): where the fall lands. */
  foot: number;
}

/**
 * Stand a bluff at the edge of the biome's pond for its spring to fall from: a sheer face rising
 * out of the water, a notched lip for the spring, a short crest, and a slope back down to the
 * country behind. It only ever raises ground (apart from the notch), keeps well clear of every
 * seat (a crowded map gets a lower, steeper bluff that fits between them), and gives up (null: the
 * spring stays a seep on the bank) where there is no room at all.
 * Deterministic (no rng). Run on the height field after the pads are eased, before it is rasterised.
 */
export function waterfall(h: Float32Array, W: number, biome: string, tanks: { x: number }[]): Ledge | null {
  const p = pond(biome, W);
  if (!p) return null;
  const px = lowestClear(h, W, tanks), level = h[px] - p[0];
  const want = biome === 'hills' ? 66 : biome === 'peaks' ? 96 : 112;
  // The shore to each side: the first column whose ground stands clear of the water.
  const shore = (dir: number): number => { let x = px; while (x > 24 && x < W - 24 && Math.abs(x - px) < p[1] && h[x] > level) x += dir; return x; };
  const sides = [-1, 1].sort((a, b) => h[clamp(shore(a) + a * 60, 0, W - 1)] - h[clamp(shore(b) + b * 60, 0, W - 1)]); // the higher bank first
  // [height of the fall, slope of the bluff's back, clearance from every seat]: the full bluff first.
  for (const [drop, back, pad] of [[want, 0.7, 76], [46, 0.7, 76], [42, 1.5, 62]]) for (const dir of sides) {
    const xs = shore(dir);
    if (h[xs] > level) continue; // the pond runs to its limit on this side: no bank to build on
    const face = xs - dir * Math.min(8, Math.abs(xs - px) >> 1), top = Math.max(124, level - drop);
    if (level - top < 40) continue;
    // Height the bluff asks for, `d` px back from its face: a notch at the lip (the spring's
    // channel, so its water can only go over the edge), a crest, then a slope down (35 degrees: drivable).
    const ask = (d: number): number => (d < 12 ? top + 4 : d <= 30 ? top : top + (d - 30) * back);
    let end = 0, ok = true;
    for (let d = 0; d < 400; d++) {
      const x = face + dir * d;
      if (x < 20 || x > W - 20) { ok = false; break; }
      if (d > 30 && ask(d) >= h[x] && ask(d + 6) >= h[clamp(x + dir * 6, 0, W - 1)]) break; // back down to the ground that was there
      if (!tanks.every((t) => Math.abs(t.x - x) > pad)) { ok = false; break; }
      end = d;
    }
    if (!ok) continue;
    for (let d = 0; d <= end; d++) { const x = face + dir * d; h[x] = d < 12 ? ask(d) : Math.min(h[x], ask(d)); }
    return { x: face + dir * 6, y: Math.round((top + 4) / CELL) * CELL - CELL, dir, foot: level };
  }
  return null;
}

/**
 * Face the bluff behind a waterfall with bare rock: a wedge of its dirt, the full height of the
 * fall at the face and thinning to nothing 26px back, becomes STONE (so the white water reads
 * against grey rock, and the lip has something to be a lip of). It replaces dirt only, and stops
 * just under the pool's surface. Deterministic (no rng). Run after `raster`.
 */
export function rockFace(G: Grid, ledge: Ledge): void {
  const g = G.g, cols = G.cols, rows = G.rows, tall = ledge.foot - ledge.y;
  for (let d = 0; d < 26; d += CELL) {
    const c = ((ledge.x + ledge.dir * (d - 6)) / CELL) | 0; // d = 0 is the face itself
    if (c < 0 || c >= cols) continue;
    let r = 0;
    while (r < rows && !SOLID[g[r * cols + c]]) r++;
    // (ragged along its lower edge: each column ends a few px off the line)
    const deep = ((tall + 8) * (1 - (d / 26) * 0.8) + ((d * 7) % 9)) / CELL;
    for (let k = 0; k < deep && r < rows - 5; k++, r++) { const i = r * cols + c; if (g[i] === DIRT) g[i] = STONE; else if (g[i] !== TURF) break; }
  }
}

/** Water, lava and hollow pockets, kept clear of tank start columns. */
export function features(G: Grid, rng: Rng, biome: string, h: Float32Array, tanks: Tank[], sea: number, coneX: number): void {
  const W = G.W,
    H = G.H;
  const clear = (x: number, pad: number): boolean => tanks.every((t) => Math.abs(t.x - x) > pad);
  const pocket = (t: number, count: number, rx0: number, rx1: number, ry0: number, ry1: number, d0: number, d1: number): void => {
    for (let k = 0, made = 0; k < 30 && made < count; k++) {
      const x = rng.rand(90, W - 90),
        rx = rng.rand(rx0, rx1),
        ry = rng.rand(ry0, ry1),
        y = h[x | 0] + rng.rand(d0, d1);
      if (!clear(x, rx + 50) || y + ry > H - 20) continue;
      blob(G, x, y, rx, ry, t, onlyDirt);
      made++;
    }
  };
  const flood = (level: number, x0: number, x1: number, t: number): void => {
    const g = G.g,
      cols = G.cols,
      rows = G.rows,
      r0 = Math.round(level / CELL);
    for (let c = Math.max(0, (x0 / CELL) | 0); c <= Math.min(cols - 1, (x1 / CELL) | 0); c++)
      for (let r = r0; r < rows && g[r * cols + c] === AIR; r++) g[r * cols + c] = t;
  };
  // Hard stone buried in the dirt: boulders, strata, dikes. It only ever replaces dirt, so the turf
  // cap and every pad stay as they were.
  const stone = (count: number, rx0: number, rx1: number, ry0: number, ry1: number, d0: number, d1: number): void => {
    for (let k = 0; k < Math.round((count * W) / REF); k++) {
      const x = rng.rand(40, W - 40), rx = rng.rand(rx0, rx1), ry = rng.rand(ry0, ry1), y = h[x | 0] + rng.rand(d0, d1) + ry;
      if (y + ry < H - 20) blob(G, x, y, rx, ry, STONE, onlyDirt);
    }
  };
  // A winding tunnel that keeps a set depth under the surface: a cave passage, or a lava tube.
  // It skips the ground under each tank, so nobody starts over a hollow.
  const tube = (t: number, count: number, len0: number, len1: number, d0: number, d1: number, r0: number, r1: number): void => {
    for (let k = 0, made = 0; k < 20 && made < count; k++) {
      const x0 = rng.rand(90, W - 90), len = rng.rand(len0, len1), dir = rng.rand(0, 1) < 0.5 ? -1 : 1, dep = rng.rand(d0, d1), ph = rng.rand(0, 6.283), r = rng.rand(r0, r1);
      const x1 = x0 + dir * len;
      if (x1 < 40 || x1 > W - 40) continue;
      for (let s = 0; s <= len; s += 6) {
        const x = x0 + dir * s, y = h[x | 0] + dep + Math.sin(s / 38 + ph) * 10;
        if (y + r < H - 20 && clear(x, 44)) blob(G, x, y, r * 1.5, r, t, onlyDirt);
      }
      made++;
    }
  };
  // --- Places to go, for tanks: caves to drive into and stone bridges to drive over. Both keep
  // 70px clear of every seat. ---
  const HIGH = 26, cells = G.g, cols = G.cols, rows = G.rows;
  const surface = (c: number): number => { let r = 0; while (r < rows && cells[r * cols + c] === AIR) r++; return r; };
  const dry = (c: number, fr: number): boolean => {
    for (let r = Math.max(0, fr - HIGH / CELL - 5); r <= Math.min(rows - 1, fr + 5); r++) { const v = cells[r * cols + c]; if (v === WATER || v === LAVA) return false; }
    return true;
  };
  // Clear one column of a passage whose floor is row `fr`: under a roof, or (open) from the surface down.
  const bore = (c: number, fr: number, open: boolean): void => {
    const top = surface(c);
    if (top >= fr) return; // the ground is already below the floor here
    for (let r = open ? top : Math.max(top, fr - HIGH / CELL); r < fr; r++) if (cells[r * cols + c] !== ROCK) cells[r * cols + c] = AIR;
    for (let r = fr; r < fr + 3 && r < rows - 5; r++) if (SOLID[cells[r * cols + c]]) cells[r * cols + c] = TURF; // never paint a floor over a void
    if (open) for (let px = c * CELL; px < (c + 1) * CELL && px < W; px++) h[px] = fr * CELL;
  };
  // A natural stone bridge: a turfed slab laid rim to rim over a pit, crater or gulch 44-120px
  // wide and at least 30px deep. Drive over it, or shelter under it. (Not a tunnel through a
  // hill: in this side view that leaves the hilltop hanging in the air.)
  const span = (count: number): void => {
    const gaps: [number, number][] = [];
    for (let x0 = 50; x0 < W - 170; x0 += 6) for (let w = 44; w <= 120; w += 8) {
      const x1 = x0 + w;
      if (Math.abs(h[x1] - h[x0]) > w * 0.2 || !clear((x0 + x1) / 2, w / 2 + 70)) continue;
      let dip = 0, low = true;
      for (let x = x0 + 4; x < x1 - 3; x++) { const d = h[x] - (h[x0] + ((h[x1] - h[x0]) * (x - x0)) / w); if (d < 6) low = false; dip = Math.max(dip, d); }
      if (low && dip >= 30) { gaps.push([x0, x1]); break; }
    }
    const laid: number[] = [];
    for (let k = 0; k < 12 && laid.length < count && gaps.length; k++) {
      const [x0, x1] = gaps[Math.min(gaps.length - 1, (rng.rand(0, 1) * gaps.length) | 0)];
      if (laid.some((d) => Math.abs(d - x0) < 160)) continue;
      const y0 = h[x0], y1 = h[x1];
      for (let c = Math.ceil(x0 / CELL); c * CELL <= x1; c++) {
        const top = Math.round((y0 + ((y1 - y0) * (c * CELL - x0)) / (x1 - x0)) / CELL);
        // (the three columns at each end run down to the rim as an abutment, so the slab is joined to it)
        const end = c - Math.ceil(x0 / CELL) < 3 || (c + 3) * CELL > x1;
        for (let r = top; r < rows - 5 && (r < top + 5 || (end && r < top + 24)); r++) { if (cells[r * cols + c] === AIR) cells[r * cols + c] = r < top + 3 ? TURF : STONE; else if (r >= top + 5) break; }
        for (let px = c * CELL; px < (c + 1) * CELL && px < W; px++) if (h[px] > top * CELL) h[px] = top * CELL;
      }
      laid.push(x0);
    }
  };
  // A cave at the foot of a cliff or hillside: a level gallery driven 60-120px in, open at one end.
  // Shelter you can drive into; the roof is the cliff itself.
  const cave = (count: number): void => {
    const feet: [number, number][] = [];
    for (let x = 60; x < W - 60; x += 4) for (const dir of [-1, 1]) {
      // the foot of a cliff, or of a hillside that climbs 40px within 80 (which gets a cutting first)
      if ((h[x + dir * 14] < h[x] - 34 || h[x + dir * 80] < h[x] - 40) && Math.abs(h[x - dir * 14] - h[x]) < 10 && clear(x, 70) && clear(x + dir * 80, 70)) feet.push([x, dir]);
    }
    const dug: number[] = [];
    for (let k = 0; k < 12 && dug.length < count && feet.length; k++) {
      const [x, dir] = feet[Math.min(feet.length - 1, (rng.rand(0, 1) * feet.length) | 0)], fr = Math.round(h[x] / CELL), deep = rng.rand(60, 120);
      if (dug.some((d) => Math.abs(d - x) < 140) || h[x] > H - 30 || (sea && h[x] > sea - 8)) continue;
      // Plan it first: an open cutting (up to 90px) until 10px of rock stands overhead, then the
      // gallery. Nothing is dug unless at least 30px of it ends up under cover.
      const plan: [number, boolean][] = [];
      // It must end in solid rock: a gallery that comes out the far side of a crag is a tunnel, and
      // in this side view a tunnel leaves the rock above it hanging in the air.
      let roofed = 0, sound = true;
      for (let s = 0; roofed * CELL <= deep + 16; s += CELL) {
        const xx = x + dir * s, c = (xx / CELL) | 0, over = fr - HIGH / CELL - surface(c);
        // ...and through untouched rock: breaking into another cave or a pocket would join them into a tunnel
        // (so no void anywhere from 10px above the gallery, or from the surface of a cutting, to 10px under the floor)
        let fresh = true;
        for (let r = Math.max(surface(c), fr - HIGH / CELL - 5); r < Math.min(rows, fr + 5); r++) if (cells[r * cols + c] === AIR) fresh = false;
        if (xx < 20 || xx > W - 20 || !dry(c, fr) || !fresh || (over < 5 && (roofed > 0 || s > 90))) { sound = false; break; }
        if (roofed * CELL <= deep) plan.push([c, over < 5]); // the last 16px are only checked, not dug
        if (over >= 5) roofed++;
      }
      if (!sound || roofed < 15) continue;
      for (const [c, open] of plan) bore(c, fr, open);
      dug.push(x);
    }
  };
  const lowest = (): number => lowestClear(h, W, tanks);
  if (biome === 'hills') {
    const x = lowest(), [up, half] = pond(biome, W)!;
    flood(h[x] - up, x - half, x + half, WATER);
    pocket(WATER, 2, 40, 80, 12, 20, 60, 120);
    pocket(AIR, 1, 40, 70, 12, 18, 50, 100);
    stone(4, 14, 30, 10, 20, 20, 100); // boulders
    span(1);
    cave(1);
  } else if (biome === 'mesa') {
    pocket(AIR, 3, 40, 90, 12, 22, 46, 120);
    pocket(WATER, 1, 40, 60, 10, 16, 70, 120);
    stone(4, 70, 150, 3, 6, 14, 90); // caprock strata
    span(1);
    cave(3);
  } else if (biome === 'peaks') {
    const x = lowest(), [up, half] = pond(biome, W)!;
    flood(h[x] - up, x - half, x + half, WATER);
    pocket(AIR, 1, 40, 70, 12, 18, 60, 120);
    stone(4, 18, 34, 30, 60, 40, 90); // granite cores
    span(1);
    cave(2);
  } else if (biome === 'islands') {
    flood(sea, 0, W - 1, WATER);
    stone(4, 30, 60, 5, 9, 12, 44); // reef rock
    pocket(AIR, 2, 30, 50, 9, 13, 40, 80); // sea caves
    cave(1);
  } else if (biome === 'canyon') {
    const x = lowest(), [up, half] = pond(biome, W)!;
    flood(h[x] - up, x - half, x + half, WATER);
    pocket(LAVA, 1, 60, 100, 12, 18, 150, 200);
    pocket(AIR, 1, 40, 70, 12, 18, 50, 90);
    stone(5, 90, 170, 3, 5, 18, 150); // banded strata
    span(1);
    cave(3); // cliff dwellings in the canyon walls
  } else if (biome === 'caldera') {
    let rim = H;
    for (let x = Math.max(0, coneX - 90) | 0; x < Math.min(W, coneX + 90); x++) if (h[x] < rim) rim = h[x];
    flood(rim + 22, coneX - 70, coneX + 70, LAVA);
    blob(G, coneX, Math.min(H - 60, h[coneX | 0] + 150), (130 * W) / REF, 20, LAVA, onlyDirt);
    pocket(LAVA, 1, 40, 70, 10, 14, 80, 130);
    stone(5, 5, 9, 40, 80, 30, 90); // obsidian dikes
    tube(LAVA, 2, 120, 220, 90, 130, 5, 7); // lava tubes
    span(1);
    cave(1);
  } else if (biome === 'moon') {
    pocket(AIR, 4, 50, 110, 10, 18, 44, 120);
    stone(5, 10, 22, 8, 16, 16, 100); // meteorites
    span(2); // over craters and rilles
    cave(2);
  }
}

/**
 * Solid ground has no physics, so anything a cave, pocket or bridge has cut off from the rest
 * would hang in the air for the whole match. Remove every solid cell that is not joined (4-way,
 * through ground or standing liquid) to the bedrock floor, then re-turf any column whose top went
 * with it and lower `h` to match. Deterministic (no rng). Run after `features`.
 */
export function dropFloaters(G: Grid, h: Float32Array): void {
  const g = G.g, cols = G.cols, rows = G.rows, seen = new Uint8Array(g.length), stack: number[] = [];
  for (let c = 0; c < cols; c++) { const i = (rows - 1) * cols + c; seen[i] = 1; stack.push(i); }
  while (stack.length) {
    const i = stack.pop()!, c = i % cols;
    if (i >= cols && !seen[i - cols] && g[i - cols] !== AIR) { seen[i - cols] = 1; stack.push(i - cols); }
    if (i + cols < g.length && !seen[i + cols] && g[i + cols] !== AIR) { seen[i + cols] = 1; stack.push(i + cols); }
    if (c > 0 && !seen[i - 1] && g[i - 1] !== AIR) { seen[i - 1] = 1; stack.push(i - 1); }
    if (c < cols - 1 && !seen[i + 1] && g[i + 1] !== AIR) { seen[i + 1] = 1; stack.push(i + 1); }
  }
  for (let c = 0; c < cols; c++) {
    let cut = false;
    for (let r = 0; r < rows; r++) { const i = r * cols + c; if (!seen[i] && SOLID[g[i]]) { g[i] = AIR; cut = true; } }
    if (!cut) continue;
    let top = 0;
    while (top < rows && !SOLID[g[top * cols + c]]) top++;
    for (let r = top; r < top + 3 && r < rows - 5; r++) if (g[r * cols + c] === DIRT) g[r * cols + c] = TURF;
    for (let x = c * CELL; x < (c + 1) * CELL && x < h.length; x++) if (h[x] < top * CELL) h[x] = top * CELL;
  }
}

/**
 * Give every tank dry ground to start on. Ponds, rivers and the caldera's lava lake are flooded
 * after the seats are laid out, and can spread over a seat's pad (on a crowded map there may be
 * nowhere clear to put them). Where liquid stands on a pad, raise the pad into an islet clear of
 * the surface, and record the new height in `h` so the tank is set down on top of it.
 * Deterministic (no rng). Run after `features`, before `makeSources`.
 */
export function dryPads(G: Grid, h: Float32Array, tanks: { x: number }[]): void {
  const g = G.g, cols = G.cols, rows = G.rows, HALF = 34;
  for (const t of tanks) {
    const c0 = Math.max(0, ((t.x - HALF) / CELL) | 0), c1 = Math.min(cols - 1, ((t.x + HALF) / CELL) | 0);
    // The highest open liquid surface over the pad (liquid sealed underground doesn't count).
    let top = rows;
    for (let c = c0; c <= c1; c++) {
      for (let r = 0; r < rows; r++) {
        const v = g[r * cols + c];
        if (v === AIR) continue;
        if ((v === WATER || v === LAVA) && r < top) top = r;
        break;
      }
    }
    if (top >= rows) continue;
    const deck = Math.max(4, top - 4); // 8px above the surface: clear of water, and of lava's heat
    for (let c = c0; c <= c1; c++) {
      // the last few columns step down, so the islet has shoulders rather than sheer sides
      const lip = Math.max(0, 5 - Math.min(c - c0, c1 - c)), first = deck + lip;
      for (let r = first; r < rows; r++) {
        const i = r * cols + c, v = g[i];
        if (v !== AIR && v !== WATER && v !== LAVA) break;
        g[i] = r < first + 3 ? TURF : DIRT;
      }
      for (let x = c * CELL; x < (c + 1) * CELL && x < h.length; x++) if (h[x] > first * CELL) h[x] = first * CELL;
    }
  }
}

/**
 * Living springs and vents: points that keep a biome's water/lava feature topped up turn to turn,
 * so a pond blasted dry fills back in and a volcano re-wells its lava. Deterministic (no rng).
 * Run after `features`, when the liquids are already in the grid, so `target` is their initial volume.
 */
export function makeSources(G: Grid, biome: string, h: Float32Array, tanks: Tank[], coneX: number, ledge?: Ledge | null): LiquidSource[] {
  const W = G.W, H = G.H, cols = G.cols, rows = G.rows, g = G.g, out: LiquidSource[] = [];
  const lowest = (): number => lowestClear(h, W, tanks);
  const count = (t: number, b: [number, number, number, number]): number => {
    let n = 0;
    for (let r = Math.max(0, b[1]); r <= Math.min(rows - 1, b[3]); r++)
      for (let c = Math.max(0, b[0]); c <= Math.min(cols - 1, b[2]); c++) if (g[r * cols + c] === t) n++;
    return n;
  };
  // A spring that feeds the pool: from the lip of its waterfall where the map has one (see
  // waterfall()), otherwise welling out of the higher hillside so it runs down into the pool.
  const spring = (px: number, half: number): void => {
    const box: [number, number, number, number] = [((px - half) / CELL) | 0, ((h[px | 0] - 48) / CELL) | 0, ((px + half) / CELL) | 0, rows - 1];
    const dir = h[clamp(px - half, 0, W - 1) | 0] < h[clamp(px + half, 0, W - 1) | 0] ? -1 : 1;
    // (no falls: a seep on the higher bank, a few px up from the waterline, that trickles in)
    let ex = px | 0;
    const level = h[ex] - p![0];
    while (ex > 44 && ex < W - 44 && Math.abs(ex - px) < half && h[ex] > level - 8) ex += dir;
    const at = ledge ? { x: ledge.x, y: ledge.y } : { x: ex, y: h[ex] - 4 };
    // (a pad raised over it, or a bridge laid across, since `h` was taken: come out on top of that)
    if (g[Math.min(rows - 1, (at.y / CELL) | 0) * cols + ((at.x / CELL) | 0)] !== AIR) { let r = 0; while (r < rows && g[r * cols + ((at.x / CELL) | 0)] === AIR) r++; at.y = Math.min(at.y, r * CELL - CELL); }
    out.push({ ...at, t: WATER, target: count(WATER, box), box, cap: count(WATER, [0, 0, cols - 1, rows - 1]) + 700 });
  };
  const p = pond(biome, W);
  if (p) spring(lowest(), p[1]);
  else if (biome === 'caldera') {
    const px = Math.round(coneX);
    let rim = H;
    for (let x = Math.max(0, px - 90) | 0; x < Math.min(W, px + 90); x++) if (h[x] < rim) rim = h[x];
    const box: [number, number, number, number] = [((px - 80) / CELL) | 0, (rim / CELL) | 0, ((px + 80) / CELL) | 0, rows - 1];
    out.push({ x: px, y: rim + 14, t: LAVA, target: count(LAVA, box), box, vent: true });
  }
  return out;
}


// The land as something that moves: running water, cave-ins and tides.
// Pure grid functions (no RNG, no game state), so they are deterministic and testable on their own.

import { AIR, ROCK, LOOSE, WATER, LAVA, CELL, SOLID } from './constants.ts';
import { touch } from './grid.ts';
import type { Grid, Stream, Box } from './types.ts';

/** How far (cells) running water looks along level ground for somewhere lower to go. */
const REACH = 40;
/** A straight drop at least this tall (px) is a waterfall rather than part of a cascade. */
export const FALL_PX = 14;

const wet = (t: number): boolean => t === WATER || t === LAVA;

/**
 * Follow water welling up at (x, y) to wherever it ends: it drops through open air, and on solid
 * ground runs toward the nearest lower spot within REACH. It ends when it joins standing liquid
 * (`pool`), or on ground with nowhere lower to go (it soaks in there, and a pool will grow). The
 * path is traced from the grid as it is now, so blast the cliff or cut a channel and the water
 * takes the new way down. Returns null when the spring is buried.
 */
export function traceStream(G: Grid, x: number, y: number, t: number): Stream | null {
  const g = G.g, cols = G.cols, rows = G.rows;
  let c = Math.min(cols - 1, Math.max(0, (x / CELL) | 0)), r = Math.min(rows - 2, Math.max(0, (y / CELL) | 0));
  const px = (cc: number): number => cc * CELL + 1;
  // The spring pushes up through a little cover (or its own pool); buried deeper than that it is plugged.
  for (let k = 0; g[r * cols + c] !== AIR; k++, r--) {
    if (r <= 0 || (k >= 8 && !wet(g[r * cols + c])) || k >= 60) return null;
  }
  const raw: number[] = [px(c), px(r)];
  let dir = 0, falling = false, pool = false;
  for (let n = 0; n < rows * 3; n++) {
    if (r >= rows - 1) break;
    const b = g[(r + 1) * cols + c];
    if (b === AIR) { if (!falling) { raw.push(px(c), px(r)); falling = true; } r++; continue; }
    if (wet(b)) { pool = true; break; }
    // Solid underfoot: which way is down?
    let found = 0, far = REACH + 1, side = false;
    for (const d of dir ? [dir, -dir] : [-1, 1]) {
      for (let s = 1; s <= REACH && s < far; s++) {
        const cc = c + d * s;
        if (cc < 0 || cc >= cols) break;
        const v = g[r * cols + cc];
        if (wet(v)) { found = d; far = s; side = true; break; }
        if (v !== AIR) break;
        const vb = g[(r + 1) * cols + cc];
        if (vb === AIR || wet(vb)) { found = d; far = s; side = false; break; }
      }
    }
    if (!found) break;
    if (falling) { raw.push(px(c), px(r)); falling = false; }
    if (side) { c += found * (far - 1); pool = true; break; } // it runs into the side of a pool
    c += found * far; dir = found;
  }
  raw.push(px(c), px(r));
  // Tidy the path: a slope comes out of the walk above as a staircase of 2px steps. Drop every
  // corner that sits within ~2px of the line through its neighbours, but never the ends of a real fall.
  const fall = (i: number, p: number[]): boolean => Math.abs(p[i + 2] - p[i]) < 1 && p[i + 3] - p[i + 1] >= FALL_PX;
  const pts: number[] = [raw[0], raw[1]];
  for (let i = 2; i + 3 < raw.length; i += 2) {
    const ax = pts[pts.length - 2], ay = pts[pts.length - 1], bx = raw[i], by = raw[i + 1], cx = raw[i + 2], cy = raw[i + 3];
    if (bx === ax && by === ay) continue;
    const len = Math.hypot(cx - ax, cy - ay) || 1, off = Math.abs((cx - ax) * (ay - by) - (ax - bx) * (cy - ay)) / len;
    const keep = off > 2.2 || (Math.abs(bx - ax) < 1 && by - ay >= FALL_PX) || fall(i, raw);
    if (keep) pts.push(bx, by);
  }
  const lx = raw[raw.length - 2], ly = raw[raw.length - 1];
  if (pts.length < 4 || lx !== pts[pts.length - 2] || ly !== pts[pts.length - 1]) pts.push(lx, ly);
  return { pts, t, ex: lx, ey: ly, pool };
}

/** True when (x, y) is within `pad` px of the stream's water. */
export function onStream(st: Stream, x: number, y: number, pad: number): boolean {
  const p = st.pts, pad2 = pad * pad;
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i], ay = p[i + 1], sx = p[i + 2] - ax, sy = p[i + 3] - ay, l2 = sx * sx + sy * sy;
    const u = l2 ? Math.min(1, Math.max(0, ((x - ax) * sx + (y - ay) * sy) / l2)) : 0, dx = x - (ax + sx * u), dy = y - (ay + sy * u);
    if (dx * dx + dy * dy <= pad2) return true;
  }
  return false;
}

/** The tallest straight drop on a stream (px): its waterfall, if it has one. */
export function tallestFall(st: Stream): number {
  let best = 0;
  for (let i = 0, p = st.pts; i + 3 < p.length; i += 2) if (Math.abs(p[i + 2] - p[i]) < 1) best = Math.max(best, p[i + 3] - p[i + 1]);
  return best;
}

let seenBuf = new Uint8Array(0), stackBuf = new Int32Array(0);

/**
 * Cave-ins. Solid ground has no physics of its own, so a ledge, bridge or hilltop whose support has
 * been blasted away would hang in the air for the rest of the match. This finds every solid cell
 * that is no longer joined (4-way, through ground or standing liquid) to the bedrock floor and
 * turns it into LOOSE rubble, which the solver then drops and piles up (and which can bury a tank
 * under it). Returns how many cells let go and the box they were in, or null when all is sound.
 */
export function collapse(G: Grid): { n: number; box: Box } | null {
  const g = G.g, cols = G.cols, rows = G.rows, size = g.length;
  if (seenBuf.length !== size) { seenBuf = new Uint8Array(size); stackBuf = new Int32Array(size); } else seenBuf.fill(0);
  const seen = seenBuf, stack = stackBuf;
  let sp = 0;
  for (let c = 0; c < cols; c++) { const i = (rows - 1) * cols + c; seen[i] = 1; stack[sp++] = i; }
  while (sp) {
    const i = stack[--sp], c = i % cols;
    if (i >= cols && !seen[i - cols] && g[i - cols] !== AIR) { seen[i - cols] = 1; stack[sp++] = i - cols; }
    if (i + cols < size && !seen[i + cols] && g[i + cols] !== AIR) { seen[i + cols] = 1; stack[sp++] = i + cols; }
    if (c > 0 && !seen[i - 1] && g[i - 1] !== AIR) { seen[i - 1] = 1; stack[sp++] = i - 1; }
    if (c < cols - 1 && !seen[i + 1] && g[i + 1] !== AIR) { seen[i + 1] = 1; stack[sp++] = i + 1; }
  }
  let n = 0, c0 = cols, c1 = -1, r0 = rows, r1 = -1;
  for (let r = 0; r < rows - 5; r++) for (let c = 0, i = r * cols; c < cols; c++, i++) {
    const t = g[i];
    if (seen[i] || !SOLID[t] || t === LOOSE || t === ROCK) continue;
    g[i] = LOOSE; n++;
    if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
  }
  if (!n) return null;
  touch(G, c0 - 1, r0 - 1, c1 + 1, r1 + 1);
  return { n, box: [c0, r0, c1, r1] };
}

/**
 * The tide: move the open sea's surface from row `from` to row `to` (rows count downward, so a
 * smaller `to` is a higher tide). Coming in, it fills everything open to the sky below the new
 * waterline, exactly as the map's sea was first laid (so a crater dug below the tide line floods:
 * the sea comes up through the sand). Going out, it draws the sea down and leaves the shallows dry;
 * a pond standing above the old waterline is not the sea and is left alone.
 */
export function setSea(G: Grid, from: number, to: number): void {
  const g = G.g, cols = G.cols, rows = G.rows;
  if (from === to) return;
  const top = new Int16Array(cols);
  for (let c = 0; c < cols; c++) { let r = 0; while (r < rows && g[r * cols + c] === AIR) r++; top[c] = r; }
  if (to < from) {
    for (let c = 0; c < cols; c++) for (let r = to; r < top[c]; r++) g[r * cols + c] = WATER;
  } else {
    for (let c = 0; c < cols; c++) {
      if (top[c] >= to || top[c] < from - 3 || g[top[c] * cols + c] !== WATER) continue;
      for (let r = top[c]; r < to && g[r * cols + c] === WATER; r++) g[r * cols + c] = AIR;
    }
  }
  touch(G, 0, Math.max(0, Math.min(from, to) - 4), cols - 1, Math.min(rows - 1, Math.max(from, to) + 2));
}

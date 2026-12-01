// The living scenery: everything that moves in a map without being part of the match. Running
// water (the engine's streams and waterfalls, with their mist, spray and rainbow), light on the
// water, lava glow and the volcano's plume, birds, fireflies, fish, tumbleweeds, shooting stars
// and the aurora.
//
// Purely cosmetic and render-side: it reads the engine (grid, streams, wind, time) and never
// writes to it, and its randomness is its own, so nothing here can touch a seeded match. Under
// reduced motion it draws the still parts (water, glow) and leaves the creatures out.

import { CELL, AIR, WATER, LAVA, H, REF } from '../engine/constants.ts';
import { FALL_PX } from '../engine/flow.ts';
import type { Engine } from '../engine/engine.ts';
import type { Stream } from '../engine/types.ts';
import type { TerrainCache } from './terrain.ts';
import type { Sprites } from './sprites.ts';

interface Bird { dx: number; dy: number; ph: number }
interface Flock { x: number; y: number; v: number; birds: Bird[]; scare: number; circle: boolean; a: number }
interface Fly { x: number; h: number; ph: number; sp: number; r: number }
interface Weed { x: number; y: number; vx: number; vy: number; rot: number; r: number; stuck: number }
interface Shoot { x: number; y: number; vx: number; vy: number; t: number; life: number }
interface Fish { x: number; y: number; dir: number; t: number }
interface Spray { x: number; y: number; vx: number; vy: number; t: number; life: number }
interface Bubble { x: number; y: number; r: number; t: number }

const TAU = 6.2832;

/** A firefly's light: a small soft yellow-green bloom. Built on first use. */
let spark: HTMLCanvasElement | null = null;
function flyGlow(): HTMLCanvasElement {
  if (spark) return spark;
  spark = document.createElement('canvas'); spark.width = spark.height = 32;
  const c = spark.getContext('2d')!, g = c.createRadialGradient(16, 16, 0.5, 16, 16, 16);
  g.addColorStop(0, 'rgba(250,255,200,1)'); g.addColorStop(0.25, 'rgba(206,255,110,.6)'); g.addColorStop(1, 'rgba(150,230,60,0)');
  c.fillStyle = g; c.fillRect(0, 0, 32, 32);
  return spark;
}

/** Lava light: a soft orange bloom drawn with ordinary blending, so it stays orange against a
 *  bright sky (the additive glow sprite burns out to white there). Built on first use. */
let heat: HTMLCanvasElement | null = null;
function heatGlow(): HTMLCanvasElement {
  if (heat) return heat;
  heat = document.createElement('canvas'); heat.width = heat.height = 64;
  const c = heat.getContext('2d')!, g = c.createRadialGradient(32, 32, 1, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,196,110,.75)'); g.addColorStop(0.35, 'rgba(255,132,48,.42)'); g.addColorStop(1, 'rgba(255,96,30,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  return heat;
}
const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

export class Ambient {
  private gen = -1;
  private last = 0;
  private frame = 0;
  /** Per column: the row of open liquid (what you see from above), or -1; and which liquid. */
  private wtop = new Int16Array(0);
  private wkind = new Uint8Array(0);
  private flock: Flock | null = null;
  private flockIn = 4;
  private flies: Fly[] = [];
  private weeds: Weed[] = [];
  private shoots: Shoot[] = [];
  private shootIn = 3;
  private fish: Fish[] = [];
  private fishIn = 5;
  private spray: Spray[] = [];
  private bubbles: Bubble[] = [];
  private bubbleIn = 0.5;
  private satX = -1;

  /** Advance the scenery to the engine's clock. Call once a frame, before the two draw passes. */
  step(eng: Engine, C: TerrainCache): void {
    const S = eng.S, G = eng.G, W = eng.W, T = S.time;
    if (this.gen !== eng.gen || this.wtop.length !== G.cols) this.reset(eng, C);
    const dt = Math.min(0.05, Math.max(0, T - this.last));
    this.last = T;
    if (this.frame++ % 6 === 0) this.scan(eng);
    if (eng.reduced || dt <= 0) return;
    const biome = S.env.biome, time = S.env.time, wx = S.env.weather, calm = wx === 'clear' || wx === 'fog' || wx === 'meteors';

    // Birds: a flock crosses now and then by day, and bolts when something goes off. Vultures
    // wheel over the desert instead.
    const birdy = biome !== 'moon' && biome !== 'caldera' && time !== 'night' && time !== 'space' && calm;
    if (this.flock) {
      const f = this.flock;
      if (S.shake > 5) f.scare = 1;
      if (f.circle) { f.a += dt * (0.35 + f.scare * 1.2); f.y -= f.scare * 46 * dt; if (f.y < -40) this.flock = null; }
      else { f.x += f.v * (1 + f.scare * 1.6) * dt; f.y -= f.scare * 70 * dt; if (f.x < -80 || f.x > W + 80 || f.y < -40) this.flock = null; }
    } else if (birdy && (this.flockIn -= dt) <= 0) {
      this.flockIn = rnd(7, 16);
      const circle = biome === 'mesa' || (biome === 'canyon' && Math.random() < 0.5), dir = Math.random() < 0.5 ? -1 : 1, n = circle ? 2 + ((Math.random() * 2) | 0) : 3 + ((Math.random() * 5) | 0);
      this.flock = {
        x: circle ? rnd(W * 0.25, W * 0.75) : dir > 0 ? -60 : W + 60, y: rnd(60, 170), v: dir * rnd(44, 72), scare: 0, circle, a: rnd(0, TAU),
        birds: Array.from({ length: n }, (_b, i) => ({ dx: circle ? rnd(34, 70) : -Math.ceil(i / 2) * 15 * dir, dy: circle ? rnd(8, 18) : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 7, ph: rnd(0, TAU) })),
      };
    }

    // Tumbleweeds bowl along with the wind, hop what they can and start again when they can't.
    for (const w of this.weeds) {
      const col = Math.min(G.cols - 1, Math.max(0, (w.x / CELL) | 0)), ground = C.top[col] * CELL, push = S.wind * 2.4;
      w.vx += (push - w.vx) * Math.min(1, dt * 0.8); w.vy += 420 * dt;
      w.x += w.vx * dt; w.y += w.vy * dt; w.rot += (w.vx / w.r) * dt;
      if (w.y >= ground - w.r) {
        const ahead = C.top[Math.min(G.cols - 1, Math.max(0, ((w.x + Math.sign(w.vx || 1) * 6) / CELL) | 0))] * CELL;
        w.y = ground - w.r;
        w.vy = ground - ahead > 5 ? -150 : Math.abs(w.vx) > 12 ? -rnd(30, 80) : 0;
        if (ground - ahead > 26) { w.vx *= -0.2; w.stuck += 0.5; }
      }
      w.stuck = Math.abs(w.vx) < 4 ? w.stuck + dt : Math.max(0, w.stuck - dt * 0.2);
      if (w.x < -20 || w.x > W + 20 || this.wtop[col] >= 0 || (w.stuck > 3 && Math.abs(S.wind) > 3)) this.seedWeed(w, eng, C, false);
    }

    // Shooting stars, and (from the Moon) a satellite going over.
    const starry = time === 'night' || time === 'space';
    if (starry && wx !== 'storm' && wx !== 'rain' && (this.shootIn -= dt) <= 0) {
      this.shootIn = rnd(3.5, 9);
      const dir = Math.random() < 0.5 ? -1 : 1;
      this.shoots.push({ x: rnd(W * 0.1, W * 0.9), y: rnd(14, 190), vx: dir * rnd(300, 520), vy: rnd(90, 210), t: 0, life: rnd(0.45, 0.9) });
    }
    { const a = this.shoots; let n = 0; for (const q of a) { q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.t < q.life) a[n++] = q; } a.length = n; }
    if (time === 'space') { this.satX += 26 * dt; if (this.satX > W + 600) this.satX = -40; }

    // Fish: now and then one clears the water where it is deep enough.
    const fishy = biome !== 'caldera' && biome !== 'moon' && wx !== 'snow';
    if (fishy && (this.fishIn -= dt) <= 0) {
      this.fishIn = rnd(4, 11);
      for (let k = 0; k < 8; k++) {
        const c = (Math.random() * G.cols) | 0, r = this.wtop[c];
        if (r < 0 || this.wkind[c] !== WATER || r + 7 >= G.rows || G.g[(r + 7) * G.cols + c] !== WATER) continue;
        this.fish.push({ x: c * CELL, y: r * CELL, dir: Math.random() < 0.5 ? -1 : 1, t: 0 });
        break;
      }
    }
    { const a = this.fish; let n = 0; for (const q of a) { q.t += dt; if (q.t < 1.1) a[n++] = q; } a.length = n; }

    // Lava bubbles: a dome swells on an open surface, holds, and bursts.
    if ((this.bubbleIn -= dt) <= 0 && this.bubbles.length < 10) {
      this.bubbleIn = rnd(0.12, 0.5);
      for (let k = 0; k < 6; k++) {
        const c = 2 + ((Math.random() * (G.cols - 4)) | 0);
        if (this.wtop[c] < 0 || this.wkind[c] !== LAVA || this.wtop[c - 2] !== this.wtop[c] || this.wtop[c + 2] !== this.wtop[c]) continue;
        this.bubbles.push({ x: c * CELL + 1, y: this.wtop[c] * CELL, r: rnd(2.4, 5.2), t: 0 });
        break;
      }
    }
    { const a = this.bubbles; let n = 0; for (const q of a) { q.t += dt; if (q.t < 1.5) a[n++] = q; } a.length = n; }

    // Spray thrown up where a waterfall lands.
    for (const st of eng.streams) {
      if (st.frozen) continue;
      for (let i = 0, p = st.pts; i + 3 < p.length; i += 2) {
        if (Math.abs(p[i + 2] - p[i]) >= 1 || p[i + 3] - p[i + 1] < FALL_PX || this.spray.length > 90) continue;
        const tall = Math.min(1, (p[i + 3] - p[i + 1]) / 90);
        for (let k = 0; k < 2; k++) if (Math.random() < 0.6 + tall * 0.4) this.spray.push({ x: p[i + 2] + rnd(-4, 4), y: p[i + 3], vx: rnd(-46, 46) * (0.5 + tall), vy: -rnd(30, 110) * (0.5 + tall), t: 0, life: rnd(0.35, 0.8) });
      }
    }
    { const a = this.spray; let n = 0; for (const q of a) { q.t += dt; q.vy += 360 * dt; q.x += q.vx * dt; q.y += q.vy * dt; if (q.t < q.life) a[n++] = q; } a.length = n; }
  }

  private reset(eng: Engine, C: TerrainCache): void {
    const S = eng.S, G = eng.G, W = eng.W, biome = S.env.biome, time = S.env.time;
    this.gen = eng.gen; this.last = S.time; this.frame = 0;
    this.wtop = new Int16Array(G.cols).fill(-1); this.wkind = new Uint8Array(G.cols);
    this.flock = null; this.flockIn = rnd(2, 6); this.shoots = []; this.shootIn = rnd(1, 4); this.fish = []; this.fishIn = rnd(2, 6); this.spray = []; this.bubbles = []; this.satX = rnd(0, W);
    // Fireflies come out at dusk and after dark, wherever something grows.
    const glowy = (time === 'night' || time === 'dusk') && (biome === 'hills' || biome === 'canyon' || biome === 'islands' || biome === 'mesa');
    this.flies = glowy ? Array.from({ length: Math.round((18 * W) / REF) }, () => ({ x: rnd(10, W - 10), h: rnd(8, 46), ph: rnd(0, TAU), sp: rnd(0.7, 1.6), r: rnd(8, 22) })) : [];
    this.weeds = biome === 'mesa' || biome === 'canyon' ? Array.from({ length: 2 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, rot: 0, r: rnd(5, 7.5), stuck: 0 })) : [];
    for (const w of this.weeds) this.seedWeed(w, eng, C, true);
    this.scan(eng);
  }

  /** Put a tumbleweed down: anywhere to begin with, later at the edge the wind blows in from. */
  private seedWeed(w: Weed, eng: Engine, C: TerrainCache, anywhere: boolean): void {
    const W = eng.W, wind = eng.S.wind;
    w.x = anywhere || !wind ? rnd(40, W - 40) : wind > 0 ? -10 : W + 10;
    w.y = C.top[Math.min(eng.G.cols - 1, Math.max(0, (w.x / CELL) | 0))] * CELL - w.r; w.vx = 0; w.vy = 0; w.stuck = 0;
  }

  /** Find the open liquid surface in every column. */
  private scan(eng: Engine): void {
    const G = eng.G, g = G.g, cols = G.cols, rows = G.rows, wtop = this.wtop, wkind = this.wkind;
    for (let c = 0; c < cols; c++) {
      let r = 0;
      while (r < rows && g[r * cols + c] === AIR) r++;
      const t = r < rows ? g[r * cols + c] : 0;
      if (t === WATER || t === LAVA) { wtop[c] = r; wkind[c] = t; } else wtop[c] = -1;
    }
  }

  /** In the sky itself, behind the clouds and the far ridges: aurora, sun shafts, shooting stars. */
  sky(ctx: CanvasRenderingContext2D, eng: Engine): void {
    const S = eng.S, W = eng.W, T = S.time, reduced = eng.reduced, time = S.env.time, biome = S.env.biome;

    // Aurora over the Peaks after dark: slow green and violet curtains.
    if (biome === 'peaks' && (time === 'night' || time === 'dusk') && S.env.weather !== 'storm') {
      const k = time === 'night' ? 1 : 0.55, t = reduced ? 0 : T;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let b = 0; b < 3; b++) {
        const y0 = 34 + b * 30, tall = 120 - b * 16, g = ctx.createLinearGradient(0, y0 - 30, 0, y0 + tall);
        const rgb = b === 1 ? '170,120,255' : '110,255,180';
        g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(0.3, `rgba(${rgb},${0.2 * k})`); g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g; ctx.beginPath();
        const top = (x: number): number => y0 + Math.sin(x * 0.0042 + t * 0.13 + b * 2.1) * 22 + Math.sin(x * 0.0127 - t * 0.21 + b) * 9;
        ctx.moveTo(0, top(0));
        for (let x = 24; x <= W + 24; x += 24) ctx.lineTo(x, top(x));
        for (let x = W + 24; x >= 0; x -= 24) ctx.lineTo(x, top(x) + tall * (0.75 + 0.25 * Math.sin(x * 0.02 + t * 0.6 + b * 3)));
        ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    // Low sun: a few faint shafts of light fanning out from it.
    if ((time === 'dawn' || time === 'dusk') && S.env.weather === 'clear') {
      const o = S.sky.orb, ox = (o.x * W) / REF, t = reduced ? 0 : T;
      // (each shaft fades out along its length, so it has no far edge)
      const len = 560, fade = ctx.createRadialGradient(ox, o.y, o.r, ox, o.y, len);
      fade.addColorStop(0, `rgba(${o.glow},1)`); fade.addColorStop(1, `rgba(${o.glow},0)`);
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = fade;
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI * 0.94 + i * 0.3 + Math.sin(t * 0.07 + i) * 0.05, wid = 0.03 + 0.014 * Math.sin(t * 0.23 + i * 1.7);
        ctx.globalAlpha = 0.05 + 0.025 * Math.sin(t * 0.31 + i * 2.3);
        ctx.beginPath(); ctx.moveTo(ox, o.y); ctx.lineTo(ox + Math.cos(a - wid) * len, o.y + Math.sin(a - wid) * len); ctx.lineTo(ox + Math.cos(a + wid) * len, o.y + Math.sin(a + wid) * len); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    }

    for (const q of this.shoots) {
      const a = Math.sin((q.t / q.life) * Math.PI), tx = q.x - q.vx * 0.14, ty = q.y - q.vy * 0.14, g = ctx.createLinearGradient(q.x, q.y, tx, ty);
      g.addColorStop(0, `rgba(255,250,235,${0.9 * a})`); g.addColorStop(1, 'rgba(255,250,235,0)');
      ctx.strokeStyle = g; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(tx, ty); ctx.stroke(); ctx.lineCap = 'butt';
    }
    if (time === 'space' && !reduced && this.satX > 0 && this.satX < W) {
      ctx.globalAlpha = 0.5 + 0.5 * Math.sin(T * 5); ctx.fillStyle = '#eaf0ff'; ctx.fillRect(this.satX, 66 + this.satX * 0.03, 1.8, 1.8); ctx.globalAlpha = 1;
    }

  }

  /** Behind the terrain but in front of the far ridges: the volcano's plume, and anything on the wing. */
  back(ctx: CanvasRenderingContext2D, eng: Engine, sp: Sprites): void {
    const S = eng.S, T = S.time, reduced = eng.reduced, biome = S.env.biome;

    // The volcano breathes: a plume off the crater lake, lit from below. It thickens in the round
    // before an eruption (the same round the engine's warning rumble opens).
    const vent = S.sources.find((s) => s.vent);
    if (vent) {
      const col = Math.min(this.wtop.length - 1, Math.max(0, (vent.x / CELL) | 0)), y0 = (this.wtop[col] >= 0 ? this.wtop[col] * CELL : vent.y) - 6;
      const angry = !S.sandbox && !S.tracerRound && S.round % 3 === 2, t = reduced ? 0.3 : T;
      ctx.globalAlpha = (angry ? 0.85 : 0.6) + 0.12 * Math.sin(t * 2.2);
      ctx.drawImage(heatGlow(), vent.x - 90, y0 - 66, 180, 120);
      // (dark smoke against a bright sky, pale ash against a dark one)
      const dark = S.env.time === 'noon' || S.env.time === 'dawn', n = angry ? 10 : 7;
      for (let i = 0; i < n; i++) {
        const ph = (t * (angry ? 0.13 : 0.085) + i / n) % 1, r = 20 + ph * (angry ? 74 : 52);
        ctx.globalAlpha = (1 - ph) * Math.min(1, ph * 6) * (angry ? 0.62 : 0.4) * (dark ? 1 : 0.5);
        ctx.drawImage(dark ? sp.soot : sp.puff, vent.x + Math.sin(ph * 5 + i * 1.9) * 12 + S.wind * ph * 2.2 - r * 1.3, y0 - 14 - ph * (angry ? 230 : 170) - r * 0.85, r * 2.6, r * 1.7);
      }
      ctx.globalAlpha = 1;
    }

    if (this.flock && !reduced) {
      const f = this.flock, gull = biome === 'islands';
      ctx.strokeStyle = gull ? 'rgba(248,248,244,.9)' : 'rgba(26,22,36,.72)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const b of f.birds) {
        const bx = f.circle ? f.x + Math.cos(f.a + b.ph) * b.dx : f.x + b.dx, by = f.circle ? f.y + Math.sin(f.a + b.ph) * b.dy : f.y + b.dy + Math.sin(T * 1.3 + b.ph) * 3;
        const flap = f.circle && !f.scare ? 0.18 + 0.05 * Math.sin(T * 1.1 + b.ph) : Math.sin(T * (f.scare ? 15 : 8.5) + b.ph) * 0.62, span = f.circle ? 8.5 : 5.5;
        ctx.beginPath(); ctx.moveTo(bx - span, by - flap * span); ctx.quadraticCurveTo(bx - span * 0.4, by - flap * span * 0.2 - 1.2, bx, by); ctx.quadraticCurveTo(bx + span * 0.4, by - flap * span * 0.2 - 1.2, bx + span, by - flap * span); ctx.stroke();
      }
      ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    }
  }

  /** Over the terrain: running water, light on the liquids, and the small life near the ground. */
  front(ctx: CanvasRenderingContext2D, eng: Engine, C: TerrainCache, sp: Sprites): void {
    const S = eng.S, G = eng.G, W = eng.W, T = S.time, reduced = eng.reduced, t = reduced ? 0 : T, wtop = this.wtop, wkind = this.wkind, cols = G.cols;
    if (wtop.length !== cols) return;

    // Light on the water: glints that wander along the surface, foam where it meets the shore,
    // and the sun or moon laid down across it.
    const o = S.sky.orb, ox = (o.x * W) / REF, frozen = S.env.weather === 'snow';
    // The surface itself moves. The grid draws every pool dead level, so each stretch of open
    // water or lava gets a low wave laid over its top edge: a strip of the liquid's own colour
    // that rises and falls a couple of px, with a bright crest. It dies away toward each shore.
    const cw = C.cWater, sea = `rgb(${Math.min(255, cw[0] * 1.5 + 18) | 0},${Math.min(255, cw[1] * 1.28 + 14) | 0},${Math.min(255, cw[2] * 1.14 + 8) | 0})`;
    for (let c = 0; c < cols; c++) {
      if (wtop[c] < 0) continue;
      const kind = wkind[c];
      let e = c; while (e + 1 < cols && wtop[e + 1] === wtop[c] && wkind[e + 1] === kind) e++;
      if (e - c >= 5 && !(frozen && kind === WATER)) {
        const y = wtop[c] * CELL, lava = kind === LAVA, sp1 = lava ? 0.7 : 1.9, sp2 = lava ? 0.4 : 1.1, amp = lava ? 0.8 : 1;
        const at = (k: number): number => { const x = k * CELL, edge = Math.min(1, (k - c) / 5, (e - k) / 5); return y + 0.6 - edge * amp * (1.15 + Math.sin(x * 0.075 + t * sp1) * 1.05 + Math.sin(x * 0.027 - t * sp2) * 0.8); };
        ctx.beginPath(); ctx.moveTo(c * CELL, y + 2.2);
        for (let k = c; k <= e; k++) ctx.lineTo(k * CELL + 1, at(k));
        ctx.lineTo((e + 1) * CELL, y + 2.2); ctx.closePath();
        ctx.fillStyle = lava ? 'rgb(255,146,44)' : sea; ctx.globalAlpha = lava ? 1 : 0.94; ctx.fill();
        ctx.beginPath(); for (let k = c; k <= e; k++) { if (k === c) ctx.moveTo(k * CELL + 1, at(k)); else ctx.lineTo(k * CELL + 1, at(k)); }
        ctx.strokeStyle = lava ? 'rgba(255,236,150,.95)' : 'rgba(232,247,255,.9)'; ctx.lineWidth = 1.3; ctx.globalAlpha = 1; ctx.stroke();
      }
      c = e;
    }
    ctx.fillStyle = '#ffffff';
    for (let c = 2; c < cols - 2; c += 3) {
      if (wtop[c] < 0 || wkind[c] !== WATER) continue;
      const x = c * CELL, y = wtop[c] * CELL;
      if (wtop[c - 2] < 0 || wtop[c + 2] < 0) { ctx.globalAlpha = 0.34 + 0.22 * Math.sin(t * 2.1 + c * 0.9); ctx.fillRect(x - 3, y, 7, 1.6); continue; }
      const k = Math.sin(t * 1.7 + c * 0.83) + Math.sin(t * 0.9 - c * 0.31);
      if (!frozen && k > 0.9) { ctx.globalAlpha = (k - 0.9) * 0.5; ctx.fillRect(x + Math.sin(t * 0.8 + c) * 3, y + 0.4, 6, 1.2); }
    }
    if (!S.pal.space) {
      ctx.fillStyle = o.c;
      for (let c = Math.max(0, ((ox - o.r * 1.5) / CELL) | 0), c1 = Math.min(cols - 1, ((ox + o.r * 1.5) / CELL) | 0); c <= c1; c += 2) {
        if (wtop[c] < 0 || wkind[c] !== WATER) continue;
        const d = 1 - Math.abs(c * CELL - ox) / (o.r * 1.5), fl = 0.5 + 0.5 * Math.sin(t * 3.1 + c * 1.7);
        ctx.globalAlpha = d * (0.16 + 0.3 * fl); ctx.fillRect(c * CELL - 1, wtop[c] * CELL + 1 + ((c * 7) % 5), 4 + fl * 4, 1.4);
      }
    }
    ctx.globalAlpha = 1;

    // Lava throws its own light: a slow breathing glow along every open surface.
    for (let c = 4, n = 0, hg = heatGlow(); c < cols && n < 60; c += 7) {
      if (wtop[c] < 0 || wkind[c] !== LAVA) continue;
      n++; ctx.globalAlpha = 0.42 + 0.16 * Math.sin(t * 1.9 + c * 0.6);
      ctx.drawImage(hg, c * CELL - 26, wtop[c] * CELL - 28, 52, 44);
    }
    ctx.globalAlpha = 1;

    for (const q of this.bubbles) {
      // swell for a second, then a ring and a few flecks where it burst
      if (q.t < 1) {
        const k = q.t, r = q.r * (0.25 + 0.75 * k * (2 - k));
        ctx.fillStyle = 'rgb(255,170,62)'; ctx.beginPath(); ctx.ellipse(q.x, q.y + 1, r * 1.15, r, 0, Math.PI, 0); ctx.fill();
        ctx.strokeStyle = 'rgba(255,240,170,.95)'; ctx.lineWidth = 1.1; ctx.beginPath(); ctx.ellipse(q.x, q.y + 1, r * 1.15, r, 0, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
      } else {
        const k = (q.t - 1) / 0.5;
        ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#ffe9a0'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(q.x, q.y + 1, q.r * (1.2 + k * 1.6), q.r * 0.3 * (1 + k), 0, 0, TAU); ctx.stroke();
        ctx.fillStyle = '#ffd27a';
        for (let j = -1; j <= 1; j++) ctx.fillRect(q.x + j * q.r * (0.6 + k * 1.5), q.y - q.r * (0.6 + 2.2 * k - 2.6 * k * k) - (j ? 0 : 2), 1.6, 1.6);
        ctx.globalAlpha = 1;
      }
    }

    // (after dark the water is drawn dimmer, so it sits in the scene instead of shining out of it)
    const lum = S.env.time === 'night' ? 0.62 : S.env.time === 'dusk' ? 0.85 : 1;
    for (const st of eng.streams) this.stream(ctx, st, S.precip === 'rain' ? 1.35 : 1, t, sp, S.env.time, S.env.weather === 'clear', lum);
    ctx.fillStyle = '#eaf6ff';
    for (const q of this.spray) { ctx.globalAlpha = (1 - q.t / q.life) * 0.8 * lum; ctx.fillRect(q.x, q.y, 1.6, 1.6); }
    ctx.globalAlpha = 1;

    if (reduced) return;
    for (const q of this.fish) {
      // out of the water for the first 0.7s, then only the rings where it went back in
      const u = q.t / 0.7, lx = q.x + q.dir * 22;
      ctx.strokeStyle = '#eaf6ff'; ctx.lineWidth = 1;
      for (const [rx, rt] of [[q.x, q.t], [lx, q.t - 0.7]]) if (rt > 0 && rt < 0.6) { ctx.globalAlpha = (1 - rt / 0.6) * 0.6; ctx.beginPath(); ctx.ellipse(rx, q.y + 1, 3 + rt * 22, 1 + rt * 4, 0, 0, TAU); ctx.stroke(); }
      if (u < 1) {
        const x = q.x + q.dir * 22 * u, y = q.y - Math.sin(u * Math.PI) * 15, a = Math.atan2(-Math.cos(u * Math.PI) * 15 * Math.PI, q.dir * 22);
        ctx.globalAlpha = 1; ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        ctx.fillStyle = '#dfe9f2'; ctx.beginPath(); ctx.ellipse(0, 0, 4.4, 1.9, 0, 0, TAU); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-3.6, 0); ctx.lineTo(-6.8, -2.4); ctx.lineTo(-6.8, 2.4); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#5c6f86'; ctx.fillRect(-2, -1.9, 4.4, 1); ctx.restore();
      }
    }
    ctx.globalAlpha = 1;

    for (const w of this.weeds) {
      ctx.save(); ctx.translate(w.x, w.y); ctx.rotate(w.rot);
      // a loose ball of dry twigs: a faint body, then crossing arcs of different sizes
      ctx.fillStyle = 'rgba(92,62,34,.4)'; ctx.beginPath(); ctx.arc(0, 0, w.r * 0.9, 0, TAU); ctx.fill();
      ctx.lineWidth = 0.9; ctx.lineCap = 'round';
      for (let i = 0; i < 7; i++) {
        ctx.strokeStyle = i % 2 ? '#8a6238' : '#d2ab72';
        ctx.beginPath(); ctx.ellipse(Math.sin(i * 2.4) * 1.2, Math.cos(i * 1.7) * 1.2, w.r * (0.62 + ((i * 37) % 10) / 22), w.r * (0.3 + ((i * 53) % 10) / 16), i * 0.9, i * 0.6, i * 0.6 + 4.4); ctx.stroke();
      }
      ctx.lineCap = 'butt';
      ctx.restore();
    }

    if (this.flies.length) {
      const fg = flyGlow();
      ctx.globalCompositeOperation = 'lighter';
      for (const f of this.flies) {
        const blink = Math.sin(T * f.sp + f.ph); if (blink <= 0) continue;
        const x = f.x + Math.sin(T * 0.31 * f.sp + f.ph) * f.r, col = Math.min(cols - 1, Math.max(0, (x / CELL) | 0));
        const y = Math.min(H - 20, (wtop[col] >= 0 ? wtop[col] : C.top[col]) * CELL) - f.h + Math.cos(T * 0.47 * f.sp + f.ph * 2) * 7;
        ctx.globalAlpha = blink * blink; ctx.drawImage(fg, x - 6, y - 6, 12, 12);
      }
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
    }
  }

  /** One spring's water: its runs along the ground, its falls, and what the falls throw up. */
  private stream(ctx: CanvasRenderingContext2D, st: Stream, swell: number, t: number, sp: Sprites, time: string, clear: boolean, lum: number): void {
    const p = st.pts, ice = !!st.frozen;
    ctx.globalAlpha = lum;
    const isFall = (i: number): boolean => Math.abs(p[i + 2] - p[i]) < 1 && p[i + 3] - p[i + 1] >= FALL_PX;
    // The runs: a ribbon of water down the slope, with lighter water slipping along it.
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      let any = false;
      for (let i = 0; i + 3 < p.length; i += 2) { if (isFall(i)) continue; ctx.moveTo(p[i], p[i + 1] + 1); ctx.lineTo(p[i + 2], p[i + 3] + 1); any = true; }
      if (!any) break;
      if (pass === 0) { ctx.strokeStyle = ice ? 'rgba(206,232,246,.95)' : 'rgba(96,170,232,.92)'; ctx.lineWidth = 3.4 * swell; ctx.stroke(); }
      else if (!ice) { ctx.strokeStyle = 'rgba(236,247,255,.8)'; ctx.lineWidth = 1.3; ctx.setLineDash([5, 9]); ctx.lineDashOffset = -t * 70; ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0; }
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    // The falls.
    for (let i = 0; i + 3 < p.length; i += 2) {
      if (!isFall(i)) continue;
      const x = p[i], y0 = p[i + 1] - 1, y1 = p[i + 3] + 2, tall = y1 - y0, big = Math.min(1, tall / 90);
      // Which way the water was running when it went over: the cliff is behind it, open water ahead.
      const out = i >= 2 ? Math.sign(p[i] - p[i - 2]) : 0;
      // The sheet leaves the lip narrow and smooth and spreads as it falls and breaks up.
      const w0 = (7 + big * 3) * swell, w1 = w0 * (1.5 + big * 0.35), N = 10;
      const half = (u: number): number => (w0 + (w1 - w0) * Math.pow(u, 0.75)) / 2;
      const sway = (u: number, s: number): number => (ice ? 0 : Math.sin(t * 3.6 + u * 8 + s) * 0.9 * u);
      const edge = (side: number): void => { for (let k = 0; k <= N; k++) { const u = side > 0 ? k / N : 1 - k / N, xx = x + side * -half(u) + sway(u, side * 1.7), yy = y0 + tall * u; if (side > 0 && k === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy); } };
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      if (ice) { g.addColorStop(0, 'rgba(232,246,255,.96)'); g.addColorStop(1, 'rgba(176,214,236,.92)'); }
      else { g.addColorStop(0, 'rgba(214,238,255,.96)'); g.addColorStop(0.16, 'rgba(104,172,234,.93)'); g.addColorStop(0.7, 'rgba(132,196,244,.9)'); g.addColorStop(1, 'rgba(232,246,255,.96)'); }
      ctx.fillStyle = g; ctx.beginPath(); edge(1); edge(-1); ctx.closePath(); ctx.fill();
      if (ice) {
        // frozen: ribs down the column, icicles off the lip
        ctx.strokeStyle = 'rgba(250,253,255,.7)'; ctx.lineWidth = 1;
        for (let s = -1; s <= 1; s++) { ctx.beginPath(); ctx.moveTo(x + s * w0 * 0.3, y0); ctx.lineTo(x + s * w1 * 0.3, y1); ctx.stroke(); }
        ctx.fillStyle = 'rgba(238,249,255,.95)';
        for (let k = -2; k <= 2; k++) { const ix = x + k * 3.2, len = 9 + ((k * 37 + 60) % 9); ctx.beginPath(); ctx.moveTo(ix - 1.6, y0); ctx.lineTo(ix + 1.6, y0); ctx.lineTo(ix, y0 + len); ctx.closePath(); ctx.fill(); }
        continue;
      }
      // Strands inside the sheet: deeper blue where it is thick, white where it is breaking.
      ctx.lineWidth = 1.1;
      for (let s = 0; s < 5; s++) {
        const f = (s / 4 - 0.5) * 1.5;
        ctx.strokeStyle = s % 2 ? 'rgba(62,132,210,.42)' : 'rgba(244,251,255,.6)';
        ctx.beginPath();
        for (let k = 0; k <= N; k++) { const u = k / N, xx = x + f * half(u) + Math.sin(t * 2.6 + u * 6 + s * 2.1) * 0.7 * (0.3 + u), yy = y0 + tall * u; if (k) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy); }
        ctx.stroke();
      }
      // White water coming down: flecks that start slow at the lip and are long and fast by the foot.
      const n = Math.round(Math.min(26, 8 + tall / 5) * swell), rate = 1.25 * Math.sqrt(70 / Math.max(36, tall));
      ctx.fillStyle = '#ffffff';
      for (let j = 0; j < n; j++) {
        const u = (j * 0.371 + t * rate * (0.82 + (j % 4) * 0.09)) % 1, d = Math.pow(u, 1.7), fx = ((j * 0.618) % 1) * 2 - 1;
        ctx.globalAlpha = lum * Math.min(1, u * 7) * (0.5 + 0.45 * ((j * 0.27) % 1));
        ctx.fillRect(x + fx * half(d) * 0.82 + sway(d, j) - 0.5, y0 + tall * d, 1 + (j % 3) * 0.25, Math.min(3 + 9 * u, y1 - (y0 + tall * d)));
      }
      ctx.globalAlpha = lum;
      // The lip: the stream rounds over the edge in a smooth bright lobe, with foam riding it.
      ctx.fillStyle = 'rgba(206,234,255,.96)'; ctx.beginPath(); ctx.ellipse(x, y0 + 1.4, w0 * 0.62, 2.6, 0, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.arc(x + (k - 1) * w0 * 0.3 + Math.sin(t * 5 + k * 2.2) * 0.8, y0 + 0.6 + Math.cos(t * 6 + k) * 0.5, 1.3 + (k === 1 ? 0.5 : 0), 0, TAU); ctx.fill(); }
      // The foot. Under the surface, a pale plume where the water drives down...
      for (let k = 0; k < 4; k++) { ctx.globalAlpha = lum * (0.3 - k * 0.06); ctx.fillStyle = '#dff1ff'; ctx.beginPath(); ctx.ellipse(x + Math.sin(t * 3.3 + k * 1.9) * 1.6, y1 + 3 + k * 3.4, w1 * (0.58 - k * 0.09), 2.4, 0, 0, TAU); ctx.fill(); }
      // ...on it, churning foam that spreads out and thins...
      // (it goes out over the pool, not back up the rock)
      ctx.fillStyle = '#ffffff';
      for (let k = 0; k < 11; k++) {
        const ph = (t * 0.8 + ((k * 0.61) % 1)) % 1, side = out ? (k % 4 === 0 ? -out : out) : k % 2 ? 1 : -1, reach = side === -out ? 3 : w1 * 0.8 + 7 + big * 10;
        const cx = x + side * (ph * ph * reach) + Math.sin(t * 7 + k * 1.9) * 1.2, cy = y1 - 0.4 + Math.cos(t * 9 + k * 2.3) * 0.8 - (1 - ph) * ((k * 0.37) % 1) * 2.4;
        ctx.globalAlpha = lum * (1 - ph) * (1 - ph) * 0.95; ctx.beginPath(); ctx.arc(cx, cy, (1.5 + ((k * 0.43) % 1) * 1.9 + big) * (1 - ph * 0.5), 0, TAU); ctx.fill();
      }
      // ...and over it, mist that boils up and drifts off to both sides.
      for (let k = 0; k < 7; k++) {
        const ph = (t * 0.3 + k / 7) % 1, side = out && k % 3 ? out : k % 2 ? 1 : -1, r = (7 + big * 11) * (0.55 + ph * 1.05);
        ctx.globalAlpha = (1 - ph) * Math.min(1, ph * 5) * 0.5 * lum * lum;
        ctx.drawImage(sp.puff, x + side * (2 + ph * (12 + big * 20)) - r * 1.3, y1 - 3 - ph * (9 + big * 22) - r * 0.85, r * 2.6, r * 1.7);
      }
      ctx.globalAlpha = lum;
      // A rainbow in the mist when the sun is up and the sky is clear.
      if (clear && (time === 'noon' || time === 'dawn') && tall >= 44) {
        const bands = ['255,80,80', '255,170,70', '255,236,110', '120,220,130', '110,170,255', '170,120,240'];
        ctx.lineWidth = 1.7;
        bands.forEach((c, k) => { ctx.strokeStyle = `rgba(${c},${0.2 + 0.05 * Math.sin(t * 0.7)})`; ctx.beginPath(); ctx.arc(x, y1 + 6, 24 + big * 14 - k * 1.7, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke(); });
      }
    }
    if (ice) { ctx.globalAlpha = 1; return; }
    // the spring itself, and rings where the water arrives
    const b = 1.6 + Math.sin(t * 6) * 0.6;
    ctx.fillStyle = 'rgba(240,250,255,.9)'; ctx.beginPath(); ctx.arc(p[0], p[1] + 1, b, 0, TAU); ctx.arc(p[0] + 3, p[1] + 1.5, b * 0.7, 0, TAU); ctx.fill();
    if (st.pool) {
      ctx.strokeStyle = '#eaf6ff'; ctx.lineWidth = 1;
      for (let k = 0; k < 2; k++) { const u = (t * 0.9 + k * 0.5) % 1; ctx.globalAlpha = (1 - u) * 0.6 * lum; ctx.beginPath(); ctx.ellipse(st.ex, st.ey + 2, 4 + u * 20, 1 + u * 3.4, 0, 0, TAU); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
  }
}

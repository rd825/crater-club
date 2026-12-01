/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from '@playwright/test';
import { FAST, startMatch, waitForOver, captureErrors } from './helpers.ts';

// The living maps in the real renderer: running water is traced and drawn, the Islands' tide moves
// the sea as rounds pass, and the Caldera rumbles and then erupts. Each runs flat out under the
// FAST shim and must finish without a page or console error (the scenery in render/ambient.ts draws
// every frame, so a bad frame there would show up here).
test.use({ viewport: { width: 800, height: 480 }, deviceScaleFactor: 0.5 });

const boot = async (page: import('@playwright/test').Page) => {
  await page.addInitScript(FAST);
  const cap = captureErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__crater);
  return cap;
};

test('a Foothills map has a waterfall into its pond, and the water re-routes when its lip is blasted', async ({ page }) => {
  const cap = await boot(page);
  await startMatch(page, { players: [{ type: 'human' }, { type: 'human' }], biome: 'hills', size: 'medium', seed: 3, tracer: 'off' });
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => { const e = (window as any).__crater.engine, s = e.streams[0]; return s ? { pts: s.pts.slice(), pool: s.pool } : null; });
  expect(before).not.toBeNull();
  expect(before!.pool).toBe(true);
  // a straight drop of 40px or more somewhere along it
  const drop = (pts: number[]): number => { let d = 0; for (let i = 0; i + 3 < pts.length; i += 2) if (Math.abs(pts[i + 2] - pts[i]) < 1) d = Math.max(d, pts[i + 3] - pts[i + 1]); return d; };
  expect(drop(before!.pts)).toBeGreaterThanOrEqual(40);
  await page.evaluate(() => { const e = (window as any).__crater.engine, p = e.streams[0].pts; e.explode(p[2] - 2, p[3] + 10, 26, 0, -1); });
  await page.waitForFunction((was) => { const s = (window as any).__crater.engine.streams[0]; return !!s && s.pts.join() !== was; }, before!.pts.join(), { timeout: 20_000 });
  const after = await page.evaluate(() => (window as any).__crater.engine.streams[0].pts.slice());
  expect(drop(after)).toBeLessThan(drop(before!.pts));
  expect(cap.errors).toEqual([]);
});

test('an Islands match plays through low and high tide', async ({ page }) => {
  const cap = await boot(page);
  await page.evaluate(() => {
    // record the sea's volume at the start of every round
    (window as any).__sea = [];
    const e = (window as any).__crater.engine, turn = e.turnTide.bind(e);
    e.turnTide = () => { turn(); (window as any).__sea.push([e.S.round, e.G.g.reduce((k: number, c: number) => k + (c === 4 ? 1 : 0), 0)]); };
  });
  await startMatch(page, { players: [{ type: 'veteran' }, { type: 'regular' }], volleys: 5, biome: 'islands', size: 'medium', seed: 4, tracer: 'off' });
  const start = await page.evaluate(() => (window as any).__crater.engine.G.g.reduce((k: number, c: number) => k + (c === 4 ? 1 : 0), 0));
  await waitForOver(page, 240_000);
  const sea: [number, number][] = await page.evaluate(() => (window as any).__sea);
  const at = (round: number): number => sea.find((s) => s[0] === round)![1];
  expect(sea.map((s) => s[0])).toEqual([2, 3, 4, 5]);
  expect(at(2)).toBeLessThan(start); // out
  expect(at(4)).toBeGreaterThan(at(3)); // in
  expect(at(4)).toBeGreaterThan(at(2));
  expect(cap.errors).toEqual([]);
});

test('a Caldera match rumbles, then erupts', async ({ page }) => {
  const cap = await boot(page);
  await page.evaluate(() => {
    (window as any).__said = [];
    const e = (window as any).__crater.engine, mountain = e.mountain.bind(e);
    e.mountain = () => { const n = e.S.floats.length, r = mountain(); for (const f of e.S.floats.slice(n)) (window as any).__said.push([e.S.round, f.text]); return r; };
  });
  await startMatch(page, { players: [{ type: 'veteran' }, { type: 'regular' }], volleys: 3, biome: 'caldera', size: 'medium', seed: 5, tracer: 'off' });
  await waitForOver(page, 240_000);
  const said: [number, string][] = await page.evaluate(() => (window as any).__said);
  expect(said).toEqual([[1, 'The mountain rumbles'], [2, 'Eruption!']]);
  expect(cap.errors).toEqual([]);
});

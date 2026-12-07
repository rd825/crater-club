import { test, expect, type Page } from '@playwright/test';
import { startMatch, captureErrors } from './helpers.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

// On a phone (the 'mobile' project: touch, a coarse pointer, no hover). Held sideways, the console
// becomes two grips down the sides of the field; a swipe anywhere on the field aims; held upright,
// a live match waits behind a "turn your phone sideways" card.

interface Insets { l: number; r: number; b: number; t?: number }

/** Emulate a notch / home bar. The CSS reads them through env(safe-area-inset-*). */
async function insets(page: Page, i: Insets): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: i.t ?? 0, left: i.l, right: i.r, bottom: i.b } });
}

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__crater?.engine?.S);
}

async function myTurn(page: Page, cfg: Record<string, unknown> = {}): Promise<void> {
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], size: 'medium', tracer: 'off', seed: 21, ...cfg });
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman(), null, { timeout: 60_000 });
}

const aim = (page: Page) => page.evaluate(() => { const t = (window as any).__crater.engine.cur(); return { angle: Math.round(t.angle), power: Math.round(t.power) }; });

/** A one-finger drag through CDP (fires real touch and pointer events, pointerType 'touch'). */
async function swipe(page: Page, x0: number, y0: number, x1: number, y1: number, steps = 10): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const pt = (x: number, y: number) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(x0, y0) });
  for (let i = 1; i <= steps; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** A point on the field (CSS px) well away from the end of the aim line. */
async function openSky(page: Page): Promise<{ x: number; y: number }> {
  return page.evaluate(() => {
    const g = (window as any).__crater, f = document.getElementById('field')!.getBoundingClientRect(), t = g.engine.cur();
    const a = (t.angle * Math.PI) / 180, ex = t.x + Math.cos(a) * t.power * 3.2, k = f.width / g.engine.W;
    // the middle of the field, on the far side from the aim's end
    return { x: f.left + (ex * k < f.width / 2 ? f.width * 0.7 : f.width * 0.3), y: f.top + f.height * 0.55 };
  });
}

test('a phone is a coarse pointer without hover', async ({ page }) => {
  await boot(page);
  expect(await page.evaluate(() => [matchMedia('(pointer: coarse)').matches, matchMedia('(hover: none)').matches])).toEqual([true, true]);
});

// Phones held sideways: Android (no insets), notched iPhones in Safari and from the home screen, and
// a 16:9 iPhone SE.
const PHONES: [string, number, number, Insets][] = [
  ['Android 863x360', 863, 360, { l: 0, r: 0, b: 0 }],
  ['small Android 780x360', 780, 360, { l: 0, r: 0, b: 0 }],
  ['iPhone Pro home screen 852x393', 852, 393, { l: 59, r: 59, b: 21 }],
  ['iPhone Pro in Safari 852x343', 852, 343, { l: 59, r: 59, b: 21 }],
  ['iPhone 844x390', 844, 390, { l: 47, r: 47, b: 21 }],
  ['iPhone SE 667x375', 667, 375, { l: 0, r: 0, b: 0 }],
];

for (const [name, w, h, ins] of PHONES) {
  test(`held sideways, the controls are two grips beside a full-height field: ${name}`, async ({ page }) => {
    const cap = captureErrors(page);
    await page.setViewportSize({ width: w, height: h });
    await insets(page, ins);
    await boot(page);
    await myTurn(page);
    const m = await page.evaluate(([l, r, b]) => {
      const box = (e: Element) => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height }; };
      const g = (window as any).__crater, f = box(document.getElementById('field')!);
      const btns = [...document.querySelectorAll('.dock button')].filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => ({ name: e.getAttribute('aria-label') || e.textContent, ...box(e) }));
      const lab = box(document.querySelector('.fire-short')!), fire = box(document.querySelector('.fire')!);
      return {
        scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
        field: f, W: g.engine.W, ui: g.renderer.ui, btns, lab, fire,
        lhs: box(document.querySelector('.half.lhs')!), rhs: box(document.querySelector('.half.rhs')!),
        hidden: ['.toolrow', '.arsenal .cap', '.barbtns', 'input[type=range]'].map((s) => (document.querySelector(s) as HTMLElement | null)?.offsetParent === null),
        safe: { l, r: innerWidth - r, b: innerHeight - b },
      };
    }, [ins.l, ins.r, ins.b]);
    // nothing scrolls
    expect(m.scroll).toEqual([w, h]);
    // the grips run the full height of the window, one down each side
    expect(m.lhs.l).toBe(0);
    expect(m.rhs.r).toBe(w);
    expect(m.lhs.h).toBe(h);
    // every control is a comfortable touch target inside the safe area, and none overlap
    expect(m.btns.length).toBeGreaterThanOrEqual(10);
    for (const b of m.btns) {
      expect(b.w, b.name!).toBeGreaterThanOrEqual(44);
      expect(b.h, b.name!).toBeGreaterThanOrEqual(44);
      expect(b.l, b.name!).toBeGreaterThanOrEqual(m.safe.l - 0.5);
      expect(b.r, b.name!).toBeLessThanOrEqual(m.safe.r + 0.5);
      expect(b.b, b.name!).toBeLessThanOrEqual(m.safe.b + 0.5);
      expect(b.t, b.name!).toBeGreaterThanOrEqual(0);
    }
    for (let i = 0; i < m.btns.length; i++) for (let j = i + 1; j < m.btns.length; j++) {
      const a = m.btns[i], c = m.btns[j];
      expect(a.r <= c.l + 0.5 || c.r <= a.l + 0.5 || a.b <= c.t + 0.5 || c.b <= a.t + 0.5, `${a.name} overlaps ${c.name}`).toBe(true);
    }
    // the rail's long-form parts are folded away
    expect(m.hidden).toEqual([true, true, true, true]);
    // the field sits between the grips at its true proportions, as large as that space allows
    expect(m.field.l).toBeGreaterThanOrEqual(m.lhs.r - 0.5);
    expect(m.field.r).toBeLessThanOrEqual(m.rhs.l + 0.5);
    expect(m.field.w / m.field.h).toBeCloseTo(m.W / 600, 1);
    const fit = Math.min(m.rhs.l - m.lhs.r, (h * m.W) / 600);
    expect(m.field.w).toBeGreaterThanOrEqual(fit - 2);
    // the painted labels are enlarged for the small field
    expect(m.ui).toBeGreaterThan(1);
    // the Fire trigger's word is set level (wider than tall, as it would be turned with the phone) and fits on it
    expect(m.lab.w).toBeGreaterThan(m.lab.h);
    expect(m.lab.l).toBeGreaterThanOrEqual(m.fire.l);
    expect(m.lab.r).toBeLessThanOrEqual(m.fire.r);
    expect(m.lab.t).toBeGreaterThanOrEqual(m.fire.t);
    expect(m.lab.b).toBeLessThanOrEqual(m.fire.b);
    expect(m.fire.h).toBeGreaterThanOrEqual(56);
    expect(cap.errors).toEqual([]);
  });
}

test('arming on the grips moves nothing: Cancel floats over the field, and the second tap fires', async ({ page }) => {
  const cap = captureErrors(page);
  await insets(page, { l: 59, r: 59, b: 21 });
  await page.setViewportSize({ width: 852, height: 343 });
  await boot(page);
  await page.evaluate(() => { const g = (window as any).__crater; g.settings = { ...g.settings, confirm: 'on' }; });
  await myTurn(page);
  const lay = () => page.evaluate(() => ['#field', '.half.lhs', '.half.rhs', '.act'].map((s) => { const r = document.querySelector(s)!.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); }).join(' | '));
  const before = await lay();
  await page.locator('.fire').tap();
  // armed: the trigger turns red and still reads Fire (as the field's "Tap Fire again" line says)
  await expect(page.locator('.fire.armed')).toBeVisible();
  await expect(page.locator('.fire .fire-short')).toHaveText('Fire');
  await expect(page.getByRole('button', { name: 'Fire: confirm the shot' })).toBeVisible();
  await expect(page.locator('.cancel')).toBeVisible();
  expect(await lay()).toBe(before);
  const fits = await page.evaluate(() => { const f = document.querySelector('.fire')!.getBoundingClientRect(), l = document.querySelector('.fire-short')!.getBoundingClientRect(); return l.left >= f.left && l.right <= f.right && l.width > l.height; });
  expect(fits).toBe(true);
  // Cancel stays on the field, clear of the grips
  const c = await page.locator('.cancel').boundingBox(), rhs = await page.locator('.half.rhs').boundingBox();
  expect(c!.x + c!.width).toBeLessThanOrEqual(rhs!.x);
  expect(c!.height).toBeGreaterThanOrEqual(44);
  await page.locator('.cancel').tap();
  expect(await page.evaluate(() => (window as any).__crater.engine.isArmed())).toBe(false);
  await page.locator('.fire').tap();
  await page.locator('.fire').tap();
  await page.waitForFunction(() => (window as any).__crater.engine.S.phase === 'flight');
  expect(cap.errors).toEqual([]);
});

test('a swipe anywhere on the field aims: sideways turns the barrel, up and down sets the power', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await myTurn(page);
  await page.evaluate(() => { const t = (window as any).__crater.engine.cur(); t.angle = 60; t.power = 50; (window as any).__crater.store.bump(); });
  const p = await openSky(page);

  // a nudge under the slop does nothing
  await swipe(page, p.x, p.y, p.x + 5, p.y + 3, 3);
  expect(await aim(page)).toEqual({ angle: 60, power: 50 });

  // sideways: right turns the barrel clockwise (0.3 deg a px), and only the barrel
  await swipe(page, p.x, p.y, p.x + 100, p.y + 12);
  expect(await aim(page)).toEqual({ angle: 30, power: 50 });
  await swipe(page, p.x, p.y, p.x - 50, p.y - 10);
  expect(await aim(page)).toEqual({ angle: 45, power: 50 });

  // up adds power, down takes it away, and the barrel stays put
  await swipe(page, p.x, p.y, p.x + 10, p.y - 60);
  expect(await aim(page)).toEqual({ angle: 45, power: 68 });
  await swipe(page, p.x, p.y, p.x - 8, p.y + 30);
  expect(await aim(page)).toEqual({ angle: 45, power: 59 });

  // a press on the end of the aim line drags it directly: the barrel points at the finger
  const end = await page.evaluate(() => {
    const g = (window as any).__crater, f = document.getElementById('field')!.getBoundingClientRect(), t = g.engine.cur(), k = f.width / g.engine.W;
    const a = (t.angle * Math.PI) / 180;
    return { x: f.left + (t.x + Math.cos(a) * t.power * 3.2) * k, y: f.top + (t.y - 12 - Math.sin(a) * t.power * 3.2) * k, px: f.left + t.x * k, py: f.top + (t.y - 12) * k };
  });
  const to = { x: end.px + (end.x - end.px) * 0.5 + 40, y: end.py + (end.y - end.py) * 0.5 };
  await swipe(page, end.x, end.y, to.x, to.y);
  const want = Math.round((Math.atan2(end.py - to.y, to.x - end.px) * 180) / Math.PI);
  expect(Math.abs((await aim(page)).angle - want)).toBeLessThanOrEqual(1);

  // a swipe that starts on a grip is not an aim
  const before = await aim(page);
  const grip = await page.locator('.half.lhs').boundingBox();
  await swipe(page, grip!.x + grip!.width / 2, grip!.y + grip!.height * 0.45, grip!.x + grip!.width / 2 + 120, grip!.y + grip!.height * 0.45);
  expect(await aim(page)).toEqual(before);
  expect(cap.errors).toEqual([]);
});

test('holding an aim button repeats it', async ({ page }) => {
  await boot(page);
  await myTurn(page);
  const p0 = (await aim(page)).power;
  const b = await page.getByRole('button', { name: 'More power' }).boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const pt = [{ x: b!.x + b!.width / 2, y: b!.y + b!.height / 2, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt });
  await page.waitForTimeout(1000);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const p1 = (await aim(page)).power;
  expect(p1 - p0).toBeGreaterThan(3);
  // and the tap that ends a hold isn't counted again
  await page.waitForTimeout(200);
  expect((await aim(page)).power).toBe(p1);
  // a quick tap is one step
  await page.getByRole('button', { name: 'More power' }).tap();
  expect((await aim(page)).power).toBe(Math.min(100, p1 + 1));
});

test('the weapon button opens the whole hand beside the grip, and the shaping button its tools', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await myTurn(page, { volleys: 3 });
  const hand = await page.evaluate(() => (window as any).__crater.engine.cur().weapons.length);

  await page.locator('.weapon-now').tap();
  const tray = page.getByRole('listbox');
  await expect(tray).toBeVisible();
  const tb = await tray.boundingBox(), vw = page.viewportSize()!;
  expect(tb!.x).toBeGreaterThanOrEqual(0);
  expect(tb!.x + tb!.width).toBeLessThanOrEqual(vw.width);
  expect(tb!.y + tb!.height).toBeLessThanOrEqual(vw.height);
  await expect(tray.getByRole('option')).toHaveCount(hand);
  for (const o of await tray.getByRole('option').all()) expect((await o.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await tray.getByRole('option').nth(1).tap();
  await expect(tray).toBeHidden();
  expect(await page.evaluate(() => (window as any).__crater.engine.cur().sel)).toBe(1);
  // the loaded weapon is named on the field, where the small grip button has no room
  await expect(page.locator('.meta .loaded')).toBeVisible();
  await expect(page.locator('.meta .loaded')).toContainText(`2 of ${hand}`);

  // shaping: the tools open beside the grip; the first tap previews, the second builds
  const left = () => page.evaluate(() => { const g = (window as any).__crater; return g.engine.shapeLeft(g.engine.cur(), 'dig'); });
  const l0 = await left();
  await page.locator('.shape-toggle').tap();
  await expect(page.locator('.shapepop.open')).toBeVisible();
  await page.getByRole('button', { name: 'Dig', exact: true }).tap();
  await expect(page.locator('.shapepop .cap')).toContainText('Tap Dig again to build');
  expect(await left()).toBe(l0);
  await page.getByRole('button', { name: 'Dig', exact: true }).tap();
  await expect(page.locator('.shapepop.open')).toHaveCount(0);
  expect(await left()).toBe(l0 - 1);
  expect(cap.errors).toEqual([]);
});

test('held upright: setup fits the width, and a live match waits behind a card until the phone turns', async ({ page }) => {
  const cap = captureErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await insets(page, { t: 47, l: 0, r: 0, b: 34 });
  await boot(page);
  // the setup sheet: nothing wider than the screen, no field small enough for iOS to zoom into
  const audit = () => page.evaluate(() => ({
    wide: [...document.querySelectorAll('.overlay *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => (e as HTMLElement).className || e.tagName),
    small: [...document.querySelectorAll('.overlay input, .overlay select')].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).length,
  }));
  expect(await audit()).toEqual({ wide: [], small: 0 });
  const sheet = await page.locator('.sheet').boundingBox();
  expect(sheet!.y).toBeGreaterThanOrEqual(47);
  expect(sheet!.y + sheet!.height).toBeLessThanOrEqual(844 - 34);
  for (const open of ['openPause', 'openCodex', 'openHelp'] as const) {
    await page.evaluate((m) => (window as any).__crater[m](), open);
    expect(await audit(), open).toEqual({ wide: [], small: 0 });
    await page.evaluate(() => (window as any).__crater.closeSheet());
  }

  // a live match, upright: paused behind the card
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], size: 'medium', tracer: 'off', seed: 21 });
  const card = page.getByRole('dialog', { name: 'Turn your phone sideways to play' });
  await expect(card).toBeVisible();
  const state = () => page.evaluate(() => { const g = (window as any).__crater; return { paused: g.engine.paused, human: g.engine.canHuman() }; });
  expect((await state()).paused).toBe(true);

  // sideways: play goes on
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(card).toBeHidden();
  await expect.poll(async () => (await state()).paused).toBe(false);

  // the pause sheet is not undone by turning the phone, and keeps its own pause
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman(), null, { timeout: 60_000 });
  await page.locator('.gripmenu').tap();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeVisible();
  await expect(card).toBeHidden();
  expect((await state()).paused).toBe(true);
  // resuming while upright hands the pause back to the card
  await page.getByRole('button', { name: 'Resume' }).tap();
  await expect(card).toBeVisible();
  expect(await state()).toEqual({ paused: true, human: false });
  // and turning sideways again plays on
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(card).toBeHidden();
  await expect.poll(async () => (await state()).human).toBe(true);
  expect(cap.errors).toEqual([]);
});

test('a sheet goes away with its ✕ or a tap on the dimmed backdrop', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await myTurn(page);
  const paused = page.getByRole('dialog', { name: 'Paused' });
  await page.locator('.gripmenu').tap();
  await expect(paused).toBeVisible();
  // the ✕ is a full-size touch target in the sheet's corner
  const x = (await page.locator('.xclose').boundingBox())!;
  expect(x.width).toBeGreaterThanOrEqual(44);
  expect(x.height).toBeGreaterThanOrEqual(44);
  await page.locator('.xclose').tap();
  await expect(paused).toBeHidden();
  expect(await page.evaluate(() => (window as any).__crater.engine.paused)).toBe(false);
  // a tap outside the sheet
  await page.locator('.gripmenu').tap();
  await expect(paused).toBeVisible();
  const sheet = (await page.locator('.sheet').boundingBox())!;
  await page.touchscreen.tap(sheet.x / 2, sheet.y + sheet.height / 2);
  await expect(paused).toBeHidden();
  expect(cap.errors).toEqual([]);
});

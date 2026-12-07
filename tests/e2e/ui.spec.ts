import { test, expect, type Page } from '@playwright/test';
import { FAST, startMatch, captureErrors } from './helpers.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */

// The React shell around the canvas: dialogs, the draft, leaving a match, and crash recovery.

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__crater);
}

test('setup opens focused on Start match and keeps Tab inside the dialog', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await expect(page.getByRole('button', { name: 'Start match' })).toBeFocused();
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('.overlay'))).toBe(true);
  }
  // an option that can't apply says so instead of being silently ignored
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, teams: 'teams', players: [{ type: 'human' }, { type: 'regular' }] }); });
  await expect(page.locator('.note.warn')).toContainText('Teams need three or more tanks');
  await expect(page.locator('.note.warn')).toContainText('everyone for themselves');
  expect(cap.errors).toEqual([]);
});

test('Menu pauses a live match: resume keeps playing, Leave goes to setup with the match resumable', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], volleys: 3, seed: 11 });
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  await page.waitForFunction(() => (window as any).__crater.store.hasResume);
  const paused = page.getByRole('dialog', { name: 'Paused' });

  await page.locator('.barbtns').getByRole('button', { name: 'Menu' }).click();
  await expect(paused).toBeVisible();
  expect(await page.evaluate(() => (window as any).__crater.engine.paused)).toBe(true);
  await paused.getByRole('button', { name: 'Resume' }).click();
  await expect(paused).toBeHidden();
  expect(await page.evaluate(() => { const g = (window as any).__crater; return !g.engine.paused && g.engine.canHuman(); })).toBe(true);

  // P opens it too, and Escape closes it
  await page.keyboard.press('p');
  await expect(paused).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(paused).toBeHidden();

  // preferences on the sheet take effect at once
  await page.keyboard.press('p');
  await paused.getByLabel('Text size').selectOption('large');
  expect(await page.evaluate(() => document.documentElement.classList.contains('big-text'))).toBe(true);
  await paused.getByLabel('Text size').selectOption('normal');

  await paused.getByRole('button', { name: 'Leave match' }).click();
  const setup = page.getByRole('dialog', { name: 'Game setup' });
  await expect(setup).toBeVisible();
  await expect(setup.getByRole('button', { name: 'Resume last match' })).toBeVisible();
  expect(cap.errors).toEqual([]);
});

test('the draft can be searched, sorted and picked from the keyboard', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  // (not the startMatch helper: it clears the overlay, which would hide the draft itself)
  await page.evaluate(() => (window as any).__crater.engine.newGame({ players: [{ type: 'human' }, { type: 'human' }], mode: 'volleys', volleys: 6, health: 150, teams: 'ffa', deal: 'draft', wind: 'calm', size: 'small', biome: 'hills', time: 'noon', weather: 'clear', seed: 21 }, false));
  const cards = page.locator('.cards .card');
  await expect(cards).toHaveCount(12);

  // search narrows the grid to matching weapons, and says how many
  const firstName = (await cards.first().locator('b').textContent())!;
  await page.getByRole('searchbox', { name: 'Search weapons' }).fill(firstName);
  await expect(cards.first().locator('b')).toHaveText(firstName);
  expect(await cards.count()).toBeLessThan(12);
  await page.getByRole('searchbox', { name: 'Search weapons' }).fill('');
  await expect(cards).toHaveCount(12);

  // sorting by rating puts the strongest card first
  await page.locator('.draftbar select').selectOption('rating');
  const rates = (await page.locator('.cards .rate').allTextContents()).map(Number);
  expect(rates).toEqual([...rates].sort((a, b) => b - a));

  // arrow keys move between cards; Enter takes the focused one
  await cards.first().focus();
  await page.keyboard.press('ArrowRight');
  const picked = await page.evaluate(() => document.activeElement?.querySelector('b')?.textContent);
  await page.keyboard.press('Enter');
  const held = await page.evaluate(() => { const S = (window as any).__crater.engine.S; return S.tanks[0].weapons.length; });
  expect(held).toBe(1);
  await expect(page.locator('.cards .card:disabled b', { hasText: picked! }).first()).toBeVisible();
  await page.locator('.draftbar .check input').check();
  await expect(cards).toHaveCount(11);
  expect(cap.errors).toEqual([]);
});

test('an engine error shows the crash screen, and the match resumes from the last turn', async ({ page }) => {
  await boot(page);
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], volleys: 3, seed: 11 });
  await page.waitForFunction(() => (window as any).__crater.store.hasResume);
  const round = await page.evaluate(() => (window as any).__crater.engine.S.round);
  // make the next frame throw, the way a real engine bug would
  await page.evaluate(() => { (window as any).__crater.engine.advance = () => { throw new Error('boom for testing'); }; });
  const crash = page.getByRole('alertdialog');
  await expect(crash).toContainText('The game hit a problem');
  await expect(crash).toContainText('boom for testing');
  await page.evaluate(() => { delete (window as any).__crater.engine.advance; });
  await crash.getByRole('button', { name: 'Resume from last turn' }).click();
  await expect(crash).toBeHidden();
  // back in the same match, and the loop is running again
  expect(await page.evaluate(() => (window as any).__crater.engine.S.round)).toBe(round);
  const t0 = await page.evaluate(() => (window as any).__crater.engine.S.time);
  await page.waitForFunction((t) => (window as any).__crater.engine.S.time > t, t0);
});

test('How to play opens from setup, and from a match where it pauses play', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  const setup = page.getByRole('dialog', { name: 'Game setup' });
  await expect(setup.locator('.note.foot')).toContainText('First time here?');
  await setup.getByRole('button', { name: 'How to play' }).click();
  const help = page.getByRole('dialog', { name: 'How to play' });
  await expect(help.locator('.steps li')).toHaveCount(6);
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await expect(setup.locator('.note.foot')).not.toContainText('First time here?');

  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], volleys: 3, seed: 11 });
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  // in a match the guide is reached through the pause sheet
  await page.locator('.barbtns').getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'How to play' }).click();
  await expect(help).toBeVisible();
  expect(await page.evaluate(() => (window as any).__crater.engine.paused)).toBe(true);
  // Escape closes the guide and goes straight back to play (it must not fall through to Pause)
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();
  expect(await page.evaluate(() => { const g = (window as any).__crater; return !g.engine.paused && g.store.overlay === null && g.engine.canHuman(); })).toBe(true);
  expect(cap.errors).toEqual([]);
});

test('a named tank plays, the result can be shared, and the record counts the match', async ({ page, context }) => {
  const cap = captureErrors(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await boot(page);
  // name the first seat on the setup screen; it is kept to the length limit
  await page.getByLabel('Seat 1 name').fill('Katya the Magnificent');
  expect(await page.evaluate(() => (window as any).__crater.settings.players[0].name)).toBe('Katya the Ma');
  await page.getByLabel('Seat 1 name').fill('Katya');
  // a one-volley match through the real Start button, so the name travels the real path
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, volleys: 1, deal: 'random', tracer: 'off', confirm: 'off', biome: 'hills', time: 'noon', weather: 'clear', mapCode: 'NAMED' }); });
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  await expect(page.locator('.pcard .pname').first()).toHaveText('Katya');
  await page.evaluate(() => { const e = (window as any).__crater.engine; e.loadAndAim('shell', e.S.tanks[1]); });
  await page.locator('.act .fire').click();
  const over = page.getByRole('dialog', { name: 'Final result' });
  await expect(over).toBeVisible({ timeout: 60_000 });
  // (whoever won: the named tank has its row, under its name)
  await expect(over.locator('.final b').filter({ hasText: 'Katya' })).toHaveCount(1);

  // no share sheet in this browser, so Share copies the result as text
  await page.evaluate(() => { (navigator as any).share = undefined; });
  await over.getByRole('button', { name: 'Share' }).click();
  await expect(over.locator('.sharenote')).toHaveText('Copied to clipboard');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('Crater Club — ');
  expect(text).toContain('Katya: ');

  // the match is in the lifetime record, and survives a reload
  await over.getByRole('button', { name: 'Setup' }).click();
  await expect(page.locator('.note.foot')).toContainText('Your record: 1 played');
  await page.reload();
  await expect(page.locator('.note.foot')).toContainText('Your record: 1 played');
  expect(cap.errors).toEqual([]);
});

test('the Glow effect lays an overlay exactly over the field, and only when switched on', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  test.skip(!(await page.evaluate(() => (window as any).__crater.store.glowOk)), 'WebGL is not available in this browser');
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], volleys: 3, seed: 11 });
  const glow = page.locator('#glow');
  await expect(glow).toBeHidden();
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, glow: 'on' }); });
  await expect(glow).toBeVisible();
  const boxes = await page.evaluate(() => ['glow', 'field'].map((id) => { const r = document.getElementById(id)!.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
  expect(boxes[0]).toEqual(boxes[1]);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById('glow')!).pointerEvents)).toBe('none');
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, glow: 'off' }); });
  await expect(glow).toBeHidden();
  expect(cap.errors).toEqual([]);
});

test('the weapon codex lists all 100 weapons and fills in the weapons you have fired', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await page.evaluate(() => localStorage.setItem('craterclub.record.v1', JSON.stringify({ played: 2, won: 1, bestShot: 41, damage: 90, weapons: { homer: { fired: 3, best: 41, total: 72 } }, history: [{ at: 1_800_000_000_000, title: 'Mint wins', won: true, code: 'ABCDE' }] })));
  await page.reload();
  await page.waitForFunction(() => !!(window as any).__crater);
  await page.locator('.links').getByRole('button', { name: 'Weapons & record' }).click();
  const codex = page.getByRole('dialog', { name: 'Weapons and record' });
  await expect(codex.locator('.card')).toHaveCount(100);
  await expect(codex.locator('.lede')).toContainText('2 played · 1 won · best shot 41');
  await expect(codex.locator('.history li')).toContainText(['Mint wins']);
  await codex.getByRole('searchbox').fill('homer');
  await expect(codex.locator('.card.used')).toContainText('Fired 3 · best 41 · average 24');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Game setup' })).toBeVisible();
  expect(cap.errors).toEqual([]);
});

test('a best-of-3 series counts games, and a map code rebuilds the same battlefield', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, players: [{ type: 'human' }, { type: 'regular' }], teams: 'ffa', volleys: 1, deal: 'random', tracer: 'off', confirm: 'off', series: '3', biome: 'hills', time: 'noon', weather: 'clear' }); });
  await page.getByRole('textbox', { name: 'Map code' }).fill('e2e map!');
  expect(await page.evaluate(() => (window as any).__crater.settings.mapCode)).toBe('E2EMAP');
  const field = () => page.evaluate(() => { const e = (window as any).__crater.engine; return JSON.stringify([e.S.cfg.code, e.S.tanks.map((t: any) => [Math.round(t.x), t.y, t.weapons]), e.S.wind]); });

  await page.getByRole('button', { name: 'Start match' }).click();
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  const first = await field();
  expect(first).toContain('E2EMAP');
  // the field keeps its true 2:1 proportions and fits the stage
  const box = await page.evaluate(() => { const c = document.getElementById('field')!, r = c.getBoundingClientRect(), s = c.parentElement!; return { ratio: r.width / r.height, fits: r.width <= s.clientWidth + 1 && r.height <= s.clientHeight + 1 }; });
  expect(box.ratio).toBeCloseTo(2, 1);
  expect(box.fits).toBe(true);

  const over = page.getByRole('dialog', { name: 'Final result' });
  await page.evaluate(() => { const e = (window as any).__crater.engine; e.loadAndAim('shell', e.S.tanks[1]); });
  await page.locator('.act .fire').click();
  await expect(over).toBeVisible({ timeout: 60_000 });
  await expect(over.locator('.note.series')).toContainText('Game 1 · first to 2 wins');
  await expect(over.locator('.sharenote')).toContainText('Map code E2EMAP');
  await over.getByRole('button', { name: 'Next game' }).click();
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  expect(await page.evaluate(() => { const g = (window as any).__crater; return [g.store.series.game, g.engine.S.cfg.code]; })).toEqual([2, 'E2EMAP-2']);

  // back at setup, starting again with the same code gives the identical opening position
  await page.keyboard.press('p');
  await page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Leave match' }).click();
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  expect(await field()).toBe(first);
  expect(cap.errors).toEqual([]);
});

test('teams can be chosen per seat, and a turn timer fires the shot when it runs out', async ({ page }) => {
  const cap = captureErrors(page);
  await page.addInitScript(FAST);
  await boot(page);
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, players: [{ type: 'human' }, { type: 'regular' }, { type: 'regular' }], teams: 'teams', volleys: 1, deal: 'random', tracer: 'off', timer: '15', series: '1', mapCode: '', biome: 'hills', time: 'noon', weather: 'clear' }); });
  await page.getByLabel('Seat 3 team').selectOption('0');
  await page.getByLabel('Seat 2 team').selectOption('1');
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.waitForFunction(() => !!(window as any).__crater.engine.S && !(window as any).__crater.engine.S.demo);
  expect(await page.evaluate(() => (window as any).__crater.engine.S.teamOf)).toEqual([0, 1, 0]);
  await expect(page.locator('.pcard .prole').first()).toContainText('Team A');
  // nobody touches the controls: the clock runs out and the human's shot goes as aimed
  await page.waitForFunction(() => (window as any).__crater.engine.S.stats[0].shots === 1, null, { timeout: 60_000 });
  expect(cap.errors).toEqual([]);
});

test('the battlefield takes most of the window, with the controls on one rail beneath it', async ({ page }) => {
  const cap = captureErrors(page);
  await page.setViewportSize({ width: 2000, height: 1054 });
  await boot(page);
  // (tracer off: during the tracer round there is no hand to pick from)
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }, { type: 'regular' }], volleys: 10, size: 'medium', seed: 12, tracer: 'off' });
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  const lay = () => page.evaluate(() => {
    const f = document.getElementById('field')!.getBoundingClientRect(), d = document.querySelector('.dock')!.getBoundingClientRect(), b = document.querySelector('.bar')!.getBoundingClientRect();
    return { share: (f.width * f.height) / (innerWidth * innerHeight), ratio: f.width / f.height, rail: d.height, railBelowField: d.top >= f.bottom - 1, plateOnField: b.top >= f.top - 1 && b.top < f.top + 40, scrolls: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight };
  });
  let m = await lay();
  expect(m.share).toBeGreaterThan(0.85);
  expect(m.ratio).toBeCloseTo(2, 1);
  expect(m.rail).toBeLessThan(100);
  expect(m.railBelowField && m.plateOnField).toBe(true);
  expect(m.scrolls).toBe(false);

  // the hand lives in a tray that rises from the loaded-weapon tile
  const tile = page.locator('.weapon-now');
  const before = await page.evaluate(() => (window as any).__crater.engine.cur().sel);
  await tile.click();
  const tray = page.getByRole('listbox');
  await expect(tray.getByRole('option')).toHaveCount(10);
  await tray.getByRole('option').nth(3).click();
  await expect(tray).toBeHidden();
  expect(await page.evaluate(() => (window as any).__crater.engine.cur().sel)).toBe(3);
  expect(before).toBe(0);
  // Escape shuts the tray without pausing the match
  await tile.click();
  await page.keyboard.press('Escape');
  await expect(tray).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Paused' })).toBeHidden();

  // a laptop-shaped window has height to spare: the hand sits on the rail and the field keeps full width
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.handrow .chip')).toHaveCount(10);
  m = await lay();
  expect(Math.round(m.ratio * 10) / 10).toBe(2);
  expect(await page.evaluate(() => Math.round(document.getElementById('field')!.getBoundingClientRect().width))).toBe(1440);
  await page.locator('.handrow .chip').nth(5).click();
  expect(await page.evaluate(() => (window as any).__crater.engine.cur().sel)).toBe(5);

  // a phone held sideways: one slim line of controls, field still most of the screen
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(async () => (await lay()).rail).toBeLessThan(56);
  m = await lay();
  expect(m.share).toBeGreaterThan(0.65);
  expect(m.scrolls).toBe(false);
  expect(cap.errors).toEqual([]);
});

test('the rail never steals the keyboard or moves the field: click then Space, and arming a shot', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await page.evaluate(() => { const g = (window as any).__crater; g.settings = { ...g.settings, confirm: 'on' }; });
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], volleys: 5, size: 'medium', seed: 12, tracer: 'off' });
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  const angle = () => page.evaluate(() => (window as any).__crater.engine.cur().angle);

  // a mouse click on a rail control hands focus back to the page, so the arrows still aim
  const a0 = await angle();
  await page.getByRole('button', { name: 'Rotate barrel left' }).click();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press('ArrowLeft');
  expect(await angle()).toBe(a0 + 2);
  await page.getByRole('slider', { name: 'Shot power' }).click();
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);

  // Space arms, Space again fires; arming must not resize the field, at any window width
  const lay = () => page.evaluate(() => { const f = document.getElementById('field')!.getBoundingClientRect(), d = document.querySelector('.dock')!.getBoundingClientRect(); return [Math.round(f.width), Math.round(f.height), Math.round(d.height)].join('x'); });
  for (let w = 900; w <= 1300; w += 40) {
    await page.setViewportSize({ width: w, height: 700 });
    let before = await lay();
    for (let i = 0; i < 20; i++) { await page.waitForTimeout(60); const now = await lay(); if (now === before) break; before = now; } // let the resize settle
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(await lay(), `armed at ${w}px`).toBe(before);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeHidden();
  }
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => (window as any).__crater.engine.S.phase)).toBe('flight');

  // the playground's loaded-weapon tile never overlaps its "Browse all" hint
  await page.evaluate(() => { const g = (window as any).__crater; g.startPlayground(); g.store.overlay = null; g.store.bump(); });
  for (const w of [1500, 1250, 1100, 1000, 520, 400]) {
    await page.setViewportSize({ width: w, height: 700 });
    await page.waitForTimeout(150);
    const clash = await page.evaluate(() => {
      const box = (s: string) => { const e = document.querySelector(s); const r = e && getComputedStyle(e).display !== 'none' ? e.getBoundingClientRect() : null; return r && r.width ? r : null; };
      const n = box('.wn-name'), c = box('.wn-chg'), t = box('.weapon-now')!;
      return (!!n && !!c && n.right > c.left + 0.5) || (!!c && c.right > t.right + 0.5);
    });
    expect(clash, `weapon tile at ${w}px`).toBe(false);
  }
  await expect(page.getByRole('button', { name: 'New map' })).toBeVisible();
  expect(cap.errors).toEqual([]);
});

test('the music track is served with the game, small enough to cache for offline play', async ({ page }) => {
  const res = await page.request.get('/music/this-is-war.mp3');
  expect(res.ok()).toBe(true);
  const size = (await res.body()).length;
  expect(size).toBeGreaterThan(100_000);
  expect(size).toBeLessThan(3_000_000);
});

test('Back closes what is open, or pauses the match, and never leaves the game', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, players: [{ type: 'human' }, { type: 'regular' }], deal: 'random', tracer: 'off', volleys: 3, confirm: 'on' }); });
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman(), null, { timeout: 60_000 });
  const url = page.url();
  const guarded = () => page.waitForFunction(() => (history.state as any)?.crater === 'guard');
  const paused = page.getByRole('dialog', { name: 'Paused' });

  // on the field, Back pauses; Back again resumes
  await guarded();
  await page.goBack();
  await expect(paused).toBeVisible();
  expect(page.url()).toBe(url);
  await guarded();
  await page.goBack();
  await expect(paused).toBeHidden();
  expect(await page.evaluate(() => (window as any).__crater.engine.paused)).toBe(false);

  // an open hand tray just closes
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  await page.locator('.weapon-now').click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await guarded();
  await page.goBack();
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(paused).toBeHidden();

  // a sheet closes the way its own button does (How to play, opened from the pause sheet, goes
  // straight back to the match, as "Got it" does)
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(page.getByRole('dialog', { name: 'How to play' })).toBeVisible();
  await guarded();
  await page.goBack();
  await expect(page.getByRole('dialog', { name: 'How to play' })).toBeHidden();
  await expect(paused).toBeHidden();
  expect(await page.evaluate(() => (window as any).__crater.engine.paused)).toBe(false);

  // the ✕ and a click on the backdrop close a sheet too
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Weapons & record' }).click();
  await page.locator('.xclose').click();
  await expect(page.getByRole('dialog', { name: 'Weapons and record' })).toBeHidden();
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(paused).toBeVisible();
  // a drag that starts inside the sheet and ends outside it doesn't
  const sheet = (await page.locator('.sheet').boundingBox())!;
  await page.mouse.move(sheet.x + 30, sheet.y + 30); await page.mouse.down(); await page.mouse.move(4, 4); await page.mouse.up();
  await expect(paused).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(paused).toBeHidden();
  expect(page.url()).toBe(url);
  expect(cap.errors).toEqual([]);
});

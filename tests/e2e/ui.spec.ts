import { test, expect, type Page } from '@playwright/test';
import { startMatch, captureErrors } from './helpers.ts';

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
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, teams: 'teams', players: [{ type: 'human' }, { type: 'regular' }, { type: 'ace' }] }); });
  await expect(page.locator('.note.warn')).toContainText('everyone for themselves');
  expect(cap.errors).toEqual([]);
});

test('the Menu button asks before leaving a live match', async ({ page }) => {
  const cap = captureErrors(page);
  await boot(page);
  await startMatch(page, { players: [{ type: 'human' }, { type: 'regular' }], volleys: 3, seed: 11 });
  const menu = page.locator('.barbtns button').last(); // Sound, ?, Menu
  await expect(menu).toHaveText('Menu');
  await menu.click();
  await expect(menu).toHaveText('Leave match?');
  expect(await page.evaluate(() => (window as any).__crater.store.overlay)).toBeNull(); // still playing
  await menu.click();
  await expect(page.getByRole('dialog', { name: 'Game setup' })).toBeVisible();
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
  await page.locator('.barbtns').getByRole('button', { name: 'How to play' }).click();
  await expect(help).toBeVisible();
  expect(await page.evaluate(() => (window as any).__crater.engine.paused)).toBe(true);
  await help.getByRole('button', { name: 'Got it' }).click();
  await expect(help).toBeHidden();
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
  await page.evaluate(() => { const g = (window as any).__crater; g.saveSettings({ ...g.settings, volleys: 1, deal: 'random', tracer: 'off', confirm: 'off', biome: 'hills', time: 'noon', weather: 'clear' }); });
  await page.getByRole('button', { name: 'Start match' }).click();
  await page.waitForFunction(() => (window as any).__crater.engine.canHuman());
  await expect(page.locator('.pcard .pname').first()).toHaveText('Katya');
  await page.evaluate(() => { const e = (window as any).__crater.engine; e.loadAndAim('shell', e.S.tanks[1]); });
  await page.locator('.act .fire').click();
  const over = page.getByRole('dialog', { name: 'Final result' });
  await expect(over).toBeVisible({ timeout: 60_000 });
  await expect(over.locator('.final b').first()).toContainText('Katya');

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

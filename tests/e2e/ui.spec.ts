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
  const menu = page.locator('.barbtns button').nth(1);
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

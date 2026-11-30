import { test, expect } from '@playwright/test';

/* eslint-disable @typescript-eslint/no-explicit-any */

// The e2e build leaves the service worker off (the match specs want the network), so this spec
// switches it on through the same controller method production uses, then pulls the plug.
test('after one online visit the game loads and plays with no connection', async ({ page, context }) => {
  const failed: string[] = [];
  page.on('requestfailed', (r) => failed.push(r.url()));
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__crater);
  await page.evaluate(() => (window as any).__crater.enableOffline());
  // Wait until the worker controls the page and has stored the whole shell: the page, its script,
  // its stylesheet and both fonts. (expect.poll, not waitForFunction: the check is async, and
  // waitForFunction would take the pending promise itself as a truthy result.)
  await expect.poll(() => page.evaluate(async () => {
    if (!navigator.serviceWorker.controller) return [];
    return (await (await caches.open('crater-club-shell-v1')).keys()).map((r) => new URL(r.url).pathname.replace(/^.*\./, '.')).sort();
  }), { timeout: 30_000 }).toEqual(['.css', '.js', '.woff2', '.woff2', '/']);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Game setup' })).toBeVisible();
  expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('16px "Bowlby One"'); })).toBe(true);
  await page.getByRole('button', { name: 'Playground' }).click();
  await expect(page.locator('.weapon-now')).toBeVisible();
  expect(failed).toEqual([]);
});

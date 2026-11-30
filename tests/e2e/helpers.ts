import type { Page } from '@playwright/test';

/** The FAST time-warp shim: rAF advances a fake clock +50ms/frame, and setTimeout is compressed
 *  12× so a full match finishes in seconds.
 *
 *  rAF is driven through a MessageChannel rather than setTimeout(cb, 0): browsers clamp nested
 *  setTimeout(0) to ~4ms, which put a hard ~4ms floor on every simulated frame regardless of how
 *  little the frame actually computes. postMessage has no such clamp, so frames now run as fast as
 *  the sim can step them — the single biggest e2e speedup. */
export const FAST = `
  let ft = 0; const st = window.setTimeout.bind(window);
  const __q = []; const __mc = new MessageChannel();
  __mc.port1.onmessage = () => { ft += 50; const cbs = __q.splice(0); for (let i = 0; i < cbs.length; i++) cbs[i](ft); };
  window.requestAnimationFrame = cb => { __q.push(cb); if (__q.length === 1) __mc.port2.postMessage(0); return __q.length; };
  // setTimeout (the AI's move/fire scheduling) is the real wall-clock cost of a match — the sim
  // itself runs near-instant. Compress it hard; frames are fast enough that each shot still fully
  // settles before the next tank's timer fires, so behaviour is unchanged.
  window.setTimeout = (f, ms, ...a) => st(f, (ms || 0) / 24, ...a);
`;

export interface MatchConfigLike {
  players: { type: string }[];
  mode?: string; volleys?: number; health?: number; teams?: string; deal?: string;
  wind?: string; size?: string; biome?: string; time?: string; weather?: string; seed?: number;
  tracer?: string; timer?: number;
}

/** Start a match directly through the exposed controller with a fixed config. */
export async function startMatch(page: Page, cfg: MatchConfigLike): Promise<void> {
  await page.evaluate((c) => {
    const g = (window as unknown as { __crater: { engine: { newGame: (cfg: unknown, demo: boolean) => void }; store: { overlay: unknown; bump: () => void } } }).__crater;
    g.engine.newGame({ mode: 'volleys', volleys: 3, health: 150, teams: 'ffa', deal: 'random', wind: 'calm', size: 'small', biome: 'hills', time: 'noon', weather: 'clear', ...c }, false);
    g.store.overlay = null;
    g.store.bump();
  }, cfg);
}

export async function phase(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __crater: { engine: { S: { phase: string } } } }).__crater.engine.S.phase);
}

/** Wait until the match reaches game-over (phase 'over'), polling via the exposed engine. */
export async function waitForOver(page: Page, timeout = 60_000): Promise<void> {
  await page.waitForFunction(() => (window as unknown as { __crater: { engine: { S?: { phase: string } } } }).__crater?.engine?.S?.phase === 'over', null, { timeout, polling: 100 });
}

export interface ConsoleCapture { errors: string[] }

export function captureErrors(page: Page): ConsoleCapture {
  const cap: ConsoleCapture = { errors: [] };
  page.on('pageerror', (e) => cap.errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') cap.errors.push(m.text()); });
  return cap;
}

// The browser's (or the phone's) Back button, kept pure so its rules can be unit-tested.
//
// A game is one page, so Back would leave it: a stray swipe or tap lost the match in progress.
// Instead the controller keeps one extra history entry (a "guard") on top of the page whenever
// Back has something better to do, and when Back pops it, does that instead:
//   - a popover on the console (the hand tray, the shaping tools) closes;
//   - a sheet that can be dismissed (Pause, How to play, Weapons & record, the playground's
//     weapon picker) closes, back to whatever it was opened over;
//   - the result screen goes to setup;
//   - anywhere in a live match (the field, the draft, the turn-sideways card) it pauses.
// Only on the setup screen, with nothing open over it, does Back leave the game.

import type { Overlay } from './store.ts';

export type BackAction = 'popover' | 'closeSheet' | 'closePicker' | 'menu' | 'pause' | 'none';

/** What Back should do now. `popover` is true while a console popover is open; `live` while a
 *  match (not the menu's demo, not finished) is on the field. */
export function backAction(s: { popover: boolean; overlay: Overlay; live: boolean }): BackAction {
  if (s.popover) return 'popover';
  if (s.overlay === 'help' || s.overlay === 'codex' || s.overlay === 'pause') return 'closeSheet';
  if (s.overlay === 'picker') return 'closePicker';
  if (s.overlay === 'over') return 'menu';
  if ((s.overlay === null || s.overlay === 'draft') && s.live) return 'pause';
  return 'none';
}

/** Whether Back should be caught at all: everywhere but the bare setup screen. (The crash
 *  screen keeps it too, and Back does nothing there: it asks you to choose a way out.) */
export function wantsGuard(s: { popover: boolean; overlay: Overlay }): boolean {
  return s.popover || s.overlay !== 'menu';
}

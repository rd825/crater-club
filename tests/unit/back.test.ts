// The Back button: what it does from each screen, and when the game keeps it from leaving.

import { describe, it, expect } from 'vitest';
import { backAction, wantsGuard } from '../../src/game/back.ts';

describe('backAction', () => {
  const at = (overlay: Parameters<typeof backAction>[0]['overlay'], live = true, popover = false) => backAction({ overlay, live, popover });
  it('closes a console popover before anything else', () => {
    expect(at(null, true, true)).toBe('popover');
    expect(at('pause', true, true)).toBe('popover');
  });
  it('closes the sheets that can be dismissed', () => {
    expect(at('pause')).toBe('closeSheet');
    expect(at('help')).toBe('closeSheet');
    expect(at('codex', false)).toBe('closeSheet'); // opened from setup
    expect(at('picker')).toBe('closePicker');
  });
  it('pauses a live match instead of leaving it, from the field, the draft or the turn-sideways card', () => {
    expect(at(null)).toBe('pause');
    expect(at('draft')).toBe('pause');
  });
  it('goes from the result screen to setup', () => {
    expect(at('over', false)).toBe('menu');
  });
  it('does nothing on the crash screen or the setup screen', () => {
    expect(at('crash', false)).toBe('none');
    expect(at('menu', false)).toBe('none');
    expect(at(null, false)).toBe('none');
  });
});

describe('wantsGuard', () => {
  it('lets Back leave only from the bare setup screen', () => {
    expect(wantsGuard({ overlay: 'menu', popover: false })).toBe(false);
    for (const overlay of [null, 'draft', 'picker', 'over', 'crash', 'help', 'pause', 'codex'] as const) expect(wantsGuard({ overlay, popover: false })).toBe(true);
    expect(wantsGuard({ overlay: 'menu', popover: true })).toBe(true);
  });
});

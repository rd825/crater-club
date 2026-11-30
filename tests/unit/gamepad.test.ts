// Gamepad input: button edges, d-pad / stick repeat timing, and pad disconnects.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { GamepadInput } from '../../src/game/gamepad.ts';
import type { PadActions, PadState } from '../../src/game/gamepad.ts';

type Call = [name: keyof PadActions, ...args: number[]];

/** A standard 17-button pad. `buttons` maps index -> pressed (true) or an analog value. */
function pad(buttons: Record<number, boolean | number> = {}, axes: number[] = [0, 0, 0, 0]): PadState {
  const list = Array.from({ length: 17 }, (_unused, i) => {
    const v = buttons[i];
    return typeof v === 'number' ? { pressed: false, value: v } : { pressed: v === true, value: v === true ? 1 : 0 };
  });
  return { buttons: list, axes, connected: true, mapping: 'standard' };
}

function recorder(): { calls: Call[]; actions: PadActions } {
  const calls: Call[] = [];
  const actions: PadActions = {
    nudge: (dA, dP) => { calls.push(['nudge', dA, dP]); },
    cycle: (d) => { calls.push(['cycle', d]); },
    cycleTool: (d) => { calls.push(['cycleTool', d]); },
    applyTool: () => { calls.push(['applyTool']); },
    drive: (d) => { calls.push(['drive', d]); },
    pressFire: () => { calls.push(['pressFire']); },
    unarm: () => { calls.push(['unarm']); },
    pause: () => { calls.push(['pause']); },
  };
  return { calls, actions };
}

function rig(...initial: (PadState | null)[]) {
  const { calls, actions } = recorder();
  let current: (PadState | null)[] = initial;
  const input = new GamepadInput(actions, () => current);
  return {
    calls,
    /** Replace the connected pads, poll at `t`, and return only the calls that poll made. */
    poll(t: number, ...pads: (PadState | null)[]): Call[] {
      if (pads.length) current = pads;
      const before = calls.length;
      input.poll(t);
      return calls.slice(before);
    },
    /** Poll with no pads connected. */
    unplug(t: number): Call[] {
      current = [];
      const before = calls.length;
      input.poll(t);
      return calls.slice(before);
    },
  };
}

/** Poll every `every` ms from `from` to `to` inclusive; returns [time, ...nudge args] for each step. */
function steps(r: ReturnType<typeof rig>, from: number, to: number, every: number): number[][] {
  const out: number[][] = [];
  for (let t = from; t <= to; t += every) for (const c of r.poll(t)) if (c[0] === 'nudge') out.push([t, ...c.slice(1) as number[]]);
  return out;
}

const LEFT = 14, RIGHT = 15, UP = 12, DOWN = 13;

describe('gamepad buttons', () => {
  const table: [label: string, index: number, call: Call][] = [
    ['A', 0, ['pressFire']],
    ['B', 1, ['unarm']],
    ['X', 2, ['applyTool']],
    ['Y', 3, ['cycleTool', 1]],
    ['LB', 4, ['cycle', -1]],
    ['RB', 5, ['cycle', 1]],
    ['LT', 6, ['drive', -1]],
    ['RT', 7, ['drive', 1]],
    ['Start', 9, ['pause']],
  ];

  it.each(table)('%s (button %i) acts once per press, not while held', (_label, index, call) => {
    const r = rig(pad());
    expect(r.poll(0)).toEqual([]);
    expect(r.poll(16, pad({ [index]: true }))).toEqual([call]);
    expect(r.poll(32)).toEqual([]);
    expect(r.poll(2000)).toEqual([]);          // still held long after: no repeat
    expect(r.poll(2016, pad())).toEqual([]);   // release does nothing
    expect(r.poll(2032, pad({ [index]: true }))).toEqual([call]);
  });

  it('buttons with no mapping do nothing', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ 8: true, 10: true, 11: true, 16: true }))).toEqual([]);
  });

  it('tracks each button separately', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ 0: true }))).toEqual([['pressFire']]);
    expect(r.poll(16, pad({ 0: true, 5: true }))).toEqual([['cycle', 1]]);   // A still held, RB new
    expect(r.poll(32, pad({ 5: true }))).toEqual([]);
    expect(r.poll(48, pad({ 0: true, 5: true }))).toEqual([['pressFire']]);
  });

  it('a trigger counts as pressed only above half travel', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ 6: 0.2 }))).toEqual([]);
    expect(r.poll(16, pad({ 6: 0.5 }))).toEqual([]);
    expect(r.poll(32, pad({ 6: 0.51 }))).toEqual([['drive', -1]]);
    expect(r.poll(48, pad({ 6: 1 }))).toEqual([]);              // squeezing further is the same press
    expect(r.poll(64, pad({ 6: 0.4 }))).toEqual([]);
    expect(r.poll(80, pad({ 6: 0.9 }))).toEqual([['drive', -1]]);
    expect(r.poll(96, pad({ 7: 0.75 }))).toEqual([['drive', 1]]);
  });
});

describe('gamepad d-pad', () => {
  it('maps each direction to a one-unit nudge', () => {
    const cases: [number, Call][] = [[LEFT, ['nudge', 1, 0]], [RIGHT, ['nudge', -1, 0]], [UP, ['nudge', 0, 1]], [DOWN, ['nudge', 0, -1]]];
    for (const [index, call] of cases) {
      const r = rig(pad());
      expect(r.poll(0, pad({ [index]: true }))).toEqual([call]);
    }
  });

  it('steps at once, waits 320ms, then repeats every 70ms', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ [LEFT]: true }))).toEqual([['nudge', 1, 0]]);
    expect(r.poll(70)).toEqual([]);
    expect(r.poll(319)).toEqual([]);
    expect(r.poll(320)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(389)).toEqual([]);
    expect(r.poll(390)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(459)).toEqual([]);
    expect(r.poll(460)).toEqual([['nudge', 1, 0]]);
  });

  it('steps three units at a time once held for 1.2s', () => {
    const r = rig(pad({ [UP]: true }));
    const got = steps(r, 0, 1300, 10);
    const single = [0, 320, 390, 460, 530, 600, 670, 740, 810, 880, 950, 1020, 1090, 1160].map((t) => [t, 0, 1]);
    expect(got).toEqual([...single, [1230, 0, 3], [1300, 0, 3]]);
  });

  it('keeps the 70ms average rate when polled on 60Hz frames', () => {
    const r = rig(pad({ [LEFT]: true }));
    const frame = 1000 / 60;
    let count = 0;
    for (let i = 0; i * frame < 1180; i++) count += r.poll(i * frame).length;
    expect(count).toBe(14);   // 0, then 320 + 70k up to 1160, each landing on the first frame at or after it
  });

  it('does not burst after a long gap between polls', () => {
    const r = rig(pad({ [LEFT]: true }));
    r.poll(0);
    expect(r.poll(5000)).toEqual([['nudge', 3, 0]]);
    expect(r.poll(5016)).toEqual([]);
    expect(r.poll(5069)).toEqual([]);
    expect(r.poll(5070)).toEqual([['nudge', 3, 0]]);
  });

  it('a fresh press starts over: immediate single step, delay and acceleration reset', () => {
    const r = rig(pad({ [LEFT]: true }));
    steps(r, 0, 1300, 10);
    expect(r.poll(1310, pad())).toEqual([]);
    expect(r.poll(1320, pad({ [LEFT]: true }))).toEqual([['nudge', 1, 0]]);
    expect(r.poll(1390)).toEqual([]);                    // back to the 320ms delay
    expect(r.poll(1640)).toEqual([['nudge', 1, 0]]);
  });

  it('reversing direction steps at once and restarts the hold', () => {
    const r = rig(pad({ [LEFT]: true }));
    steps(r, 0, 1300, 10);
    expect(r.poll(1310, pad({ [RIGHT]: true }))).toEqual([['nudge', -1, 0]]);
    expect(r.poll(1380)).toEqual([]);
    expect(r.poll(1630)).toEqual([['nudge', -1, 0]]);
  });

  it('a diagonal moves both in one nudge, each axis on its own clock', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ [LEFT]: true }))).toEqual([['nudge', 1, 0]]);
    expect(r.poll(100, pad({ [LEFT]: true, [UP]: true }))).toEqual([['nudge', 0, 1]]);
    expect(r.poll(320)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(390)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(420)).toEqual([['nudge', 0, 1]]);
    const both = rig(pad());
    expect(both.poll(0, pad({ [RIGHT]: true, [DOWN]: true }))).toEqual([['nudge', -1, -1]]);
  });

  it('opposite directions held together cancel out', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ [LEFT]: true, [RIGHT]: true, [UP]: true, [DOWN]: true }))).toEqual([]);
    expect(r.poll(400)).toEqual([]);
  });
});

describe('gamepad left stick', () => {
  it('ignores the dead zone', () => {
    const r = rig(pad({}, [0.3, -0.3]));
    expect(steps(r, 0, 1000, 10)).toEqual([]);
    expect(r.poll(1010, pad({}, [-0.2, 0.25]))).toEqual([]);
  });

  it('left / up are positive steps, right / down negative', () => {
    expect(rig(pad()).poll(0, pad({}, [-1, 0]))).toEqual([['nudge', 1, 0]]);
    expect(rig(pad()).poll(0, pad({}, [1, 0]))).toEqual([['nudge', -1, 0]]);
    expect(rig(pad()).poll(0, pad({}, [0, -1]))).toEqual([['nudge', 0, 1]]);
    expect(rig(pad()).poll(0, pad({}, [0, 1]))).toEqual([['nudge', 0, -1]]);
    expect(rig(pad()).poll(0, pad({}, [-0.8, 0.8]))).toEqual([['nudge', 1, -1]]);
  });

  it('repeats every 35ms at full tilt, with no initial delay', () => {
    const r = rig(pad({}, [-1, 0]));
    expect(r.poll(0)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(34)).toEqual([]);
    expect(r.poll(35)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(69)).toEqual([]);
    expect(r.poll(70)).toEqual([['nudge', 1, 0]]);
  });

  it('repeats about every 140ms just past the dead zone', () => {
    const r = rig(pad({}, [0, 0.301]));
    expect(r.poll(0)).toEqual([['nudge', 0, -1]]);
    expect(r.poll(139)).toEqual([]);
    expect(r.poll(140)).toEqual([['nudge', 0, -1]]);
    expect(r.poll(279)).toEqual([]);
    expect(r.poll(280)).toEqual([['nudge', 0, -1]]);
  });

  it('scales the rate linearly in between, and follows the stick as it moves', () => {
    const r = rig(pad({}, [0.65, 0]));   // halfway through the live range: 87.5ms
    expect(r.poll(0)).toEqual([['nudge', -1, 0]]);
    expect(r.poll(87)).toEqual([]);
    expect(r.poll(88)).toEqual([['nudge', -1, 0]]);
    // Pushing to full tilt shortens the wait already under way.
    expect(r.poll(100, pad({}, [1, 0]))).toEqual([]);
    expect(r.poll(123)).toEqual([['nudge', -1, 0]]);
  });

  it('steps three units at a time once held for 1.2s', () => {
    const r = rig(pad({}, [0, -1]));
    const got = steps(r, 0, 1260, 5);
    expect(got.filter((s) => s[0] < 1200).every((s) => s[2] === 1)).toBe(true);
    expect(got.filter((s) => s[0] >= 1200)).toEqual([[1225, 0, 3], [1260, 0, 3]]);
  });

  it('returning to centre ends the hold', () => {
    const r = rig(pad({}, [-1, 0]));
    r.poll(0);
    expect(r.poll(20, pad({}, [0, 0]))).toEqual([]);
    expect(r.poll(25, pad({}, [-1, 0]))).toEqual([['nudge', 1, 0]]);   // a flick steps again at once
  });
});

describe('gamepad d-pad and stick together', () => {
  it('step once, on the d-pad clock, when they agree', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ [LEFT]: true }, [-1, 0]))).toEqual([['nudge', 1, 0]]);
    expect(steps(r, 5, 315, 5)).toEqual([]);              // the stick alone would have stepped at 35ms
    expect(r.poll(320)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(355)).toEqual([]);
    expect(r.poll(390)).toEqual([['nudge', 1, 0]]);
  });

  it('adding the d-pad to a held stick does not add a step', () => {
    const r = rig(pad({}, [-1, 0]));
    expect(r.poll(0)).toEqual([['nudge', 1, 0]]);
    expect(r.poll(10, pad({ [LEFT]: true }, [-1, 0]))).toEqual([]);
  });

  it('the d-pad wins when they disagree', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ [LEFT]: true }, [1, 0]))).toEqual([['nudge', 1, 0]]);
    expect(steps(r, 5, 315, 5)).toEqual([]);
  });

  it('each drives its own axis', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ [LEFT]: true }, [0, -1]))).toEqual([['nudge', 1, 1]]);
    expect(r.poll(35)).toEqual([['nudge', 0, 1]]);
  });
});

describe('gamepad connection', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('does nothing with no pad', () => {
    const r = rig();
    expect(r.poll(0)).toEqual([]);
    expect(r.poll(16, null, null, null, null)).toEqual([]);
    expect(r.calls).toEqual([]);
  });

  it('uses the first connected pad', () => {
    const r = rig();
    const gone = { ...pad({ 1: true }), connected: false };
    expect(r.poll(0, null, gone, pad({ 0: true }), pad({ 9: true }))).toEqual([['pressFire']]);
  });

  it('accepts a pad that does not report `connected`', () => {
    const r = rig();
    expect(r.poll(0, { buttons: [{ pressed: true, value: 1 }], axes: [] })).toEqual([['pressFire']]);
  });

  it('tolerates short button and axis arrays', () => {
    const r = rig();
    expect(r.poll(0, { buttons: [], axes: [] })).toEqual([]);
    expect(r.poll(16, { buttons: [{ pressed: false, value: 0 }, { pressed: true, value: 1 }], axes: [-1] })).toEqual([['unarm'], ['nudge', 1, 0]]);
  });

  it('a button held through a disconnect does not fire once it is back and released', () => {
    const r = rig(pad());
    expect(r.poll(0, pad({ 0: true, 7: true }))).toEqual([['pressFire'], ['drive', 1]]);
    expect(r.unplug(16)).toEqual([]);
    expect(r.poll(32, pad())).toEqual([]);
    expect(r.poll(48, pad({ 0: true }))).toEqual([['pressFire']]);
  });

  it('a disconnect clears held buttons, so one still down on reconnect is a new press', () => {
    const r = rig(pad());
    r.poll(0, pad({ 0: true }));
    r.unplug(16);
    expect(r.poll(32, pad({ 0: true }))).toEqual([['pressFire']]);
    expect(r.poll(48)).toEqual([]);
  });

  it('a disconnect clears a held direction: repeat delay and acceleration start over', () => {
    const r = rig(pad({ [LEFT]: true }));
    steps(r, 0, 1300, 10);
    expect(r.unplug(1310)).toEqual([]);
    expect(r.poll(1320, pad({ [LEFT]: true }))).toEqual([['nudge', 1, 0]]);
    expect(r.poll(1390)).toEqual([]);
    expect(r.poll(1640)).toEqual([['nudge', 1, 0]]);
  });

  it('treats `connected: false` like a missing pad', () => {
    const r = rig(pad({ [LEFT]: true }));
    steps(r, 0, 1300, 10);
    expect(r.poll(1310, { ...pad({ [LEFT]: true }), connected: false })).toEqual([]);
    expect(r.poll(1320, pad({ [LEFT]: true }))).toEqual([['nudge', 1, 0]]);   // one unit: the hold was reset
  });

  it('reads navigator.getGamepads() by default', () => {
    const { calls, actions } = recorder();
    vi.stubGlobal('navigator', { getGamepads: () => [null, pad({ 9: true })] });
    new GamepadInput(actions).poll(0);
    expect(calls).toEqual([['pause']]);
  });

  it('is a no-op where the Gamepad API is missing or blocked', () => {
    const { calls, actions } = recorder();
    vi.stubGlobal('navigator', {});
    expect(() => new GamepadInput(actions).poll(0)).not.toThrow();
    vi.stubGlobal('navigator', undefined);
    expect(() => new GamepadInput(actions).poll(0)).not.toThrow();
    vi.stubGlobal('navigator', { getGamepads: () => { throw new Error('blocked by permissions policy'); } });
    expect(() => new GamepadInput(actions).poll(0)).not.toThrow();
    expect(calls).toEqual([]);
  });
});

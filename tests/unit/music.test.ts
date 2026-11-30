import { describe, expect, it } from 'vitest';
import { loopBounds } from '../../src/audio/music.ts';

describe('music loop', () => {
  it('trims the silent padding at both ends of a decoded track', () => {
    const left = [0, 0, 0.00005, 0.2, -0.4, 0.1, 0, 0], right = [0, 0, 0, 0, 0.3, 0.2, 0.01, 0];
    expect(loopBounds([left, right], 4)).toEqual({ start: 3 / 4, end: 7 / 4 });
  });

  it('keeps the whole file when there is no padding, or nothing but silence', () => {
    expect(loopBounds([[0.5, 0.1, -0.2, 0.3]], 2)).toEqual({ start: 0, end: 2 });
    expect(loopBounds([[0, 0, 0, 0]], 2)).toEqual({ start: 0, end: 2 });
    expect(loopBounds([], 48000)).toEqual({ start: 0, end: 0 });
  });
});

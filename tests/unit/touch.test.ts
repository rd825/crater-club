// Touch input and phone layout: swipe-aim axis lock and maths, the aim-line end, the canvas text
// scale, and the "turn your phone sideways" pause rule.

import { describe, it, expect } from 'vitest';
import { lockAxis, relAim, aimEnd, uiScale, uprightStep, AIM_LEN } from '../../src/game/touch.ts';
import { AMIN, AMAX } from '../../src/engine/constants.ts';

describe('lockAxis', () => {
  it('waits until the finger has moved far enough', () => {
    expect(lockAxis(0, 0)).toBeNull();
    expect(lockAxis(5, 5)).toBeNull(); // 7.07 < 8
    expect(lockAxis(7, 0)).toBeNull();
    expect(lockAxis(8, 0)).toBe('angle');
  });
  it('locks to the dominant direction', () => {
    expect(lockAxis(-20, 6)).toBe('angle');
    expect(lockAxis(3, -12)).toBe('power');
    expect(lockAxis(0, 30)).toBe('power');
  });
  it('a perfect diagonal turns the barrel', () => {
    expect(lockAxis(10, 10)).toBe('angle');
  });
  it('honours a custom slop', () => {
    expect(lockAxis(10, 0, 12)).toBeNull();
    expect(lockAxis(12, 0, 12)).toBe('angle');
  });
});

describe('relAim', () => {
  it('right turns the barrel clockwise, left anticlockwise, and leaves power alone', () => {
    expect(relAim(45, 60, 30, 99, 'angle')).toEqual({ angle: 36, power: 60 });
    expect(relAim(45, 60, -30, -99, 'angle')).toEqual({ angle: 54, power: 60 });
  });
  it('up adds power, down takes it away, and leaves the angle alone', () => {
    expect(relAim(45, 60, 99, -30, 'power')).toEqual({ angle: 45, power: 69 });
    expect(relAim(45, 60, -99, 30, 'power')).toEqual({ angle: 45, power: 51 });
  });
  it('clamps to the barrel range and the power range', () => {
    expect(relAim(240, 50, -1000, 0, 'angle').angle).toBe(AMAX);
    expect(relAim(-60, 50, 1000, 0, 'angle').angle).toBe(AMIN);
    expect(relAim(45, 98, 0, -1000, 'power').power).toBe(100);
    expect(relAim(45, 8, 0, 1000, 'power').power).toBe(5);
  });
  it('always returns whole numbers', () => {
    const r = relAim(45.4, 60.6, 7, 0, 'angle', 0.37);
    expect(Number.isInteger(r.angle) && Number.isInteger(r.power)).toBe(true);
  });
});

describe('aimEnd', () => {
  it('reaches power x AIM_LEN along the barrel from 12px above the feet', () => {
    const up = aimEnd({ x: 100, y: 400, angle: 90, power: 50 });
    expect(up.x).toBeCloseTo(100);
    expect(up.y).toBeCloseTo(400 - 12 - 50 * AIM_LEN);
    const right = aimEnd({ x: 100, y: 400, angle: 0, power: 10 });
    expect(right.x).toBeCloseTo(100 + 10 * AIM_LEN);
    expect(right.y).toBeCloseTo(388);
  });
});

describe('uiScale', () => {
  it('leaves a big field alone', () => {
    expect(uiScale(2000, 1200)).toBe(1);
    expect(uiScale(1080, 1200)).toBe(1);
  });
  it('enlarges text on a small field so it lands near 0.9 of its size in CSS px', () => {
    const s = uiScale(600, 1200);
    expect(s).toBeCloseTo(1.8);
    expect(12 * s * (600 / 1200)).toBeCloseTo(10.8);
  });
  it('is capped, and safe before layout', () => {
    expect(uiScale(300, 1600)).toBe(2.2);
    expect(uiScale(0, 1200)).toBe(1);
  });
});

describe('uprightStep', () => {
  const base = { upright: false, live: true, overlay: false, paused: false, held: false };
  it('pauses a live match when the phone is upright', () => {
    expect(uprightStep({ ...base, upright: true })).toEqual({ show: true, paused: true, held: true });
  });
  it('keeps holding while the phone stays upright', () => {
    expect(uprightStep({ ...base, upright: true, paused: true, held: true })).toEqual({ show: true, paused: true, held: true });
  });
  it('lets go when the phone turns sideways', () => {
    expect(uprightStep({ ...base, paused: true, held: true })).toEqual({ show: false, paused: false, held: false });
  });
  it('hands over to a sheet without unpausing (the sheet keeps the pause it shares)', () => {
    expect(uprightStep({ ...base, upright: true, overlay: true, paused: true, held: true })).toEqual({ show: false, paused: true, held: false });
  });
  it('never shows over a sheet, and never unpauses a pause it did not make', () => {
    expect(uprightStep({ ...base, upright: true, overlay: true, paused: true })).toEqual({ show: false, paused: true, held: false });
    expect(uprightStep({ ...base, overlay: true, paused: true })).toEqual({ show: false, paused: true, held: false });
  });
  it('does nothing outside a live match', () => {
    expect(uprightStep({ ...base, upright: true, live: false })).toEqual({ show: false, paused: false, held: false });
  });
});

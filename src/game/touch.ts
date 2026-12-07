// Touch input and phone-layout decisions, kept pure (no DOM) so they can be unit-tested.
//
//   Swipe aim: on a touch screen, a drag anywhere on the field adjusts the aim from where it is.
//   Once the finger has moved `slop` px the gesture locks to one axis for the rest of the swipe:
//   sideways turns the barrel, up and down sets power. A press on the end of the aim line drags
//   it directly instead (the controller decides which, with `aimEnd`).

import { clamp } from '../engine/math.ts';
import { AMIN, AMAX } from '../engine/constants.ts';

export type AimAxis = 'angle' | 'power';

export { AIM_LEN, aimEnd } from '../engine/math.ts';

/** Which axis a swipe belongs to, once it has travelled far enough to tell (null until then). */
export function lockAxis(dx: number, dy: number, slop = 8): AimAxis | null {
  if (Math.hypot(dx, dy) < slop) return null;
  return Math.abs(dx) >= Math.abs(dy) ? 'angle' : 'power';
}

/** The aim after a swipe of (dx, dy) CSS px from a start of (a0, p0), along one axis only.
 *  Right turns the barrel clockwise (the angle falls), up adds power. */
export function relAim(a0: number, p0: number, dx: number, dy: number, axis: AimAxis, k = 0.3): { angle: number; power: number } {
  return axis === 'angle'
    ? { angle: Math.round(clamp(a0 - dx * k, AMIN, AMAX)), power: Math.round(p0) }
    : { angle: Math.round(a0), power: Math.round(clamp(p0 - dy * k, 5, 100)) };
}

/** How much to enlarge the text and markers painted on the field so they stay readable when the
 *  field is drawn small (a phone): 1 on a big screen, up to 2.2 when a world px is under half a
 *  CSS px. `cssW` is the field's on-screen width, `W` its width in world px. */
export function uiScale(cssW: number, W: number): number {
  return cssW > 0 ? clamp((0.9 * W) / cssW, 1, 2.2) : 1;
}

/** One frame of the "turn your phone sideways" rule. The card shows during a live match on an
 *  upright phone with no other sheet open, and holds the match paused while it does. It only ever
 *  releases a pause it made itself (`held`), and only when no sheet is up, so it never undoes the
 *  pause sheet, the weapon picker or the draft. */
export function uprightStep(s: { upright: boolean; live: boolean; overlay: boolean; paused: boolean; held: boolean }): { show: boolean; paused: boolean; held: boolean } {
  const show = s.upright && s.live && !s.overlay;
  if (show && !s.paused) return { show, paused: true, held: true };
  if (!show && s.held) return { show, paused: s.overlay ? s.paused : false, held: false };
  return { show, paused: s.paused, held: s.held };
}

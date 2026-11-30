import { describe, expect, it } from 'vitest';
import { WEAPONS } from '../../src/data/weapons.ts';
import { BALL, BATTERY, BLACK_HOLE, FROG, GHOST, ICON_BODIES, ROCKET, SAW, WEAPON_ICON, flightIcon } from '../../src/render/weapon-icons.ts';

describe('flight icons', () => {
  const icon = (id: string): string | undefined => WEAPON_ICON[id];

  it('flies nearly every weapon as the rocket', () => {
    for (const id of ['bombardment', 'shell', 'heavy', 'nuke', 'cluster', 'strike', 'homer', 'needle', 'nailgun', 'chute', 'dirt', 'sink', 'arc']) expect(icon(id), id).toBe(ROCKET);
    const rockets = Object.values(WEAPON_ICON).filter((n) => n === ROCKET).length;
    expect(rockets).toBeGreaterThan(Object.keys(WEAPON_ICON).length * 0.6);
  });

  it('flies anything that bounces, rolls or skips as the cannonball', () => {
    for (const id of ['bouncer', 'boomer', 'roller', 'marbles', 'skipper', 'pinball', 'ricochetrifle', 'rebound', 'bumperbowling']) expect(icon(id), id).toBe(BALL);
  });

  it('keeps the saws, the Frog, the Battery and the Phantom as themselves', () => {
    expect(icon('saw')).toBe(SAW); expect(icon('flywheel')).toBe(SAW);
    expect(icon('frog')).toBe(FROG);
    expect(icon('battery')).toBe(BATTERY);
    expect(icon('phantom')).toBe(GHOST);
  });

  it('gives the black holes their own disc', () => {
    for (const id of ['hole', 'chasm', 'gravity']) expect(icon(id), id).toBe(BLACK_HOLE);
  });

  it('covers every weapon that fires a shot, with art for each icon it names', () => {
    for (const [id, w] of Object.entries(WEAPONS)) {
      const name = flightIcon(w.spec);
      if (w.spec.self || w.spec.meta) expect(name, id).toBeNull();
      else { expect(icon(id), id).toBe(name); expect(ICON_BODIES[name!], id).toContain('<path'); }
    }
    expect(Object.keys(ICON_BODIES).sort()).toEqual([BALL, BATTERY, BLACK_HOLE, FROG, GHOST, ROCKET, SAW].sort());
  });
});

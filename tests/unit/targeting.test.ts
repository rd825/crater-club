// Where shots go: guided rounds fly for the rival they were AIMED at (not whoever is nearest),
// Danger Rope and Magnablobs only catch a rival their blast reaches, Bombardment's follow-up
// missiles come down on the first strike, and Rebound Lasers are true mirror-bouncing beams.

import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/engine/engine.ts';
import { silentUI, silentAudio } from '../../src/engine/bridge.ts';
import { FakeClock } from '../helpers/harness.ts';
import { AIR, CELL, STONE } from '../../src/engine/constants.ts';
import type { MatchConfig, Tank } from '../../src/engine/types.ts';
import { iconFlight } from '../../src/render/weapon-art.ts';

const GROUND_Y = 420;

/** A dead-flat stone field with the tanks stood at the given x positions (tank 0 has the turn). */
function flat(xs: number[], wind = 0): { eng: Engine; tanks: Tank[] } {
  const cfg: MatchConfig = {
    players: xs.map(() => ({ type: 'regular' as const })),
    mode: 'volleys', volleys: 30, health: 150, teams: 'ffa', deal: 'random',
    wind: 'calm', size: 'medium', biome: 'hills', time: 'noon', weather: 'clear', seed: 7,
  };
  const eng = new Engine(silentUI, silentAudio, new FakeClock());
  eng.newGame(cfg);
  const g = eng.G.g, cols = eng.G.cols, rows = eng.G.rows, r0 = GROUND_Y / CELL;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) g[r * cols + c] = r < r0 ? AIR : STONE;
  eng.S.sources = []; eng.S.props = [];
  eng.S.tanks.forEach((t, i) => { t.x = xs[i]; t.y = GROUND_Y; t.vy = 0; t.falling = false; t.afloat = false; });
  eng.S.tracerRound = false; eng.S.turn = 0; eng.S.phase = 'aim'; eng.S.wind = wind;
  return { eng, tanks: eng.S.tanks };
}

function resolve(eng: Engine, cap = 2500): void {
  for (let n = 0; eng.S.phase === 'flight' && n < cap; n++) eng.advance(0.05);
}
const taken = (eng: Engine, t: Tank): number => eng.S.taken[t.id] || 0;

describe('guided rounds fly for the rival they were aimed at', () => {
  it('a Homer lobbed over a near tank at a far one stays on the far one', () => {
    const { eng, tanks: [me, near, far] } = flat([150, 430, 1000]);
    eng.loadAndAim('shell', far); // an aim whose plain flight comes down on the far tank
    me.weapons = ['homer']; me.sel = 0;
    eng.fire();
    expect(eng.S.projs[0].tgt).toBe(far.id);
    resolve(eng);
    expect(taken(eng, far)).toBeGreaterThan(0);
    expect(taken(eng, near)).toBe(0);
  });

  it('...and one aimed at the near tank goes for the near tank', () => {
    const { eng, tanks: [, near, far] } = flat([150, 430, 1000]);
    expect(eng.loadAndAim('homer', near)).toBe(0);
    eng.fire();
    expect(eng.S.projs[0].tgt).toBe(near.id);
    resolve(eng);
    expect(taken(eng, near)).toBeGreaterThan(0);
    expect(taken(eng, far)).toBe(0);
  });

  it('a lock-on beam fired away from the nearest rival does not turn back for it', () => {
    // The left tank is much nearer; the barrel points right, at the far one.
    const { eng, tanks: [me, left, right] } = flat([500, 330, 1080]);
    me.weapons = ['neutron']; me.sel = 0; me.angle = 0; me.power = 80;
    eng.fire();
    expect(eng.S.projs[0].tgt).toBe(right.id);
    resolve(eng);
    expect(taken(eng, right)).toBeGreaterThan(0);
    expect(taken(eng, left)).toBe(0);
  });

  it('every blade of a guided fan picks a target, and the solver still predicts real hits', () => {
    const { eng, tanks: [, near, far] } = flat([150, 430, 1000]);
    expect(eng.loadAndAim('howitzer', far)).toBe(0); // the AI's imagined shot connects with the far tank...
    eng.fire();
    expect(eng.S.projs[0].tgt).toBe(far.id);
    resolve(eng);
    expect(taken(eng, far)).toBeGreaterThan(0); // ...and so does the real one
    expect(taken(eng, near)).toBe(0);
  });
});

describe('Danger Rope and Magnablobs need to land on their target', () => {
  for (const [id, caught] of [['dangerrope', (t: Tank, x0: number) => Math.abs(t.x - x0) > 20], ['magnablobs', (t: Tank) => (t.rooted || 0) > 0]] as [string, (t: Tank, x0: number) => boolean][]) {
    it(`${id}: a hit catches the rival`, () => {
      const { eng, tanks: [, foe] } = flat([200, 700]);
      eng.loadAndAim(id, foe); eng.fire(); resolve(eng);
      expect(caught(foe, 700)).toBe(true);
    });
    it(`${id}: a shot that lands 120px wide does not`, () => {
      const { eng, tanks: [, foe] } = flat([200, 700]);
      eng.loadAndAim(id, foe);
      foe.x = 820; // the shot is already aimed; the rival is no longer where it lands
      eng.fire(); resolve(eng);
      expect(caught(foe, 820)).toBe(false);
      expect(taken(eng, foe)).toBe(0);
    });
  }
});

describe('Bombardment', () => {
  for (const wind of [0, 18, -18]) {
    it(`every follow-up missile comes down on the first strike (wind ${wind})`, () => {
      const { eng, tanks: [, foe] } = flat([200, 760], wind);
      // Record every blast. (explode is private; the test reaches in rather than widening the API.)
      const blasts: number[] = [], inner = eng as unknown as { explode: (x: number, ...rest: unknown[]) => void }, real = inner.explode.bind(eng);
      inner.explode = (x, ...rest) => { blasts.push(x); real(x, ...rest); };
      eng.loadAndAim('bombardment', foe);
      foe.x = 1100; // step the rival aside, so the missiles' own aim is what's measured
      eng.fire(); resolve(eng);
      expect(blasts.length).toBe(7); // the opening strike + six missiles
      for (const x of blasts) expect(Math.abs(x - blasts[0])).toBeLessThanOrEqual(12);
    });
  }
});

describe('Rebound Lasers', () => {
  it('fires three straight beams that mirror off the ground without losing speed', () => {
    const { eng, tanks: [me] } = flat([200, 1100]);
    me.weapons = ['rebound']; me.sel = 0; me.angle = 20; me.power = 50; // 20° above the horizon, to the right
    eng.fire();
    expect(eng.S.projs.length).toBe(3);
    const p = eng.S.projs.find((q) => q.primary)!;
    expect(Math.hypot(p.vx, p.vy)).toBeCloseTo(900, 0);
    const vx0 = p.vx;
    // up to the ceiling, back down, and off the ground
    for (let n = 0; n < 400 && !p.dead && (p.bounce || 0) === 4; n++) eng.advance(1 / 120);
    expect(p.dead).toBeFalsy();
    expect(p.bounce).toBe(3); // one ground reflection spent
    expect(p.vy).toBeLessThan(0); // heading back up
    expect(p.vx).toBeCloseTo(vx0, 0); // a flat floor leaves the horizontal speed alone...
    expect(Math.hypot(p.vx, p.vy)).toBeCloseTo(900, 0); // ...and nothing is lost in the bounce
    resolve(eng);
    expect(eng.S.phase).not.toBe('flight'); // and it always ends
  });

  it('a beam that never meets the ground still burns out', () => {
    const { eng, tanks: [me] } = flat([200, 1100]);
    const g = eng.G.g; g.fill(AIR); // nothing to hit but the walls and the ceiling
    me.y = 300; eng.S.tanks[1].y = 500;
    me.weapons = ['rebound']; me.sel = 0; me.angle = 10; me.power = 50;
    eng.fire();
    resolve(eng, 400);
    expect(eng.S.projs.length).toBe(0);
  });
});

describe('flight icons in the air', () => {
  it('the Battery tumbles; the cannonball rolls under fixed lighting', () => {
    expect(iconFlight('battery').spin).toBe(true);
    expect(iconFlight('bouncer')).toMatchObject({ spin: true, shade: true });
    expect(iconFlight('saw').shade).toBeFalsy();
    expect(iconFlight('frog').spin).toBe(false);
  });
});

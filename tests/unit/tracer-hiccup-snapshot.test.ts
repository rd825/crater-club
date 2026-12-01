// Setup options, AI awareness and snapshot safety added after the first rebuild pass.

import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/engine/engine.ts';
import { silentUI, silentAudio } from '../../src/engine/bridge.ts';
import { validateSettings } from '../../src/data/options.ts';
import { FakeClock, stepFrames } from '../helpers/harness.ts';
import type { MatchConfig } from '../../src/engine/types.ts';

const cfg = (over: Partial<MatchConfig> = {}): MatchConfig => ({
  players: [{ type: 'ace' }, { type: 'ace' }],
  mode: 'volleys', volleys: 6, health: 150, teams: 'ffa', deal: 'random',
  wind: 'calm', size: 'medium', biome: 'hills', time: 'noon', weather: 'clear', seed: 77, ...over,
});

function start(c: MatchConfig): { eng: Engine; clock: FakeClock } {
  const clock = new FakeClock();
  const eng = new Engine(silentUI, silentAudio, clock);
  eng.newGame(c);
  return { eng, clock };
}

describe('tracer round option', () => {
  it('is on by default and can be switched off', () => {
    expect(start(cfg()).eng.S.tracerRound).toBe(true);
    expect(start(cfg({ tracer: 'on' })).eng.S.tracerRound).toBe(true);
    expect(start(cfg({ tracer: 'off' })).eng.S.tracerRound).toBe(false);
  });

  it('is a validated setting that defaults to on', () => {
    expect(validateSettings({}).tracer).toBe('on');
    expect(validateSettings({ tracer: 'off' }).tracer).toBe('off');
    expect(validateSettings({ tracer: 'sometimes' }).tracer).toBe('on');
  });

  it('a match with the tracer round off plays through to the end', () => {
    const { eng, clock } = start(cfg({ tracer: 'off', volleys: 2 }));
    for (let n = 0; eng.S.phase !== 'over' && n < 40; n++) stepFrames(eng, clock, 200);
    expect(eng.S.phase).toBe('over');
    expect(eng.S.stats.map((s) => s.shots)).toEqual([2, 2]);
  });
});

describe('AI and Hiccup Gas', () => {
  /** The opening plan of tank 0 (same seed every time), optionally hiccuping. */
  const plan = (type: 'ace' | 'rookie', hiccup: boolean): { a: number; p: number } => {
    const { eng, clock } = start(cfg({ tracer: 'off', players: [{ type }, { type: 'ace' }] }));
    eng.S.tanks[0].hiccup = hiccup;
    clock.advance(1500); // let the scheduled AI think run; no frames, so nothing has fired yet
    const pl = eng.S.aiPlan!;
    expect(pl, 'AI has planned its shot').toBeTruthy();
    return { a: pl.a, p: pl.p };
  };

  it('an ace pre-inverts its aim so the mirrored shot comes out as planned', () => {
    const straight = plan('ace', false), hic = plan('ace', true);
    // fire() turns angle a into 180 - a and power p into 105 - p for a hiccuping tank
    expect(180 - hic.a).toBeCloseTo(straight.a, 6);
    expect(105 - hic.p).toBeCloseTo(straight.p, 6);
  });

  it('a rookie does not notice and aims as usual', () => {
    expect(plan('rookie', true)).toEqual(plan('rookie', false));
  });
});

describe('AI ranging in fog', () => {
  it('a veteran tightens its aim half as fast when fog hides where the last shot went', () => {
    // Same seed and RNG draws every time; only how many shots of ranging it has, and the weather.
    const angle = (ranged: number, fog: boolean): number => {
      const { eng, clock } = start(cfg({ tracer: 'off', players: [{ type: 'veteran' }, { type: 'ace' }] }));
      if (fog) eng.S.env.weather = 'fog'; // after map generation, so the terrain and RNG state match
      Object.assign(eng.S.tanks[0], { rangeN: ranged, lastFoe: 1 });
      clock.advance(1500);
      return eng.S.aiPlan!.a;
    };
    // Veteran: spread multiplier = max(0.3, 0.7^n) in clear air, 0.7^(n/2) floored the same in fog.
    const cold = angle(0, false), clear = angle(4, false), fog = angle(4, true);
    const err = (cold - clear) / (1 - 0.3), solved = cold - err; // cold = solved + err, clear = solved + 0.3·err
    expect(Math.abs(err)).toBeGreaterThan(0.01);
    expect(fog).toBeCloseTo(solved + 0.7 ** 2 * err, 6);
    expect(Math.abs(fog - solved)).toBeGreaterThan(Math.abs(clear - solved));
  });
});

describe('snapshot safety', () => {
  const played = (): { eng: Engine; snap: Record<string, unknown> } => {
    const { eng, clock } = start(cfg({ biome: 'caldera', tracer: 'off' }));
    stepFrames(eng, clock, 400);
    return { eng, snap: JSON.parse(JSON.stringify(eng.stable)) as Record<string, unknown> };
  };

  it('springs and vents are saved, so a resumed lava lake keeps refilling', () => {
    const { eng, snap } = played();
    expect(eng.S.sources.length).toBeGreaterThan(0); // caldera has a lava vent
    const again = new Engine(silentUI, silentAudio, new FakeClock());
    again.restore({ ...snap });
    expect(again.S.sources).toEqual(eng.S.sources);
  });

  it('rejects a damaged snapshot before touching the game in progress', () => {
    const { snap } = played();
    const tanks = snap.tanks as { weapons: string[] }[];
    const broken: [string, Record<string, unknown>][] = [
      ['wrong version', { ...snap, v: 4 }],
      ['no tanks', { ...snap, tanks: [] }],
      ['a weapon this build does not have', { ...snap, tanks: tanks.map((t, i) => (i ? t : { ...t, weapons: ['smokescreen'] })) }],
      ['terrain of the wrong size', { ...snap, grid: [1, 10] }],
      ['an unknown biome', { ...snap, env: { ...(snap.env as object), biome: 'atlantis' } }],
      ['scores for the wrong number of tanks', { ...snap, scores: [1] }],
      ['a turn index out of range', { ...snap, turn: 9 }],
    ];
    for (const [what, bad] of broken) {
      const { eng } = start(cfg());
      const before = eng.S, gridBefore = eng.G;
      expect(() => eng.restore(bad), what).toThrow(/Unreadable saved match/);
      expect(eng.S, what).toBe(before);
      expect(eng.G, what).toBe(gridBefore);
    }
  });
});

describe('turn timer', () => {
  const human = (timer?: number) => start(cfg({ tracer: 'off', timer, players: [{ type: 'human' }, { type: 'ace' }] }));

  it('with no timer set, a human turn waits indefinitely', () => {
    const { eng, clock } = human();
    expect(eng.S.turnT).toBe(-1);
    stepFrames(eng, clock, 600); // 30 seconds of real time
    expect(eng.S.phase).toBe('aim');
    expect(eng.S.turn).toBe(0);
  });

  it('when the clock runs out, the shot fires as aimed and play moves on', () => {
    const { eng, clock } = human(15);
    expect(eng.S.turnT).toBe(15);
    eng.cur().weapons[eng.cur().sel] = 'shell'; // whatever was dealt: a Soap Bubble fires nothing and counts no shot
    stepFrames(eng, clock, 280); // 14 real seconds: still the human's aim
    expect(eng.S.phase).toBe('aim');
    expect(eng.S.turnT).toBeGreaterThan(0);
    expect(eng.S.turnT).toBeLessThan(1.5);
    stepFrames(eng, clock, 40); // past 15 seconds
    expect(eng.S.stats[0].shots).toBe(1);
    expect(eng.S.log[0]).toMatchObject({ by: 0 });
  });

  it('computer turns are never on the clock, and a paused match does not count down', () => {
    const { eng, clock } = human(15);
    eng.paused = true;
    stepFrames(eng, clock, 600);
    expect(eng.S.turnT).toBe(15);
    eng.paused = false;
    expect(start(cfg({ tracer: 'off', timer: 15 })).eng.S.turnT).toBe(-1);
  });
});

describe('teams by seat', () => {
  const sides = (players: MatchConfig['players']): number[] => start(cfg({ teams: 'teams', players })).eng.S.teamOf;

  it('uses the side each seat chose', () => {
    expect(sides([{ type: 'ace', team: 1 }, { type: 'ace', team: 0 }, { type: 'ace', team: 1 }, { type: 'ace', team: 0 }])).toEqual([1, 0, 1, 0]);
  });

  it('defaults to left half against right half, and works with an odd count', () => {
    expect(sides([{ type: 'ace' }, { type: 'ace' }, { type: 'ace' }, { type: 'ace' }])).toEqual([0, 0, 1, 1]);
    expect(sides([{ type: 'ace' }, { type: 'ace' }, { type: 'ace' }])).toEqual([0, 0, 1]);
  });

  it('falls back to everyone for themselves when a side is empty or there are only two tanks', () => {
    expect(sides([{ type: 'ace', team: 0 }, { type: 'ace', team: 0 }, { type: 'ace', team: 0 }])).toEqual([0, 1, 2]);
    expect(sides([{ type: 'ace', team: 0 }, { type: 'ace', team: 1 }])).toEqual([0, 1]);
  });
});

describe('renamed weapon ids in an old save', () => {
  it('restores a match saved with the old ids, under the new ones', () => {
    const { eng, clock } = start(cfg({ tracer: 'off' }));
    stepFrames(eng, clock, 50);
    const snap = JSON.parse(JSON.stringify(eng.stable)) as { tanks: { weapons: string[] }[]; lastId: string | null } & Record<string, unknown>;
    snap.tanks[0].weapons = ['concrete', 'spikepit', 'snowcone', 'shell'];
    snap.lastId = 'snowcone';
    const again = new Engine(silentUI, silentAudio, new FakeClock());
    again.restore(snap);
    expect(again.S.tanks[0].weapons).toEqual(['haymaker', 'uppercut', 'magmamortar', 'shell']);
    expect(again.S.lastId).toBe('magmamortar');
  });
});

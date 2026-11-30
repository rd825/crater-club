// The AI aims by flying imagined shots (Engine.simShot). These tests pin the property that makes
// that worth doing: for a weapon with its own flight — guided, rolling, skipping, hopping,
// burrowing — a shot the solver predicts will connect really does connect when fired.

import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/engine/engine.ts';
import { silentUI, silentAudio } from '../../src/engine/bridge.ts';
import { FakeClock } from '../helpers/harness.ts';
import type { MatchConfig } from '../../src/engine/types.ts';

function arena(biome: string, seed: number): Engine {
  const cfg: MatchConfig = {
    players: [{ type: 'regular' }, { type: 'regular' }],
    mode: 'volleys', volleys: 30, health: 150, teams: 'ffa', deal: 'random',
    wind: 'breeze', size: 'medium', biome, time: 'noon', weather: 'clear', seed,
  };
  const eng = new Engine(silentUI, silentAudio, new FakeClock());
  eng.newGame(cfg);
  eng.S.tracerRound = false; // skip the ranging volley; fire live immediately
  eng.S.phase = 'aim';
  return eng;
}

/** Fire the solver's shot at tank 1 on several maps; count predicted hits and how many landed. */
function trial(id: string): { arenas: number; predicted: number; landed: number } {
  let arenas = 0, predicted = 0, landed = 0;
  for (const biome of ['hills', 'peaks', 'mesa']) for (const seed of [101, 102, 103]) {
    const eng = arena(biome, seed), foe = eng.S.tanks[1];
    arenas++;
    if (eng.loadAndAim(id, foe) !== 0) continue; // solver found no direct hit on this map
    predicted++;
    eng.fire();
    for (let n = 0; eng.S.phase === 'flight' && n < 2500; n++) eng.advance(0.05);
    if ((eng.S.taken[foe.id] || 0) > 0) landed++;
  }
  return { arenas, predicted, landed };
}

describe('AI shot solver follows each weapon\'s real flight', () => {
  // One weapon per flight model the solver simulates.
  const cases: [string, string][] = [
    ['homer', 'assist homing'],
    ['howitzer', 'lock-on homing'],
    ['roller', 'rolling'],
    ['skipper', 'skipping'],
    ['frog', 'hopping'],
    ['mole', 'burrowing'],
    ['boosterworm', 'worm'],
  ];
  for (const [id, what] of cases) {
    it(`${id} (${what}): predicted hits land`, () => {
      const r = trial(id);
      expect(r.predicted, `solver found a hit on only ${r.predicted} of ${r.arenas} maps`).toBeGreaterThanOrEqual(6);
      // Skips and hops chip the ground as they go, which the solver can't see, so allow one stray.
      expect(r.landed, `${r.landed} of ${r.predicted} predicted hits landed`).toBeGreaterThanOrEqual(r.predicted - 1);
    });
  }
});

describe('match tallies', () => {
  it('counts a damaging shot as one shot, one hit, with its damage as the best', () => {
    const eng = arena('hills', 111), me = eng.S.tanks[0], foe = eng.S.tanks[1];
    expect(eng.loadAndAim('shell', foe)).toBe(0);
    eng.fire();
    for (let n = 0; eng.S.phase === 'flight' && n < 2500; n++) eng.advance(0.05);
    const st = eng.S.stats[me.id];
    expect(st.shots).toBe(1);
    expect(st.hits).toBe(1);
    expect(st.best).toBeGreaterThan(0);
    expect(st.best).toBe(eng.S.scores[me.id]); // volleys mode: score is damage dealt
    expect(eng.S.stats[foe.id].taken).toBe(st.best);
    expect(eng.S.stats[foe.id].shots).toBe(0);
  });

  it('does not count Soap Bubble (fires nothing) as a shot', () => {
    const eng = arena('hills', 111), me = eng.S.tanks[0];
    eng.loadAndAim('bubble', null);
    eng.fire();
    expect(eng.S.stats[me.id].shots).toBe(0);
  });

  it('survives a snapshot round-trip, and an older snapshot without tallies restores cleanly', () => {
    const eng = arena('hills', 111), me = eng.S.tanks[0], foe = eng.S.tanks[1];
    eng.loadAndAim('shell', foe);
    eng.fire();
    for (let n = 0; eng.S.phase === 'flight' && n < 2500; n++) eng.advance(0.05);
    const snap = JSON.parse(JSON.stringify(eng.stable)) as Record<string, unknown>;
    expect(snap.v).toBe(5);
    const again = new Engine(silentUI, silentAudio, new FakeClock());
    again.restore({ ...snap });
    expect(again.S.stats[me.id]).toEqual(eng.S.stats[me.id]);
    const { stats: _dropped, ...old } = snap;
    const legacy = new Engine(silentUI, silentAudio, new FakeClock());
    legacy.restore(old);
    expect(legacy.S.stats.map((s) => s.shots)).toEqual([0, 0]);
  });
});

describe('a shot always comes down', () => {
  // A zero-gravity lock-on beam that misses its first pass can circle its target at the radius its
  // turn rate allows, never closing and never leaving the map. That used to hold the match in its
  // flight phase forever (seen as a frozen 6-tank match). Now the beam's turn tightens the longer it
  // has flown, so the circle spirals in and it connects; and if it somehow never did, it burns out.
  const orbit = (id: string): { eng: Engine; frames: number; taken: number } => {
    const eng = arena('hills', 101), foe = eng.S.tanks[1];
    eng.loadAndAim(id, foe);
    eng.fire();
    const beam = eng.S.projs[0];
    // Broadside to the target, one turning-radius away: the stable orbit.
    beam.x = foe.x; beam.y = foe.y - 7 - 134; beam.vx = 900; beam.vy = 0;
    let frames = 0;
    while (eng.S.phase === 'flight' && frames < 600) { eng.advance(0.05); frames++; }
    return { eng, frames, taken: eng.S.taken[foe.id] || 0 };
  };
  for (const id of ['neutron', 'turbocannon']) {
    it(`${id} put into an orbit around its target spirals in and hits it`, () => {
      const r = orbit(id);
      expect(r.eng.S.phase, `still in flight after ${r.frames} frames`).not.toBe('flight');
      expect(r.taken, 'damage to the orbited tank').toBeGreaterThan(0);
    });
  }

  it('a beam with nothing left to hit still ends its flight (burn-out backstop)', () => {
    const eng = arena('hills', 101), foe = eng.S.tanks[1];
    eng.loadAndAim('neutron', foe);
    eng.fire();
    const beam = eng.S.projs[0];
    // Mark the only rival as already pierced: the beam stops steering, and here it is boxed in a
    // tight circle by hand each tick so it can neither connect nor fly off the map.
    beam.hitIds = [foe.id];
    let frames = 0;
    while (eng.S.phase === 'flight' && frames < 600) {
      const a = frames * 0.4; beam.x = 600 + Math.cos(a) * 40; beam.y = 60 + Math.sin(a) * 20;
      eng.advance(0.05); frames++;
    }
    expect(eng.S.phase, `still in flight after ${frames} frames`).not.toBe('flight');
    expect(eng.S.taken[foe.id] || 0).toBe(0);
  });
});

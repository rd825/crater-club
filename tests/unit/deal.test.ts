// The random weapon deal has two fairness rules, both exercised here:
//   1. Each tank's hand totals roughly equal rating ("points") so no party starts ahead.
//   2. Barrier-Be-Gone (purge) is never dealt to a tank unless a rival holds a Soap Bubble
//      (bubble) — the shield it exists to strip.

import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/engine/engine.ts';
import { silentUI, silentAudio } from '../../src/engine/bridge.ts';
import { FakeClock } from '../helpers/harness.ts';
import { WEAPONS } from '../../src/data/weapons.ts';
import type { Engine as EngineT } from '../../src/engine/engine.ts';
import type { MatchConfig } from '../../src/engine/types.ts';
import type { PlayerType } from '../../src/engine/constants.ts';

function deal(over: Partial<MatchConfig> = {}): EngineT {
  const cfg: MatchConfig = {
    players: [{ type: 'regular' }, { type: 'regular' }],
    mode: 'volleys', volleys: 10, health: 150, teams: 'ffa', deal: 'random',
    wind: 'calm', size: 'medium', biome: 'hills', time: 'noon', weather: 'clear', seed: 1,
    ...over,
  };
  const eng = new Engine(silentUI, silentAudio, new FakeClock());
  eng.newGame(cfg);
  return eng;
}

const handTotal = (ids: string[]) => ids.reduce((s, id) => s + WEAPONS[id].rating!, 0);

describe('random deal — fairness (equal points per party)', () => {
  it('every tank is dealt exactly `per` weapons', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const eng = deal({ seed, volleys: 8 });
      for (const t of eng.S.tanks) expect(t.weapons.length).toBe(eng.S.per);
    }
  });

  it('keeps the total rating close across tanks (far tighter than one big weapon)', () => {
    let worst = 0;
    const counts = [2, 3, 4, 6, 8];
    for (const n of counts) {
      const players = Array.from({ length: n }, () => ({ type: 'regular' as PlayerType }));
      for (let seed = 1; seed <= 30; seed++) {
        const eng = deal({ players, seed, volleys: 10 });
        const totals = eng.S.tanks.map((t) => handTotal(t.weapons));
        worst = Math.max(worst, Math.max(...totals) - Math.min(...totals));
      }
    }
    // Biggest weapon rating is 4.6; a fair partition keeps the whole field inside one such card.
    expect(worst).toBeLessThanOrEqual(4.6);
  });
});

describe('random deal — Barrier-Be-Gone needs a rival Soap Bubble', () => {
  it('never deals purge unless an opponent holds bubble (FFA, many seeds)', () => {
    for (let seed = 1; seed <= 120; seed++) {
      const eng = deal({ seed, volleys: 10 });
      const { tanks, teamOf } = eng.S;
      for (const t of tanks) {
        if (!t.weapons.includes('purge')) continue;
        const rivalHasBubble = tanks.some((u) => teamOf[u.id] !== teamOf[t.id] && u.weapons.includes('bubble'));
        expect(rivalHasBubble).toBe(true);
      }
    }
  });

  it('holds the rule in teams mode too', () => {
    const players = Array.from({ length: 4 }, () => ({ type: 'regular' as PlayerType }));
    for (let seed = 1; seed <= 80; seed++) {
      const eng = deal({ players, teams: 'teams', seed, volleys: 10 });
      const { tanks, teamOf } = eng.S;
      for (const t of tanks) {
        if (!t.weapons.includes('purge')) continue;
        const rivalHasBubble = tanks.some((u) => teamOf[u.id] !== teamOf[t.id] && u.weapons.includes('bubble'));
        expect(rivalHasBubble).toBe(true);
      }
    }
  });
});

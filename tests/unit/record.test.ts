// Lifetime record, share text, custom tank names and the winner flags they rest on.

import { describe, it, expect } from 'vitest';
import { addMatch, validateRecord, shareText, EMPTY_RECORD } from '../../src/game/record.ts';
import { validateSettings, NAME_MAX } from '../../src/data/options.ts';
import { runMatch } from '../helpers/harness.ts';
import type { GameOverResult, MatchConfig, TankStats } from '../../src/engine/types.ts';

const stats = (best: number): TankStats => ({ shots: 5, hits: 3, best, kills: 0, taken: 10, cur: 0 });
const row = (name: string, isAI: boolean, won: boolean, dealt: number, best: number): GameOverResult['rows'][number] =>
  ({ name, color: '#fff', isAI, sub: '', score: dealt, stats: stats(best), won, dealt });
const result = (...rows: GameOverResult['rows']): GameOverResult => ({ title: rows.find((r) => r.won) ? rows.find((r) => r.won)!.name + ' wins' : 'Dead heat', color: '', rows });

describe('lifetime record', () => {
  it('counts a match the human won', () => {
    const r = addMatch(EMPTY_RECORD, result(row('Mint', false, true, 120, 44), row('Rose', true, false, 60, 30)));
    expect(r).toEqual({ played: 1, won: 1, bestShot: 44, damage: 120 });
  });

  it('counts a loss as played but not won, and keeps the earlier best shot', () => {
    const before = { played: 3, won: 2, bestShot: 58, damage: 400 };
    const r = addMatch(before, result(row('Rose', true, true, 150, 70), row('Mint', false, false, 40, 21)));
    expect(r).toEqual({ played: 4, won: 2, bestShot: 58, damage: 440 }); // the computer's 70 is not the player's
  });

  it('a draw is played, not won; a net-negative score adds no damage', () => {
    const r = addMatch(EMPTY_RECORD, result(row('Mint', false, false, -12, 0), row('Rose', true, false, -12, 0)));
    expect(r).toEqual({ played: 1, won: 0, bestShot: 0, damage: 0 });
  });

  it('ignores an all-computer match', () => {
    const before = { played: 3, won: 2, bestShot: 58, damage: 400 };
    expect(addMatch(before, result(row('Mint', true, true, 99, 60), row('Rose', true, false, 1, 1)))).toBe(before);
  });

  it('reads stored data defensively', () => {
    expect(validateRecord(null)).toEqual(EMPTY_RECORD);
    expect(validateRecord('nope')).toEqual(EMPTY_RECORD);
    expect(validateRecord({ played: 4, won: 9, bestShot: -3, damage: 'lots' })).toEqual({ played: 4, won: 4, bestShot: 0, damage: 0 });
    expect(validateRecord({ played: 2.9, won: 1, bestShot: 40, damage: 300 })).toEqual({ played: 2, won: 1, bestShot: 40, damage: 300 });
  });

  it('share text names the result, every tank and the link', () => {
    const text = shareText(result(row('Mint', false, true, 120, 44), row('Rose', true, false, 60, 30)), 'https://example.test/');
    expect(text.split('\n')).toEqual(['Crater Club — Mint wins', '★ Mint: 120', 'Rose: 60', 'https://example.test/']);
  });
});

describe('winner flags and custom names from a real match', () => {
  const cfg = (over: Partial<MatchConfig>): MatchConfig => ({
    players: [{ type: 'ace', name: 'Katya' }, { type: 'regular' }, { type: 'veteran', name: 'Boom' }, { type: 'regular' }],
    mode: 'volleys', volleys: 3, health: 150, teams: 'ffa', deal: 'random', tracer: 'off',
    wind: 'calm', size: 'medium', biome: 'hills', time: 'noon', weather: 'clear', seed: 31, ...over,
  });

  it('free-for-all: exactly the top scorer is flagged, and names carry through', () => {
    const { over } = runMatch(cfg({}));
    expect(over).toBeTruthy();
    const names = over!.rows.map((r) => r.name).sort();
    expect(names).toEqual(['Boom', 'Katya', 'Lilac', 'Rose']); // seats 2 and 4 keep their default names
    const winners = over!.rows.filter((r) => r.won);
    if (over!.title === 'Dead heat') expect(winners).toHaveLength(0);
    else { expect(winners).toHaveLength(1); expect(winners[0]).toBe(over!.rows[0]); expect(over!.title).toBe(winners[0].name + ' wins'); }
    for (const r of over!.rows) expect(r.dealt).toBe(r.score);
  });

  it('teams: both tanks of the winning side are flagged', () => {
    const { over } = runMatch(cfg({ teams: 'teams', seed: 32 }));
    expect(over).toBeTruthy();
    const winners = over!.rows.filter((r) => r.won);
    expect(over!.title === 'Dead heat' ? winners.length === 0 : winners.length === 2).toBe(true);
  });

  it('health mode: the survivor is flagged', () => {
    const { over, eng } = runMatch(cfg({ mode: 'health', health: 30, seed: 33, players: [{ type: 'ace' }, { type: 'ace' }] }));
    expect(over).toBeTruthy();
    const alive = eng.S.tanks.filter((t) => !t.dead).map((t) => t.name);
    expect(over!.rows.filter((r) => r.won).map((r) => r.name)).toEqual(alive);
  });
});

describe('tank names in settings', () => {
  it('keeps a name, trims it, caps its length and drops an empty one', () => {
    const s = validateSettings({ players: [{ type: 'human', name: '  Katya  ' }, { type: 'ace', name: 'x'.repeat(40) }, { type: 'regular', name: '   ' }, { type: 'rookie', name: 7 }] });
    expect(s.players).toEqual([{ type: 'human', name: 'Katya' }, { type: 'ace', name: 'x'.repeat(NAME_MAX) }, { type: 'regular' }, { type: 'rookie' }]);
  });
});

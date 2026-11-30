// Lifetime record, share text, custom tank names and the winner flags they rest on.

import { describe, it, expect } from 'vitest';
import { addMatch, validateRecord, shareText, seedFromCode, randomCode, addGame, seriesWinners, EMPTY_RECORD, HISTORY_MAX, type Series } from '../../src/game/record.ts';
import { validateSettings, cleanCode, NAME_MAX } from '../../src/data/options.ts';
import { runMatch } from '../helpers/harness.ts';
import type { GameOverResult, MatchConfig, TankStats } from '../../src/engine/types.ts';

const stats = (best: number): TankStats => ({ shots: 5, hits: 3, best, kills: 0, taken: 10, cur: 0 });
const row = (name: string, isAI: boolean, won: boolean, dealt: number, best: number): GameOverResult['rows'][number] =>
  ({ id: 0, name, color: '#fff', isAI, sub: '', score: dealt, stats: stats(best), won, dealt });
/** Rows are numbered in the order given: the first is seat 0. */
const result = (...rows: GameOverResult['rows']): GameOverResult => {
  rows.forEach((r, i) => { r.id = i; });
  return { title: rows.find((r) => r.won) ? rows.find((r) => r.won)!.name + ' wins' : 'Dead heat', color: '', rows, log: [] };
};
const NOW = 1_800_000_000_000;

describe('lifetime record', () => {
  it('counts a match the human won', () => {
    const r = addMatch(EMPTY_RECORD, result(row('Mint', false, true, 120, 44), row('Rose', true, false, 60, 30)), NOW);
    expect(r).toMatchObject({ played: 1, won: 1, bestShot: 44, damage: 120 });
    expect(r.history).toEqual([{ at: NOW, title: 'Mint wins', won: true }]);
  });

  it('counts a loss as played but not won, and keeps the earlier best shot', () => {
    const before = { ...EMPTY_RECORD, played: 3, won: 2, bestShot: 58, damage: 400 };
    const r = addMatch(before, result(row('Rose', true, true, 150, 70), row('Mint', false, false, 40, 21)), NOW);
    expect(r).toMatchObject({ played: 4, won: 2, bestShot: 58, damage: 440 }); // the computer's 70 is not the player's
  });

  it('a draw is played, not won; a net-negative score adds no damage', () => {
    const r = addMatch(EMPTY_RECORD, result(row('Mint', false, false, -12, 0), row('Rose', true, false, -12, 0)), NOW);
    expect(r).toMatchObject({ played: 1, won: 0, bestShot: 0, damage: 0 });
  });

  it('ignores an all-computer match', () => {
    const before = { ...EMPTY_RECORD, played: 3, won: 2, bestShot: 58, damage: 400 };
    expect(addMatch(before, result(row('Mint', true, true, 99, 60), row('Rose', true, false, 1, 1)), NOW)).toBe(before);
  });

  it('reads stored data defensively', () => {
    expect(validateRecord(null)).toEqual(EMPTY_RECORD);
    expect(validateRecord('nope')).toEqual(EMPTY_RECORD);
    expect(validateRecord({ played: 4, won: 9, bestShot: -3, damage: 'lots' })).toEqual({ ...EMPTY_RECORD, played: 4, won: 4 });
    expect(validateRecord({ played: 2.9, won: 1, bestShot: 40, damage: 300 })).toEqual({ ...EMPTY_RECORD, played: 2, won: 1, bestShot: 40, damage: 300 });
    // a record saved before weapons and history existed still loads; junk entries are dropped
    const r = validateRecord({ played: 1, won: 1, weapons: { shell: { fired: 3, best: 30, total: 61 }, bad: 'x', none: { fired: 0 } }, history: [{ at: 5, title: 'Mint wins', won: true, code: 'ABCDE' }, 'junk', { title: 7 }] });
    expect(r.weapons).toEqual({ shell: { fired: 3, best: 30, total: 61 } });
    expect(r.history).toEqual([{ at: 5, title: 'Mint wins', won: true, code: 'ABCDE' }]);
  });

  it('tallies each weapon the human fired, and only the human', () => {
    const res = result(row('Mint', false, true, 70, 40), row('Rose', true, false, 20, 20));
    res.log = [{ by: 0, id: 'shell', dmg: 30 }, { by: 1, id: 'nuke', dmg: 20 }, { by: 0, id: 'shell', dmg: 0 }, { by: 0, id: 'homer', dmg: 40 }];
    const r = addMatch(EMPTY_RECORD, res, NOW);
    expect(r.weapons).toEqual({ shell: { fired: 2, best: 30, total: 30 }, homer: { fired: 1, best: 40, total: 40 } });
  });

  it('keeps only the most recent matches, newest first', () => {
    let r = EMPTY_RECORD;
    for (let i = 0; i < HISTORY_MAX + 3; i++) r = addMatch(r, result(row('Mint', false, true, 1, 1), row('Rose', true, false, 0, 0)), NOW + i);
    expect(r.history).toHaveLength(HISTORY_MAX);
    expect(r.history[0].at).toBe(NOW + HISTORY_MAX + 2);
    expect(r.played).toBe(HISTORY_MAX + 3);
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

describe('map codes', () => {
  it('the same code always gives the same seed, and different codes differ', () => {
    expect(seedFromCode('ABCDE')).toBe(seedFromCode('ABCDE'));
    expect(seedFromCode('ABCDE')).not.toBe(seedFromCode('ABCDF'));
    expect(seedFromCode('ABCDE')).not.toBe(seedFromCode('ABCDE-2')); // game 2 of a series is another field
    expect(Number.isInteger(seedFromCode('2026-11-29'))).toBe(true);
    expect(seedFromCode('2026-11-29')).toBeGreaterThanOrEqual(0);
  });

  it('a match started from a code is the same battlefield and deal every time', () => {
    const cfg = (code: string): MatchConfig => ({
      players: [{ type: 'ace' }, { type: 'regular' }], mode: 'volleys', volleys: 2, health: 150, teams: 'ffa', deal: 'random', tracer: 'off',
      wind: 'breeze', size: 'medium', biome: 'random', time: 'random', weather: 'random', code, seed: seedFromCode(code),
    });
    const a = runMatch(cfg('DAILY-1')), b = runMatch(cfg('DAILY-1')), c = runMatch(cfg('DAILY-2'));
    expect(a.eng.S.env).toEqual(b.eng.S.env);
    expect(a.eng.S.scores).toEqual(b.eng.S.scores);
    expect(a.over!.code).toBe('DAILY-1');
    expect(a.over!.log).toEqual(b.over!.log);
    expect(a.over!.log.length).toBe(4); // two tanks, two volleys each
    expect(JSON.stringify([c.eng.S.env, c.eng.S.scores])).not.toBe(JSON.stringify([a.eng.S.env, a.eng.S.scores]));
  });

  it('random codes are five easy-to-read characters; typed codes are cleaned', () => {
    let n = 0;
    const code = randomCode(() => (n = (n + 0.137) % 1));
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
    expect(cleanCode(' my map! 2026-11-29 and more text ')).toBe('MYMAP2026-11-29A');
    expect(validateSettings({ mapCode: 'abc 12' }).mapCode).toBe('ABC12');
    expect(shareText({ title: 'Mint wins', color: '', rows: [], log: [], code: 'ABCDE' }, 'https://example.test/')).toContain('Map code: ABCDE');
  });
});

describe('best-of series', () => {
  const game = (winner: number | null): GameOverResult =>
    result(row('Mint', false, winner === 0, 1, 1), row('Rose', true, winner === 1, 1, 1));

  it('counts wins per seat until someone reaches the target; a draw counts for nobody', () => {
    let s: Series = { target: 2, wins: [0, 0], game: 1 };
    s = addGame(s, game(0)); expect(s.wins).toEqual([1, 0]); expect(seriesWinners(s)).toEqual([]);
    s = addGame(s, game(null)); expect(s.wins).toEqual([1, 0]);
    s = addGame(s, game(1)); expect(seriesWinners(s)).toEqual([]);
    s = addGame(s, game(0)); expect(s.wins).toEqual([2, 1]); expect(seriesWinners(s)).toEqual([0]);
  });

  it('a winning team takes the series together', () => {
    const res = result(row('Mint', false, true, 1, 1), row('Rose', true, false, 1, 1), row('Amber', true, true, 1, 1));
    const s = addGame({ target: 1, wins: [0, 0, 0], game: 1 }, res);
    expect(seriesWinners(s)).toEqual([0, 2]);
  });
});

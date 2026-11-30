// The player's lifetime record: a small tally kept in localStorage and shown on the setup screen.
// Pure functions here; the controller does the reading and writing.

import type { GameOverResult } from '../engine/types.ts';

export interface Record {
  /** Finished matches that had at least one human tank. */
  played: number;
  /** Of those, matches a human tank (or a team with one) won. */
  won: number;
  /** The most damage a human tank has done in a single turn, and the match total, across all matches. */
  bestShot: number;
  damage: number;
}

export const EMPTY_RECORD: Record = { played: 0, won: 0, bestShot: 0, damage: 0 };

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Read a stored record defensively: anything missing or malformed counts as zero. */
export function validateRecord(raw: unknown): Record {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_RECORD };
  const r = raw as { [k: string]: unknown };
  const played = count(r.played);
  return { played, won: Math.min(played, count(r.won)), bestShot: count(r.bestShot), damage: count(r.damage) };
}

/** Fold one finished match into the record. A match with no human tank (all computers) is not
 *  the player's, so it leaves the record as it was. */
export function addMatch(rec: Record, result: GameOverResult): Record {
  const humans = result.rows.filter((row) => !row.isAI);
  if (!humans.length) return rec;
  return {
    played: rec.played + 1,
    won: rec.won + (humans.some((row) => row.won) ? 1 : 0),
    bestShot: Math.max(rec.bestShot, ...humans.map((row) => row.stats.best)),
    damage: rec.damage + humans.reduce((n, row) => n + Math.max(0, row.dealt), 0),
  };
}

/** The result as a few lines of plain text, for the Share button. */
export function shareText(result: GameOverResult, url: string): string {
  const lines = result.rows.map((row) => `${row.won ? '★ ' : ''}${row.name}: ${row.score}`);
  return [`Crater Club — ${result.title}`, ...lines, url].join('\n');
}

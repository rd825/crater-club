// The player's lifetime record: a small tally kept in localStorage and shown on the setup screen
// and in the weapon codex. Pure functions here; the controller does the reading and writing.

import type { GameOverResult } from '../engine/types.ts';

/** How one weapon has done in the player's own hands. */
export interface WeaponUse { fired: number; best: number; total: number }

/** One finished match, as the history list shows it. */
export interface PastMatch { at: number; title: string; won: boolean; code?: string }

export interface Record {
  /** Finished matches that had at least one human tank. */
  played: number;
  /** Of those, matches a human tank (or a team with one) won. */
  won: number;
  /** The most damage a human tank has done in a single turn, and the running total, across all matches. */
  bestShot: number;
  damage: number;
  /** Per-weapon use by human tanks, keyed by weapon id. */
  weapons: { [id: string]: WeaponUse };
  /** The most recent matches, newest first (at most HISTORY_MAX). */
  history: PastMatch[];
}

export const HISTORY_MAX = 10;
export const EMPTY_RECORD: Record = { played: 0, won: 0, bestShot: 0, damage: 0, weapons: {}, history: [] };

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const isObj = (v: unknown): v is { [k: string]: unknown } => !!v && typeof v === 'object' && !Array.isArray(v);

/** Read a stored record defensively: anything missing or malformed counts as zero / is dropped. */
export function validateRecord(raw: unknown): Record {
  if (!isObj(raw)) return { ...EMPTY_RECORD, weapons: {}, history: [] };
  const played = count(raw.played);
  const weapons: Record['weapons'] = {};
  if (isObj(raw.weapons)) for (const [id, u] of Object.entries(raw.weapons)) {
    if (isObj(u) && count(u.fired) > 0) weapons[id] = { fired: count(u.fired), best: count(u.best), total: count(u.total) };
  }
  const history: PastMatch[] = [];
  if (Array.isArray(raw.history)) for (const m of raw.history.slice(0, HISTORY_MAX)) {
    if (isObj(m) && typeof m.title === 'string') history.push({ at: count(m.at), title: m.title.slice(0, 80), won: m.won === true, ...(typeof m.code === 'string' ? { code: m.code.slice(0, 24) } : {}) });
  }
  return { played, won: Math.min(played, count(raw.won)), bestShot: count(raw.bestShot), damage: count(raw.damage), weapons, history };
}

/** Fold one finished match into the record. A match with no human tank (all computers) is not
 *  the player's, so it leaves the record as it was. `now` is the finish time (ms since epoch). */
export function addMatch(rec: Record, result: GameOverResult, now: number): Record {
  const humans = result.rows.filter((row) => !row.isAI);
  if (!humans.length) return rec;
  const mine = new Set(humans.map((row) => row.id)), won = humans.some((row) => row.won);
  const weapons: Record['weapons'] = { ...rec.weapons };
  for (const shot of result.log) {
    if (!mine.has(shot.by)) continue;
    const u = weapons[shot.id] ?? { fired: 0, best: 0, total: 0 }, dmg = Math.max(0, shot.dmg);
    weapons[shot.id] = { fired: u.fired + 1, best: Math.max(u.best, dmg), total: u.total + dmg };
  }
  const entry: PastMatch = { at: now, title: result.title, won, ...(result.code ? { code: result.code } : {}) };
  return {
    played: rec.played + 1,
    won: rec.won + (won ? 1 : 0),
    bestShot: Math.max(rec.bestShot, ...humans.map((row) => row.stats.best)),
    damage: rec.damage + humans.reduce((n, row) => n + Math.max(0, row.dealt), 0),
    weapons,
    history: [entry, ...rec.history].slice(0, HISTORY_MAX),
  };
}

/** The result as a few lines of plain text, for the Share button. A map code lets whoever
 *  receives it play the very same battlefield and deal. */
export function shareText(result: GameOverResult, url: string): string {
  const lines = result.rows.map((row) => `${row.won ? '★ ' : ''}${row.name}: ${row.score}`);
  return [`Crater Club — ${result.title}`, ...lines, ...(result.code ? [`Map code: ${result.code}`] : []), url].join('\n');
}

/** Turn a map code (any short text) into a match seed. FNV-1a: stable across browsers and sessions,
 *  so the same code always builds the same battlefield. */
export function seedFromCode(code: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < code.length; i++) { h ^= code.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** A fresh, easy-to-read map code (no look-alike characters). */
export function randomCode(rand: () => number = Math.random): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += abc[Math.floor(rand() * abc.length) % abc.length];
  return s;
}

/** Best-of-N series score kept across games. `target` is the number of wins that takes it. */
export interface Series { target: number; wins: number[]; game: number }

/** Count one finished game toward a series: every winning seat gets a win (a draw gives none). */
export function addGame(series: Series, result: GameOverResult): Series {
  const wins = series.wins.slice();
  for (const row of result.rows) if (row.won) wins[row.id] = (wins[row.id] || 0) + 1;
  return { ...series, wins };
}
/** The seats that have taken the series, if it is decided. */
export const seriesWinners = (series: Series): number[] => series.wins.map((w, i) => (w >= series.target ? i : -1)).filter((i) => i >= 0);

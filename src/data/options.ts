// Setup-screen option lists + default settings + a pure validator.
// Ports src/a_core.js:128-149 (the localStorage read itself lives in game/controller.ts).

import { BIOMES } from './biomes.ts';
import { MAXP, TYPES, type PlayerType } from '../engine/constants.ts';

export type Mode = 'volleys' | 'health';
export type Deal = 'draft' | 'random';
export type Teams = 'ffa' | 'teams';

/** Longest custom tank name the setup screen accepts (name-plates and field tags are narrow). */
export const NAME_MAX = 12;

/** Longest map code the setup screen accepts. */
export const CODE_MAX = 16;
/** Tidy a typed map code: upper-cased, a safe character set, at most CODE_MAX long. */
export const cleanCode = (raw: string): string => raw.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, CODE_MAX);

export interface Settings {
  players: { type: PlayerType; name?: string; team?: 0 | 1 }[];
  mode: Mode;
  volleys: number;
  health: number;
  deal: Deal;
  teams: Teams;
  confirm: 'on' | 'off';
  tracer: 'on' | 'off';
  glow: 'on' | 'off';
  /** Seconds per human turn ('0' = no limit) and games in a series, as option strings. */
  timer: string;
  series: string;
  music: 'on' | 'off';
  text: 'normal' | 'large';
  /** A map code to play a known battlefield; empty = a new random one every match. */
  mapCode: string;
  size: string;
  biome: string;
  time: string;
  weather: string;
  wind: string;
}

export const OPTS: Record<string, [string, string][]> = {
  mode: [['volleys', 'Most damage dealt'], ['health', 'Last tank standing']],
  deal: [['draft', 'Draft them in turn'], ['random', 'Random deal']],
  confirm: [['on', 'On'], ['off', 'Off']],
  tracer: [['on', 'On'], ['off', 'Off']],
  glow: [['off', 'Off'], ['on', 'On']],
  teams: [['ffa', 'Everyone for themselves'], ['teams', 'Two teams']],
  timer: [['0', 'No limit'], ['15', '15 seconds'], ['30', '30 seconds'], ['60', '60 seconds']],
  series: [['1', 'Single game'], ['3', 'Best of 3'], ['5', 'Best of 5']],
  music: [['off', 'Off'], ['on', 'On']],
  text: [['normal', 'Normal'], ['large', 'Large']],
  biome: ([['random', 'Random']] as [string, string][]).concat(Object.keys(BIOMES).map((k) => [k, BIOMES[k].label])),
  size: [['auto', 'Auto'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']],
  time: [['random', 'Random'], ['dawn', 'Dawn'], ['noon', 'Noon'], ['dusk', 'Dusk'], ['night', 'Night']],
  weather: [['random', 'Random'], ['clear', 'Clear'], ['rain', 'Rain'], ['snow', 'Snow'], ['fog', 'Fog'], ['storm', 'Storm'], ['meteors', 'Meteors']],
  wind: [['calm', 'Calm'], ['breeze', 'Breeze'], ['gusty', 'Gusty']],
};

export const DEFAULT_SETTINGS: Settings = {
  players: [{ type: 'human' }, { type: 'regular' }],
  mode: 'volleys',
  volleys: 10,
  health: 150,
  deal: 'draft',
  teams: 'ffa',
  confirm: 'on',
  tracer: 'on',
  glow: 'off',
  timer: '0',
  series: '1',
  music: 'off',
  text: 'normal',
  mapCode: '',
  size: 'auto',
  biome: 'random',
  time: 'random',
  weather: 'clear',
  wind: 'calm',
};

/** Validate a parsed settings blob against OPTS, filling from defaults. Pure (src/a_core.js:143-148). */
export function validateSettings(raw: unknown): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, players: DEFAULT_SETTINGS.players.map((p) => ({ ...p })) };
  if (!raw || typeof raw !== 'object') return out;
  const s = raw as Record<string, unknown>;
  for (const k in OPTS) {
    if (OPTS[k].some((o) => o[0] === s[k])) (out as unknown as Record<string, unknown>)[k] = s[k];
  }
  if (
    Array.isArray(s.players) &&
    s.players.length >= 2 &&
    s.players.length <= MAXP &&
    s.players.every((p) => p && typeof p === 'object' && TYPES.includes((p as { type: string }).type as never))
  ) {
    out.players = (s.players as { type: PlayerType; name?: unknown; team?: unknown }[]).map((p) => {
      const name = typeof p.name === 'string' ? p.name.trim().slice(0, NAME_MAX) : '';
      const seat: Settings['players'][number] = name ? { type: p.type, name } : { type: p.type };
      if (p.team === 0 || p.team === 1) seat.team = p.team;
      return seat;
    });
  }
  if (typeof s.mapCode === 'string') out.mapCode = cleanCode(s.mapCode);
  if (Number.isInteger(s.volleys) && (s.volleys as number) >= 1 && (s.volleys as number) <= 60) out.volleys = s.volleys as number;
  if (Number.isInteger(s.health) && (s.health as number) >= 20 && (s.health as number) <= 999) out.health = s.health as number;
  return out;
}

// Weapon balance report: measures how every weapon performs when computer players fire it, and
// compares that with the hand-assigned `rating` that drives computer draft picks.
//
//   npm run balance                                   all weapons, 10 seeds (tens of minutes)
//   BALANCE_SEEDS=3 BALANCE_IDS=shell,nuke npm run balance   a quick subset
//
// Not part of the unit suite (see vitest.balance.config.ts). It asserts almost nothing — the
// output is tests/balance/out/weapon-balance.md.

// @ts-expect-error -- no @types/node in this browser project; this file only ever runs in vitest's node environment
import { mkdirSync, writeFileSync } from 'node:fs';
import { Engine } from '../../src/engine/engine.ts';
import { silentAudio } from '../../src/engine/bridge.ts';
import type { MatchConfig } from '../../src/engine/types.ts';
import { WEAPONS, WEAPON_IDS } from '../../src/data/weapons.ts';
import { FakeClock, capturingUI } from '../helpers/harness.ts';

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

const SEEDS = Math.max(1, Math.floor(Number(env.BALANCE_SEEDS)) || 10);
const TANKS = 4;
const FRAME_CAP = 20_000;
/** Encore and Mystery Box resolve to some other weapon when fired, so they have no numbers of their own. */
const META_IDS = ['encore', 'mystery'];

const wanted = (env.BALANCE_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
const unknownIds = wanted.filter((id) => !WEAPONS[id]);
const IDS = WEAPON_IDS.filter((id) => !META_IDS.includes(id) && (!wanted.length || wanted.includes(id)));

const cfgFor = (seed: number): MatchConfig => ({
  seed, tracer: 'off',
  players: [{ type: 'veteran' }, { type: 'ace' }, { type: 'veteran' }, { type: 'regular' }],
  mode: 'volleys', volleys: 1, health: 150, teams: 'ffa', deal: 'random',
  wind: 'breeze', size: 'medium', biome: 'random', time: 'noon', weather: 'clear',
});

interface Row {
  id: string;
  shots: number;
  mean: number;
  se: number;
  hitRate: number;
  /** Seeds that threw, with the first line of the error. */
  crashes: string[];
  /** Seeds that hit the frame cap before the round finished. */
  stuck: number[];
}

/** One opening round: all four computer tanks fire `id` once. Returns the damage each shot dealt to rivals. */
function playRound(id: string, seed: number): { dmg: number[]; finished: boolean } {
  const clock = new FakeClock();
  const eng = new Engine(capturingUI(), silentAudio, clock);
  eng.newGame(cfgFor(seed));
  for (const t of eng.S.tanks) { t.weapons = [id]; t.sel = 0; }
  const dmg: number[] = [];
  const endTurn = eng.endTurn.bind(eng);
  eng.endTurn = () => { dmg.push(eng.S.shotDmg); endTurn(); };
  let frames = 0;
  while (eng.S.phase !== 'over' && frames < FRAME_CAP) {
    clock.advance(50);
    eng.advance(0.05);
    frames++;
  }
  return { dmg, finished: eng.S.phase === 'over' };
}

function measure(id: string): Row {
  const all: number[] = [], crashes: string[] = [], stuck: number[] = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    try {
      const r = playRound(id, seed);
      all.push(...r.dmg);
      if (!r.finished) stuck.push(seed);
    } catch (e) {
      crashes.push(`seed ${seed}: ${String((e as Error)?.message || e).split('\n')[0]}`);
    }
  }
  const n = all.length, mean = n ? all.reduce((a, b) => a + b, 0) / n : 0;
  const variance = n > 1 ? all.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  return { id, shots: n, mean, se: n ? Math.sqrt(variance / n) : 0, hitRate: n ? all.filter((d) => d > 0).length / n : 0, crashes, stuck };
}

// ---- report ----

/** Rank high-to-low; ties share the average of the places they span (so 14 weapons rated 3.2 all sit mid-pack). */
function rankDesc(ids: string[], value: (id: string) => number): Map<string, number> {
  const sorted = ids.slice().sort((a, b) => value(b) - value(a));
  const out = new Map<string, number>();
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && value(sorted[j + 1]) === value(sorted[i])) j++;
    for (let k = i; k <= j; k++) out.set(sorted[k], (i + j) / 2 + 1);
    i = j + 1;
  }
  return out;
}

const DUPLICATE_GROUPS: string[][] = [
  ['sauce', 'magmamortar'], // Hot Sauce / Magma Mortar
  ['turbocannon', 'neutron'],
  ['homer', 'icicles'],
  ['driller', 'mineshaft'],
  ['strike', 'bombardment'],
  ['hole', 'chasm'],
  ['geyser', 'mudrunner'],
  ['bouncer', 'battery', 'rebound'],
  ['skipper', 'zapstix', 'sixshooter'],
  ['marbles', 'sticksstones'],
  ['saw', 'flywheel'], // Buzzsaw / Flywheel
];

const f1 = (v: number) => v.toFixed(1);
const pct = (v: number) => Math.round(v * 100) + '%';
const rk = (v: number | undefined) => (v == null ? '–' : Number.isInteger(v) ? String(v) : v.toFixed(1));
const signed = (v: number) => (v > 0 ? '+' : '') + rk(v);

function buildReport(rows: Row[], seconds: number): string {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const name = (id: string) => WEAPONS[id].name;
  const rating = (id: string) => WEAPONS[id].rating ?? 0;
  const ranked = rows.filter((r) => WEAPONS[r.id].spec.dmg > 0).map((r) => r.id);
  const expected = rankDesc(ranked, rating), actual = rankDesc(ranked, (id) => byId.get(id)!.mean);
  /** Positive = measured better than its rating says (under-rated). */
  const gap = (id: string) => expected.get(id)! - actual.get(id)!;
  const dmgCell = (r: Row) => `${f1(r.mean)} ± ${f1(r.se)}`;
  const shotsPer = SEEDS * TANKS;
  const L: string[] = [];

  L.push('# Weapon balance report', '');
  const now = new Date(), two = (v: number) => String(v).padStart(2, '0');
  L.push(`- Date: ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`);
  L.push(`- Seeds: ${SEEDS} (1..${SEEDS})`);
  L.push(`- Shots per weapon: ${shotsPer} (${SEEDS} seeds x ${TANKS} tanks)`);
  L.push(`- Weapons measured: ${rows.length}${wanted.length ? ` (subset: \`BALANCE_IDS=${wanted.join(',')}\`)` : ''}`);
  L.push(`- Run time: ${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`);
  L.push('');
  L.push(`**Method.** For each weapon and each seed, a headless 4-tank free-for-all (veteran, ace, veteran, regular; one volley each, no tracer round, breeze, medium map, random biome, noon, clear) is dealt normally and then every tank's hand is replaced with that one weapon, so each computer player fires it exactly once. The damage each shot deals to rivals (\`S.shotDmg\` at the end of the turn) is averaged per weapon; hit rate is the share of shots that dealt any damage, and ± is the standard error of the mean.`);
  L.push('');
  L.push(`Encore and Mystery Box are skipped: they are meta weapons that resolve to another weapon when fired, so they have no performance of their own.`);
  if (unknownIds.length) L.push('', `Unknown ids in \`BALANCE_IDS\` were ignored: ${unknownIds.join(', ')}.`);
  L.push('');

  L.push('## All weapons, by measured damage', '');
  L.push(`Expected rank is the rank by \`rating\`, actual rank the rank by measured damage, both among the ${ranked.length} measured weapons with \`spec.dmg > 0\` (ties share the average place). Support weapons (dmg 0) are unranked.`, '');
  L.push('| # | Weapon | id | Rating | Mean dmg/shot (± SE) | Hit rate | Expected rank | Actual rank | Gap |');
  L.push('|---:|---|---|---:|---:|---:|---:|---:|---:|');
  rows.slice().sort((a, b) => b.mean - a.mean || rating(b.id) - rating(a.id)).forEach((r, i) => {
    const inRank = expected.has(r.id);
    L.push(`| ${i + 1} | ${name(r.id)} | \`${r.id}\` | ${rating(r.id)} | ${dmgCell(r)} | ${pct(r.hitRate)} | ${rk(expected.get(r.id))} | ${rk(actual.get(r.id))} | ${inRank ? signed(gap(r.id)) : '–'} |`);
  });
  L.push('', 'Gap = expected rank − actual rank. Positive means the weapon performs better than its rating suggests.', '');

  const gapTable = (title: string, blurb: string, ids: string[]) => {
    L.push(`## ${title}`, '', blurb, '');
    if (!ids.length) { L.push('None.', ''); return; }
    L.push('| Weapon | id | Rating | Mean dmg/shot (± SE) | Hit rate | Expected rank | Actual rank | Gap |');
    L.push('|---|---|---:|---:|---:|---:|---:|---:|');
    for (const id of ids) {
      const r = byId.get(id)!;
      L.push(`| ${name(id)} | \`${id}\` | ${rating(id)} | ${dmgCell(r)} | ${pct(r.hitRate)} | ${rk(expected.get(id))} | ${rk(actual.get(id))} | ${signed(gap(id))} |`);
    }
    L.push('');
  };
  const byGap = ranked.slice().sort((a, b) => gap(b) - gap(a) || byId.get(b)!.mean - byId.get(a)!.mean);
  gapTable('Most under-rated', 'Measured rank much better than the rating rank: the computer drafts these later than their results justify.', byGap.filter((id) => gap(id) > 0).slice(0, 10));
  gapTable('Most over-rated', 'Measured rank much worse than the rating rank: the computer drafts these earlier than their results justify.', byGap.filter((id) => gap(id) < 0).reverse().slice(0, 10));

  L.push('## Likely duplicates', '');
  L.push('Weapons that share a mechanic. Members of a group with similar numbers are candidates for merging or for sharper differentiation.', '');
  for (const group of DUPLICATE_GROUPS) {
    L.push(`### ${group.map(name).join(' / ')}`, '');
    L.push('| Weapon | id | Rating | Spec dmg | Spec radius | Mean dmg/shot (± SE) | Hit rate | Actual rank |');
    L.push('|---|---|---:|---:|---:|---:|---:|---:|');
    for (const id of group) {
      const r = byId.get(id), sp = WEAPONS[id].spec;
      L.push(`| ${name(id)} | \`${id}\` | ${rating(id)} | ${sp.dmg} | ${sp.r} | ${r ? dmgCell(r) : 'not run'} | ${r ? pct(r.hitRate) : '–'} | ${rk(actual.get(id))} |`);
    }
    L.push('');
  }

  const dead = rows.filter((r) => WEAPONS[r.id].spec.dmg > 0 && r.shots > 0 && r.hitRate === 0);
  const crashed = rows.filter((r) => r.crashes.length), stuck = rows.filter((r) => r.stuck.length);
  const short = rows.filter((r) => r.shots !== shotsPer && !r.crashes.length && !r.stuck.length);
  L.push('## Possibly broken', '');
  if (!dead.length && !crashed.length && !stuck.length && !short.length) L.push('Nothing flagged: no crashes, no rounds that failed to finish, and every damage-dealing weapon landed at least one hit.');
  for (const r of dead) L.push(`- **${name(r.id)}** (\`${r.id}\`): 0% hit rate over ${r.shots} shots despite \`spec.dmg\` ${WEAPONS[r.id].spec.dmg}.`);
  for (const r of crashed) L.push(`- **${name(r.id)}** (\`${r.id}\`): crashed in ${r.crashes.length} of ${SEEDS} seeds — ${r.crashes.join('; ')}.`);
  for (const r of stuck) L.push(`- **${name(r.id)}** (\`${r.id}\`): round did not finish within ${FRAME_CAP} frames on seed(s) ${r.stuck.join(', ')}.`);
  for (const r of short) L.push(`- **${name(r.id)}** (\`${r.id}\`): recorded ${r.shots} shots, expected ${shotsPer}.`);
  L.push('');

  L.push('## Caveats', '');
  L.push('- Support weapons (`spec.dmg` 0: Dirt Dump, Hop Shell, Soap Bubble) score zero by design; their value is not damage.');
  L.push('- This measures a 4-tank opening round with no ranging shots, so it rewards area and guided weapons over precise ones that pay off once a player has found the range.');
  L.push('- Delayed weapons (e.g. Sticky Bomb, mines, lava and other lingering hazards) may be under-counted because their damage lands on a later turn, or is not credited to a shooter at all.');
  L.push('- Shots within one seed share a map, so they are not fully independent; the ± SE treats them as if they were and is slightly optimistic.');
  L.push('- Utility that is not damage (displacement, burying, rooting, cover, stripping shields) is invisible here.');
  L.push('');
  return L.join('\n');
}

// ---- run ----

describe(`weapon balance (${IDS.length} weapons x ${SEEDS} seeds)`, () => {
  const rows: Row[] = [];
  const t0 = Date.now();

  for (const id of IDS) {
    it(id, () => {
      const r = measure(id);
      rows.push(r);
      console.log(`${id.padEnd(14)} mean ${f1(r.mean).padStart(5)} ± ${f1(r.se)}  hit ${pct(r.hitRate).padStart(4)}  shots ${r.shots}${r.crashes.length ? `  CRASHES ${r.crashes.length}` : ''}${r.stuck.length ? `  STUCK ${r.stuck.length}` : ''}`);
    });
  }

  afterAll(() => {
    if (!rows.length) return;
    const out = new URL('./out/', import.meta.url);
    mkdirSync(out, { recursive: true });
    writeFileSync(new URL('weapon-balance.md', out), buildReport(rows, (Date.now() - t0) / 1000));
    console.log(`wrote tests/balance/out/weapon-balance.md (${rows.length} weapons)`);
  });
});

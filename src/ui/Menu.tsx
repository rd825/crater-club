import { useRef } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog } from './useDialog.ts';
import { BIOMES } from '../data/biomes.ts';
import { WEATHER } from '../data/weather.ts';
import { OPTS, NAME_MAX, type Settings } from '../data/options.ts';
import { MAXP, SEATS, type PlayerType } from '../engine/constants.ts';

const PLAYER_OPTS: [PlayerType, string][] = [
  ['human', 'Human'],
  ['rookie', 'Rookie computer'],
  ['regular', 'Regular computer'],
  ['veteran', 'Veteran computer'],
  ['ace', 'Ace computer'],
];

export function Menu(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const s = g.settings;

  const set = (patch: Partial<Settings>) => g.saveSettings({ ...s, ...patch, players: patch.players ?? s.players });
  const setPlayers = (players: Settings['players']) => g.saveSettings({ ...s, players });
  const rec = g.store.record;
  const setCount = (d: number) => {
    const next = Math.max(2, Math.min(MAXP, s.players.length + d));
    const players = s.players.slice(0, next);
    while (players.length < next) players.push({ type: players.length === 0 ? 'human' : 'regular' });
    setPlayers(players);
  };

  const amountField = s.mode === 'health' ? 'health' : 'volleys';
  const amountLabel = s.mode === 'health' ? 'Starting health' : 'Volleys each';
  // Two teams split the seats down the middle, so they need an even count of four or more;
  // otherwise the engine plays everyone for themselves. Say so rather than ignore the choice.
  const teamsOff = s.teams === 'teams' && (s.players.length < 4 || s.players.length % 2 !== 0);
  const cap = (t: string): string => t[0].toUpperCase() + t.slice(1);
  const notes = [
    s.biome !== 'random' && `${BIOMES[s.biome].label}: ${BIOMES[s.biome].blurb}`,
    s.weather !== 'random' && s.weather !== 'clear' && `${cap(WEATHER[s.weather].label)}: ${WEATHER[s.weather].blurb}`,
  ].filter(Boolean) as string[];

  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label="Game setup" ref={ref} tabIndex={-1}>
      <div className="sheet setup">
        <h1>Crater Club</h1>
        <p className="lede">Every turn you shape the ground, then fire across it. Dig tunnels, flood craters and bury your rivals.</p>

        <div className="setup-grid">
          <div className="group tanks">
            <div className="grow"><strong>Tanks</strong>
              <div className="stepper">
                <button type="button" aria-label="Fewer tanks" onClick={() => setCount(-1)} disabled={s.players.length <= 2}>−</button>
                <span aria-live="polite" aria-label={`${s.players.length} tanks`}>{s.players.length}</span>
                <button type="button" aria-label="More tanks" onClick={() => setCount(1)} disabled={s.players.length >= MAXP}>+</button>
              </div>
            </div>
            <div className="playerRows">
              {s.players.map((p, i) => (
                <div key={i} className="prow">
                  <span className="seatdot" style={{ background: SEATS[i].c, color: SEATS[i].c }} />
                  <input type="text" className="pname-in" maxLength={NAME_MAX} placeholder={SEATS[i].name} aria-label={`Seat ${i + 1} name`}
                    value={p.name ?? ''} onChange={(e) => setPlayers(s.players.map((q, j) => (j === i ? { ...q, name: e.target.value.slice(0, NAME_MAX) } : q)))} />
                  <select value={p.type} aria-label={`Seat ${i + 1} player`} onChange={(e) => setPlayers(s.players.map((q, j) => (j === i ? { ...q, type: e.target.value as PlayerType } : q)))}>
                    {PLAYER_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="group">
            <h3 className="group-h">Match rules</h3>
            <div className="grid2">
              <Field label="Win by" k="mode" value={s.mode} onChange={(v) => set({ mode: v as Settings['mode'] })} />
              <label className="field"><span>{amountLabel}</span>
                <input type="number" min={s.mode === 'health' ? 20 : 1} max={s.mode === 'health' ? 999 : 60}
                  value={s[amountField]} onChange={(e) => set({ [amountField]: +e.target.value } as Partial<Settings>)} />
              </label>
              <Field label="Weapons" k="deal" value={s.deal} onChange={(v) => set({ deal: v as Settings['deal'] })} />
              <Field label="Confirm shots" k="confirm" value={s.confirm} onChange={(v) => set({ confirm: v as Settings['confirm'] })} />
              <Field label="Sides" k="teams" value={s.teams} onChange={(v) => set({ teams: v as Settings['teams'] })} />
              <Field label="Tracer round" k="tracer" value={s.tracer} onChange={(v) => set({ tracer: v as Settings['tracer'] })} />
            </div>
            {teamsOff && <p className="note warn">Teams need an even number of tanks, four or more. With {s.players.length}, this match will be everyone for themselves.</p>}
          </div>

          <div className="group">
            <h3 className="group-h">Battlefield</h3>
            <div className="grid2">
              <Field label="Terrain" k="biome" value={s.biome} onChange={(v) => set({ biome: v })} />
              <Field label="Size" k="size" value={s.size} onChange={(v) => set({ size: v })} />
              <Field label="Time" k="time" value={s.time} onChange={(v) => set({ time: v })} />
              <Field label="Weather" k="weather" value={s.weather} onChange={(v) => set({ weather: v })} />
              <Field label="Wind" k="wind" value={s.wind} onChange={(v) => set({ wind: v })} />
              {g.store.glowOk && <Field label="Glow effect" k="glow" value={s.glow} onChange={(v) => set({ glow: v as Settings['glow'] })} />}
            </div>
            {notes.map((n) => <p key={n} className="note">{n}</p>)}
          </div>
        </div>

        {g.store.hasResume && (
          <div className="go resume">
            <button type="button" className="primary" data-autofocus onClick={() => g.resumeLast()}>Resume last match</button>
            <button type="button" className="ghost" onClick={() => g.clearResume()} aria-label="Discard the saved match">Discard</button>
          </div>
        )}
        <div className="go">
          <button type="button" className="primary" data-autofocus={g.store.hasResume ? undefined : true} onClick={() => g.startMatch()}>Start match</button>
          <button type="button" className="ghost" onClick={() => g.startPlayground()}>Playground</button>
          <button type="button" className="ghost" onClick={() => g.openHelp()}>How to play</button>
        </div>
        <p className="note foot">
          {rec.played > 0
            ? `Your record: ${rec.played} played · ${rec.won} won · best shot ${rec.bestShot}`
            : g.store.helpSeen ? 'Your record starts with your first finished match.' : 'First time here? How to play covers everything in a minute.'}
        </p>
      </div>
    </div>
  );
}

function Field({ label, k, value, onChange }: { label: string; k: string; value: string; onChange: (v: string) => void }): React.JSX.Element {
  return (
    <label className="field"><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {OPTS[k].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

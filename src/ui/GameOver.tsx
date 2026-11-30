import { useRef, useState } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog } from './useDialog.ts';
import type { TankStats } from '../engine/types.ts';
import { seriesWinners } from '../game/record.ts';

/** The row's match tallies as one line: accuracy, best shot, damage taken, and kills when any were scored. */
function tally(s: TankStats, showKills: boolean): string {
  const parts = s.shots ? [`Hit ${s.hits} of ${s.shots}`, `best shot ${s.best}`, `took ${s.taken}`] : ['No shots fired', `took ${s.taken}`];
  if (showKills) parts.push(`${s.kills} ${s.kills === 1 ? 'kill' : 'kills'}`);
  return parts.join(' · ');
}

export function GameOver(): React.JSX.Element | null {
  const g = useGame();
  useVersion();
  // Focus lands on the dialog itself, not on Rematch: the result appears on its own a moment after
  // the last shot, and a player still tapping Space to fire must not start a new match by accident.
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const [shared, setShared] = useState('');
  const share = (): void => { void g.shareResult().then((how) => setShared(how === 'copied' ? 'Copied to clipboard' : how === 'failed' ? 'Could not share' : '')); };
  const r = g.store.overResult;
  if (!r) return null;
  // A best-of-N series: the standings so far, and whether this game settled it.
  const sr = g.store.series, champs = sr ? seriesWinners(sr) : [];
  const nameOf = (id: number): string => r.rows.find((row) => row.id === id)?.name ?? '';
  const standing = sr ? r.rows.slice().sort((a, b) => a.id - b.id).map((row) => `${row.name} ${sr.wins[row.id] || 0}`).join(' · ') : '';
  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label="Final result" ref={ref} tabIndex={-1}>
      <div className="sheet">
        <h2 style={{ color: r.color }}>{r.title}</h2>
        {sr && <p className="note series"><b>{champs.length ? `${champs.map(nameOf).join(' and ')} ${champs.length > 1 ? 'take' : 'takes'} the series` : `Game ${sr.game} · first to ${sr.target} wins`}</b> — {standing}</p>}
        <div className="finals">
          {r.rows.map((row, i) => (
            <div key={i} className="final" style={{ ['--c' as string]: row.color }}>
              <b>{row.won && <span className="sr-only">Winner: </span>}{row.name}<small>{row.sub}</small><small className="tally">{tally(row.stats, r.rows.some((q) => q.stats.kills > 0))}</small></b>
              <span>{row.score}</span>
            </div>
          ))}
        </div>
        <div className="go">
          <button type="button" className="primary" onClick={() => g.rematch()}>{sr ? (champs.length ? 'New series' : 'Next game') : 'Rematch'}</button>
          <button type="button" className="ghost" onClick={() => g.showMenu()}>Setup</button>
          <button type="button" className="ghost" onClick={share}>Share</button>
        </div>
        <p className="note sharenote" role="status">{shared || (r.code ? `Map code ${r.code}: enter it on the setup screen to play this battlefield again.` : '')}</p>
      </div>
    </div>
  );
}

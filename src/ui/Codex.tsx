import { useRef, useState } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog, useBackdropClose } from './useDialog.ts';
import { CloseX } from './CloseX.tsx';
import { WEAPONS, WEAPON_IDS } from '../data/weapons.ts';
import { iconSrc } from '../render/sprites.ts';

type Sort = 'name' | 'rating' | 'fired' | 'best';

/** Every weapon in the game with what it does, plus how each has done in the player's own hands
 *  and their recent matches. A reference between matches; over a live match it pauses play. */
export function Codex(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const backdrop = useBackdropClose(() => g.closeSheet());
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('name');
  const rec = g.store.record, q = query.trim().toLowerCase();
  const use = (id: string) => rec.weapons[id] ?? { fired: 0, best: 0, total: 0 };
  const list = WEAPON_IDS
    .map((id) => ({ id, w: WEAPONS[id], u: use(id) }))
    .filter(({ w }) => !q || w.name.toLowerCase().includes(q) || w.desc.toLowerCase().includes(q));
  list.sort((a, b) =>
    (sort === 'rating' ? (b.w.rating ?? 0) - (a.w.rating ?? 0) : sort === 'fired' ? b.u.fired - a.u.fired : sort === 'best' ? b.u.best - a.u.best : 0)
    || a.w.name.localeCompare(b.w.name));
  const tried = WEAPON_IDS.filter((id) => use(id).fired > 0).length;
  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label="Weapons and record" ref={ref} tabIndex={-1} {...backdrop}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); g.closeSheet(); } }}>
      <div className="sheet wide">
        <CloseX onClose={() => g.closeSheet()} />
        <h2>Weapons &amp; record</h2>
        <p className="lede">
          {rec.played > 0
            ? `${rec.played} played · ${rec.won} won · best shot ${rec.bestShot} · ${rec.damage} damage dealt · ${tried} of ${WEAPON_IDS.length} weapons tried`
            : 'All 100 weapons and what they do. Your own numbers fill in as you play.'}
        </p>
        {rec.history.length > 0 && (
          <ul className="history" aria-label="Recent matches">
            {rec.history.slice(0, 5).map((m, i) => (
              <li key={i} className={m.won ? 'won' : ''}>
                <b>{m.won ? 'Won' : 'Played'}</b> {m.title}
                <span>{new Date(m.at).toLocaleDateString()}{m.code ? ` · map ${m.code}` : ''}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="draftbar">
          <input type="search" placeholder="Search weapons" aria-label="Search weapons" value={query} onChange={(e) => setQuery(e.target.value)} />
          <label className="inline">Sort
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="name">Name</option>
              <option value="rating">Rating, best first</option>
              <option value="fired">Most fired</option>
              <option value="best">Your best shot</option>
            </select>
          </label>
          <span className="count">{list.length} of {WEAPON_IDS.length}</span>
        </div>
        <div className="cards codex">
          {list.map(({ id, w, u }) => (
            <div key={id} className={'card' + (u.fired ? ' used' : '')}>
              <span className="card-top">
                <img src={iconSrc(id)} alt="" width={32} height={32} />
                {w.rating != null && <span className="rate" title="Rating: how strong the computers judge this weapon">{w.rating.toFixed(1)}</span>}
              </span>
              <b>{w.name}</b>
              <small>{w.desc}</small>
              <small className="mine">{u.fired ? `Fired ${u.fired} · best ${u.best} · average ${Math.round(u.total / u.fired)}` : 'Not fired yet'}</small>
            </div>
          ))}
          {!list.length && <p className="empty">No weapons match.</p>}
        </div>
        <div className="go"><button type="button" className="primary" data-autofocus onClick={() => g.closeSheet()}>Close</button></div>
      </div>
    </div>
  );
}

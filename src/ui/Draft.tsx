import { useRef, useState } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog } from './useDialog.ts';
import { WEAPONS } from '../data/weapons.ts';
import { iconSrc } from '../render/sprites.ts';

type Sort = 'dealt' | 'name' | 'rating';

export function Draft(): React.JSX.Element | null {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('dealt');
  const [hideTaken, setHideTaken] = useState(false);
  const d = g.store.draftView;
  if (!d) return null;

  const q = query.trim().toLowerCase();
  const shown = d.pool
    .map((c, i) => ({ c, i, w: WEAPONS[c.id] }))
    .filter(({ c, w }) => (!hideTaken || c.by < 0) && (!q || w.name.toLowerCase().includes(q) || w.desc.toLowerCase().includes(q)));
  if (sort === 'name') shown.sort((a, b) => a.w.name.localeCompare(b.w.name) || a.i - b.i);
  else if (sort === 'rating') shown.sort((a, b) => (b.w.rating ?? 0) - (a.w.rating ?? 0) || a.i - b.i);

  // Arrow keys walk the pickable cards as a grid (Tab alone would mean up to a hundred stops).
  const onKeys = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const cards = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button.card:not(:disabled)'));
    const at = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (!cards.length) return;
    e.preventDefault();
    if (at < 0) { cards[0].focus(); return; }
    let to = at;
    if (e.key === 'ArrowLeft') to = at - 1;
    else if (e.key === 'ArrowRight') to = at + 1;
    else {
      // Nearest card in the adjacent row: the first one above/below that sits closest in x.
      const here = cards[at].getBoundingClientRect(), down = e.key === 'ArrowDown';
      let best = -1, rowTop = 0, bd = 1e9;
      for (let k = down ? at + 1 : at - 1; k >= 0 && k < cards.length; k += down ? 1 : -1) {
        const r = cards[k].getBoundingClientRect();
        if (Math.abs(r.top - here.top) < 4) continue; // same row
        if (best < 0) rowTop = r.top; else if (Math.abs(r.top - rowTop) > 4) break; // past the adjacent row
        const dx = Math.abs(r.left - here.left);
        if (dx < bd) { bd = dx; best = k; }
      }
      if (best >= 0) to = best;
    }
    cards[Math.max(0, Math.min(cards.length - 1, to))].focus();
  };

  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label="Weapon draft" ref={ref} tabIndex={-1}>
      <div className="sheet wide">
        <h2 style={{ color: d.whoColor }} aria-live="polite">{d.whoIsAI ? `${d.whoName} is choosing…` : `${d.whoName}, pick a weapon`}</h2>
        <p className="lede">Take turns until everyone holds {d.per}. {d.whoName} has {d.whoCount} so far.</p>
        <div className="draftbar">
          <input type="search" placeholder="Search weapons" aria-label="Search weapons" value={query} onChange={(e) => setQuery(e.target.value)} />
          <label className="inline">Sort
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="dealt">As dealt</option>
              <option value="name">Name</option>
              <option value="rating">Rating, best first</option>
            </select>
          </label>
          <label className="inline check"><input type="checkbox" checked={hideTaken} onChange={(e) => setHideTaken(e.target.checked)} /> Hide taken</label>
          <span className="count">{shown.length} of {d.pool.length}</span>
        </div>
        <div className={'cards' + (d.whoIsAI ? ' waiting' : '')} aria-busy={d.whoIsAI} onKeyDown={onKeys}>
          {shown.map(({ c, i, w }) => {
            const taken = c.by >= 0;
            const disabled = taken || d.whoIsAI || !d.legal[i];
            return (
              <button key={i} type="button" className="card" disabled={disabled}
                style={taken ? { ['--c' as string]: d.colors[c.by] } : undefined}
                onClick={() => g.pickDraft(i)}>
                <span className="card-top">
                  <img src={iconSrc(c.id)} alt="" width={32} height={32} />
                  {w.rating != null && <span className="rate" title="Rating: how strong the computers judge this weapon">{w.rating.toFixed(1)}</span>}
                </span>
                <b>{w.name}{taken && <em> · {d.names[c.by]}</em>}</b>
                <small>{w.desc}</small>
              </button>
            );
          })}
          {!shown.length && <p className="empty">No weapons match.</p>}
        </div>
      </div>
    </div>
  );
}

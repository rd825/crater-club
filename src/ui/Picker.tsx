import { useRef } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog, useBackdropClose } from './useDialog.ts';
import { CloseX } from './CloseX.tsx';
import { WEAPONS } from '../data/weapons.ts';
import { iconSrc } from '../render/sprites.ts';

export function Picker(): React.JSX.Element | null {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const backdrop = useBackdropClose(() => g.closePicker());
  const S = g.engine.S;
  if (!S?.sandbox) return null;
  const t = g.engine.cur();
  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label="Weapon picker" ref={ref} tabIndex={-1} {...backdrop}>
      <div className="sheet wide">
        <CloseX onClose={() => g.closePicker()} />
        <h2>All {t.weapons.length} weapons</h2>
        <p className="lede">Pick one to load it. Nothing runs out in the playground.</p>
        <div className="cards">
          {t.weapons
            .map((id, i) => ({ id, i }))
            .sort((a, b) => WEAPONS[a.id].name.localeCompare(WEAPONS[b.id].name))
            .map(({ id, i }) => {
              const w = WEAPONS[id];
              return (
                <button key={id} type="button" className="card" style={i === t.sel ? { ['--c' as string]: t.color } : undefined}
                  onClick={() => { g.closePicker(); g.selectWeapon(i); }}>
                  <img src={iconSrc(id)} alt="" width={32} height={32} />
                  <b>{w.name}</b>
                  <small>{w.desc}</small>
                </button>
              );
            })}
        </div>
        <div className="go"><button type="button" className="ghost" onClick={() => g.closePicker()}>Close</button></div>
      </div>
    </div>
  );
}

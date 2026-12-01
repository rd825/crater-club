// The in-match chrome, built so the battlefield owns the screen:
//   Scoreboard — glass name-plates and the round readout, floating over the sky of the field.
//   Console    — one instrument rail under the field: drive, ground tools, the loaded weapon
//                (the rest of the hand lives in a tray that rises from it), angle, power, Fire.

import { useEffect, useRef, useState } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { WEAPONS, TRACER } from '../data/weapons.ts';
import { SHAPES } from '../data/shapes.ts';
import { LEVELS } from '../data/levels.ts';
import { WEATHER } from '../data/weather.ts';
import { iconSrc } from '../render/sprites.ts';
import { clamp, aimText } from '../engine/math.ts';
import { AMIN, AMAX } from '../engine/constants.ts';

const chipName = (lastId: string | null, id: string): string =>
  id === 'encore' ? 'Encore (' + WEAPONS[lastId || 'shell'].name + ')' : WEAPONS[id].name;

/** A row of keyboard-hint caps, e.g. <Keys caps={['Q', 'E']} />. */
const Keys = ({ caps, title }: { caps: string[]; title?: string }): React.JSX.Element => (
  <span className="keys" aria-hidden="true" title={title}>{caps.map((c, i) => <kbd key={i}>{c}</kbd>)}</span>
);

/** Name-plates and the round readout, laid over the top of the field. Only the Menu button takes
 *  pointer input; everything else lets a drag-to-aim through to the canvas underneath. */
export function Scoreboard(): React.JSX.Element | null {
  const g = useGame();
  useVersion();
  const S = g.engine.S;
  if (!S) return null;

  const t = g.engine.cur();
  const n = S.cfg.volleys;
  const live = S.phase === 'aim' || S.phase === 'flight';
  const w = S.wind;
  const shotNo = clamp(n - S.shots[t.id] + (S.phase === 'aim' ? 1 : 0), 1, n);
  const roundLabel =
    S.phase === 'draft' ? 'Weapon draft'
      : S.phase === 'over' ? 'Final result'
      : S.sandbox ? 'Playground'
      : S.tracerRound ? 'Tracer round'
      : S.health ? `Round ${S.round}`
      : `Volley ${shotNo} of ${n}`;
  // Wind and conditions are shown on the field itself (the pennant, the sky); these are for
  // screen readers and the tooltip.
  const windLabel = w === 0 ? 'No wind' : `Wind ${Math.abs(w)} to the ${w < 0 ? 'left' : 'right'}`;
  const envLabel = [S.pal.label, S.sky.label, S.env.weather === 'clear' ? '' : WEATHER[S.env.weather].label].filter(Boolean).join(', ');
  const teamTotal = (k: number): number => S.tanks.reduce((sum, k2) => sum + (S.teamOf[k2.id] === k ? S.scores[k2.id] : 0), 0);

  let humans = 0;
  return (
    <header className="bar">
      {/* More than four crews: slim one-line plates, so the row stays a strip along the top. */}
      <div className={'seats' + (S.tanks.length > 4 ? ' many' : '')}>
        {S.tanks.map((k) => {
          const base = k.isAI
            ? S.sandbox ? 'Target' : `${LEVELS[k.level!].label} computer`
            : `Player ${++humans}`;
          const side = S.teams ? ` · Team ${'AB'[S.teamOf[k.id]]}` : '';
          const role = k.dead ? 'Out' : (S.health || S.sandbox ? base : `${base} · ${S.shots[k.id]} left`) + side;
          const score = S.health ? Math.max(0, Math.ceil(k.hp)) : S.sandbox && k.isAI ? S.taken[k.id] || 0 : S.scores[k.id];
          const unit = S.sandbox ? (k.isAI ? 'taken' : 'dealt') : '';
          const cls = ['pcard', live && k === t ? 'active' : '', k.dead ? 'dead' : ''].filter(Boolean).join(' ');
          return (
            <div key={k.id} className={cls} style={{ ['--c' as string]: k.color }}>
              <div className="pcard-id"><span className="dot" /><span className="pname">{k.name}</span></div>
              <small className="prole" title={role}>{role}</small>
              <div className="pscore"><b>{score}</b>{unit && <span className="unit">{unit}</span>}</div>
              {S.health && <div className="hpbar"><i style={{ width: clamp((100 * k.hp) / S.cfg.health, 0, 100) + '%' }} /></div>}
            </div>
          );
        })}
      </div>
      <div className="meta" title={`${envLabel}. ${windLabel}.`}>
        <span className="round">
          {roundLabel}
          {S.turnT > 0 && S.phase === 'aim' && <b className={'clock' + (S.turnT <= 5 ? ' low' : '')} role="timer" aria-label={`${Math.ceil(S.turnT)} seconds left`}>{Math.ceil(S.turnT)}s</b>}
        </span>
        {S.teams && !S.health && <span className="teamline">Team A <b>{teamTotal(0)}</b> · Team B <b>{teamTotal(1)}</b></span>}
        <span className="sr-only">{windLabel}. {envLabel}.</span>
      </div>
      <div className="barbtns">
        {/* During a match this opens the pause sheet (resume, sound, how to play, leave); with no
            match in progress there is nothing to pause, so it goes straight to setup. */}
        <button type="button" className="ghost" onClick={() => (g.inLiveMatch() ? g.openPause() : g.showMenu())}>Menu</button>
      </div>
    </header>
  );
}

/** The instrument rail under the field. */
export function Console(): React.JSX.Element | null {
  const g = useGame();
  useVersion();
  // Whether the last press on a shaping tool came from a finger/pen (no hover → two-tap shaping).
  const touch = useRef(false);
  const rail = useRef<HTMLElement>(null);
  const [tray, setTray] = useState(false);
  const S = g.engine.S;
  const mine = !!S && g.engine.canHuman();

  // The hand tray belongs to one player's aim: shut it when that ends, on Escape, or on a press
  // anywhere outside the arsenal.
  useEffect(() => { if (!mine) setTray(false); }, [mine]);
  useEffect(() => {
    if (!tray) return;
    const away = (e: PointerEvent): void => { if (!rail.current?.querySelector('.arsenal')?.contains(e.target as Node)) setTray(false); };
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); setTray(false); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true); };
  }, [tray]);

  if (!S) return null;
  const t = g.engine.cur();
  const tracer = S.tracerRound && S.phase !== 'draft';
  const jam = !!t.jammed && t.jammed > 0;
  const canShape = mine && !tracer && !jam;
  const bur = g.engine.isBuried(t);
  const uses = g.engine.shapeUses();
  const selId = t.weapons[t.sel];
  const hand = t.weapons.length;
  const pending = canShape ? Object.keys(SHAPES).find((k) => g.toolPending(k)) : undefined;
  const groundNote = pending ? `Tap ${SHAPES[pending as keyof typeof SHAPES].name} again to build`
    : S.sandbox ? 'Shape the ground'
    : tracer ? 'Shaping opens after the tracer round'
    : jam ? 'Wrecked: no driving or shaping this turn'
    : bur ? 'Buried: Dig gets you out'
    : uses <= 0 ? 'No shaping in a match this short'
    : Object.keys(SHAPES).every((k) => g.engine.shapeLeft(t, k) <= 0) ? 'All shaping used'
    : uses === 1 ? 'Shape the ground, once each' : `Shape the ground, ${uses} uses each`;
  const loaded = tracer ? TRACER.name : selId ? chipName(S.lastId, selId) : 'No weapons left';
  const loadedDesc = tracer ? TRACER.desc : selId ? WEAPONS[selId].desc : '';
  const canPick = mine && !tracer && hand > 0;
  const noDrive = !mine || (t.fuel <= 0 && !S.sandbox) || bur || jam || (!!t.rooted && t.rooted > 0);
  // With height to spare, the whole hand sits on the rail as a row of chips. It stays put for
  // every turn of the match (disabled when it isn't yours) so the field never changes size mid-game.
  const handRow = g.store.roomy && !S.sandbox && S.phase !== 'over' && S.per <= 12;

  return (
    <section className="dock" aria-label="Controls" ref={rail}
      onPointerDownCapture={(e) => { touch.current = e.pointerType !== 'mouse'; }}
      // A mouse press on the rail must not keep the keyboard: a focused button swallows Space and
      // the arrows (they'd press the button or drag the slider instead of aiming and firing), so
      // hand focus back to the page. Keyboard presses (detail 0) and touch keep their focus.
      onClick={(e) => { if (e.detail > 0 && !touch.current && rail.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); }}>
      {handRow && (
        <div className="handrow" role="listbox" aria-label={`${t.name}'s weapons`}>
          {tracer
            ? <span className="handnote">{TRACER.desc}</span>
            : t.weapons.map((id, i) => (
              <button key={i} type="button" role="option" aria-selected={i === t.sel} className={'chip mini' + (i === t.sel ? ' on' : '')} disabled={!canPick}
                title={WEAPONS[id].desc} onClick={(e) => { g.selectWeapon(i); e.currentTarget.blur(); }}>
                <img src={iconSrc(id)} alt="" width={16} height={16} /><b>{chipName(S.lastId, id)}</b>
              </button>
            ))}
        </div>
      )}
      <div className="grp drive">
        <div className="cap"><span>{bur ? 'Buried' : S.sandbox ? 'Drive' : `Drive, ${t.fuel} left`}</span><Keys caps={['Z', 'X']} title="Z / X to drive" /></div>
        <div className="row">
          <button type="button" aria-label="Drive left" disabled={noDrive} onClick={() => g.drive(-1)}>◀</button>
          <button type="button" aria-label="Drive right" disabled={noDrive} onClick={() => g.drive(1)}>▶</button>
        </div>
      </div>

      <div className="grp shape">
        <div className="cap"><span>{groundNote}</span>{canShape && <Keys caps={['A', 'D', '↵']} title="A / D switch tool · Enter to shape" />}</div>
        <div className="toolrow">
          {Object.keys(SHAPES).map((k) => (
            <button key={k} type="button" disabled={!canShape || g.engine.shapeLeft(t, k) <= 0}
              className={[g.selTool === k ? 'sel' : '', pending === k ? 'pending' : ''].filter(Boolean).join(' ')} aria-pressed={g.selTool === k}
              title={SHAPES[k as keyof typeof SHAPES].desc} aria-label={SHAPES[k as keyof typeof SHAPES].name}
              onKeyDown={() => { touch.current = false; }}
              onClick={() => (touch.current ? g.tapTool(k) : g.shapeNow(k))}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') g.hoverTool(k); }}
              onPointerLeave={(e) => { if (e.pointerType === 'mouse') g.hoverTool(null); }}
              onFocus={() => g.hoverTool(k)} onBlur={(e) => { if (!e.currentTarget.matches(':hover')) g.hoverTool(null); }}>
              <img src={iconSrc(k)} alt="" width={18} height={18} />
              <span>{SHAPES[k as keyof typeof SHAPES].name}{uses > 1 && uses < 100 && <b className="uses">{g.engine.shapeLeft(t, k)}</b>}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="grp arsenal">
        <div className="cap">
          <span style={{ color: t.color }}>{t.name}'s arsenal</span>
          {mine && !tracer && <Keys caps={['Q', 'E']} title="Q / E switch weapon" />}
        </div>
        <div className="row">
          <button type="button" className="step" aria-label="Previous weapon" disabled={!canPick || hand < 2} onClick={() => g.cycle(-1)}>‹</button>
          <button type="button" className="weapon-now" disabled={!canPick} title={loadedDesc}
            aria-haspopup={S.sandbox ? 'dialog' : 'listbox'} aria-expanded={S.sandbox ? undefined : tray}
            aria-label={S.sandbox ? `Loaded weapon: ${loaded}. Browse all ${hand}.` : `Loaded weapon: ${loaded}, ${t.sel + 1} of ${hand}. Show the whole hand.`}
            onClick={() => (S.sandbox ? g.openPicker() : setTray((v) => !v))}>
            <img src={iconSrc(tracer ? 'tracer' : selId || 'shell')} alt="" width={22} height={22} />
            <span className="wn-text"><span className="wn-name">{loaded}</span><span className="wn-desc">{loadedDesc}</span></span>
            {!tracer && hand > 0 && <span className={'wn-chg' + (S.sandbox ? ' long' : '')}>{S.sandbox ? `Browse all ${hand}` : `${t.sel + 1} of ${hand}`}</span>}
          </button>
          <button type="button" className="step" aria-label="Next weapon" disabled={!canPick || hand < 2} onClick={() => g.cycle(1)}>›</button>
          {S.sandbox && <button type="button" className="newmap" aria-label="New map" title="New map" onClick={() => g.newMap()}>↻</button>}
        </div>
        {tray && canPick && !S.sandbox && (
          <div className="tray" role="listbox" aria-label={`${t.name}'s weapons`}>
            {t.weapons.map((id, i) => (
              <button key={i} type="button" role="option" aria-selected={i === t.sel} className={'chip' + (i === t.sel ? ' on' : '')}
                onClick={() => { g.selectWeapon(i); setTray(false); }}>
                <img src={iconSrc(id)} alt="" width={20} height={20} />
                <span className="chip-text"><b>{chipName(S.lastId, id)}</b><small>{WEAPONS[id].desc}</small></span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grp gauge">
        <div className="cap"><span>Angle</span><Keys caps={['←', '→']} title="Left / right to aim" /><output>{aimText(t.angle)}</output></div>
        <div className="slide">
          <button type="button" aria-label="Rotate barrel left" disabled={!mine} onClick={() => g.nudge(1, 0)}>◀</button>
          <input type="range" min={180 - AMAX} max={180 - AMIN} step={1} value={180 - Math.round(t.angle)} disabled={!mine}
            aria-label="Barrel angle" aria-valuetext={aimText(t.angle)} onChange={(e) => g.setAngle(+e.target.value)} />
          <button type="button" aria-label="Rotate barrel right" disabled={!mine} onClick={() => g.nudge(-1, 0)}>▶</button>
        </div>
      </div>

      <div className="grp gauge">
        <div className="cap"><span>Power</span><Keys caps={['↑', '↓']} title="Up / down for power" /><output>{Math.round(t.power)}</output></div>
        <div className="slide">
          <button type="button" aria-label="Less power" disabled={!mine} onClick={() => g.nudge(0, -1)}>−</button>
          <input type="range" min={5} max={100} step={1} value={Math.round(t.power)} disabled={!mine}
            aria-label="Shot power" onChange={(e) => g.setPower(+e.target.value)} />
          <button type="button" aria-label="More power" disabled={!mine} onClick={() => g.nudge(0, 1)}>+</button>
        </div>
      </div>

      <div className="act">
        {g.engine.isArmed() && <button type="button" className="cancel" onClick={() => g.unarm()}>Cancel</button>}
        <button type="button" className={'fire' + (g.engine.isArmed() ? ' armed' : '') + (g.settings.confirm !== 'off' ? ' two' : '')} disabled={!mine} onClick={() => g.pressFire()}>
          <span>{g.engine.isArmed() ? 'Confirm' : 'Fire'}</span>
          {mine && <span className="firekey" aria-hidden="true">Space</span>}
        </button>
      </div>
    </section>
  );
}

import { useRef } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog, useBackdropClose } from './useDialog.ts';
import { CloseX } from './CloseX.tsx';
import { OPTS, type Settings } from '../data/options.ts';

/** One sheet, two jobs: opened during a match it is the pause menu (play stops underneath);
 *  opened from the setup screen it is just Settings. The preferences here take effect at once. */
export function Pause(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const backdrop = useBackdropClose(() => g.closeSheet());
  const s = g.settings, live = g.inLiveMatch(), S = g.engine.S;
  const set = (patch: Partial<Settings>): void => g.saveSettings({ ...s, ...patch });
  const pick = (label: string, k: 'music' | 'glow' | 'text' | 'confirm'): React.JSX.Element => (
    <label className="field"><span>{label}</span>
      <select value={s[k]} onChange={(e) => set({ [k]: e.target.value } as Partial<Settings>)}>
        {OPTS[k].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label={live ? 'Paused' : 'Settings'} ref={ref} tabIndex={-1} {...backdrop}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); g.closeSheet(); } }}>
      <div className="sheet">
        <CloseX onClose={() => g.closeSheet()} />
        <h2>{live ? 'Paused' : 'Settings'}</h2>
        {live && <p className="lede">{S.sandbox ? 'The playground is on hold.' : 'The match is on hold. Leaving keeps it: you can resume from the setup screen at the start of this turn.'}</p>}
        <div className="group">
          <div className="grid2">
            <label className="field"><span>Sound</span>
              <button type="button" className="ghost sound" onClick={() => g.cycleSound()}>{g.store.soundState === 'off' ? 'Off' : g.store.soundState[0].toUpperCase() + g.store.soundState.slice(1)}</button>
            </label>
            {pick('Music', 'music')}
            {g.store.glowOk && pick('Glow effect', 'glow')}
            {pick('Text size', 'text')}
            {pick('Confirm shots', 'confirm')}
            {/* where the browser allows it (Android, desktop; not iPhone): hides the browser's bars */}
            {document.fullscreenEnabled && (
              <label className="field"><span>Full screen</span>
                <button type="button" className="ghost" aria-pressed={g.store.fullscreen} onClick={() => g.toggleFullscreen()}>{g.store.fullscreen ? 'On' : 'Off'}</button>
              </label>
            )}
          </div>
        </div>
        <div className="go">
          <button type="button" className="primary" data-autofocus onClick={() => g.closeSheet()}>{live ? 'Resume' : 'Done'}</button>
          {live && <button type="button" className="ghost" onClick={() => g.leaveMatch()}>Leave match</button>}
        </div>
        <div className="links">
          <button type="button" className="link" onClick={() => g.openHelp()}>How to play</button>
          <button type="button" className="link" onClick={() => g.openCodex()}>Weapons &amp; record</button>
        </div>
        <p className="note credits">
          Weapon flight icons from <a href="https://game-icons.net/" target="_blank" rel="noreferrer">game-icons.net</a> by Lorc, Delapouite and contributors, used under <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a>. Music: “This Is War” by SOLBOX.
        </p>
      </div>
    </div>
  );
}

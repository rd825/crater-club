import { useRef } from 'react';
import { useGame } from './ctx.tsx';
import { useDialog } from './useDialog.ts';

/** Shown over a live match while a phone is held upright: the field is 2:1, too small to play
 *  across a phone's width, so play waits (paused by the controller) until it is turned sideways. */
export function Rotate(): React.JSX.Element {
  const g = useGame();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  return (
    <div className="overlay open rotate" role="dialog" aria-modal="true" aria-labelledby="rotate-h" ref={ref} tabIndex={-1}>
      <div className="sheet rotate-card">
        {/* A phone turning from upright to sideways (still under reduced motion). */}
        <svg className="rotate-phone" viewBox="0 0 96 96" aria-hidden="true">
          <path className="rotate-arc" d="M22 30 A34 34 0 0 1 66 16" />
          <path className="rotate-tip" d="M60 9 L67 16 L58 21" />
          <g className="rotate-body">
            <rect x="34" y="26" width="28" height="50" rx="6" />
            <rect className="rotate-screen" x="38" y="32" width="20" height="36" rx="2" />
            <circle cx="48" cy="72" r="1.6" />
          </g>
        </svg>
        <h2 id="rotate-h">Turn your phone sideways to play</h2>
        <p className="lede">The match is paused until you do.</p>
        <div className="go">
          <button type="button" className="ghost" onClick={() => g.openPause()}>Menu</button>
        </div>
      </div>
    </div>
  );
}

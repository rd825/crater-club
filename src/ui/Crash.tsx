import { Component, useRef, type ErrorInfo, type ReactNode } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog } from './useDialog.ts';

/** Shown when the game loop or a scheduled turn step threw: play has stopped, so say so and offer
 *  the ways out instead of leaving a frozen field. */
export function Crash(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  return (
    <div className="overlay open" role="alertdialog" aria-modal="true" aria-label="The game hit a problem" ref={ref} tabIndex={-1}>
      <div className="sheet">
        <h2>The game hit a problem</h2>
        <p className="lede">This match stopped because of an error.{g.store.hasResume ? ' Your progress was saved at the start of the last turn.' : ''}</p>
        {g.store.crash && <p className="errtext">{g.store.crash}</p>}
        <div className="go">
          {/* No button is pre-focused: this appears mid-play, when a key press may already be on its way. */}
          {g.store.hasResume && <button type="button" className="primary" onClick={() => g.recover(true)}>Resume from last turn</button>}
          <button type="button" className={g.store.hasResume ? 'ghost' : 'primary'} onClick={() => g.recover(false)}>Back to setup</button>
        </div>
      </div>
    </div>
  );
}

/** Last line of defence for a render error in the React shell itself: without a boundary React
 *  unmounts everything and leaves a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown): { error: string } { return { error: e instanceof Error ? e.message : String(e) }; }
  componentDidCatch(e: unknown, info: ErrorInfo): void { console.error('Crater Club UI error', e, info.componentStack); }
  render(): ReactNode {
    if (this.state.error == null) return this.props.children;
    return (
      <div className="overlay open" role="alertdialog" aria-label="The game hit a problem">
        <div className="sheet">
          <h2>The game hit a problem</h2>
          <p className="lede">The screen could not be drawn. Reloading usually fixes it, and a match in progress can be resumed from the setup screen.</p>
          <p className="errtext">{this.state.error}</p>
          <div className="go"><button type="button" className="primary" onClick={() => location.reload()}>Reload</button></div>
        </div>
      </div>
    );
  }
}

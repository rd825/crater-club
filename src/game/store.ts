// A minimal external store for useSyncExternalStore. The engine state is read directly by
// React components; this store only carries a version counter that bumps when the engine
// signals a UI-relevant change, plus the overlay/draft/gameover view state.

import type { DraftView, GameOverResult } from '../engine/types.ts';
import { EMPTY_RECORD, type Record, type Series } from './record.ts';

export type Overlay = 'menu' | 'draft' | 'picker' | 'over' | 'crash' | 'help' | 'pause' | 'codex' | null;

export class Store {
  version = 0;
  overlay: Overlay = 'menu';
  draftView: DraftView | null = null;
  overResult: GameOverResult | null = null;
  soundState: 'off' | 'paused' | 'high' | 'mid' | 'low' = 'high';
  /** A resumable match snapshot is in localStorage (enables the menu's Resume button). */
  hasResume = false;
  /** Message of the error that stopped play (shown by the crash overlay). */
  crash: string | null = null;
  /** Lifetime tally of finished matches, shown on the setup screen. */
  record: Record = { ...EMPTY_RECORD };
  /** The best-of-N series in progress, if the match was started as one. */
  series: Series | null = null;
  /** The player has opened How to play at least once (until then the setup screen points at it). */
  helpSeen = false;
  /** The window has height to spare under a full-width field, so the rail can show the whole
   *  hand as a row of chips instead of keeping it in the tray. */
  roomy = false;
  /** The Glow effect can run in this browser (needs WebGL). */
  glowOk = true;
  /** A phone is held upright during a live match: the "turn sideways" card is up (play paused). */
  upright = false;
  /** The page is in full screen (see controller.toggleFullscreen). */
  fullscreen = false;

  private listeners = new Set<() => void>();

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  getSnapshot = (): number => this.version;

  bump(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }
}

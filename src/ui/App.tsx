import { useEffect, useRef } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { Scoreboard, Console } from './Hud.tsx';
import { Menu } from './Menu.tsx';
import { Draft } from './Draft.tsx';
import { Picker } from './Picker.tsx';
import { GameOver } from './GameOver.tsx';
import { Crash } from './Crash.tsx';
import { Help } from './Help.tsx';
import { Pause } from './Pause.tsx';
import { Codex } from './Codex.tsx';
import { Rotate } from './Rotate.tsx';

/** What a screen reader hears as play moves on. Everything on the field is painted to a canvas,
 *  so this hidden live region is the only place turn changes and shot results are spoken. */
function Announcer(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const S = g.engine.S;
  let text = '';
  if (S && !S.demo && S.banner && (S.phase === 'aim' || S.phase === 'flight')) {
    text = S.banner.text;
    // A new turn opens with the previous shot's total still on the books: say how it went.
    if (S.phase === 'aim' && !S.sandbox && !S.tracerRound && S.lastId) text += S.shotDmg > 0 ? `. The last shot did ${S.shotDmg} damage.` : '. The last shot missed.';
  }
  return <div className="sr-only" role="status" aria-live="polite">{text}</div>;
}

export function App(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const cvRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (cvRef.current && stageRef.current) g.attach(cvRef.current, stageRef.current, glowRef.current);
    g.boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const overlay = g.store.overlay;

  return (
    <div className="app">
      <div className="stage" ref={stageRef}>
        {/* The controller sizes this box to the largest true-proportion field that fits; the canvas,
            the glow overlay and the scoreboard all sit inside it. */}
        <div className="fieldbox">
        <canvas id="field" ref={cvRef} role="img" aria-label="Battlefield. Turn changes and shot results are announced as you play." />
        {/* Optional bloom, laid over the field (see render/glow.ts). Decorative: no input, no semantics. */}
        <canvas id="glow" ref={glowRef} aria-hidden="true" />
        <Scoreboard />
        </div>
      </div>
      <Console />
      {overlay === 'menu' && <Menu />}
      {overlay === 'draft' && <Draft />}
      {overlay === 'picker' && <Picker />}
      {overlay === 'over' && <GameOver />}
      {overlay === 'crash' && <Crash />}
      {overlay === 'help' && <Help />}
      {overlay === 'pause' && <Pause />}
      {overlay === 'codex' && <Codex />}
      {g.store.upright && overlay === null && <Rotate />}
      <Announcer />
    </div>
  );
}

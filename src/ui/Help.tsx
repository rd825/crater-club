import { useRef } from 'react';
import { useGame, useVersion } from './ctx.tsx';
import { useDialog, useBackdropClose } from './useDialog.ts';
import { CloseX } from './CloseX.tsx';
import { iconSrc } from '../render/sprites.ts';

const K = ({ children }: { children: string }): React.JSX.Element => <kbd>{children}</kbd>;

/** How to play: the whole game on one sheet, in the order a first match asks the questions.
 *  Opened from the setup screen or the HUD's "?" (which pauses the match underneath). */
export function Help(): React.JSX.Element {
  const g = useGame();
  useVersion();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref);
  const backdrop = useBackdropClose(() => g.closeHelp());
  return (
    <div className="overlay open" role="dialog" aria-modal="true" aria-label="How to play" ref={ref} tabIndex={-1} {...backdrop}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); g.closeHelp(); } }}>
      <div className="sheet wide help">
        <CloseX onClose={() => g.closeHelp()} />
        <h2>How to play</h2>
        <p className="lede">Take turns lobbing shots across ground you can reshape. Each turn: move if you like, shape the ground if you like, then fire once.</p>
        <ol className="steps">
          <li>
            <h3><img src={iconSrc('shell')} alt="" width={20} height={20} />Aim and fire</h3>
            <p className="for-keys"><K>←</K><K>→</K> turn the barrel, <K>↑</K><K>↓</K> set the power, <K>Space</K> fires. Or drag from your tank: direction aims, distance is power. With Confirm shots on, the first press arms and the second fires.</p>
            <p className="for-touch">Swipe anywhere on the field: sideways turns the barrel, up and down sets the power. Or drag the end of the aim line. The angle and power buttons move a step at a time and repeat while held. With Confirm shots on, the first tap on Fire arms and the second fires.</p>
          </li>
          <li>
            <h3><img src={iconSrc('tracer')} alt="" width={20} height={20} />Find your range</h3>
            <p>A match opens with a free tracer round: five flags show where your aim and its neighbours would land. After that, the dashed trace of your last shot stays on the field. The pennant in the corner shows the wind, which pushes every shot.</p>
          </li>
          <li>
            <h3><img src={iconSrc('roller')} alt="" width={20} height={20} />Choose a weapon</h3>
            <p className="for-keys"><K>Q</K><K>E</K> switch weapons; the dock describes the one loaded. Each can be fired once. Some fly straight, some home in, roll downhill or tunnel, so the best pick depends on where your rival is sitting.</p>
            <p className="for-touch">Tap the loaded weapon to see your whole hand, with what each one does, and pick one. Each can be fired once. Some fly straight, some home in, roll downhill or tunnel, so the best pick depends on where your rival is sitting.</p>
          </li>
          <li>
            <h3><img src={iconSrc('dig')} alt="" width={20} height={20} />Shape the ground</h3>
            <p className="for-keys">Dig a tunnel, raise a Mound, build Walls or lay a Bridge along your aim: one use of each for every three rounds (7 rounds is 2 each) (<K>A</K><K>D</K> to choose, <K>Enter</K> to build). <K>Z</K><K>X</K> drive, three moves a turn. A buried tank must Dig out before it can do anything else.</p>
            <p className="for-touch">Dig a tunnel, raise a Mound, build Walls or lay a Bridge along your aim: one use of each for every three rounds (7 rounds is 2 each). Tap a tool to see where it will build, and tap it again to build. The ◀ ▶ buttons drive, three moves a turn. A buried tank must Dig out before it can do anything else.</p>
          </li>
          <li>
            <h3><img src={iconSrc('sauce')} alt="" width={20} height={20} />Mind the field</h3>
            <p>Craters flood, loose dirt slides and buries, and lava burns a tank that ends its turn in or beside it. Ground with nothing left under it caves in. A spring keeps running: blast its cliff and the water finds a new way down. Being thrown into the air costs health when you land. Each terrain and each kind of weather changes the rules; the setup screen says how.</p>
          </li>
          <li>
            <h3><img src={iconSrc('nuke')} alt="" width={20} height={20} />Win</h3>
            <p><b>Most damage dealt:</b> everyone fires a set number of volleys and the highest score wins; hitting yourself costs points. <b>Last tank standing:</b> every tank has health, and the last one alive wins.</p>
          </li>
        </ol>
        <div className="go"><button type="button" className="primary" data-autofocus onClick={() => g.closeHelp()}>Got it</button></div>
      </div>
    </div>
  );
}

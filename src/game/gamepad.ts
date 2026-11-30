// Gamepad input: reads the first connected pad once per frame and turns it into game actions.
// It only calls the injected PadActions, so it runs headless in tests.
//
// W3C "standard" layout:
//   D-pad left / right (14 / 15), left stick X (axis 0)   aim     nudge(+1 / -1, 0)   repeats while held
//   D-pad up / down    (12 / 13), left stick Y (axis 1)   power   nudge(0, +1 / -1)   repeats while held
//   A (0)  pressFire     B (1)  unarm        X (2)  applyTool     Y (3)  cycleTool(+1)
//   LB (4) cycle(-1)     RB (5) cycle(+1)    LT (6) drive(-1)     RT (7) drive(+1)     Start (9) pause
//
// Buttons act once per press. A held direction steps at once and then repeats: the d-pad after
// DPAD_DELAY and then every DPAD_REPEAT; the stick straight away, faster the further it is pushed.
// Once a direction has been held for ACCEL_AFTER, each step is ACCEL_STEP units.

/** The game actions a pad can trigger (the controller implements these). */
export interface PadActions {
  /** Change barrel angle by dA degrees and power by dP. Left = (+1, 0), right = (-1, 0), up = (0, +1), down = (0, -1). */
  nudge(dA: number, dP: number): void;
  /** Previous (-1) / next (+1) weapon. */
  cycle(d: number): void;
  /** Previous (-1) / next (+1) shaping tool. */
  cycleTool(d: number): void;
  /** Use the highlighted shaping tool. */
  applyTool(): void;
  /** Drive left (-1) / right (+1). */
  drive(d: number): void;
  /** Fire (or arm, then confirm). */
  pressFire(): void;
  /** Cancel an armed shot. */
  unarm(): void;
  /** Open the pause sheet. */
  pause(): void;
}

/** Minimal shape of a Gamepad that the module reads (so tests can pass plain objects). */
export interface PadState {
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
  connected?: boolean;
  mapping?: string;
}

const DPAD_DELAY = 320, DPAD_REPEAT = 70;   // ms
const STICK_SLOW = 140, STICK_FAST = 35;    // ms between steps: just past the dead zone / at full tilt
const DEAD_ZONE = 0.3;
const ACCEL_AFTER = 1200, ACCEL_STEP = 3;
const ANALOG_DOWN = 0.5;                    // a trigger counts as pressed above this value

const BUTTONS: readonly (readonly [index: number, act: (a: PadActions) => void])[] = [
  [0, (a) => a.pressFire()], [1, (a) => a.unarm()], [2, (a) => a.applyTool()], [3, (a) => a.cycleTool(1)],
  [4, (a) => a.cycle(-1)], [5, (a) => a.cycle(1)], [6, (a) => a.drive(-1)], [7, (a) => a.drive(1)],
  [9, (a) => a.pause()],
];

/** One axis's held direction: which way (0 = none), since when, and when it last stepped. */
interface Hold { dir: number; since: number; last: number }

function browserPads(): readonly (PadState | null)[] {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  } catch {
    return [];   // getGamepads() throws inside a frame whose permissions policy blocks gamepads
  }
}

export class GamepadInput {
  private readonly actions: PadActions;
  private readonly pads: () => readonly (PadState | null)[];
  private readonly down = new Set<number>();   // buttons held at the last poll
  private readonly aim: Hold = { dir: 0, since: 0, last: 0 };
  private readonly power: Hold = { dir: 0, since: 0, last: 0 };

  /** `pads` defaults to `navigator.getGamepads()` (guarded: returns [] where the API is missing). */
  constructor(actions: PadActions, pads: () => readonly (PadState | null)[] = browserPads) {
    this.actions = actions;
    this.pads = pads;
  }

  /** Call once per animation frame with a millisecond timestamp. */
  poll(nowMs: number): void {
    const pad = this.pads().find((p) => p != null && p.connected !== false);
    if (!pad) {
      // Forget everything, so nothing held when the pad dropped out carries over to a reconnect.
      this.down.clear();
      this.aim.dir = this.power.dir = 0;
      return;
    }
    const held = (i: number): boolean => {
      const b = pad.buttons[i];
      return !!b && (b.pressed || b.value > ANALOG_DOWN);
    };
    for (const [i, act] of BUTTONS) {
      if (!held(i)) this.down.delete(i);
      else if (!this.down.has(i)) { this.down.add(i); act(this.actions); }
    }
    const dA = this.step(this.aim, nowMs, +held(14) - +held(15), pad.axes[0] ?? 0);
    const dP = this.step(this.power, nowMs, +held(12) - +held(13), pad.axes[1] ?? 0);
    if (dA || dP) this.actions.nudge(dA, dP);
  }

  /** The signed step due on one axis this poll (0 = none). The d-pad overrides the stick, so the
   *  two never both step in one poll. */
  private step(h: Hold, now: number, dpad: number, stick: number): number {
    const tilt = Math.abs(stick);
    // Stick left / up read negative, and both mean a positive step.
    const dir = dpad || (tilt > DEAD_ZONE ? (stick < 0 ? 1 : -1) : 0);
    if (dir !== h.dir) {   // released, newly held, or reversed
      h.dir = dir;
      h.since = h.last = now;
      return dir;
    }
    if (!dir) return 0;
    const gap = dpad ? DPAD_REPEAT : STICK_SLOW - (STICK_SLOW - STICK_FAST) * Math.min(1, (tilt - DEAD_ZONE) / (1 - DEAD_ZONE));
    const due = Math.max(h.last + gap, dpad ? h.since + DPAD_DELAY : 0);
    if (now < due) return 0;
    // Count from when the step was due, not from this frame, so frame timing does not slow the
    // rate; after a stall (hidden tab) restart from now rather than catching up step by step.
    h.last = now - due < gap ? due : now;
    return dir * (now - h.since >= ACCEL_AFTER ? ACCEL_STEP : 1);
  }
}

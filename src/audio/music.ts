// Generative ambient music bed: fully synthesized, no assets. Three quiet voices in A minor pentatonic
// at 64 BPM: a pad that swells every two bars (detuned triangle + sine per chord tone over a bass note,
// through a drifting lowpass, with a breath of band-passed noise), and sparse bell notes that wander
// stepwise along the scale into a dotted-quarter feedback delay. Nothing loops: nextStep() composes one
// eighth-note step at a time (random voicing, rests, a chord change every 8-16 bars), and a lookahead
// timer schedules those steps against the AudioContext clock. The music owns one bus into the host's
// master gain, so the player's volume applies and stop() can fade and drop the whole graph at once.

/** What the music needs from the sound system: the live AudioContext (or null before the first user
 *  gesture / while suspended) and the node to play into (the master gain, so the player's volume applies). */
export interface MusicHost { context(): AudioContext | null; output(): AudioNode | null }

/** One sound starting on a step, in musical terms only (no WebAudio) so the composer can be unit tested. */
export interface MusicNote { voice: 'bass' | 'pad' | 'bell'; /** Semitones above A2 (110 Hz). */ semi: number; /** Loudness within the voice, 0..1. */ vel: number }
/** Composer state. `step` counts eighth notes; `rest` is steps until a bell may sound; `degree` is the bell's place on the scale. */
export interface MusicState { step: number; chord: number; changeAt: number; rest: number; degree: number }

const STEP = 60 / 64 / 2; // seconds per eighth note at 64 BPM
const SWELL = 16; // steps per pad swell (two bars)
const TICK = 0.2, AHEAD = 0.6, FADE = 0.6; // scheduler period, lookahead and stop() fade, in seconds
const RISE = 2.5; // pad attack in seconds; the previous swell releases underneath it
const LEVEL = 1; // master trim: the voice levels below sum to peaks of roughly 0.10-0.15
const ROOT = 110;
const SCALE = [0, 3, 5, 7, 10]; // A minor pentatonic; every chord tone below is drawn from it, so no bell can clash
const BELL_TOP = 7; // bell range in scale degrees: A4..D6
const CHORDS = [
  { bass: 0, pad: [12, 15, 19, 22] }, // Am7
  { bass: 3, pad: [10, 15, 17, 19] }, // Cadd9
  { bass: 5, pad: [12, 17, 19, 24] }, // Dsus2
  { bass: -5, pad: [10, 17, 19, 22] }, // Em7
  { bass: -2, pad: [12, 17, 19, 22] }, // G6/9
];

export const newMusicState = (): MusicState => ({ step: 0, chord: 0, changeAt: SWELL * 6, rest: 6, degree: 4 });

/** Compose the current step and advance `s`. Deterministic for a given `rnd`, which makes it testable. */
export function nextStep(s: MusicState, rnd: () => number = Math.random): MusicNote[] {
  const notes: MusicNote[] = [];
  if (s.step % SWELL === 0) {
    if (s.step >= s.changeAt) {
      // Drift home to the tonic about half the time, otherwise to any other chord; hold it 8-16 bars.
      s.chord = s.chord !== 0 && rnd() < 0.45 ? 0 : (s.chord + 1 + Math.floor(rnd() * (CHORDS.length - 1))) % CHORDS.length;
      s.changeAt = s.step + SWELL * (4 + Math.floor(rnd() * 5));
    }
    // Usually leave one chord tone out, so successive swells of the same chord are voiced differently.
    const c = CHORDS[s.chord], skip = Math.floor(rnd() * (c.pad.length + 1));
    notes.push({ voice: 'bass', semi: c.bass, vel: 1 });
    c.pad.forEach((semi, i) => { if (i !== skip) notes.push({ voice: 'pad', semi, vel: 1 }); });
  }
  if (s.rest > 0) s.rest--;
  else if (rnd() < (s.step % 2 ? 0.1 : 0.3)) {
    // Walk a step or two along the scale, bouncing off the ends, so the line never leaps or repeats a note.
    const move = (1 + Math.floor(rnd() * 2)) * (rnd() < 0.5 ? -1 : 1);
    s.degree += s.degree + move < 0 || s.degree + move > BELL_TOP ? -move : move;
    notes.push({ voice: 'bell', semi: 24 + 12 * Math.floor(s.degree / SCALE.length) + SCALE[s.degree % SCALE.length], vel: 0.6 + rnd() * 0.4 });
    // Air after every note, and now and then a long silence so phrases never feel metered.
    s.rest = rnd() < 0.3 ? 8 + Math.floor(rnd() * 12) : 1 + Math.floor(rnd() * 3);
  }
  s.step++;
  return notes;
}

/** Everything built on one AudioContext; replaced wholesale when the host hands over a new context. */
interface Rig { ac: AudioContext; out: AudioNode; bus: GainNode; pad: BiquadFilterNode; air: BiquadFilterNode; bell: GainNode; noise: AudioBuffer; nodes: AudioNode[] }

/** Play a source through an attack / hold / exponential-release envelope into `dest`, with a scheduled stop. */
function shape(ac: AudioContext, src: AudioScheduledSourceNode, dest: AudioNode, t: number, peak: number, attack: number, hold: number, tau: number): void {
  const g = ac.createGain(), off = t + attack + hold;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.setTargetAtTime(0, off, tau);
  src.connect(g).connect(dest); src.start(t); src.stop(off + tau * 6);
  src.onended = () => g.disconnect();
}

function osc(ac: AudioContext, dest: AudioNode, t: number, type: OscillatorType, freq: number, cents: number, peak: number, attack: number, hold: number, tau: number): void {
  const o = ac.createOscillator();
  o.type = type; o.frequency.value = freq; o.detune.value = cents;
  shape(ac, o, dest, t, peak, attack, hold, tau);
}

function build(ac: AudioContext, out: AudioNode): Rig {
  const bus = ac.createGain(), pad = ac.createBiquadFilter(), air = ac.createBiquadFilter(), bell = ac.createGain();
  const send = ac.createGain(), delay = ac.createDelay(2), damp = ac.createBiquadFilter(), fb = ac.createGain();
  bus.gain.value = LEVEL;
  pad.type = 'lowpass'; pad.frequency.value = 1000; pad.Q.value = 0.7;
  air.type = 'bandpass'; air.frequency.value = 520; air.Q.value = 0.7;
  send.gain.value = 0.35; delay.delayTime.value = STEP * 3; damp.type = 'lowpass'; damp.frequency.value = 1800; fb.gain.value = 0.4;
  pad.connect(bus); air.connect(bus); bell.connect(bus);
  bell.connect(send).connect(delay).connect(damp).connect(bus); damp.connect(fb).connect(delay); // each echo comes back darker
  const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  bus.connect(out); // last, so a failed build leaves nothing attached to the host
  return { ac, out, bus, pad, air, bell, noise, nodes: [bus, pad, air, bell, send, delay, damp, fb] };
}

/** Schedule one step's notes at context time `t`. */
function play(rig: Rig, notes: MusicNote[], t: number): void {
  const { ac } = rig, hold = SWELL * STEP - RISE;
  for (const n of notes) {
    const f = ROOT * 2 ** (n.semi / 12);
    if (n.voice === 'bell') {
      // A fundamental plus a faster-dying octave partial reads as a soft struck bell.
      osc(ac, rig.bell, t, 'sine', f, 0, 0.028 * n.vel, 0.01, 0, 0.7);
      osc(ac, rig.bell, t, 'sine', f * 2, 0, 0.007 * n.vel, 0.01, 0, 0.25);
    } else if (n.voice === 'pad') {
      const cents = 2 + Math.random() * 3; // a slow chorus beat, different on every swell
      osc(ac, rig.pad, t, 'triangle', f, -cents, 0.01, RISE, hold, 1);
      osc(ac, rig.pad, t, 'sine', f, cents, 0.01, RISE, hold, 1);
    } else {
      // The bass note opens a swell: retune the pad's brightness and add a breath of noise under it.
      osc(ac, rig.pad, t, 'triangle', f, 0, 0.02, RISE, hold, 1);
      rig.pad.frequency.setTargetAtTime(700 + Math.random() * 900, t, 2);
      const src = ac.createBufferSource();
      src.buffer = rig.noise; src.loop = true;
      shape(ac, src, rig.air, t, 0.025, RISE, hold, 1);
    }
  }
}

export class Music {
  private readonly host: MusicHost;
  private timer: ReturnType<typeof setInterval> | null = null;
  private rig: Rig | null = null;
  private state = newMusicState();
  /** Context time of the next unscheduled step; -Infinity means "start from now". */
  private next = -Infinity;

  constructor(host: MusicHost) { this.host = host; }

  /** True between start() and stop(). */
  get playing(): boolean { return this.timer !== null; }

  /** Begin (idempotent). Safe to call before audio is available: it starts as soon as the host has a running context. */
  start(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.tick(), TICK * 1000);
    this.tick();
  }

  /** Fade out over ~0.6s and release every node and timer (idempotent). */
  stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer); this.timer = null;
    this.drop(FADE);
  }

  private tick(): void {
    try {
      const ac = this.host.context(), out = this.host.output();
      if (!ac || !out || ac.state !== 'running' || document.hidden) return;
      let rig = this.rig;
      if (!rig || rig.ac !== ac || rig.out !== out) { this.drop(0); rig = this.rig = build(ac, out); }
      const now = ac.currentTime;
      if (this.next < now) {
        // Behind the clock (first run, hidden tab, a long stall): never burst-play the missed steps. Jump to
        // the next swell boundary, at its original time if that is still ahead, so the pad neither doubles nor gaps.
        const skip = (SWELL - (this.state.step % SWELL)) % SWELL;
        this.state.step += skip;
        this.next = Math.max(now + 0.1, this.next + skip * STEP);
      }
      while (this.next < now + AHEAD) { play(rig, nextStep(this.state), this.next); this.next += STEP; }
    } catch {
      this.stop();
    }
  }

  /** Let go of the current graph: fade its bus over `fade` seconds, then disconnect every node it owns. */
  private drop(fade: number): void {
    const rig = this.rig;
    this.rig = null; this.next = -Infinity;
    if (!rig) return;
    const cut = () => { for (const n of rig.nodes) { try { n.disconnect(); } catch { /* ignore */ } } };
    try {
      rig.bus.gain.setTargetAtTime(0, rig.ac.currentTime, fade / 5);
    } catch {
      /* ignore */
    }
    if (fade > 0) setTimeout(cut, fade * 1000 + 100); else cut();
  }
}

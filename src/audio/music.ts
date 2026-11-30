// The match music: a small synthesized marching band, no assets. A parade-ground march in C at 108 BPM:
// bass drum and snare (with rolls into every new strain), an oom-pah tuba, short brass chords on the
// off-beats, and the tune on a fife, a horn, or both. Three original eight-bar strains (two bright ones
// and a quieter trio in the relative minor) are strung into an ever-changing running order by
// nextSection(), with a drums-only street beat between sets. nextStep() composes one sixteenth-note step
// at a time, and a lookahead timer schedules those steps against the AudioContext clock. The music owns
// one bus into the host's master gain, so the player's volume applies and stop() can fade and drop the
// whole graph at once.

/** What the music needs from the sound system: the live AudioContext (or null before the first user
 *  gesture / while suspended) and the node to play into (the master gain, so the player's volume applies). */
export interface MusicHost { context(): AudioContext | null; output(): AudioNode | null }

export type Voice = 'kick' | 'snare' | 'bass' | 'stab' | 'fife' | 'horn';
/** One sound starting on a step, in musical terms only (no WebAudio) so the composer can be unit tested. */
export interface MusicNote {
  voice: Voice;
  /** Semitones above middle C (ignored by the drums). */
  semi: number;
  /** Loudness within the voice, 0..1. */
  vel: number;
  /** Length in steps. */
  len: number;
  /** Start within the step, 0..1 (the second stroke of a roll lands on 0.5). */
  at: number;
}
/** One stretch of the running order: a strain (or the street beat when `tune` is -1) and how it is scored. */
export interface Section { tune: number; bars: number; lead: 'fife' | 'horn' | 'both'; drums: 'full' | 'light' | 'street' }
/** Composer state: the section being played, the step within it, the sections queued after it, and this bar's snare groove. */
export interface MusicState { step: number; section: Section; queue: Section[]; groove: number }

export const BAR = 16; // steps per bar: sixteenth notes in 4/4
const STEP = 60 / 108 / 4; // seconds per step at 108 BPM
const TICK = 0.1, AHEAD = 0.5, FADE = 0.6; // scheduler period, lookahead and stop() fade, in seconds
const LEVEL = 0.55; // master trim: keeps the band under the match sounds

/** Chords: tuba notes (root, then the alternate) and the brass voicing around middle C. */
const CHORDS: Record<string, { bass: [number, number]; stab: number[] }> = {
  C: { bass: [-12, -17], stab: [0, 4, 7] },
  F: { bass: [-19, -12], stab: [0, 5, 9] },
  G: { bass: [-17, -10], stab: [-1, 2, 7] },
  G7: { bass: [-17, -10], stab: [-1, 2, 5] },
  Am: { bass: [-15, -8], stab: [0, 4, 9] },
  Dm: { bass: [-10, -15], stab: [2, 5, 9] },
};

type Cell = { semi: number; len: number } | null;
/** A strain: per bar, the chord for each half and the melody as one cell per step. */
export interface Tune { chords: [string, string][]; bars: Cell[][]; soft: boolean }

const PITCH: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** Read a strain. Melody: bars split by `|`, each note a letter (`'` lifts it an octave) and its length in
 *  steps, `-` a rest. Chords: one name per bar, or `X/Y` for a change halfway. Every bar must fill 16 steps. */
function tune(melody: string, chords: string, soft = false): Tune {
  const bars = melody.split('|').map((bar, i) => {
    const cells: Cell[] = [];
    for (const tok of bar.trim().split(/\s+/)) {
      const m = /^([a-g-])('?)(\d+)$/.exec(tok);
      if (!m) throw new Error('music: bad note ' + tok);
      const len = +m[3];
      cells.push(m[1] === '-' ? null : { semi: PITCH[m[1]] + (m[2] ? 12 : 0), len });
      for (let k = 1; k < len; k++) cells.push(null);
    }
    if (cells.length !== BAR) throw new Error('music: bar ' + (i + 1) + ' is ' + cells.length + ' steps');
    return cells;
  });
  const names = chords.trim().split(/\s+/).map((c): [string, string] => { const [a, b] = c.split('/'); return [a, b || a]; });
  if (names.length !== bars.length || names.some((p) => !CHORDS[p[0]] || !CHORDS[p[1]])) throw new Error('music: bad chords ' + chords);
  return { chords: names, bars, soft };
}

export const TUNES: Tune[] = [
  // The march: bugle-call leaps over tonic and dominant.
  tune("g4 e2 g2 c'4 g4 | e'4 d'2 c'2 g8 | b4 g2 b2 d'4 b4 | f'4 e'2 d'2 b4 -4 | d'3 d'1 d'4 e'2 d'2 b4 | d'3 d'1 d'4 f'2 e'2 d'4 | e'4 g'4 f'2 e'2 d'4 | c'6 g2 c'4 -4",
    'C C G G7 G G7 C/G7 C'),
  // The answer: opens on the subdominant and climbs home.
  tune("a4 c'4 f'6 e'2 | d'4 c'4 a8 | g4 c'4 e'6 d'2 | c'4 g4 e8 | d2 g2 b2 d'2 f'4 e'2 d'2 | b4 d'4 g'8 | e'3 e'1 e'2 c'2 d'3 d'1 d'2 b2 | c'4 g2 e2 c'4 -4",
    'F F C C G7 G C/G7 C'),
  // The trio: long notes in the relative minor, scored quietly.
  tune("e'8 c'4 a4 | b4 c'4 e'8 | f'8 c'4 a4 | g4 a4 c'8 | d'8 a4 f4 | e4 f4 a8 | g4 b4 d'4 f'4 | e'2 d'2 b4 g4 -4",
    'Am Am F F Dm Dm G G7', true),
];

// Snare strokes per step, 0-9. Each full-kit bar plays one of the two grooves; ROLL closes a section.
const GROOVES = [
  [0, 0, 2, 0, 8, 0, 0, 2, 0, 0, 2, 2, 8, 0, 2, 2],
  [0, 0, 2, 2, 8, 0, 2, 0, 0, 2, 2, 2, 8, 0, 6, 0],
];
const ROLL = [0, 0, 2, 0, 8, 0, 0, 2, 3, 3, 4, 4, 5, 6, 7, 9];
const LIGHT = [0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 2, 3, 0, 0, 0];
const STREET = [8, 0, 2, 2, 8, 0, 2, 2, 8, 2, 2, 8, 0, 8, 0, 0];
const STREET_ROLL = [8, 0, 2, 2, 8, 0, 2, 2, 4, 4, 5, 5, 6, 7, 8, 9];

const street = (bars: number): Section => ({ tune: -1, bars, lead: 'fife', drums: 'street' });

/** Queue the next set: the march and its answer in a shuffled scoring, the trio in the middle, a street beat to close. */
export function nextSection(s: MusicState, rnd: () => number = Math.random): void {
  if (s.queue.length === 0) {
    const lead = (): Section['lead'] => (['fife', 'horn', 'both'] as const)[Math.floor(rnd() * 3)];
    const strain = (t: number, l: Section['lead'] = lead()): Section => ({ tune: t, bars: TUNES[t].bars.length, lead: l, drums: TUNES[t].soft ? 'light' : 'full' });
    s.queue.push(strain(0, 'fife'));
    if (rnd() < 0.7) s.queue.push(strain(0, rnd() < 0.5 ? 'horn' : 'both'));
    s.queue.push(strain(1));
    if (rnd() < 0.5) s.queue.push(strain(0, 'both'));
    s.queue.push(strain(2, 'horn'), strain(2, rnd() < 0.5 ? 'fife' : 'both'));
    if (rnd() < 0.5) s.queue.push(strain(1), strain(0, 'both')); else s.queue.push(strain(0), strain(1, 'both'));
    s.queue.push(street(rnd() < 0.5 ? 2 : 4));
  }
  s.section = s.queue.shift()!;
  s.step = 0;
}

/** A fresh composer, about to open with a two-bar street beat. */
export const newMusicState = (): MusicState => ({ step: 0, section: street(2), queue: [], groove: 0 });

/** Compose the current step and advance `s`. Deterministic for a given `rnd`, which makes it testable. */
export function nextStep(s: MusicState, rnd: () => number = Math.random): MusicNote[] {
  if (s.step >= s.section.bars * BAR) nextSection(s, rnd);
  const notes: MusicNote[] = [];
  const add = (voice: Voice, semi: number, vel: number, len = 1, at = 0): void => { notes.push({ voice, semi, vel, len, at }); };
  const sec = s.section, bar = Math.floor(s.step / BAR), i = s.step % BAR, last = bar === sec.bars - 1;
  const t = sec.tune < 0 ? null : TUNES[sec.tune], soft = !!t && t.soft;

  // Drums: bass drum on one and three; the snare groove is drawn once per bar, on its first step.
  if (i === 0) s.groove = sec.drums === 'full' && rnd() < 0.3 ? 1 : 0;
  const snare = sec.drums === 'street' ? (last ? STREET_ROLL : STREET) : sec.drums === 'light' ? (last ? ROLL : LIGHT) : last ? ROLL : GROOVES[s.groove];
  if (i % 8 === 0) add('kick', 0, soft ? (i ? 0.5 : 0.7) : 1);
  if (snare[i]) {
    const vel = (snare[i] / 9) * (soft ? 0.7 : 1), rolling = last && i >= 8;
    add('snare', 0, vel);
    if (rolling) add('snare', 0, vel * 0.8, 1, 0.5); // double strokes turn the closing half-bar into a roll
  }

  if (t) {
    // Tuba on one and three (root, then the alternate note), brass chords answering on two and four.
    const pair = t.chords[bar], chord = CHORDS[pair[i < 8 ? 0 : 1]], split = pair[0] !== pair[1];
    if (i % 8 === 0) add('bass', chord.bass[i === 8 && !split ? 1 : 0], soft ? 0.8 : 1, 3);
    if (i % 8 === 4) for (const semi of chord.stab) add('stab', semi, soft ? 0.6 : 1);
    const cell = t.bars[bar][i];
    if (cell) {
      const vel = (soft ? 0.75 : 0.9) + rnd() * 0.1;
      if (sec.lead !== 'horn') add('fife', cell.semi + 12, sec.lead === 'both' ? vel * 0.8 : vel, cell.len);
      if (sec.lead !== 'fife') add('horn', cell.semi, vel, cell.len);
    }
  }
  s.step++;
  return notes;
}

/** Move to the next bar line without playing the steps in between (used after a stall). Returns the steps skipped. */
export function skipToBar(s: MusicState): number {
  const skip = (BAR - (s.step % BAR)) % BAR;
  s.step += skip;
  return skip;
}

/** Everything built on one AudioContext; replaced wholesale when the host hands over a new context. */
interface Rig { ac: AudioContext; out: AudioNode; bus: GainNode; drum: BiquadFilterNode; bass: BiquadFilterNode; brass: BiquadFilterNode; lead: GainNode; noise: AudioBuffer; nodes: AudioNode[] }

/** Play a source through an attack / hold / exponential-release envelope into `dest`, with a scheduled stop.
 *  `offset` starts a noise buffer partway in, so no two drum strokes are the same slice. */
function shape(ac: AudioContext, src: AudioScheduledSourceNode, dest: AudioNode, t: number, peak: number, attack: number, hold: number, tau: number, offset?: number): void {
  const g = ac.createGain(), off = t + attack + hold;
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.setTargetAtTime(0, off, tau);
  src.connect(g).connect(dest);
  if (offset === undefined) src.start(t); else (src as AudioBufferSourceNode).start(t, offset);
  src.stop(off + tau * 6);
  src.onended = () => g.disconnect();
}

function osc(ac: AudioContext, dest: AudioNode, t: number, type: OscillatorType, freq: number, cents: number, peak: number, attack: number, hold: number, tau: number): OscillatorNode {
  const o = ac.createOscillator();
  o.type = type; o.frequency.value = freq; o.detune.value = cents;
  shape(ac, o, dest, t, peak, attack, hold, tau);
  return o;
}

function build(ac: AudioContext, out: AudioNode): Rig {
  const bus = ac.createGain(), drum = ac.createBiquadFilter(), bass = ac.createBiquadFilter(), brass = ac.createBiquadFilter(), lead = ac.createGain();
  const send = ac.createGain(), delay = ac.createDelay(1), damp = ac.createBiquadFilter(), fb = ac.createGain();
  bus.gain.value = LEVEL;
  drum.type = 'bandpass'; drum.frequency.value = 2600; drum.Q.value = 0.5; // the snare wires
  bass.type = 'lowpass'; bass.frequency.value = 420; bass.Q.value = 0.7;
  brass.type = 'lowpass'; brass.frequency.value = 1500; brass.Q.value = 0.8;
  // A short, dark echo on the tune only: the band heard across a parade ground.
  send.gain.value = 0.2; delay.delayTime.value = STEP * 3; damp.type = 'lowpass'; damp.frequency.value = 2200; fb.gain.value = 0.25;
  drum.connect(bus); bass.connect(bus); brass.connect(bus); lead.connect(bus);
  lead.connect(send).connect(delay).connect(damp).connect(bus); damp.connect(fb).connect(delay);
  const noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  bus.connect(out); // last, so a failed build leaves nothing attached to the host
  return { ac, out, bus, drum, bass, brass, lead, noise, nodes: [bus, drum, bass, brass, lead, send, delay, damp, fb] };
}

/** Schedule one step's notes, the step starting at context time `t0`. */
function play(rig: Rig, notes: MusicNote[], t0: number): void {
  const { ac } = rig;
  for (const n of notes) {
    const t = t0 + n.at * STEP, f = 261.63 * 2 ** (n.semi / 12), dur = n.len * STEP;
    if (n.voice === 'kick') {
      // A felt beater on a big drum: a sine that drops an octave as it dies.
      const o = osc(ac, rig.bus, t, 'sine', 115, 0, 0.2 * n.vel, 0.002, 0.05, 0.05);
      o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.11);
    } else if (n.voice === 'snare') {
      const src = ac.createBufferSource();
      src.buffer = rig.noise; src.loop = true;
      shape(ac, src, rig.drum, t, 0.1 * n.vel, 0.001, 0.015, 0.028, Math.random() * 1.5);
      const o = osc(ac, rig.bus, t, 'triangle', 200, 0, 0.035 * n.vel, 0.001, 0.008, 0.022); // the shell under the wires
      o.frequency.setValueAtTime(200, t); o.frequency.exponentialRampToValueAtTime(150, t + 0.05);
    } else if (n.voice === 'bass') {
      osc(ac, rig.bass, t, 'triangle', f, 0, 0.09 * n.vel, 0.012, dur * 0.7, 0.04);
      osc(ac, rig.bass, t, 'sawtooth', f, 0, 0.025 * n.vel, 0.012, dur * 0.7, 0.04);
    } else if (n.voice === 'stab') {
      osc(ac, rig.brass, t, 'sawtooth', f, 0, 0.018 * n.vel, 0.008, 0.07, 0.03);
    } else if (n.voice === 'horn') {
      // Two saws a few cents apart behind the brass filter, each note held a little short of the next.
      osc(ac, rig.brass, t, 'sawtooth', f, -5, 0.016 * n.vel, 0.03, dur * 0.8, 0.05);
      osc(ac, rig.brass, t, 'sawtooth', f, 5, 0.016 * n.vel, 0.03, dur * 0.8, 0.05);
    } else {
      // The fife: nearly a pure tone with a little octave on top; held notes bloom into vibrato.
      const o = osc(ac, rig.lead, t, 'sine', f, 0, 0.04 * n.vel, 0.02, dur * 0.8, 0.05);
      osc(ac, rig.lead, t, 'sine', f * 2, 0, 0.006 * n.vel, 0.02, dur * 0.8, 0.04);
      if (n.len >= 4) {
        const lfo = ac.createOscillator(), depth = ac.createGain(), end = t + dur + 0.3;
        lfo.frequency.value = 5.5; depth.gain.setValueAtTime(0, t); depth.gain.linearRampToValueAtTime(9, t + dur * 0.6);
        lfo.connect(depth).connect(o.detune); lfo.start(t); lfo.stop(end);
        lfo.onended = () => depth.disconnect();
      }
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
        // Behind the clock (first run, hidden tab, a long stall): never burst-play the missed steps. Pick
        // the tune up at the next bar line, at its original time if that is still ahead.
        this.next = Math.max(now + 0.1, this.next + skipToBar(this.state) * STEP);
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

// WebAudio sound, implementing AudioBridge. Port of src/base.html:1692-1737 + src/f_ui.js:1-2.
// Browsers only allow audio after a user gesture, so wake() must be called on pointer/key input.
// Every voice runs through one master chain (gain → compressor → output): the gain is the
// player's volume, the compressor keeps a pile-up of blasts from clipping.

import { clamp } from '../engine/math.ts';
import type { AudioBridge } from '../engine/bridge.ts';

type AC = AudioContext & { tries?: number };

/** Volume steps the HUD's Sound button cycles through, loudest first. */
export const VOLUMES = ['high', 'mid', 'low', 'off'] as const;
export type Volume = (typeof VOLUMES)[number];
const GAIN: Record<Volume, number> = { high: 1, mid: 0.5, low: 0.22, off: 0 };

export class WebAudio implements AudioBridge {
  volume: Volume = 'high';
  private ac: AC | null = null;
  private out: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  /** Gate set by the controller: match sounds only play during a live (non-demo) match. */
  gate: () => boolean = () => true;
  onState: () => void = () => {};

  get soundOn(): boolean { return this.volume !== 'off'; }
  /** For the music module (audio/music.ts): the live context once it is running, and the master
   *  gain to play into so the player's volume applies. */
  context(): AudioContext | null { return this.ac && this.ac.state === 'running' ? this.ac : null; }
  output(): AudioNode | null { return this.out; }

  /** Create/resume the audio context. Call on every click and key press. */
  wake(): void {
    if (!this.soundOn) return;
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ac = this.ac;
      if (ac && (ac.state === 'closed' || (ac.state !== 'running' && (ac.tries || 0) >= 3))) {
        if (ac.state !== 'closed') { const c = ac.close(); if (c && c.catch) c.catch(() => {}); }
        this.ac = null;
      }
      if (!this.ac) {
        this.ac = new Ctor() as AC; this.ac.tries = 0; this.noiseBuf = null; this.ac.onstatechange = () => this.onState();
        const comp = this.ac.createDynamicsCompressor();
        comp.threshold.value = -14; comp.knee.value = 18; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.22;
        this.out = this.ac.createGain(); this.out.gain.value = GAIN[this.volume];
        this.out.connect(comp).connect(this.ac.destination);
      }
      const a = this.ac;
      if (a.state !== 'running') { a.tries = (a.tries || 0) + 1; const r = a.resume(); if (r && r.catch) r.catch(() => {}); } else a.tries = 0;
    } catch {
      this.ac = null; this.out = null;
    }
    this.onState();
  }

  get state(): 'off' | 'paused' | Exclude<Volume, 'off'> {
    if (this.volume === 'off') return 'off';
    return this.ac && this.ac.state !== 'running' ? 'paused' : this.volume;
  }

  setVolume(v: Volume): void {
    this.volume = v;
    if (this.out && this.ac) this.out.gain.setTargetAtTime(GAIN[v], this.ac.currentTime, 0.02);
    if (this.soundOn) this.wake();
    this.onState();
  }
  /** Step to the next quieter level, wrapping from off back to full. */
  cycleVolume(): void { this.setVolume(VOLUMES[(VOLUMES.indexOf(this.volume) + 1) % VOLUMES.length]); }

  /** `ui` sounds (button clicks) play on any screen; match sounds only during a live match. */
  private canSfx(ui = false): boolean {
    return this.soundOn && !!this.ac && !!this.out && this.ac.state === 'running' && (ui || this.gate());
  }

  private tone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType = 'triangle', delay = 0, ui = false): void {
    if (!this.canSfx(ui)) return;
    const AC = this.ac!;
    try {
      const o = AC.createOscillator(), g = AC.createGain(), n = AC.currentTime + delay;
      o.type = type; o.frequency.setValueAtTime(f0, n); o.frequency.exponentialRampToValueAtTime(f1, n + dur);
      g.gain.setValueAtTime(vol, n); g.gain.exponentialRampToValueAtTime(0.001, n + dur);
      o.connect(g).connect(this.out!); o.start(n); o.stop(n + dur + 0.02);
    } catch {
      /* ignore */
    }
  }

  private noise(dur: number, vol: number, f0: number, f1: number): void {
    if (!this.canSfx()) return;
    const AC = this.ac!;
    try {
      if (!this.noiseBuf) {
        this.noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate);
        const d = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const s = AC.createBufferSource(), fl = AC.createBiquadFilter(), g = AC.createGain(), n = AC.currentTime;
      s.buffer = this.noiseBuf; fl.type = 'lowpass'; fl.frequency.setValueAtTime(f0, n); fl.frequency.exponentialRampToValueAtTime(f1, n + dur);
      g.gain.setValueAtTime(vol, n); g.gain.exponentialRampToValueAtTime(0.001, n + dur);
      s.connect(fl).connect(g).connect(this.out!); s.start(n, Math.random() * 0.4, dur + 0.05);
    } catch {
      /* ignore */
    }
  }

  fire() { this.tone(240, 60, 0.2, 0.22); }
  pop() { this.tone(700, 300, 0.08, 0.12, 'square'); }
  zap() { this.tone(1400, 200, 0.14, 0.12, 'sawtooth'); }
  arm() { this.tone(520, 780, 0.07, 0.1, 'sine'); }
  thud() { this.noise(0.35, 0.3, 500, 90); }
  thunder() { this.noise(0.9, 0.5, 900, 60); }
  boom(r: number) { this.noise(0.25 + r / 140, clamp(r / 90, 0.12, 0.5), 1400, 90); this.tone(120, 40, 0.25, clamp(r / 160, 0.05, 0.3), 'sine'); }
  splash() { this.noise(0.45, 0.28, 2600, 500); }
  sizzle() { this.noise(0.7, 0.16, 5200, 1800); }
  /** Your move: a soft rising two-note cue when a human's turn opens. */
  turn() { this.tone(392, 400, 0.11, 0.07, 'sine'); this.tone(587, 600, 0.16, 0.07, 'sine', 0.09); }
  /** Treads: a short low engine rumble as a tank starts to drive. */
  drive() { this.noise(0.3, 0.14, 240, 110); this.tone(72, 54, 0.3, 0.1, 'sawtooth'); }
  /** A weapon taken in the draft. */
  pick() { this.tone(660, 990, 0.07, 0.08, 'triangle'); }
  /** Match end: a rising fanfare for a win, a level pair of notes for a draw / no survivor. */
  over(win: boolean) {
    const notes = win ? [392, 523, 659, 784] : [392, 392];
    notes.forEach((f, i) => this.tone(f, f * 1.005, i === notes.length - 1 ? 0.5 : 0.16, 0.11, 'triangle', i * 0.13));
  }
  /** Interface tick for buttons and selects. Not part of AudioBridge: the shell calls it directly. */
  click() { this.tone(1100, 760, 0.035, 0.035, 'sine', 0, true); }
}

// The match music: one recorded track ("This Is War" by SOLBOX, see CREDITS.md), looped. The file lives in
// public/music/ and is only fetched once music is switched on and audio is running. It is decoded into an
// AudioBuffer and played by a looping buffer source (an <audio> element leaves a gap at every loop), into
// one gain that feeds the host's master gain: so the player's volume applies, and stop() can fade and drop
// the whole thing at once.

/** What the music needs from the sound system: the live AudioContext (or null before the first user
 *  gesture / while suspended) and the node to play into (the master gain, so the player's volume applies). */
export interface MusicHost { context(): AudioContext | null; output(): AudioNode | null }

const FILE = 'music/this-is-war.mp3';
const LEVEL = 0.28; // the track is mastered loud (RMS 0.17, peaks at full scale): this sits it under the match sounds
const TICK = 0.25, RISE = 1.2, FADE = 0.6; // poll period, fade-in and stop() fade, in seconds
const QUIET = 1e-4; // samples below this at either end of the file are encoder padding, not music

/** The part of a decoded track to loop, in seconds: the file minus the silent padding an MP3 encoder adds at
 *  its ends, which would otherwise be heard as a hiccup every time round. Pure, so it can be unit tested. */
export function loopBounds(channels: ArrayLike<number>[], rate: number): { start: number; end: number } {
  const n = channels.length ? channels[0].length : 0;
  const loud = (i: number): boolean => channels.some((c) => Math.abs(c[i]) > QUIET);
  let a = 0, b = n;
  while (a < n && !loud(a)) a++;
  while (b > a && !loud(b - 1)) b--;
  return a < b ? { start: a / rate, end: b / rate } : { start: 0, end: n / rate };
}

/** What is playing on one AudioContext; replaced wholesale when the host hands over a new context. */
interface Rig { ac: AudioContext; out: AudioNode; gain: GainNode; src: AudioBufferSourceNode; muted: boolean }

export class Music {
  private readonly host: MusicHost;
  private timer: ReturnType<typeof setInterval> | null = null;
  private rig: Rig | null = null;
  private buf: AudioBuffer | null = null;
  private loop = { start: 0, end: 0 };
  /** 'idle' until the first load; 'failed' ends the attempts (offline with nothing cached, or a bad file). */
  private load: 'idle' | 'busy' | 'ready' | 'failed' = 'idle';

  constructor(host: MusicHost) { this.host = host; }

  /** True between start() and stop(). */
  get playing(): boolean { return this.timer !== null; }

  /** Begin (idempotent). Safe to call before audio is available: it starts as soon as the host has a running context. */
  start(): void {
    if (this.timer !== null) return;
    if (this.load === 'failed') this.load = 'idle'; // switching music on again is a fresh try
    this.timer = setInterval(() => this.tick(), TICK * 1000);
    this.tick();
  }

  /** Fade out over ~0.6s and release the nodes and timer (idempotent). */
  stop(): void {
    if (this.timer === null) return;
    clearInterval(this.timer); this.timer = null;
    this.drop(FADE);
  }

  private tick(): void {
    try {
      const ac = this.host.context(), out = this.host.output();
      if (!ac || !out || ac.state !== 'running') return;
      if (this.load === 'idle') this.fetch(ac);
      if (!this.buf) return;
      let rig = this.rig;
      if (!rig || rig.ac !== ac || rig.out !== out) { this.drop(0); rig = this.rig = this.build(ac, out, this.buf); }
      // A hidden tab stops the game but not the audio clock: hold the music down until the player is back.
      if (rig.muted !== document.hidden) {
        rig.muted = document.hidden;
        rig.gain.gain.setTargetAtTime(rig.muted ? 0 : LEVEL, ac.currentTime, 0.15);
      }
    } catch {
      this.stop();
    }
  }

  /** Fetch and decode the track, once. Until it lands tick() simply has nothing to play. */
  private fetch(ac: AudioContext): void {
    this.load = 'busy';
    fetch(import.meta.env.BASE_URL + FILE)
      .then((res) => { if (!res.ok) throw new Error('music: ' + res.status); return res.arrayBuffer(); })
      .then((bytes) => ac.decodeAudioData(bytes))
      .then((buf) => {
        const channels: Float32Array[] = [];
        for (let i = 0; i < buf.numberOfChannels; i++) channels.push(buf.getChannelData(i));
        this.loop = loopBounds(channels, buf.sampleRate);
        this.buf = buf; this.load = 'ready';
        if (this.timer !== null) this.tick();
      })
      .catch(() => { this.load = 'failed'; });
  }

  private build(ac: AudioContext, out: AudioNode, buf: AudioBuffer): Rig {
    const gain = ac.createGain(), src = ac.createBufferSource(), now = ac.currentTime;
    src.buffer = buf; src.loop = true; src.loopStart = this.loop.start; src.loopEnd = this.loop.end;
    gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(LEVEL, now + RISE);
    src.connect(gain).connect(out);
    src.start(now, this.loop.start);
    return { ac, out, gain, src, muted: false };
  }

  /** Let go of the current graph: fade it over `fade` seconds, then stop the source and disconnect. */
  private drop(fade: number): void {
    const rig = this.rig;
    this.rig = null;
    if (!rig) return;
    const cut = () => {
      try { rig.src.stop(); } catch { /* ignore */ }
      try { rig.src.disconnect(); rig.gain.disconnect(); } catch { /* ignore */ }
    };
    try {
      const now = rig.ac.currentTime;
      rig.gain.gain.cancelScheduledValues(now); rig.gain.gain.setTargetAtTime(0, now, fade / 5);
    } catch {
      /* ignore */
    }
    if (fade > 0) setTimeout(cut, fade * 1000 + 100); else cut();
  }
}

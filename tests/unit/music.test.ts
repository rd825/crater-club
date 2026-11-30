import { describe, expect, it } from 'vitest';
import { BAR, TUNES, newMusicState, nextStep, skipToBar, type MusicNote } from '../../src/audio/music.ts';
import { createRng } from '../../src/engine/rng.ts';

/** Run the composer for `steps` steps with a seeded PRNG. */
function compose(seed: number, steps: number): MusicNote[][] {
  const rng = createRng(seed), s = newMusicState(), out: MusicNote[][] = [];
  for (let i = 0; i < steps; i++) out.push(nextStep(s, () => rng.random()));
  return out;
}

describe('music composer', () => {
  it('has three eight-bar strains whose melodies fill every bar and end inside it', () => {
    expect(TUNES).toHaveLength(3);
    for (const t of TUNES) {
      expect(t.bars).toHaveLength(8);
      expect(t.chords).toHaveLength(8);
      for (const bar of t.bars) {
        expect(bar).toHaveLength(BAR);
        bar.forEach((c, i) => { if (c) expect(i + c.len).toBeLessThanOrEqual(BAR); });
      }
    }
  });

  it('is deterministic for a seed and differs between seeds', () => {
    expect(compose(7, BAR * 120)).toEqual(compose(7, BAR * 120));
    expect(compose(7, BAR * 120)).not.toEqual(compose(8, BAR * 120));
  });

  it('keeps the bass drum on every downbeat and every note within range', () => {
    const steps = compose(3, BAR * 400);
    steps.forEach((notes, i) => {
      if (i % BAR === 0) expect(notes.some((n) => n.voice === 'kick')).toBe(true);
      for (const n of notes) {
        expect(n.vel).toBeGreaterThan(0); expect(n.vel).toBeLessThanOrEqual(1);
        expect(n.len).toBeGreaterThanOrEqual(1);
        expect(n.at).toBeGreaterThanOrEqual(0); expect(n.at).toBeLessThan(1);
        expect(n.semi).toBeGreaterThanOrEqual(-24); expect(n.semi).toBeLessThanOrEqual(36);
      }
    });
  });

  it('opens on drums alone, then brings in the band and both lead voices', () => {
    const steps = compose(5, BAR * 400);
    const voices = (from: number, to: number): Set<string> => new Set(steps.slice(from, to).flat().map((n) => n.voice));
    expect([...voices(0, BAR * 2)].sort()).toEqual(['kick', 'snare']);
    expect(voices(BAR * 2, BAR * 10).has('fife')).toBe(true);
    const all = voices(0, steps.length);
    for (const v of ['kick', 'snare', 'bass', 'stab', 'fife', 'horn']) expect(all.has(v)).toBe(true);
  });

  it('plays drums alone during a street beat', () => {
    const rng = createRng(11), s = newMusicState();
    for (let i = 0; i < BAR * 400; i++) {
      const notes = nextStep(s, () => rng.random()), lead = notes.some((n) => n.voice === 'fife' || n.voice === 'horn' || n.voice === 'bass');
      if (s.section.tune < 0) expect(lead).toBe(false);
    }
  });

  it('skips to the next bar line after a stall', () => {
    const s = newMusicState();
    for (let i = 0; i < 5; i++) nextStep(s);
    expect(skipToBar(s)).toBe(BAR - 5);
    expect(s.step % BAR).toBe(0);
    expect(skipToBar(s)).toBe(0);
  });
});

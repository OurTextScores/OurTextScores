import { alignScoreToAudio, audioFeatures, AudioFeatureExtractor, type NoteEvent } from './aligner';

const SR = 22050;

/** A simple diatonic melody with a bass note per bar: 4/4, quarter = 500 ms. */
function melody(bars: number): NoteEvent[] {
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 74, 72, 71, 69, 67, 65, 64, 62];
  const notes: NoteEvent[] = [];
  for (let b = 0; b < bars; b++) {
    notes.push({ startMs: b * 2000, endMs: b * 2000 + 1900, pitch: [48, 53, 55, 50][b % 4] });
    for (let q = 0; q < 4; q++) {
      const k = b * 4 + q;
      notes.push({ startMs: k * 500, endMs: k * 500 + 450, pitch: scale[(k * 5) % scale.length] });
    }
  }
  return notes;
}

/**
 * Render notes as decaying harmonic tones, with score time mapped to audio
 * time by `warp`, after `leadInSec` of silence.
 */
function render(notes: NoteEvent[], warp: (scoreMs: number) => number, leadInSec: number, tailSec = 1) {
  const end = warp(Math.max(...notes.map((n) => n.endMs))) / 1000 + leadInSec + tailSec;
  const out = new Float32Array(Math.ceil(end * SR));
  for (const n of notes) {
    const s = Math.round((warp(n.startMs) / 1000 + leadInSec) * SR);
    const e = Math.round((warp(n.endMs) / 1000 + leadInSec) * SR) + Math.round(0.15 * SR);
    const f = 440 * 2 ** ((n.pitch - 69) / 12);
    for (let i = s; i < Math.min(e, out.length); i++) {
      const t = (i - s) / SR;
      const env = Math.exp(-t * 2.5) * Math.min(1, t * 200);
      let v = 0;
      for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      out[i] += 0.08 * env * v;
    }
  }
  return out;
}

function maxBarError(notes: NoteEvent[], bars: number, warp: (ms: number) => number, leadInSec: number) {
  const audio = render(notes, warp, leadInSec);
  const al = alignScoreToAudio(notes, audioFeatures(audio, SR));
  let worst = 0;
  for (let b = 1; b < bars; b++) {
    const truth = warp(b * 2000) + leadInSec * 1000;
    worst = Math.max(worst, Math.abs(al.audioMsForScoreMs(b * 2000) - truth));
  }
  return { worst, al };
}

// Bounds are 100 ms: with these synthetic, fast-decaying tones the aligner
// lands about 55 ms early throughout. On real piano recordings (ASAP/MAESTRO,
// scripts/perf-sync-eval) the median signed error is -8 ms, so this is an
// artifact of the test signal, not a bias to correct for.
describe('performance-sync aligner', () => {
  it('aligns a performance played at the written tempo', () => {
    const notes = melody(12);
    const { worst } = maxBarError(notes, 12, (ms) => ms, 0);
    expect(worst).toBeLessThan(100);
  });

  it('finds the start after a lead-in and follows a gradual slow-down', () => {
    const notes = melody(12);
    // Starts at 0.8x speed of the score, ends at about 0.6x (a long ritardando).
    const warp = (ms: number) => ms * 1.25 + (ms * ms) / 120000;
    const { worst, al } = maxBarError(notes, 12, warp, 4);
    expect(worst).toBeLessThan(100);
    // A normal alignment has local tempo near 1 after the global pre-scale.
    const ratio = al.tempoRatio(4000, 20000);
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it('gives the same features whether audio arrives in one piece or in chunks', () => {
    const audio = render(melody(3), (ms) => ms, 0.5);
    const whole = audioFeatures(audio, SR);
    const x = new AudioFeatureExtractor(SR);
    for (let i = 0; i < audio.length; i += 128) x.push(audio.subarray(i, i + 128));
    const chunked = x.finish();
    expect(chunked.frames).toBe(whole.frames);
    let maxDiff = 0;
    for (let i = 0; i < whole.chroma.length; i++) maxDiff = Math.max(maxDiff, Math.abs(whole.chroma[i] - chunked.chroma[i]));
    expect(maxDiff).toBeLessThan(1e-5);
  });

  it('centres frame t at t * frameMs', () => {
    // A single loud note starting at 1.000 s: the energy rise should peak within a frame of it.
    const audio = render([{ startMs: 0, endMs: 800, pitch: 69 }], (ms) => ms, 1);
    const f = audioFeatures(audio, SR);
    let best = 0;
    let bestT = 0;
    for (let t = 1; t < f.frames; t++) {
      const rise = f.energy[t] - f.energy[t - 1];
      if (rise > best) {
        best = rise;
        bestT = t;
      }
    }
    expect(Math.abs(bestT * f.frameMs - 1000)).toBeLessThanOrEqual(2 * f.frameMs);
  });

  it('rejects an empty score', () => {
    const f = audioFeatures(new Float32Array(SR), SR);
    expect(() => alignScoreToAudio([], f)).toThrow('No score notes');
  });
});

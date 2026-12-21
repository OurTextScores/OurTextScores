/**
 * Score-to-audio alignment for performance sync.
 *
 * Pure and dependency-free so that the same code runs in a browser Web Worker
 * (live capture of a YouTube performance) and in Node (the accuracy test in
 * scripts/perf-sync-eval). No DOM, no Web Audio, no relative imports.
 *
 * Pipeline:
 *   audio  -> STFT -> 88-pitch log energies -> chroma + onset-chroma per frame
 *   score  -> note events -> synthetic 88-pitch energies (harmonics) -> same features
 *   cost   = (1 - cos(chroma)) + onsetWeight * (1 - cos(onset-chroma))
 *   DTW    = multiscale (coarse full DTW, then fine DTW in a band around the
 *            coarse path), subsequence on the audio axis so leading and
 *            trailing applause, talking or silence is skipped.
 *
 * Time conventions: every feature frame t is centred at t * frameMs.
 */

export type NoteEvent = {
  /** Score time of the note's start, in ms (playback order, repeats unrolled). */
  startMs: number;
  endMs: number;
  /** MIDI pitch, 0..127. */
  pitch: number;
};

export type FeatureOptions = {
  /** Frame period in seconds. Default 0.02 (20 ms). */
  hopSec?: number;
  /** Analysis window in seconds; rounded up to a power-of-two FFT. Default 0.1. */
  windowSec?: number;
  /** Log-compression factor for pitch energies. Default 100. */
  gamma?: number;
  /** Frames over which onset features decay (DLNCO-style). Default 10. */
  onsetDecayFrames?: number;
  /** Score notes ring on after their written end with this decay time (ms). Default 200. */
  releaseMs?: number;
};

export type FeatureSeq = {
  frameMs: number;
  frames: number;
  /** frames x 13: 12 chroma bins plus a small constant, L2-normalised. */
  chroma: Float32Array;
  /** frames x 13: onset chroma (decayed), plus a small constant, L2-normalised. */
  onset: Float32Array;
  /** frames: overall log energy, for silence trimming. */
  energy: Float32Array;
};

export type AlignOptions = {
  onsetWeight?: number;
  /** Coarse DTW downsampling factor. Default 8. */
  coarseFactor?: number;
  /** Band radius around the coarse path, in fine frames. Default 24. */
  bandRadius?: number;
  /** Limit the coarse path's local slope to [1/coarseMaxSlope, coarseMaxSlope]. Default true. */
  coarseSlopeConstraint?: boolean;
  /** Default 4 (best of 2..8 on the ASAP test set). */
  coarseMaxSlope?: number;
};

export type Alignment = {
  frameMs: number;
  /** Score was stretched by this factor before alignment (score ms * scale = nominal audio ms). */
  scoreScale: number;
  /** For each score frame: audio time in ms (mean over the audio frames the path matches to it). */
  audioMsAtScoreFrame: Float64Array;
  /** For each score frame: mean local cost along the path (0 = perfect match, ~2 = worst). */
  costAtScoreFrame: Float32Array;
  /** Audio time (ms) for a score time (ms, unscaled). Linear between frames; clamped at the ends. */
  audioMsForScoreMs(scoreMs: number): number;
  /** Mean local path cost over a score-time range (unscaled ms). */
  meanCost(fromScoreMs: number, toScoreMs: number): number;
  /**
   * Local tempo over a score range: audio duration divided by the score
   * duration after the global pre-scale. Near 1 for a normal alignment; near 0
   * (or very large) where the path squashed a stretch, which is how failures
   * show up.
   */
  tempoRatio(fromScoreMs: number, toScoreMs: number): number;
};

const DIM = 13;
const EPS_DIM = 0.05; // weight of the constant 13th bin: makes "silence vs silence" a match
const MIN_PITCH = 21; // A0
const MAX_PITCH = 108; // C8
const NPITCH = MAX_PITCH - MIN_PITCH + 1;

/* ------------------------------------------------------------------------- */
/* FFT                                                                        */
/* ------------------------------------------------------------------------- */

function makeFft(n: number) {
  const levels = Math.log2(n);
  if (!Number.isInteger(levels)) throw new Error('FFT size must be a power of two');
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < levels; b++) r |= ((i >>> b) & 1) << (levels - 1 - b);
    rev[i] = r;
  }
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  /** In: real frame (length n). Out: power spectrum bins 0..n/2 into `power`. */
  return function powerSpectrum(frame: Float64Array, power: Float64Array) {
    for (let i = 0; i < n; i++) {
      re[rev[i]] = frame[i];
      im[rev[i]] = 0;
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >>> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const tw = k * step;
          const a = start + k;
          const b = a + half;
          const tr = re[b] * cos[tw] - im[b] * sin[tw];
          const ti = re[b] * sin[tw] + im[b] * cos[tw];
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
    for (let k = 0; k <= n / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
  };
}

/* ------------------------------------------------------------------------- */
/* Shared: 88-pitch energies -> chroma + onset features                       */
/* ------------------------------------------------------------------------- */

function resolveFeatureOptions(opts: FeatureOptions = {}) {
  return {
    hopSec: opts.hopSec ?? 0.02,
    windowSec: opts.windowSec ?? 0.1,
    gamma: opts.gamma ?? 100,
    onsetDecayFrames: opts.onsetDecayFrames ?? 10,
    releaseMs: opts.releaseMs ?? 200,
  };
}

function normalizeInto(dst: Float32Array, offset: number, v: Float64Array) {
  let sum = EPS_DIM * EPS_DIM;
  for (let k = 0; k < 12; k++) sum += v[k] * v[k];
  const norm = Math.sqrt(sum);
  for (let k = 0; k < 12; k++) dst[offset + k] = v[k] / norm;
  dst[offset + 12] = EPS_DIM / norm;
}

/**
 * Turn per-frame 88-pitch log-compressed energies into normalised chroma and
 * decayed onset chroma (half-wave rectified energy increase per pitch).
 */
function pitchEnergiesToFeatures(
  logPitch: Float32Array,
  frames: number,
  frameMs: number,
  onsetDecayFrames: number,
): FeatureSeq {
  const chroma = new Float32Array(frames * DIM);
  const onset = new Float32Array(frames * DIM);
  const energy = new Float32Array(frames);
  const c = new Float64Array(12);
  const rawOnset = new Float32Array(frames * 12);

  for (let t = 0; t < frames; t++) {
    c.fill(0);
    let e = 0;
    for (let p = 0; p < NPITCH; p++) {
      const v = logPitch[t * NPITCH + p];
      c[(p + MIN_PITCH) % 12] += v;
      e += v;
      if (t > 0) {
        const d = v - logPitch[(t - 1) * NPITCH + p];
        if (d > 0) rawOnset[t * 12 + ((p + MIN_PITCH) % 12)] += d;
      }
    }
    energy[t] = e;
    normalizeInto(chroma, t * DIM, c);
  }

  // Decay: each onset keeps sounding (linearly fading) for a few frames, which
  // gives the DTW a gradient towards the onset instead of a single spike.
  const decayed = new Float64Array(12);
  for (let t = 0; t < frames; t++) {
    decayed.fill(0);
    for (let k = 0; k < onsetDecayFrames && k <= t; k++) {
      const w = 1 - k / onsetDecayFrames;
      for (let b = 0; b < 12; b++) decayed[b] += w * rawOnset[(t - k) * 12 + b];
    }
    normalizeInto(onset, t * DIM, decayed);
  }
  return { frameMs, frames, chroma, onset, energy };
}

/* ------------------------------------------------------------------------- */
/* Audio features (streaming)                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Incremental audio feature extractor. Feed mono samples with `push` as they
 * arrive (from an AudioWorklet in the browser, or a whole file in Node), then
 * call `finish` for the feature sequence.
 */
export class AudioFeatureExtractor {
  readonly frameMs: number;
  private readonly hop: number;
  private readonly n: number;
  private readonly window: Float64Array;
  private readonly fft: (frame: Float64Array, power: Float64Array) => void;
  private readonly binPitch: Int16Array;
  private readonly gamma: number;
  private readonly onsetDecayFrames: number;
  private buf: Float64Array;
  private bufLen: number;
  private nextFrameStart: number; // index into the virtual sample stream (incl. leading pad)
  private consumed: number; // samples dropped from the front of buf
  private logPitch: Float32Array;
  private frames = 0;
  private readonly frame: Float64Array;
  private readonly power: Float64Array;
  private readonly pitchAcc: Float64Array;

  readonly sampleRate: number;

  constructor(sampleRate: number, opts: FeatureOptions = {}) {
    this.sampleRate = sampleRate;
    const o = resolveFeatureOptions(opts);
    this.hop = Math.max(1, Math.round(o.hopSec * sampleRate));
    this.frameMs = (1000 * this.hop) / sampleRate;
    this.n = 2 ** Math.ceil(Math.log2(o.windowSec * sampleRate));
    this.gamma = o.gamma;
    this.onsetDecayFrames = o.onsetDecayFrames;
    this.window = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.n);
    this.fft = makeFft(this.n);
    this.binPitch = new Int16Array(this.n / 2 + 1).fill(-1);
    for (let k = 1; k <= this.n / 2; k++) {
      const f = (k * sampleRate) / this.n;
      const p = Math.round(69 + 12 * Math.log2(f / 440));
      if (p >= MIN_PITCH && p <= MAX_PITCH) this.binPitch[k] = p - MIN_PITCH;
    }
    // Leading half-window of zeros so that frame t is centred at t * hop.
    this.buf = new Float64Array(Math.max(this.n * 4, 1 << 16));
    this.bufLen = this.n / 2;
    this.nextFrameStart = 0;
    this.consumed = 0;
    this.logPitch = new Float32Array(NPITCH * 1024);
    this.frame = new Float64Array(this.n);
    this.power = new Float64Array(this.n / 2 + 1);
    this.pitchAcc = new Float64Array(NPITCH);
  }

  push(samples: Float32Array | Float64Array) {
    if (this.bufLen + samples.length > this.buf.length) {
      const next = new Float64Array(Math.max(this.buf.length * 2, this.bufLen + samples.length));
      next.set(this.buf.subarray(0, this.bufLen));
      this.buf = next;
    }
    this.buf.set(samples, this.bufLen);
    this.bufLen += samples.length;
    this.drain(false);
  }

  finish(): FeatureSeq {
    // Trailing half-window of zeros so the last samples get a centred frame.
    this.push(new Float64Array(this.n / 2));
    this.drain(true);
    return pitchEnergiesToFeatures(
      this.logPitch.subarray(0, this.frames * NPITCH),
      this.frames,
      this.frameMs,
      this.onsetDecayFrames,
    );
  }

  private drain(final: boolean) {
    for (;;) {
      const local = this.nextFrameStart - this.consumed;
      if (local + this.n > this.bufLen) break;
      for (let i = 0; i < this.n; i++) this.frame[i] = this.buf[local + i] * this.window[i];
      this.fft(this.frame, this.power);
      this.pitchAcc.fill(0);
      for (let k = 1; k <= this.n / 2; k++) {
        const p = this.binPitch[k];
        if (p >= 0) this.pitchAcc[p] += this.power[k];
      }
      if ((this.frames + 1) * NPITCH > this.logPitch.length) {
        const next = new Float32Array(this.logPitch.length * 2);
        next.set(this.logPitch);
        this.logPitch = next;
      }
      const scale = 1 / (this.n * this.n);
      for (let p = 0; p < NPITCH; p++) {
        this.logPitch[this.frames * NPITCH + p] = Math.log1p(this.gamma * this.pitchAcc[p] * scale * 1e3);
      }
      this.frames++;
      this.nextFrameStart += this.hop;
    }
    // Compact the buffer now and then.
    const keepFrom = this.nextFrameStart - this.consumed;
    if (keepFrom > this.buf.length / 2 || final) {
      this.buf.copyWithin(0, keepFrom, this.bufLen);
      this.bufLen -= keepFrom;
      this.consumed += keepFrom;
    }
  }
}

export function audioFeatures(samples: Float32Array, sampleRate: number, opts: FeatureOptions = {}): FeatureSeq {
  const x = new AudioFeatureExtractor(sampleRate, opts);
  x.push(samples);
  return x.finish();
}

/* ------------------------------------------------------------------------- */
/* Score features                                                             */
/* ------------------------------------------------------------------------- */

const HARMONICS: Array<[number, number]> = [
  [0, 1],
  [12, 0.5],
  [19, 0.33],
  [24, 0.25],
  [28, 0.2],
  [31, 0.16],
];

/**
 * Synthetic features for score note events. `scale` stretches score time
 * (score ms * scale = nominal audio ms) so both sequences have similar length.
 */
export function scoreFeatures(
  notes: NoteEvent[],
  frameMs: number,
  scale = 1,
  opts: FeatureOptions = {},
): FeatureSeq {
  const o = resolveFeatureOptions(opts);
  const endMs = notes.reduce((m, n) => Math.max(m, n.endMs), 0) * scale;
  const frames = Math.max(1, Math.ceil(endMs / frameMs) + 1);
  const lin = new Float32Array(frames * NPITCH);
  const releaseFrames = Math.max(1, Math.round(o.releaseMs / frameMs));
  for (const note of notes) {
    const s = (note.startMs * scale) / frameMs;
    const e = Math.max(s + 1, (note.endMs * scale) / frameMs);
    const t0 = Math.max(0, Math.round(s));
    const t1 = Math.min(frames - 1, Math.max(t0, Math.round(e) - 1));
    // Notes keep sounding after their written end (pedal, resonance, room), so a
    // staccato chord followed by a rest still looks like that chord in audio.
    const tEnd = Math.min(frames - 1, t1 + 3 * releaseFrames);
    for (const [offset, weight] of HARMONICS) {
      const p = note.pitch + offset - MIN_PITCH;
      if (p < 0 || p >= NPITCH) continue;
      let level = 0;
      for (let t = t0; t <= tEnd; t++) {
        if (t <= t1) {
          // A gentle decay over the note, like a struck or bowed attack settling.
          level = Math.max(0.3, Math.exp(-((t - t0) * frameMs) / 1500));
          lin[t * NPITCH + p] += weight * level;
        } else {
          lin[t * NPITCH + p] += weight * level * Math.exp(-(t - t1) / releaseFrames);
        }
      }
    }
  }
  const logPitch = new Float32Array(frames * NPITCH);
  for (let i = 0; i < lin.length; i++) logPitch[i] = Math.log1p(o.gamma * lin[i]);
  return pitchEnergiesToFeatures(logPitch, frames, frameMs, o.onsetDecayFrames);
}

/* ------------------------------------------------------------------------- */
/* DTW                                                                         */
/* ------------------------------------------------------------------------- */

function localCost(a: FeatureSeq, i: number, b: FeatureSeq, j: number, onsetWeight: number) {
  let dc = 0;
  let doo = 0;
  const ai = i * DIM;
  const bj = j * DIM;
  for (let k = 0; k < DIM; k++) {
    dc += a.chroma[ai + k] * b.chroma[bj + k];
    doo += a.onset[ai + k] * b.onset[bj + k];
  }
  return 1 - dc + onsetWeight * (1 - doo);
}

function downsample(f: FeatureSeq, factor: number): FeatureSeq {
  const frames = Math.ceil(f.frames / factor);
  const chroma = new Float32Array(frames * DIM);
  const onset = new Float32Array(frames * DIM);
  const energy = new Float32Array(frames);
  const acc = new Float64Array(DIM);
  const accO = new Float64Array(DIM);
  for (let t = 0; t < frames; t++) {
    acc.fill(0);
    accO.fill(0);
    let e = 0;
    for (let u = t * factor; u < Math.min(f.frames, (t + 1) * factor); u++) {
      for (let k = 0; k < DIM; k++) {
        acc[k] += f.chroma[u * DIM + k];
        accO[k] += f.onset[u * DIM + k];
      }
      e += f.energy[u];
    }
    let n1 = 0;
    let n2 = 0;
    for (let k = 0; k < DIM; k++) {
      n1 += acc[k] * acc[k];
      n2 += accO[k] * accO[k];
    }
    n1 = Math.sqrt(n1) || 1;
    n2 = Math.sqrt(n2) || 1;
    for (let k = 0; k < DIM; k++) {
      chroma[t * DIM + k] = acc[k] / n1;
      onset[t * DIM + k] = accO[k] / n2;
    }
    energy[t] = e;
  }
  return { frameMs: f.frameMs * factor, frames, chroma, onset, energy };
}

type Band = { lo: Int32Array; hi: Int32Array };

/**
 * Subsequence DTW of score (rows) against audio (columns), restricted to a
 * band. Steps (1,1), (1,0), (0,1), all with weight 1: with a free start and
 * end, a heavier diagonal would make it cheaper to squash many score frames
 * onto a few audio frames than to follow the music. The path may start
 * at any column of row 0 and end at any column of the last row.
 * Returns the path as [row, col] pairs from first row to last.
 */
function bandedSubsequenceDtw(
  score: FeatureSeq,
  audio: FeatureSeq,
  band: Band,
  onsetWeight: number,
): Array<[number, number]> {
  const rows = score.frames;
  const offsets = new Int32Array(rows + 1);
  for (let i = 0; i < rows; i++) offsets[i + 1] = offsets[i] + (band.hi[i] - band.lo[i] + 1);
  const D = new Float32Array(offsets[rows]);
  const step = new Uint8Array(offsets[rows]); // 0 start, 1 diag, 2 up (i-1), 3 left (j-1)
  const at = (i: number, j: number) =>
    j < band.lo[i] || j > band.hi[i] ? Infinity : D[offsets[i] + j - band.lo[i]];

  for (let i = 0; i < rows; i++) {
    for (let j = band.lo[i]; j <= band.hi[i]; j++) {
      const c = localCost(score, i, audio, j, onsetWeight);
      const idx = offsets[i] + j - band.lo[i];
      if (i === 0) {
        // Free start anywhere in the audio, or extend horizontally.
        const left = j > band.lo[0] ? D[idx - 1] + c : Infinity;
        if (c <= left) {
          D[idx] = c;
          step[idx] = 0;
        } else {
          D[idx] = left;
          step[idx] = 3;
        }
        continue;
      }
      const diag = at(i - 1, j - 1) + c;
      const up = at(i - 1, j) + c;
      const left = j > band.lo[i] ? D[idx - 1] + c : Infinity;
      if (diag <= up && diag <= left) {
        D[idx] = diag;
        step[idx] = 1;
      } else if (up <= left) {
        D[idx] = up;
        step[idx] = 2;
      } else {
        D[idx] = left;
        step[idx] = 3;
      }
    }
  }

  // Free end: best column in the last row, normalised by path length proxy
  // (row count is fixed, so raw cost is comparable across end columns).
  let bestJ = band.lo[rows - 1];
  let best = Infinity;
  for (let j = band.lo[rows - 1]; j <= band.hi[rows - 1]; j++) {
    const v = D[offsets[rows - 1] + j - band.lo[rows - 1]];
    if (v < best) {
      best = v;
      bestJ = j;
    }
  }
  const path: Array<[number, number]> = [];
  let i = rows - 1;
  let j = bestJ;
  for (;;) {
    path.push([i, j]);
    const s = step[offsets[i] + j - band.lo[i]];
    if (s === 0) break;
    if (s === 1) {
      i--;
      j--;
    } else if (s === 2) {
      i--;
    } else {
      j--;
    }
    if (i < 0 || j < 0) break;
  }
  path.reverse();
  return path;
}

/**
 * Coarse global search: subsequence DTW with steps (1,1), (m,1) and (1,m) for
 * m = 2..maxSlope, which keeps the local tempo ratio within
 * [1/maxSlope, maxSlope] (after the global pre-scale). Without that limit the free start can skip or squash long
 * stretches of audio whenever the features are weak for a while.
 * Full matrix; callers keep it to a few thousand frames per side.
 */
function slopeConstrainedSubsequenceDtw(
  score: FeatureSeq,
  audio: FeatureSeq,
  onsetWeight: number,
  maxSlope: number,
): Array<[number, number]> {
  const rows = score.frames;
  const cols = audio.frames;
  const C = new Float32Array(rows * cols);
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) C[i * cols + j] = localCost(score, i, audio, j, onsetWeight);
  const D = new Float32Array(rows * cols).fill(Infinity);
  const step = new Uint8Array(rows * cols); // 0 start, 1 (1,1), m (m,1), 100+m (1,m)
  for (let j = 0; j < cols; j++) D[j] = C[j];
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const k = i * cols + j;
      let best = D[k - cols - 1];
      let st = 1;
      // (m,1): m score frames for one audio frame; (1,m): the reverse. The cells
      // skipped over are charged too, so every step pays for what it covers.
      let skippedRows = 0;
      let skippedCols = 0;
      for (let m = 2; m <= maxSlope; m++) {
        if (i >= m) {
          skippedRows += C[(i - m + 1) * cols + j];
          const v = D[(i - m) * cols + j - 1] + skippedRows;
          if (v < best) {
            best = v;
            st = m; // 2..maxSlope: rows
          }
        }
        if (j >= m) {
          skippedCols += C[i * cols + j - m + 1];
          const v = D[(i - 1) * cols + j - m] + skippedCols;
          if (v < best) {
            best = v;
            st = 100 + m; // cols
          }
        }
      }
      D[k] = best + C[k];
      step[k] = st;
    }
  }
  let bestJ = 0;
  for (let j = 1; j < cols; j++) if (D[(rows - 1) * cols + j] < D[(rows - 1) * cols + bestJ]) bestJ = j;
  const path: Array<[number, number]> = [];
  let i = rows - 1;
  let j = bestJ;
  for (;;) {
    path.push([i, j]);
    const st = step[i * cols + j];
    if (st === 0 || i === 0) break;
    if (st === 1) {
      i--;
      j--;
    } else if (st < 100) {
      for (let m = 1; m < st; m++) path.push([i - m, j]);
      i -= st;
      j--;
    } else {
      const m0 = st - 100;
      for (let m = 1; m < m0; m++) path.push([i, j - m]);
      i--;
      j -= m0;
    }
  }
  path.reverse();
  return path;
}

function fullBand(rows: number, cols: number): Band {
  return { lo: new Int32Array(rows).fill(0), hi: new Int32Array(rows).fill(cols - 1) };
}

function bandAroundPath(
  coarsePath: Array<[number, number]>,
  factor: number,
  rows: number,
  cols: number,
  radius: number,
): Band {
  const lo = new Int32Array(rows).fill(cols);
  const hi = new Int32Array(rows).fill(-1);
  for (const [ci, cj] of coarsePath) {
    const j0 = Math.max(0, cj * factor - radius);
    const j1 = Math.min(cols - 1, (cj + 1) * factor - 1 + radius);
    const i0 = Math.max(0, ci * factor - radius);
    const i1 = Math.min(rows - 1, (ci + 1) * factor - 1 + radius);
    for (let i = i0; i <= i1; i++) {
      if (j0 < lo[i]) lo[i] = j0;
      if (j1 > hi[i]) hi[i] = j1;
    }
  }
  // Fill any uncovered rows and make the band monotone and connected.
  for (let i = 0; i < rows; i++) {
    if (hi[i] < 0) {
      lo[i] = i > 0 ? lo[i - 1] : 0;
      hi[i] = i > 0 ? hi[i - 1] : cols - 1;
    }
  }
  for (let i = 1; i < rows; i++) if (hi[i] < hi[i - 1]) hi[i] = hi[i - 1];
  for (let i = rows - 2; i >= 0; i--) if (lo[i] > lo[i + 1]) lo[i] = lo[i + 1];
  for (let i = 1; i < rows; i++) if (lo[i] > hi[i - 1] + 1) lo[i] = hi[i - 1] + 1;
  return { lo, hi };
}

/** Time span (ms) of the audio above the silence threshold, for the tempo pre-scale. */
function activeSpanMs(f: FeatureSeq): number {
  let max = 0;
  for (let t = 0; t < f.frames; t++) max = Math.max(max, f.energy[t]);
  const thr = max * 0.1;
  let first = 0;
  let last = f.frames - 1;
  while (first < f.frames && f.energy[first] < thr) first++;
  while (last > first && f.energy[last] < thr) last--;
  return Math.max(f.frameMs, (last - first + 1) * f.frameMs);
}

/**
 * Align score note events to an audio feature sequence.
 */
export function alignScoreToAudio(
  notes: NoteEvent[],
  audio: FeatureSeq,
  opts: AlignOptions & FeatureOptions = {},
): Alignment {
  if (notes.length === 0) throw new Error('No score notes');
  const onsetWeight = opts.onsetWeight ?? 1;
  // Keep the coarse (full) DTW matrix to at most ~3000 x 3000 cells.
  const factor = Math.max(opts.coarseFactor ?? 8, Math.ceil(audio.frames / 3000));
  const radius = opts.bandRadius ?? 24;

  const scoreStart = notes.reduce((m, n) => Math.min(m, n.startMs), Infinity);
  const scoreEnd = notes.reduce((m, n) => Math.max(m, n.endMs), 0);
  const scale = activeSpanMs(audio) / Math.max(1, scoreEnd - scoreStart);
  const score = scoreFeatures(notes, audio.frameMs, scale, opts);

  const coarseScore = downsample(score, factor);
  const coarseAudio = downsample(audio, factor);
  const coarsePath = opts.coarseSlopeConstraint === false
    ? bandedSubsequenceDtw(coarseScore, coarseAudio, fullBand(coarseScore.frames, coarseAudio.frames), onsetWeight)
    : slopeConstrainedSubsequenceDtw(coarseScore, coarseAudio, onsetWeight, opts.coarseMaxSlope ?? 4);
  const band = bandAroundPath(coarsePath, factor, score.frames, audio.frames, radius);
  const path = bandedSubsequenceDtw(score, audio, band, onsetWeight);

  const rows = score.frames;
  const sumJ = new Float64Array(rows);
  const cnt = new Float64Array(rows);
  const sumC = new Float64Array(rows);
  for (const [i, j] of path) {
    sumJ[i] += j;
    cnt[i] += 1;
    sumC[i] += localCost(score, i, audio, j, onsetWeight);
  }
  const audioMsAtScoreFrame = new Float64Array(rows);
  const costAtScoreFrame = new Float32Array(rows);
  for (let i = 0; i < rows; i++) {
    audioMsAtScoreFrame[i] = cnt[i] ? (sumJ[i] / cnt[i]) * audio.frameMs : NaN;
    costAtScoreFrame[i] = cnt[i] ? sumC[i] / cnt[i] : NaN;
  }
  // Rows the path never visits (cannot happen with these steps, but be safe).
  for (let i = 1; i < rows; i++) {
    if (Number.isNaN(audioMsAtScoreFrame[i])) {
      audioMsAtScoreFrame[i] = audioMsAtScoreFrame[i - 1];
      costAtScoreFrame[i] = costAtScoreFrame[i - 1];
    }
  }

  const frameMs = audio.frameMs;
  const audioMsForScoreMs = (scoreMs: number) => {
    const x = (scoreMs * scale) / frameMs;
    if (x <= 0) return audioMsAtScoreFrame[0];
    if (x >= rows - 1) return audioMsAtScoreFrame[rows - 1];
    const i = Math.floor(x);
    const f = x - i;
    return audioMsAtScoreFrame[i] * (1 - f) + audioMsAtScoreFrame[i + 1] * f;
  };
  const meanCost = (fromScoreMs: number, toScoreMs: number) => {
    const a = Math.max(0, Math.floor((fromScoreMs * scale) / frameMs));
    const b = Math.min(rows - 1, Math.max(a, Math.ceil((toScoreMs * scale) / frameMs)));
    let s = 0;
    for (let i = a; i <= b; i++) s += costAtScoreFrame[i];
    return s / (b - a + 1);
  };

  const tempoRatio = (fromScoreMs: number, toScoreMs: number) => {
    const span = (toScoreMs - fromScoreMs) * scale;
    if (span <= 0) return 1;
    return (audioMsForScoreMs(toScoreMs) - audioMsForScoreMs(fromScoreMs)) / span;
  };

  return {
    frameMs,
    scoreScale: scale,
    tempoRatio,
    audioMsAtScoreFrame,
    costAtScoreFrame,
    audioMsForScoreMs,
    meanCost,
  };
}

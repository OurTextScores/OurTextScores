/**
 * Puts captured audio in video time. Audio arrives in chunks stamped with
 * their position in the capture stream; while the video plays, each chunk's
 * video time is also known (roughly). A run is a stretch where the two clocks
 * keep the same offset: a pause, a seek or a stall starts a new run. Each run
 * is placed at its median offset, so the jitter of individual readings averages out.
 */

export type AssembledAudio = { samples: Float32Array; sampleRate: number; startT: number; capturedSec: number };

type Run = { offsets: number[]; chunks: Array<{ streamSec: number; samples: Float32Array }> };

/** Offsets further than this from the run's median start a new run (a seek or a stall). */
const RUN_BREAK_SEC = 0.3;
/** Audio is kept at about this rate (plenty for chroma up to ~4 kHz, and a quarter the memory of 48 kHz stereo). */
const TARGET_RATE = 22050;
const MAX_CAPTURE_SEC = 3 * 3600;

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
};

export class CaptureAssembler {
  readonly sampleRate: number;
  private readonly factor: number;
  private readonly runs: Run[] = [];
  private current: Run | null = null;
  private capturedSamples = 0;

  constructor(private readonly inputRate: number) {
    this.factor = Math.max(1, Math.round(inputRate / TARGET_RATE));
    this.sampleRate = inputRate / this.factor;
  }

  get capturedSec() {
    return this.capturedSamples / this.sampleRate;
  }

  /**
   * @param streamFrame the chunk's first frame in the capture stream (input rate)
   * @param samples mono samples at the input rate
   * @param videoEndT the video time at the chunk's end, or null when the video is not playing
   */
  add(streamFrame: number, samples: Float32Array, videoEndT: number | null) {
    if (videoEndT === null || samples.length === 0) {
      this.current = null;
      return;
    }
    if (this.capturedSec > MAX_CAPTURE_SEC) return;
    const streamSec = streamFrame / this.inputRate;
    const offset = videoEndT - (streamFrame + samples.length) / this.inputRate;
    if (this.current && Math.abs(offset - median(this.current.offsets)) > RUN_BREAK_SEC) this.current = null;
    if (!this.current) {
      this.current = { offsets: [], chunks: [] };
      this.runs.push(this.current);
    }
    this.current.offsets.push(offset);
    const reduced = this.decimate(samples);
    this.current.chunks.push({ streamSec, samples: reduced });
    this.capturedSamples += reduced.length;
  }

  /** Box-filter decimation to about TARGET_RATE. */
  private decimate(samples: Float32Array): Float32Array {
    if (this.factor === 1) return samples.slice();
    const out = new Float32Array(Math.floor(samples.length / this.factor));
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (let j = 0; j < this.factor; j++) sum += samples[i * this.factor + j];
      out[i] = sum / this.factor;
    }
    return out;
  }

  /** All runs laid out on one video-time axis; later runs win where they overlap; gaps are silent. */
  build(): AssembledAudio | null {
    const placed = this.runs
      .filter((run) => run.chunks.length > 0)
      .map((run) => ({ offset: median(run.offsets), chunks: run.chunks }));
    if (!placed.length) return null;
    let startT = Infinity;
    let endT = -Infinity;
    for (const run of placed) {
      for (const chunk of run.chunks) {
        const t = chunk.streamSec + run.offset;
        startT = Math.min(startT, t);
        endT = Math.max(endT, t + chunk.samples.length / this.sampleRate);
      }
    }
    startT = Math.max(0, startT);
    const samples = new Float32Array(Math.ceil((endT - startT) * this.sampleRate));
    for (const run of placed) {
      for (const chunk of run.chunks) {
        const at = Math.round((chunk.streamSec + run.offset - startT) * this.sampleRate);
        const from = Math.max(0, -at);
        const to = Math.min(chunk.samples.length, samples.length - at);
        if (to > from) samples.set(chunk.samples.subarray(from, to), at + from);
      }
    }
    return { samples, sampleRate: this.sampleRate, startT, capturedSec: this.capturedSec };
  }
}

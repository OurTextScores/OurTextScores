/// <reference lib="webworker" />
import { alignScoreToAudio, audioFeatures, type NoteEvent } from "./aligner";
import { anchorsFromAlignment } from "./anchors-from-alignment";

export type AlignRequest = {
  samples: Float32Array;
  sampleRate: number;
  startT: number;
  notes: NoteEvent[];
  occurrences: Array<{ startMs: number; endMs: number }>;
};

export type AlignResponse =
  | { ok: true; anchors: ReturnType<typeof anchorsFromAlignment>["anchors"]; trustedBars: number }
  | { ok: false; error: string };

self.onmessage = (event: MessageEvent<AlignRequest>) => {
  const { samples, sampleRate, startT, notes, occurrences } = event.data;
  try {
    const features = audioFeatures(samples, sampleRate);
    const alignment = alignScoreToAudio(notes, features);
    const result = anchorsFromAlignment(alignment, occurrences, startT);
    (self as unknown as Worker).postMessage({ ok: true, ...result } satisfies AlignResponse);
  } catch (error) {
    (self as unknown as Worker).postMessage({
      ok: false,
      error: error instanceof Error ? error.message : "Alignment failed",
    } satisfies AlignResponse);
  }
};

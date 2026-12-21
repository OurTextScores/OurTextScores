import type { Alignment } from "./aligner";
import type { SyncAnchor } from "./time-map";

/** Bars scoring above this (mean path cost + |ln local tempo|) are not trusted: see docs/PERFORMANCE_SYNC_ACCURACY.md. */
export const BAR_CONFIDENCE_THRESHOLD = 0.9;
export const ALIGNER_VERSION = "chroma-dlnco-msdtw-1";

type Occurrence = { startMs: number; endMs: number };

/** 0..1, 0.5 at the publishing threshold. */
export function barConfidence(score: number): number {
  return Math.min(1, Math.max(0, 1 - score / (2 * BAR_CONFIDENCE_THRESHOLD)));
}

/**
 * Anchors from an alignment of the whole score to audio that starts at video
 * time `audioStartT`. The start of an occurrence is anchored when that bar is
 * trusted (the rule the accuracy test measured: about 1.3% of such anchors
 * are more than 300 ms out); the score's first anchor also needs the second
 * bar trusted, because subsequence DTW's free start can begin late. The end
 * of the last occurrence is anchored just before its end (f < 1) when that
 * bar is trusted. Untrusted stretches are left out, so the time map does not
 * guess there.
 */
export function anchorsFromAlignment(
  alignment: Pick<Alignment, "audioMsForScoreMs" | "meanCost" | "tempoRatio">,
  occurrences: Occurrence[],
  audioStartT: number,
): { anchors: SyncAnchor[]; trustedBars: number } {
  const scores = occurrences.map((o) => {
    const tempo = alignment.tempoRatio(o.startMs, o.endMs);
    const ln = tempo > 0 && Number.isFinite(tempo) ? Math.abs(Math.log(tempo)) : Infinity;
    return alignment.meanCost(o.startMs, o.endMs) + ln;
  });
  const trusted = scores.map((s) => s <= BAR_CONFIDENCE_THRESHOLD);
  const videoT = (scoreMs: number) => audioStartT + alignment.audioMsForScoreMs(scoreMs) / 1000;

  const anchors: SyncAnchor[] = [];
  const push = (m: number, f: number, scoreMs: number, score: number) => {
    const t = Math.round(videoT(scoreMs) * 1000) / 1000;
    const last = anchors[anchors.length - 1];
    if (last && !(t > last.t)) return;
    anchors.push({ m, f, t, c: Math.round(barConfidence(score) * 100) / 100 });
  };
  occurrences.forEach((o, k) => {
    if (!trusted[k]) return;
    if (k === 0 && occurrences.length > 1 && !trusted[1]) return;
    push(k, 0, o.startMs, scores[k]);
  });
  const lastIndex = occurrences.length - 1;
  if (lastIndex >= 0 && trusted[lastIndex]) {
    const o = occurrences[lastIndex];
    push(lastIndex, 0.99, o.startMs + 0.99 * (o.endMs - o.startMs), scores[lastIndex]);
  }
  return { anchors, trustedBars: trusted.filter(Boolean).length };
}

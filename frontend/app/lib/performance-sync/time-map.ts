/**
 * Maps between score positions and video time for one performance sync.
 *
 * Anchors are (m, f, t): m is an occurrence index in the score's playback
 * order (repeats unrolled, as the player's timeline numbers them), f the
 * fraction through it, t seconds in the video. Score milliseconds come from
 * the player's timeline at written tempo; interpolating in them weights bars
 * by their written length, so metre and tempo changes come out right.
 *
 * Keep MAX_BRIDGE_OCCURRENCES in step with backend/src/performances/sync-rules.ts.
 */

export type SyncAnchor = { m: number; f: number; t: number; c?: number };
export type SyncSkip = { fromM: number; toM: number };
export type TimelineOccurrence = {
  occurrenceIndex: number;
  measureIndex: number;
  startMs: number;
  endMs: number;
};

export const MAX_BRIDGE_OCCURRENCES = 4;

type Segment = {
  kind: "play" | "skip";
  fromMs: number;
  toMs: number;
  fromT: number;
  toT: number;
};

export type TimeMap = {
  occurrences: TimelineOccurrence[];
  segments: Segment[];
};

export type ScorePosition = { scoreMs: number; occurrenceIndex: number };

export function scoreMsAt(occurrences: TimelineOccurrence[], m: number, f: number): number | null {
  const occurrence = occurrences[m];
  if (!occurrence) return null;
  return occurrence.startMs + f * (occurrence.endMs - occurrence.startMs);
}

/**
 * Builds the map, or null when the sync does not fit this score (made against
 * a version with a different number of occurrences).
 */
export function buildTimeMap(
  anchors: SyncAnchor[],
  skips: SyncSkip[],
  occurrences: TimelineOccurrence[],
  occurrenceCount?: number,
): TimeMap | null {
  if (occurrenceCount !== undefined && occurrenceCount !== occurrences.length) return null;
  const skipAt = new Map(skips.map((s) => [s.fromM, s.toM]));
  const segments: Segment[] = [];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    const fromMs = scoreMsAt(occurrences, a.m, a.f);
    const toMs = scoreMsAt(occurrences, b.m, b.f);
    if (fromMs === null || toMs === null || !(b.t > a.t) || !(toMs > fromMs)) continue;
    const skip = a.f === 0 && b.f === 0 && skipAt.get(a.m) === b.m;
    if (!skip && b.m + b.f - (a.m + a.f) > MAX_BRIDGE_OCCURRENCES) continue;
    segments.push({ kind: skip ? "skip" : "play", fromMs, toMs, fromT: a.t, toT: b.t });
  }
  return { occurrences, segments };
}

function occurrenceAt(occurrences: TimelineOccurrence[], scoreMs: number): number {
  let lo = 0;
  let hi = occurrences.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (occurrences[mid].startMs <= scoreMs) lo = mid;
    else hi = mid - 1;
  }
  return occurrences[lo]?.occurrenceIndex ?? 0;
}

/** Video seconds for a score position, or null where the performance does not play it or the sync has no data. */
export function videoTimeForScoreMs(map: TimeMap, scoreMs: number): number | null {
  // Half-open, so a position on a boundary belongs to what follows it (a skipped pass maps nowhere);
  // only the end of the last segment is closed.
  const last = map.segments[map.segments.length - 1];
  for (const s of map.segments) {
    if (s.kind !== "play" || scoreMs < s.fromMs || scoreMs > s.toMs) continue;
    if (scoreMs === s.toMs && s !== last) continue;
    return s.fromT + ((scoreMs - s.fromMs) / (s.toMs - s.fromMs)) * (s.toT - s.fromT);
  }
  return null;
}

/** Score position for a video time, or null outside the synced part. While a skip happens, the score waits at its start. */
export function scorePositionForVideoTime(map: TimeMap, t: number): ScorePosition | null {
  let lo = 0;
  let hi = map.segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = map.segments[mid];
    if (t < s.fromT) hi = mid - 1;
    else if (t >= s.toT && !(mid === map.segments.length - 1 && t === s.toT)) lo = mid + 1;
    else {
      const scoreMs =
        s.kind === "skip" ? s.fromMs : s.fromMs + ((t - s.fromT) / (s.toT - s.fromT)) * (s.toMs - s.fromMs);
      return { scoreMs, occurrenceIndex: occurrenceAt(map.occurrences, scoreMs) };
    }
  }
  return null;
}

/**
 * Where a click in the score should take the video. A measure inside a repeat
 * appears more than once in playback order: take the pass whose video time is
 * nearest to where the video is now, so a click stays in the pass being watched.
 */
export function videoTimeForMeasure(
  map: TimeMap,
  measureIndex: number,
  fraction: number,
  currentT: number,
): number | null {
  let best: number | null = null;
  for (const occurrence of map.occurrences) {
    if (occurrence.measureIndex !== measureIndex) continue;
    const t = videoTimeForScoreMs(map, occurrence.startMs + fraction * (occurrence.endMs - occurrence.startMs));
    if (t !== null && (best === null || Math.abs(t - currentT) < Math.abs(best - currentT))) best = t;
  }
  return best;
}

/** The video span the sync covers, for the UI. */
export function syncedSpan(map: TimeMap): { fromT: number; toT: number } | null {
  if (!map.segments.length) return null;
  return { fromT: map.segments[0].fromT, toT: map.segments[map.segments.length - 1].toT };
}

/**
 * The rules a performance sync must satisfy, and its coverage. Pure functions,
 * shared in spirit with the frontend's time map (frontend/app/lib/performance-sync/time-map.ts):
 * keep MAX_BRIDGE_OCCURRENCES in step with it.
 *
 * Anchor positions are (m, f): m is the occurrence index in the score's
 * playback order (repeats unrolled, as the player's timeline numbers them),
 * f the fraction through that occurrence.
 */

export type SyncAnchor = { m: number; f: number; t: number; c?: number };
export type SyncSkip = { fromM: number; toM: number };

export const MAX_ANCHORS = 5000;
export const MAX_OCCURRENCES = 20000;
export const MAX_VIDEO_SECONDS = 6 * 3600;
/** Consecutive anchors further apart than this (without a skip) leave the bars between unsynced. */
export const MAX_BRIDGE_OCCURRENCES = 4;
/** An automatic sync is published without review when it covers at least this share of the score. */
export const AUTO_PUBLISH_MIN_COVERAGE = 0.9;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates and normalizes anchors and skips; returns the problems found (empty when valid). */
export function validateSync(
  anchorsIn: unknown,
  skipsIn: unknown,
  occurrenceCount: unknown
): { anchors: SyncAnchor[]; skips: SyncSkip[]; errors: string[] } {
  const errors: string[] = [];
  const anchors: SyncAnchor[] = [];
  const skips: SyncSkip[] = [];
  if (!isInt(occurrenceCount) || occurrenceCount < 1 || occurrenceCount > MAX_OCCURRENCES) {
    errors.push(`occurrenceCount must be an integer from 1 to ${MAX_OCCURRENCES}`);
  }
  const count = isInt(occurrenceCount) ? occurrenceCount : MAX_OCCURRENCES;
  if (!Array.isArray(anchorsIn) || anchorsIn.length < 2 || anchorsIn.length > MAX_ANCHORS) {
    errors.push(`anchors must be an array of 2 to ${MAX_ANCHORS} entries`);
    return { anchors, skips, errors };
  }
  if (skipsIn !== undefined && !Array.isArray(skipsIn)) errors.push('skips must be an array');

  anchorsIn.forEach((raw, i) => {
    const a = raw as Record<string, unknown>;
    if (!a || typeof a !== 'object') {
      errors.push(`anchor ${i} is not an object`);
      return;
    }
    const { m, f, t, c } = a;
    if (!isInt(m) || m < 0 || m >= count)
      errors.push(`anchor ${i}: m must be an occurrence index below ${count}`);
    if (!isNum(f) || f < 0 || f >= 1) errors.push(`anchor ${i}: f must be in [0, 1)`);
    if (!isNum(t) || t < 0 || t > MAX_VIDEO_SECONDS)
      errors.push(`anchor ${i}: t must be seconds in the video`);
    if (c !== undefined && (!isNum(c) || c < 0 || c > 1))
      errors.push(`anchor ${i}: c must be in [0, 1]`);
    anchors.push({
      m: m as number,
      f: f as number,
      t: Math.round((t as number) * 1000) / 1000,
      ...(c !== undefined ? { c: c as number } : {})
    });
  });
  if (errors.length) return { anchors, skips, errors };

  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (!(b.t > a.t)) errors.push(`anchor ${i}: t must increase`);
    if (!(b.m + b.f > a.m + a.f)) errors.push(`anchor ${i}: score position must move forward`);
  }

  for (const [i, raw] of (Array.isArray(skipsIn) ? skipsIn : []).entries()) {
    const s = raw as Record<string, unknown>;
    if (
      !s ||
      !isInt(s.fromM) ||
      !isInt(s.toM) ||
      s.fromM < 0 ||
      s.toM <= s.fromM ||
      s.toM >= count
    ) {
      errors.push(`skip ${i}: needs integers 0 <= fromM < toM < occurrenceCount`);
      continue;
    }
    // A skip is the jump between two consecutive anchors on downbeats: the performer
    // reaches the start of fromM and goes on from the start of toM.
    const at = anchors.findIndex((a) => a.m === s.fromM && a.f === 0);
    if (at < 0 || anchors[at + 1]?.m !== s.toM || anchors[at + 1]?.f !== 0) {
      errors.push(
        `skip ${i}: anchors at the start of ${s.fromM} and of ${s.toM} must be consecutive`
      );
      continue;
    }
    skips.push({ fromM: s.fromM, toM: s.toM });
  }
  skips.sort((x, y) => x.fromM - y.fromM);
  return { anchors, skips, errors };
}

/**
 * Share of the score's occurrences the sync accounts for: played and bridged
 * by neighbouring anchors, or declared not played by a skip.
 */
export function syncCoverage(
  anchors: SyncAnchor[],
  skips: SyncSkip[],
  occurrenceCount: number
): number {
  if (occurrenceCount < 1 || anchors.length < 2) return 0;
  // Played share of each occurrence, summed over the anchor pairs that span it.
  const covered = new Float64Array(occurrenceCount);
  const skipAt = new Map(skips.map((s) => [s.fromM, s.toM]));
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (a.f === 0 && b.f === 0 && skipAt.get(a.m) === b.m) {
      for (let k = a.m; k < b.m; k++) covered[k] = 1;
      continue;
    }
    if (b.m + b.f - (a.m + a.f) > MAX_BRIDGE_OCCURRENCES) continue;
    for (let k = a.m; k <= Math.min(b.m, occurrenceCount - 1); k++) {
      const from = Math.max(a.m + a.f, k);
      const to = Math.min(b.m + b.f, k + 1);
      if (to > from) covered[k] += to - from;
    }
  }
  let n = 0;
  for (const v of covered) if (v >= 0.5 - 1e-9) n++;
  return Math.round((n / occurrenceCount) * 1000) / 1000;
}

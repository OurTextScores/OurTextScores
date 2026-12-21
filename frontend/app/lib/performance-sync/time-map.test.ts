import {
  buildTimeMap,
  scorePositionForVideoTime,
  syncedSpan,
  videoTimeForMeasure,
  videoTimeForScoreMs,
  type TimelineOccurrence,
} from "./time-map";

// Measures 0, 1 (repeated), 2: playback order 0, 1, 1, 2. Measure 2 is a 2/4 bar at the same tempo.
const occurrences: TimelineOccurrence[] = [
  { occurrenceIndex: 0, measureIndex: 0, startMs: 0, endMs: 2000 },
  { occurrenceIndex: 1, measureIndex: 1, startMs: 2000, endMs: 4000 },
  { occurrenceIndex: 2, measureIndex: 1, startMs: 4000, endMs: 6000 },
  { occurrenceIndex: 3, measureIndex: 2, startMs: 6000, endMs: 7000 },
];

describe("time map", () => {
  const anchors = [
    { m: 0, f: 0, t: 10 },
    { m: 1, f: 0, t: 13 },
    { m: 2, f: 0, t: 15 },
    { m: 3, f: 0, t: 18 },
    { m: 3, f: 0.999, t: 20 },
  ];
  const map = buildTimeMap(anchors, [], occurrences, 4)!;

  it("interpolates in score milliseconds both ways", () => {
    expect(videoTimeForScoreMs(map, 1000)).toBeCloseTo(11.5);
    expect(videoTimeForScoreMs(map, 3000)).toBeCloseTo(14);
    expect(scorePositionForVideoTime(map, 11.5)).toEqual({ scoreMs: 1000, occurrenceIndex: 0 });
    expect(scorePositionForVideoTime(map, 16.5)?.occurrenceIndex).toBe(2);
    expect(scorePositionForVideoTime(map, 20)?.occurrenceIndex).toBe(3);
  });

  it("has no mapping outside the synced span", () => {
    expect(scorePositionForVideoTime(map, 9.9)).toBeNull();
    expect(scorePositionForVideoTime(map, 20.1)).toBeNull();
    expect(syncedSpan(map)).toEqual({ fromT: 10, toT: 20 });
  });

  it("takes the repeat pass nearest the current video time", () => {
    expect(videoTimeForMeasure(map, 1, 0.5, 12)).toBeCloseTo(14);
    expect(videoTimeForMeasure(map, 1, 0.5, 17)).toBeCloseTo(16.5);
    expect(videoTimeForMeasure(map, 7, 0, 12)).toBeNull();
  });

  it("leaves skipped bars unplayed and waits at the jump", () => {
    // The performer skips the repeat: plays 0, 1, then jumps from the start of occurrence 2 to 3.
    const skipped = buildTimeMap(
      [
        { m: 0, f: 0, t: 0 },
        { m: 1, f: 0, t: 2 },
        { m: 2, f: 0, t: 4 },
        { m: 3, f: 0, t: 4.2 },
        { m: 3, f: 0.999, t: 5.2 },
      ],
      [{ fromM: 2, toM: 3 }],
      occurrences,
    )!;
    expect(videoTimeForScoreMs(skipped, 5000)).toBeNull();
    expect(videoTimeForMeasure(skipped, 1, 0, 100)).toBeCloseTo(2);
    expect(scorePositionForVideoTime(skipped, 4.1)).toEqual({ scoreMs: 4000, occurrenceIndex: 2 });
    expect(scorePositionForVideoTime(skipped, 4.7)?.occurrenceIndex).toBe(3);
  });

  it("does not bridge long gaps, and refuses a sync made for another score", () => {
    const gap = buildTimeMap([{ m: 0, f: 0, t: 0 }, { m: 3, f: 0.5, t: 30 }], [], [
      ...occurrences,
      { occurrenceIndex: 4, measureIndex: 3, startMs: 7000, endMs: 9000 },
    ])!;
    expect(gap.segments).toHaveLength(1);
    const far = buildTimeMap([{ m: 0, f: 0, t: 0 }, { m: 4, f: 0.5, t: 30 }], [], [
      ...occurrences,
      { occurrenceIndex: 4, measureIndex: 3, startMs: 7000, endMs: 9000 },
    ])!;
    expect(far.segments).toHaveLength(0);
    expect(buildTimeMap(anchors, [], occurrences, 5)).toBeNull();
  });
});

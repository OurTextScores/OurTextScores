import { MAX_ANCHORS, syncCoverage, validateSync, type SyncAnchor } from './sync-rules';

const downbeats = (count: number, secondsPerBar = 2): SyncAnchor[] =>
  Array.from({ length: count }, (_, m) => ({ m, f: 0, t: 10 + m * secondsPerBar }));

describe('validateSync', () => {
  it('accepts ordered anchors and rounds times to milliseconds', () => {
    const result = validateSync(
      [
        { m: 0, f: 0, t: 1.23456 },
        { m: 0, f: 0.5, t: 2, c: 0.8 },
        { m: 1, f: 0, t: 3 }
      ],
      [],
      2
    );
    expect(result.errors).toEqual([]);
    expect(result.anchors[0].t).toBe(1.235);
    expect(result.anchors[1]).toEqual({ m: 0, f: 0.5, t: 2, c: 0.8 });
  });

  it('rejects bad values', () => {
    const bad = (anchors: unknown, count: unknown = 10) => validateSync(anchors, [], count).errors;
    expect(bad([{ m: 0, f: 0, t: 0 }])).not.toEqual([]);
    expect(bad('x')).not.toEqual([]);
    expect(bad(downbeats(2), 0)).not.toEqual([]);
    expect(
      bad([
        { m: 0, f: 0, t: 0 },
        { m: 10, f: 0, t: 1 }
      ])
    ).not.toEqual([]);
    expect(
      bad([
        { m: 0, f: 1, t: 0 },
        { m: 1, f: 0, t: 1 }
      ])
    ).not.toEqual([]);
    expect(
      bad([
        { m: 0.5, f: 0, t: 0 },
        { m: 1, f: 0, t: 1 }
      ])
    ).not.toEqual([]);
    expect(
      bad([
        { m: 0, f: 0, t: -1 },
        { m: 1, f: 0, t: 1 }
      ])
    ).not.toEqual([]);
    expect(
      bad([
        { m: 0, f: 0, t: 0, c: 2 },
        { m: 1, f: 0, t: 1 }
      ])
    ).not.toEqual([]);
    expect(
      bad(
        Array.from({ length: MAX_ANCHORS + 1 }, (_, i) => ({
          m: 0,
          f: i / (MAX_ANCHORS + 2),
          t: i
        })),
        1
      )
    ).not.toEqual([]);
  });

  it('requires time and score position to move forward', () => {
    expect(
      validateSync(
        [
          { m: 1, f: 0, t: 1 },
          { m: 2, f: 0, t: 1 }
        ],
        [],
        5
      ).errors[0]
    ).toMatch(/t must increase/);
    expect(
      validateSync(
        [
          { m: 2, f: 0, t: 1 },
          { m: 1, f: 0, t: 2 }
        ],
        [],
        5
      ).errors[0]
    ).toMatch(/forward/);
  });

  it('accepts a skip only between consecutive downbeat anchors', () => {
    const anchors = [
      { m: 0, f: 0, t: 0 },
      { m: 2, f: 0, t: 4 },
      { m: 5, f: 0, t: 5 },
      { m: 6, f: 0, t: 7 }
    ];
    expect(validateSync(anchors, [{ fromM: 2, toM: 5 }], 7).errors).toEqual([]);
    expect(validateSync(anchors, [{ fromM: 0, toM: 5 }], 7).errors[0]).toMatch(/consecutive/);
    expect(validateSync(anchors, [{ fromM: 5, toM: 2 }], 7).errors).not.toEqual([]);
    expect(validateSync(anchors, 'skip', 7).errors).not.toEqual([]);
  });
});

describe('syncCoverage', () => {
  it('counts a downbeat on every occurrence as full coverage, except the unanchored end', () => {
    expect(syncCoverage(downbeats(10), [], 10)).toBe(0.9);
    expect(syncCoverage([...downbeats(10), { m: 9, f: 0.9, t: 40 }], [], 10)).toBe(1);
  });

  it('bridges short gaps but not long ones', () => {
    const gap = [
      { m: 0, f: 0, t: 0 },
      { m: 4, f: 0, t: 8 },
      { m: 10, f: 0, t: 20 },
      { m: 10, f: 0.9, t: 22 }
    ];
    // 0..3 bridged (4 occurrences), 4..9 not (6 apart), 10 covered.
    expect(syncCoverage(gap, [], 11)).toBe(0.455);
  });

  it('counts skipped occurrences as accounted for', () => {
    const anchors = [
      { m: 0, f: 0, t: 0 },
      { m: 1, f: 0, t: 2 },
      { m: 8, f: 0, t: 4 },
      { m: 9, f: 0, t: 6 },
      { m: 9, f: 0.9, t: 7.8 }
    ];
    expect(syncCoverage(anchors, [{ fromM: 1, toM: 8 }], 10)).toBe(1);
    expect(syncCoverage(anchors, [], 10)).toBe(0.3);
  });

  it('adds partial spans within an occurrence', () => {
    const anchors = [
      { m: 0, f: 0.2, t: 0 },
      { m: 0, f: 0.45, t: 1 },
      { m: 0, f: 0.75, t: 2 }
    ];
    expect(syncCoverage(anchors, [], 1)).toBe(1);
    expect(syncCoverage(anchors.slice(0, 2), [], 1)).toBe(0);
  });
});

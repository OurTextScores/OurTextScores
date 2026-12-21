import { anchorsFromAlignment, barConfidence } from "./anchors-from-alignment";

const occurrences = [0, 1, 2, 3, 4].map((k) => ({ startMs: k * 2000, endMs: (k + 1) * 2000 }));

const alignment = (costs: number[], tempo = 1) => ({
  // The performance plays at 1.5x the written length, after a 3 s lead-in.
  audioMsForScoreMs: (ms: number) => 3000 + ms * 1.5,
  meanCost: (from: number) => costs[Math.round(from / 2000)],
  tempoRatio: () => tempo,
});

describe("anchorsFromAlignment", () => {
  it("anchors every boundary of a confident alignment, in video time", () => {
    const { anchors, trustedBars } = anchorsFromAlignment(alignment([0.2, 0.2, 0.2, 0.2, 0.2]), occurrences, 100);
    expect(trustedBars).toBe(5);
    expect(anchors.map((a) => [a.m, a.f, a.t])).toEqual([
      [0, 0, 103],
      [1, 0, 106],
      [2, 0, 109],
      [3, 0, 112],
      [4, 0, 115],
      [4, 0.99, 117.97],
    ]);
    expect(anchors[0].c).toBeCloseTo(0.89);
  });

  it("anchors only the starts of trusted bars", () => {
    const { anchors } = anchorsFromAlignment(alignment([0.2, 0.2, 1.5, 1.5, 0.2]), occurrences, 0);
    expect(anchors.map((a) => [a.m, a.f])).toEqual([[0, 0], [1, 0], [4, 0], [4, 0.99]]);
  });

  it("needs the second bar too before anchoring the start, and the last bar for its end", () => {
    const { anchors } = anchorsFromAlignment(alignment([0.2, 1.5, 0.2, 0.2, 1.5]), occurrences, 0);
    expect(anchors.map((a) => [a.m, a.f])).toEqual([[2, 0], [3, 0]]);
  });

  it("distrusts bars whose local tempo collapsed", () => {
    const { trustedBars } = anchorsFromAlignment(alignment([0.2, 0.2, 0.2, 0.2, 0.2], 0.3), occurrences, 0);
    expect(trustedBars).toBe(0);
  });

  it("maps scores to 0..1 confidence, 0.5 at the threshold", () => {
    expect(barConfidence(0)).toBe(1);
    expect(barConfidence(0.9)).toBeCloseTo(0.5);
    expect(barConfidence(5)).toBe(0);
  });
});

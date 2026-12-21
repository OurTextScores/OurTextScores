"""Summarise eval.ts result files and derive publishing thresholds.

  python summarize.py results1.json [results2.json ...]

Per file: beat-level accuracy, and for bar-level confidence
  score = mean path cost over the bar + |ln(local tempo ratio)|
the share of bars that can be published (score below a threshold) while at
most 1 %, 2 % or 5 % of published bars are off by more than 300 ms.
Lower score = more confident.
"""
import json
import math
import sys

BAD_MS = 300


def confidence_score(bar, tempo_weight=1.0):
    return bar["cost"] + tempo_weight * abs(math.log(max(1e-3, bar["tempo"])))


def publishable(bars, max_bad_share):
    rows = sorted((confidence_score(b), b["absErr"]) for b in bars)
    best, threshold, bad = 0, None, 0
    for n, (score, err) in enumerate(rows, 1):
        bad += err > BAD_MS
        if bad / n <= max_bad_share:
            best, threshold = n, score
    return best / len(rows), threshold


def bad_share_at(bars, threshold):
    kept = [b for b in bars if confidence_score(b) <= threshold]
    if not kept:
        return 0.0, 0.0
    return len(kept) / len(bars), sum(b["absErr"] > BAD_MS for b in kept) / len(kept)


def main(paths, fixed_threshold=None):
    for path in paths:
        with open(path) as f:
            d = json.load(f)
        s = d["summary"]
        b = s["beats"]
        print(f"{path}: condition={s['condition']} pieces={s['pieces']} minutes={s['audioMinutes']} beats={b['n']}")
        print(
            f"  median {b['medianAbsMs']} ms, p95 {b['p95AbsMs']} ms, <=100 ms {b['within100']:.1%}, "
            f"<=300 ms {b['within300']:.1%}, median signed {b.get('medianSignedMs')} ms"
        )
        for share in (0.01, 0.02, 0.05):
            frac, thr = publishable(d["bars"], share)
            print(f"  publish {frac:.0%} of bars with <= {share:.0%} bad (threshold {thr:.3f})" if thr is not None else f"  none at {share:.0%}")
        if fixed_threshold is not None:
            frac, bad = bad_share_at(d["bars"], fixed_threshold)
            print(f"  at fixed threshold {fixed_threshold}: publish {frac:.0%} of bars, {bad:.1%} of them bad")


if __name__ == "__main__":
    args = sys.argv[1:]
    thr = None
    if "--threshold" in args:
        i = args.index("--threshold")
        thr = float(args[i + 1])
        del args[i : i + 2]
    main(args, thr)

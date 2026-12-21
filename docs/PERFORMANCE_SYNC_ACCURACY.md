# Performance Sync: Aligner Accuracy (Phase 0a)

Written 2026-12-21. Goes with `docs/PERFORMANCE_COMPARISON_DESIGN.md`.

## Question

Can the browser-side aligner (`frontend/app/lib/performance-sync/aligner.ts`)
find where each bar of a score falls in a recording accurately enough to
publish syncs without a human? And how much worse is it through a microphone,
or when the user plays the video faster?

## Answer

For solo piano, yes. Most bars can be published automatically, and the rest
are reliably flagged for a second playthrough or correction.

On 40 held-out pieces (225 minutes, 20,906 annotated beats) that played no
part in tuning:

| Condition | Median error | 95th percentile | Beats within 300 ms | Bars published at threshold 0.9 | Of those, off by > 300 ms |
| --- | --- | --- | --- | --- | --- |
| Clean recording | 21 ms | 300 ms | 95.0% | 88% | 1.4% |
| Simulated microphone | 21 ms | 432 ms | 93.9% | 85% | 1.4% |
| Played at 1.5× | 20 ms | 305 ms | 95.0% | 88% | 1.2% |

The median signed error is between −12 and −3 ms, so there is no systematic
early or late bias. Runtime is about 0.7 s of single-threaded CPU per minute
of audio in Node, which is negligible next to listening time.

Against the targets set in the design (median under 100 ms, 95th percentile
under 300 ms), the median target is met with a wide margin. The 95th
percentile is at the target for clean audio and above it for the microphone.
The confidence score is what makes this usable: it separates the bad bars
from the good ones well enough to publish most of a performance
automatically.

## Method

- **Data:** [ASAP](https://github.com/fosfrancesco/asap-dataset), which pairs
  piano scores (MusicXML and quantised MIDI, with repeats unfolded to match
  each performance) with beat and downbeat annotations on performances from
  MAESTRO v2. MAESTRO's audio and MIDI were recorded together on Disklavier
  pianos, aligned to about 3 ms, so the annotations are accurate ground truth
  for the audio.
- **Choosing the pieces:** one performance per score, spread over composers.
  Only performances whose score and performance annotations correspond one to
  one, and that last at most 15 minutes.
  - **Tuning set:** 40 pieces, 10 composers, 230 minutes.
  - **Held-out set:** 40 different pieces (no shared composer and title),
    6 composers, 225 minutes. Excluding the tuning pieces leaves a pool
    weighted towards Liszt, Chopin and Beethoven.
- **Audio:** each MAESTRO recording is read from the 110 GB zip with HTTP
  range requests, cut to the ASAP performance, and saved as 22.05 kHz mono.
  Some ASAP performances are padded with 0.5 s of lead-in relative to
  MAESTRO. The preparation script measures this per recording by matching
  note onsets between the ASAP and MAESTRO MIDI files. Without that
  correction, four pieces showed a false 500 ms error.
- **Score side:** note events from ASAP's MIDI score, standing in for the
  note events the score player will provide (`get-note-events` in the design).
- **Error:** for every annotated beat, the aligner's predicted audio time
  minus the annotated time. Beats ASAP marks as not determinable from the
  score (`bR`) are excluded.
- **Conditions:**
  - *Simulated microphone:* band-limited to 180 Hz–7 kHz, a synthetic room
    response (RT60 0.6 s), and pink noise at 20 dB SNR. This is a
    simulation, not a recording through a real speaker and microphone.
  - *1.5×:* ffmpeg `atempo` (pitch preserved), with annotation times divided
    by 1.5.

Reproduce with the scripts in `scripts/perf-sync-eval/`:

```
python prepare_asap.py ASAP_DIR OUT --count 40 [--seed 2 --exclude-dir TUNING_OUT]
python make_conditions.py OUT
node eval.ts OUT --condition clean|mic|speed150 --out results.json
python summarize.py results.json --threshold 0.9
```

## The aligner

- **Features**, every 20 ms with a 186 ms window: 12-bin chroma, plus
  half-wave-rectified energy increases per pitch folded into chroma and
  decayed over 10 frames, which marks note onsets. For the score, the same
  features are computed from note events with harmonics and a 200 ms release
  tail.
- **Cost** between a score frame and an audio frame: one minus the cosine
  similarity of the chroma, plus the same for the onset features.
- **Alignment:**
  - A coarse full subsequence DTW (8× downsampled) with local slope limited
    to between ¼ and 4.
  - Then a fine DTW in a band of ±24 frames around the coarse path, with
    unconstrained steps.
  - Open start and end, so leading or trailing applause and talking are
    skipped.

### What changed during tuning, and why

| Change | Clean, beats within 300 ms |
| --- | --- |
| First version: diagonal step weight 2 | gross failures (tens of seconds) |
| Equal step weights | 84.4% |
| Fix ASAP's lead-in offset in the test data | 88.7% |
| Release tail on score notes (200 ms; 400 ms and above were worse) | 92.2% |
| Coarse slope limit ¼–4 (½–2: 90.4%, ⅓–3: 94.0%, ⅕–⅛: no better) | 94.7% |

Two things that seemed promising but made results worse were dropped: a
penalty on non-diagonal steps, and long release tails.

### How it fails

When it fails, the path squashes a stretch of score onto a few audio frames,
or skips a stretch of audio. Rendering a spectrogram with the score's notes
overlaid at their true times showed two causes:

- **Long holds.** For example, the opening fermata chord of Schubert's
  D. 899/1 rings for about 9 s while the score gives it one bar.
- **Passages where the performance departs from the score.** The Liszt
  Hungarian Rhapsody No. 6 recording has high notes and doublings in a
  passage where the score has none; possibly an ossia, not confirmed. The
  worst pieces in both sets are virtuoso Liszt, Scriabin and Debussy.

## Confidence and the publishing threshold

Path cost alone is a weak confidence signal: squashed stretches often have a
low cost, because the path picks whichever audio frames match best. Adding
how far the bar's local tempo strays from the global tempo catches them:

```
confidence score = mean path cost over the bar + |ln(local tempo ratio)|   (lower is better)
```

The threshold of **0.9** was chosen on the tuning set and then applied
unchanged to the held-out set:

| Set | Clean | Microphone | 1.5× |
| --- | --- | --- | --- |
| Tuning: share of bars published, and share of those that are bad | 84%, 1.7% | 79%, 2.0% | 84%, 1.3% |
| Held-out: the same | 88%, 1.4% | 85%, 1.4% | 88%, 1.2% |

So the rule for the design is: **a bar is published automatically when its
confidence score is at most 0.9.** A performance is "synced" when enough of
its bars pass; that coverage cut-off is a product choice, and 90% is a
reasonable start. Bars above the threshold stay as drafts.

## Limits of this test

1. **Solo piano only.** Strings, winds, voice and orchestra are untested.
   Chroma features usually work for them, but vibrato, soft onsets and
   pitch-bending instruments (cello included) weaken the onset features.
   Next step: MusicNet (strings and winds). Its labels were themselves made
   by automatic alignment, so they are a weaker reference.
2. **The microphone is simulated.** A real phone or laptop recording of a
   speaker in a room would be more convincing. One real playthrough by a
   person would settle it.
3. **Skipped repeats are untested.** ASAP's scores are already unfolded to
   match each performance. The design's repeat search (try each
   taken/skipped combination) still needs its own test. ASAP's
   `*_no_repeat` folders give natural cases: align a performance that skips
   a repeat against the fully unfolded score.
4. **The score side comes from ASAP's MIDI**, not from the score player.
   The player's note events should be equivalent, but that needs checking
   once `get-note-events` exists.
5. **Concert piano in a good hall.** YouTube audio adds lossy compression,
   live-concert noise and sometimes poor recording; the microphone simulation
   only partly covers that.

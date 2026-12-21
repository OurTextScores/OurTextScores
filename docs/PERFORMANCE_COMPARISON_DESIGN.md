# Performance Comparison: Design

## Status

Proposal, not yet built. Written 2026-12-21; decisions recorded the same day (see Decisions).

## Goal

Give each source a page where a student studies one score against recorded
performances:

- one pane shows the interactive score, the other a YouTube performance
- a dropdown switches between performances of the work
- clicking a note in the score moves the video to the moment that note is played
- while the video plays, the score follows it

The question the page answers: "How did the great performers play bars 32–40?"
The core move is to pick a passage once, then hear it from each performer in
turn without hunting through any video.

## What exists today, and what is missing

- All score rendering goes through the vendored OTS_WebEditor in an iframe
  (`/score-editor/index.html?embed=player`). OSMD is no longer a dependency.
- The embedded player has a postMessage protocol (`ots-player:command` /
  `ots-player:event`, version 1, see `score-player-preview.tsx`):
  - commands: `play`, `pause`, `toggle`, `stop`, `seek` (score ms),
    `set-volume`, `set-follow`, `set-highlight` (`measure` | `note`)
  - events: `ready`, `statechange`, `timeupdate` (only while playing),
    `pagechange`, `ended`, `error`
- **Gap 1: clicking a note does not reach the host page.** A click in the
  score seeks the player's own synth, but no event is posted for it. This is the
  central interaction of the feature, so it needs a change in OTS_WebEditor
  (Phase 0 below). It cannot be done in this repository alone.
- **Gap 2: there is no mapping from score position to video time.** That is a
  new kind of data, described below. It is the hard part of the feature.
- There is no per-source page yet; sources are cards on `/works/[workId]`.

## The page

Route: `/works/[workId]/sources/[sourceId]/performances`. The source card gets a
"Performances (n)" button.

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Beethoven – Sonata Op. 13, mvt 1 · Source: Henle-based edition             │
│ Performance: [ Argerich, 1978 · synced ▾ ]   ◀ ▶   Passage: bars 32–40 ⟲   │
├──────────────────────────────────────┬─────────────────────────────────────┤
│                                      │                                     │
│   score (embedded player, no synth)  │   YouTube video                     │
│   current bar highlighted;           │                                     │
│   click a note → video seeks there   │                                     │
│                                      │   ── tempo across the passage ──    │
│                                      │   (one line per performer, Ph. 3)   │
└──────────────────────────────────────┴─────────────────────────────────────┘
```

- Desktop: two panes, draggable divider, score on the left by default.
- Narrow screens: video on top (sticky, 16:9), score below.
- The performance dropdown lists every performance of the work. Each row shows
  performer, year, channel, and sync status: **synced**, **partly synced**,
  **not synced** (with a "Sync this performance" action), **unavailable**
  (video removed or embedding disabled).

### Interactions

| Action | Result |
| --- | --- |
| Click a note | Video seeks to that note's time. It keeps playing if it was playing, otherwise it stays paused there. |
| Video plays | Score cursor follows (bar or note highlight; the page turns). |
| Switch performance | The new video is cued at the **same score position**. This is the comparison move. |
| `[` / `]` | Previous / next performance, same position. |
| Select a passage (click a start bar, shift-click an end bar) | The passage loops in the current video. Switching performers loops the same passage. |
| Click in a bar the performer did not play (a skipped repeat) | Toast: "Not played in this performance"; no seek. |
| Share | Deep link `?p=<performanceId>&bars=32-40`, so a teacher can send "listen to these bars in five recordings". |

The score's own synth stays silent; the video is the only audio. The transport
of the embedded player is hidden on this page.

## Sync data: mapping score position to video time

### Shape

A **sync** belongs to one performance and one source. The video is of the work,
but bar numbering, repeats and cuts differ between editions, so a sync is
made against a particular source.

A sync is an ordered list of anchors, in the order the performer plays them:

```ts
type Anchor = {
  m: number;   // measure index in score playback order (repeats unrolled)
  f: number;   // fraction through that measure, 0 ≤ f < 1 (usually 0: a downbeat)
  t: number;   // video time in seconds
};
```

Anchors are keyed by measure, not score milliseconds. Score milliseconds come
from the synth's tempo map, which shifts when an editor changes a tempo mark;
measure indices do not shift. At runtime the page turns `(m, f)` into score
milliseconds with the player's measure timeline, and interpolates in that space.

### Lookup

- **Score → video (click):** the clicked position (score ms) falls between two
  anchors that are neighbours in playback order. Interpolate `t` linearly in
  score ms. Interpolating in score ms instead of bar count weights bars by their
  written length, so a 3/4 bar followed by a 4/4 bar comes out right, and so do
  written tempo changes.
- **Video → score (follow):** the inverse, binary search on `t`.
- **Repeats:** a bar inside a repeat appears twice in playback order. A click
  in such a bar picks the occurrence nearest the video's current time. A click on
  the first ending's bar while the video is still in the first pass stays in
  that pass.
- **Skipped repeats and cuts:** consecutive anchors may jump forward in `m`
  (the tap-along tool records a "skip" explicitly, so a jump is never a guess).
  Bars in the jumped range are "not played in this performance".
- Outside the first and last anchor: no mapping. A partial sync is usable for
  the part it covers.

This lookup is a pure function, independent of the UI. It gets thorough unit
tests (interpolation, inverse, repeats, skips, partial coverage).

### Creating a sync: automatic alignment in the listener's browser

Decided 2026-12-21: syncs are made automatically, by aligning the recording's
audio against the score **in the browser of someone watching the video**.
The audio never leaves that browser; only the resulting anchors are uploaded.

#### Options considered and rejected

- **Spotify / Apple Music.** Playback is DRM-protected, so no samples are
  available. Spotify closed Audio Analysis and previews to new apps on
  2024-11-27. Spotify's Developer Policy also forbids syncing recordings with
  lyrics or video, which this feature would do.
- **Server-side capture of YouTube** (headless browser recording the embed).
  YouTube's terms forbid automated access without prior written permission.
  In practice it is downloading by another name. Data-centre IPs also get
  bot-challenged, so it would be fragile, and a block could reach the site's
  ordinary embeds.
- **Free recording collections** (Musopen, Wikimedia Commons, US military
  bands, UCSB cylinders). These are fine to process on the server, but they
  hold almost none of the performances students want. They stay a possible
  later source (see Phase 3), not the main path.

#### Capturing the audio

The video plays in the official IFrame player as usual. When a user agrees to
"Help sync this performance", the page captures the audio one of two ways:

1. **Tab audio** (Chrome and Edge only):
   `getDisplayMedia({ video: true, audio: true, preferCurrentTab: true })`.
   The user picks this tab in Chrome's share dialog. The video track is stopped
   at once; only audio is used. Tab capture includes audio from the
   cross-origin YouTube iframe.
2. **Microphone** (every browser, the fallback): `getUserMedia` with echo
   cancellation, noise suppression and auto gain turned off. It only works
   when the video plays through speakers, not headphones. Quality is lower,
   and the accuracy test below measures how much lower.

**Legal note.** YouTube's terms allow use only as "specifically permitted by
the Service". Tab capture of the embed is not listed, so it is a grey area.
Microphone capture is closer to a person listening. We store no audio, only
timings. The legal review is deferred (decision of 2026-12-21), so tab capture
ships as designed. If a later review goes against it, turning tab capture off
leaves microphone capture working unchanged.

#### Clocking: audio frames carry video time

Capture runs on the wall clock, but anchors need **video** time. The page
samples `player.getCurrentTime()` and the player state (via
`requestAnimationFrame`) and gives every analysis frame the interpolated video
time. Frames are dropped while the video time is not advancing at the
expected rate: buffering, pauses, ads, and the moment of a seek. The user can
therefore pause, seek, or play at 1.25–2× (YouTube keeps the pitch), and the
frames still line up with the video. Capture latency (tens of ms) is a constant
offset. It is estimated once per browser by playing a click through the same
capture path, or else defaults to a measured typical value.

#### Features and alignment

All of this runs in an AudioWorklet plus a Web Worker, so playback is never
disturbed:

- **Recording side:** downmix and resample to 22.05 kHz, STFT with a hop of
  about 46 ms, then 12-bin chroma plus an onset or spectral-flux channel.
  Features are kept in memory only: 10 minutes is about 13,000 frames × 13
  floats. Essentia.js (AGPL-3.0) is compatible with this repository's AGPL
  licence; a small hand-written chroma is the alternative.
- **Score side:** chroma computed directly from the score's note events
  (pitch, start, end, in score ms, in playback order), with harmonic weighting.
  No synthesis is needed. This needs the `get-note-events` protocol addition
  below. Whether rendered audio from the player's synth aligns better is a
  question for the accuracy test.
- **While playing:** online DTW (Dixon's OLTW) moves the score cursor live, so
  the person helping sees it working. It is shown as provisional.
- **After the playthrough:** offline multiscale DTW with an open start and end,
  so applause, talking and tuning before or after are ignored, over the stored
  features. This produces the anchors that get saved.
- **Repeats:** the score's default playback order takes all repeats.
  Performers often skip some. When a piece has at most 4 repeat signs, align
  against every taken/skipped combination and keep the lowest-cost one. Beyond
  that, use jump-DTW. The chosen repeat path becomes the sync's `skips`.
- **Output:** one anchor per bar downbeat, read off the DTW path, each with a
  confidence from the local path cost.

#### Coverage, confidence and correction

- **Partial playthroughs** produce partial syncs. A later playthrough of a
  different stretch is merged in, and where they overlap the higher-confidence
  anchors win.
- **Low-confidence bars** are shaded on the sync timeline under the video. The
  tap-along tool from the earlier draft of this design remains, but only as a
  correction tool: re-tap a stretch, or nudge single anchors with the arrow
  keys.
- A performance moves from "not synced" through "partly synced" to "synced"
  as coverage and confidence pass set thresholds.

#### Accuracy test before building the UI

Build the aligner first as a standalone module and run it in Node on
**MusicNet**: 330 freely licensed recordings with note-level ground truth,
from Musopen, the Gardner Museum and the European Archive. Report the median
and 95th-percentile onset error. Repeat the test after replaying the audio
through a speaker into a microphone, to measure the microphone route. The
module's API is the same one the browser worker will call, so nothing is
thrown away. Rough targets: median under 100 ms, and 95th percentile under
300 ms, beyond which a click lands audibly in the wrong place.

### Staleness

A sync records the `revisionId` it was made against. When a new revision of
the source changes the measure count or repeat structure, the sync is marked
**stale**: it is still shown, with a warning and a "review sync" prompt,
instead of silently drifting. Revisions that only change notes leave the sync
valid.

### A bonus from the data

Downbeat anchors are a per-bar tempo curve for the performance. Phase 3 plots
the curves of all synced performances over the selected passage, which turns
"how did they shape this phrase?" into a picture: who pushes forward, who
broadens into the cadence.

## Data model (Mongo)

```ts
// One per video per work. A video added once serves every source of the work.
Performance {
  performanceId: string;        // unique
  workId: string;               // index
  provider: 'youtube';          // room for Vimeo and uploaded audio later
  videoId: string;              // unique per (workId, provider, videoId)
  title: string;                // from oEmbed at save time
  channelTitle?: string;
  thumbnailUrl?: string;
  performer?: string;           // free text, editable: "Martha Argerich"
  recordedYear?: number;
  startSec?: number;            // where this work begins in a longer video
  availability: 'ok' | 'removed' | 'not_embeddable';
  availabilityCheckedAt?: Date;
  addedBy: string;              // userId
  createdAt: Date;
  hidden?: boolean;             // moderation
}

// One per (performance, source).
PerformanceSync {
  performanceId: string;        // compound unique with sourceId
  workId: string;
  sourceId: string;
  revisionId: string;           // source revision the anchors were made against
  anchors: { m: number; f: number; t: number; c?: number }[];  // c: confidence 0..1
  skips: { fromM: number; toM: number }[];   // explicit jumps (unplayed repeats, cuts)
  method: 'auto-tab' | 'auto-mic' | 'tap' | 'mixed';
  alignerVersion: string;       // re-run or re-check syncs when the aligner improves
  status: 'draft' | 'published' | 'stale';
  coverage: number;             // 0..1, fraction of playback-order bars covered
  contributors: string[];       // userIds whose playthroughs or corrections went in
  createdBy: string;
  updatedBy: string;
  updatedAt: Date;
}
```

## API

Under the `performances` tag:

- `GET  /api/works/:workId/performances` lists performances, with sync status
  for `?sourceId=`
- `POST /api/works/:workId/performances` `{ url, performer?, recordedYear?, startSec? }`
  (auth). The server parses the YouTube URL, fetches oEmbed for title and channel,
  and rejects duplicates.
- `PATCH /api/works/:workId/performances/:performanceId` edits metadata
  (adder or admin)
- `DELETE /api/works/:workId/performances/:performanceId` (adder or admin)
- `GET  /api/works/:workId/sources/:sourceId/performances/:performanceId/sync`
- `PUT  /api/works/:workId/sources/:sourceId/performances/:performanceId/sync`
  (auth) saves a draft or publishes. Validation: `t` strictly increasing, `m`
  non-decreasing except across a declared skip, `0 ≤ f < 1`, at most ~5,000 anchors.

Any signed-in user can add performances, contribute playthroughs and correct
anchors. Syncs merge contributions from several people, so there is no single
owner. Every save keeps the previous anchor set as a version, so an admin can
revert a bad edit. Anyone signed in can flag a performance or sync; admins can
hide either.

Publishing: once an automatic sync's coverage and confidence pass the
thresholds, it is published with no human check. Below them it stays a draft.
Drafts appear in the dropdown as "partly synced", and anyone can improve one
with another playthrough or with corrections.

The frontend talks to YouTube only through the official IFrame Player API on
`youtube-nocookie.com`. The backend calls only oEmbed, at save time and from a
periodic availability check.

## Changes needed in OTS_WebEditor (player protocol v1, additive)

These go in `OurTextScores/OTS_WebEditor`, then get vendored here as usual:

1. **Event `seeked`**, posted when the *user* clicks the score:
   `{ positionMs, measureIndex, measureFraction }`, where `measureIndex` is in
   playback order. This is the gap that blocks the feature.
2. **The measure timeline in `ready`** (or a `get-timeline` command with a
   reply): `[{ index, measureNumber, startMs, endMs }]` in playback order, so
   the page can convert between measures and score ms.
3. **Command `set-cursor`** `{ positionMs }`: moves the highlight and follows
   pages without starting audio and without echoing a `seeked` event. This
   avoids a feedback loop between video and score. `seek` may already be close;
   the point is that host-driven moves and user clicks must be told apart.
4. **URL option `audio=off`**: hide the transport and never load the soundfont
   (it saves the download too).
5. **Command `get-note-events`**, with a reply: `[{ startMs, endMs, pitch,
   measureIndex }]` in playback order, with repeats unrolled. This is the score
   side of the alignment.
6. Phase 2: **`selectionchange` event** for a bar range, for passage loops.

To verify there: whether `playbackTimeline` already unrolls repeats and voltas
in playback order. The whole sync model assumes it does.

## Phases

- **Phase 0a, aligner accuracy test: done for solo piano** (ASAP/MAESTRO;
  see `docs/PERFORMANCE_SYNC_ACCURACY.md`). Still open: other instruments
  (MusicNet), a real microphone playthrough, and skipped repeats.
- **Phase 0b, OTS_WebEditor:** the protocol additions above, then vendor them.
- **Phase 1, core loop:** backend models, API and tests. The performances page
  with dropdown, click-to-seek and follow cursor. The add-a-video form. The
  in-browser capture and alignment flow, with the confidence timeline and
  correction tools. The time-map module with unit tests. A smoke test with a
  stub video provider and a fixed audio file standing in for capture (CI has no
  YouTube): add a performance, run the alignment, click a bar, assert the stub
  was seeked to the expected time.
- **Phase 2, comparison:** passage select and loop. `[` / `]` to cycle performers
  at the same position. Deep links with `bars=`. "Not played in this performance."
- **Phase 3, insight:** tempo-curve overlay. Two videos side by side for A/B.
  Server-side alignment of free recordings (Musopen, Wikimedia Commons, US
  military bands) to fill the catalogue. Seeding from published beat-time data
  (the CHARM Mazurka Project; licence to be confirmed). Sync reuse across
  sources by bar number.

## Decisions (2026-12-21)

1. **Legal review of tab-audio capture: deferred.** Tab capture ships as
   designed, with the microphone as the fallback.
2. **High-confidence automatic syncs publish immediately.** Low-confidence
   ones stay drafts until improved.
3. **Any signed-in user** may add performances and contribute or correct syncs.
   Moderation is by flags, admin hide, and version revert.
4. **It's a separate page.** The inline score preview on the work page stays
   as it is, and the source card links to the performances page.
5. **Publishing threshold (from the Phase 0a accuracy test):** a bar is
   published automatically when its confidence score (mean path cost +
   |ln local tempo ratio|) is at most 0.9. On held-out solo piano that
   publishes 85–88% of bars with 1.2–1.4% off by more than 300 ms. See
   `docs/PERFORMANCE_SYNC_ACCURACY.md`.

## Open questions

1. The coverage cut-off for calling a whole performance "synced" (90% of bars
   at confidence score ≤ 0.9 is the proposed start).
2. Accuracy on instruments other than piano, and through a real microphone
   (see the limits in `docs/PERFORMANCE_SYNC_ACCURACY.md`).

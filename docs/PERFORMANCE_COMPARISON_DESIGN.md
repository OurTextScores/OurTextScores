# Performance Comparison: Design

## Status

Written 2026-12-21; decisions recorded the same day (see Decisions). Phases
0a, 0b and the core of Phase 1 are built (see Phases and "Built so far").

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
  m: number;   // occurrence index: the player timeline's occurrenceIndex, a
               // measure in playback order with repeats unrolled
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

Done for solo piano; see `docs/PERFORMANCE_SYNC_ACCURACY.md`. The test used
ASAP with MAESTRO audio rather than MusicNet: ASAP's beat annotations are
human-checked and tied to Disklavier recordings, while MusicNet's labels were
themselves produced by automatic alignment. MusicNet remains the next step for
strings and winds.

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
  status: 'draft' | 'published';  // 'stale' is reported, not stored: revisionId ≠ the source's latest
  occurrenceCount: number;      // occurrences in the score's playback order when made
  version: number;              // optimistic concurrency; replaced versions go to performance_sync_versions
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
  As built: positions (m + f) strictly increase, a skip must join consecutive
  downbeat anchors, and the body names `baseVersion` when replacing a sync.
- `GET  …/sync/versions` and `POST …/sync/revert { version }` (admin).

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

## Changes in OTS_WebEditor (player protocol v1, additive): done

Built on OTS_WebEditor branch `claude/kind-fermat-d4ao0z` and vendored here
(the contract is in that repo's `docs/EMBED_CONTRACT.md`):

1. **Event `seeked`** when the listener clicks the score or moves the slider:
   `{ positionMs, occurrenceIndex, measureIndex, measureFraction, source }`.
   Not sent for host `seek` or `set-cursor`.
2. **`get-timeline`** answered by a `timeline` event: occurrences
   `{ occurrenceIndex, measureIndex, startMs, endMs, beatsMs?, downbeat? }` in
   playback order. It does unroll repeats and voltas: checked against the real
   engine with a pickup, first and second endings and a tempo change.
3. **`set-cursor`**: moves the cursor and follow without sound and without a
   `seeked` echo.
4. **`audio=off`**: no transport, volume, tempo, repeat, click or count-in
   controls, no sound font download, audio commands ignored. It also pins
   playback options to written tempo with repeats, because the listener's
   remembered speed and repeat setting (shared with the editor through
   localStorage) would otherwise change the timeline the sync is keyed to.
5. **`get-note-events`** answered by `note-events`: `{ startMs, endMs, pitch,
   occurrenceIndex, measureIndex }` from the engine's MIDI export, in the same
   played time as the timeline (exactly equal at every occurrence start in the
   real-engine test).
6. Phase 2: **`selectionchange` event** for a bar range, for passage loops.

## Phases

- **Phase 0a, aligner accuracy test: done for solo piano** (ASAP/MAESTRO;
  see `docs/PERFORMANCE_SYNC_ACCURACY.md`). Still open: other instruments
  (MusicNet), a real microphone playthrough, and skipped repeats.
- **Phase 0b, OTS_WebEditor: done** (above), vendored at OTS_Web `75a932d`.
  Re-vendor from that repo's main once its branch merges.
- **Phase 1, core loop: built, except the confidence timeline and correction
  tools** (see "Built so far"). Planned: backend models, API and tests. The performances page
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

## Built so far (Phase 1)

- **Backend** `backend/src/performances/`: the models and API above. Coverage
  is computed on the server from the anchors and the occurrence count the
  client reports: an occurrence counts when anchor pairs no more than four
  occurrences apart span at least half of it, or a skip declares it unplayed.
  Automatic syncs publish at coverage ≥ 0.9; an automatic save that would be a
  draft cannot replace a published sync; a person's taps or corrections
  publish when asked. Saves name the version they replace (409 otherwise);
  replaced versions are kept, and admins can list and revert them. A sync made
  against an older source revision is reported `stale` and still used; one
  whose occurrence count no longer matches the score is not used.
- **Page** `/works/:workId/sources/:sourceId/performances`, linked from each
  source card that has a canonical score: the `audio=off` player, the YouTube
  player (IFrame API, youtube-nocookie.com), the performance dropdown with
  sync status, `?p=` deep links, the add form, click-to-seek (a repeated bar
  takes the pass nearest the video's current time) and the follow cursor.
- **Capture and alignment** in the browser: tab audio (Chrome, Edge) or the
  microphone; an AudioWorklet feeds mono blocks; each block is stamped with
  video time; the aligner runs in a Web Worker; the anchors are saved with
  `publish: true` and the server decides.
- **Video clock.** The IFrame API's `getCurrentTime()` returns the value of
  the player's last status message, which can be a few hundred ms old. Video
  time is read as the last reported value plus the wall time since it changed,
  both for stamping captured audio and for the follow cursor. Captured audio
  is grouped into runs with one clock offset (a pause or seek starts a new
  run), each placed at its median offset, so pausing and seeking while
  listening are fine.
- **Anchor rule.** A bar's start is anchored only when that bar is trusted,
  as measured in the accuracy test. A first version also anchored a boundary
  when only the bar before it was trusted; on the held-out data that doubled
  the anchors more than 300 ms out (1.3% to 2.6–3.0%), so it was dropped.
  First and last bars are weaker than the rest, because subsequence DTW's free
  start and end can begin late and squash a decaying final chord: of held-out
  first bars that passed the threshold, 5–8% were more than 300 ms out (1%
  elsewhere), and last bars mostly fail the threshold. So the score's first
  anchor also needs the second bar trusted. A cleaner fix belongs in the
  aligner (end handling), with a rerun of the accuracy test.

### Testing

- Unit tests: backend URL parsing, sync rules, oEmbed and service (jest, mocked
  models); frontend time map, video clock, capture assembler, anchor rule and
  player-host messaging. The backend service also ran once against a real
  in-memory MongoDB 7 (the repo has no mongodb-memory-server dependency, so
  that run is not committed).
- OTS_WebEditor: unit tests for the protocol, and a Playwright test against
  the real engine (`tests/player-media-sync.spec.ts`).
- In a real browser against the production build, with a fake backend and a
  stand-in YouTube player whose clock reports in 250 ms steps: click to seek
  (including both passes of a repeat), follow while paused and playing, no
  echo, switching performances, adding one. And the whole microphone path
  with Chromium's fake microphone playing a synthetic performance (1 s
  lead-in, 1.5× slower than written): anchors for bars 1–5 sat within ±3 ms of
  one constant offset (spread 21 ms in the final run); the first bar's anchor
  was 0.31 s late (the free-start weakness above), and the squashed last bar
  was correctly left unanchored. The scripts are in `scripts/performance-e2e/`
  (manual: they need a production build and Chromium). Their fake backend
  answers every save as published; the real server would make that 6-bar
  test score a draft (the last two bars unanchored is a third of it).
- `smoke/e2e/performances.spec.cjs`: the page, the `audio=off` player and the
  API's auth, without YouTube (adding a performance calls oEmbed).
- Real YouTube, real tab capture (2026-12-21, headed Chromium under Xvfb with
  `--auto-accept-this-tab-capture`; headless Chromium refuses tab capture):
  Yo-Yo Ma's official Prélude video (`1prweT95Mo0`) against the Mutopia
  edition of BWV 1007. The page embedded the video, the tab audio was heard
  and aligned in the worker. From the test machine's datacenter IP, YouTube
  stopped streaming after 45–60 s (player error 5, even after a reload), so
  only the first 41 s could be captured. Against a bars 1–8 excerpt that gave
  anchors for every bar (music from 0:09, 3.0–3.7 s a bar, end anchor at
  0:35); those anchors are the welcome page's demo clip.
- **Found: a partial capture against the whole score gives wrong anchors that
  pass the threshold.** The same 41 s against all 42 bars squeezed the score
  into 0:28–0:38 (bar 35 at 0:38) with confidences 0.52–0.63. The aligner
  assumes the capture holds the whole score; it needs a free end on the score
  side (or to refuse a capture much shorter than the score at any plausible
  tempo) before partial plays are safe. The real server would keep such a sync
  a draft (6 anchors of 42 bars), but the draft's anchors are still wrong.
- Not yet: a full-length real capture (from a non-datacenter connection),
  Firefox and Safari (microphone only), long performances in the browser.

### Not built yet

Partial-capture handling in the aligner (above); the confidence timeline and
correction (tap-along) tools; flags and admin hide
in the UI (the API has hide); the periodic oEmbed availability check; sync
reuse across sources.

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

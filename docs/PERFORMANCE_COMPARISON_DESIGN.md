# Performance Comparison: Design

## Status

Proposal, not yet built. Written 2026-12-21.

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

### Creating a sync: tap-along

The v1 way to make a sync is by hand, by tapping:

1. The syncer opens "Sync this performance", plays the video, and presses
   Space on each downbeat. The score cursor shows the bar they are expected to
   tap next.
2. Playback speed 0.5×–1× for accuracy. A "skip to bar…" key handles skipped
   repeats and cuts. Tapping only at phrase starts is allowed; interpolation
   fills the gaps less precisely.
3. Afterwards, anchors show as ticks on a timeline under the video. They can be
   nudged with the arrow keys or dragged, and "re-tap from here" redoes a
   stretch.
4. Save as draft, then publish.

A 10-minute movement of about 300 bars takes one real-time pass plus fixes,
roughly 15–20 minutes. That is acceptable for well-known recordings, which are
the ones students want, and each sync then serves everyone.

### Why not automatic alignment (yet)

Audio-to-score alignment (DTW on chroma features of the recording against the
synthesized score) works well. It needs the recording's audio, though, and here
there is none: the YouTube IFrame player does not expose audio samples, and
downloading the audio is against YouTube's Terms of Service. So automatic
alignment is possible only for recordings we can legitimately process
(user-uploaded or licensed audio). It is a later phase, not something to fake
for YouTube.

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
  anchors: { m: number; f: number; t: number }[];
  skips: { fromM: number; toM: number }[];   // explicit jumps (unplayed repeats, cuts)
  status: 'draft' | 'published' | 'stale';
  coverage: number;             // 0..1, fraction of playback-order bars covered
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

Whoever created a sync, and admins, can edit it. In v1 others can't edit it,
but they can flag it. A proposal/review flow like Change Review can come later
if crowd edits turn out to be wanted.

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
5. Phase 2: **`selectionchange` event** for a bar range, for passage loops.

To verify there: whether `playbackTimeline` already unrolls repeats and voltas
in playback order. The whole sync model assumes it does.

## Phases

- **Phase 0, OTS_WebEditor:** the protocol additions above, then vendor them.
- **Phase 1, core loop:** backend models, API and tests. The performances page
  with dropdown, click-to-seek and follow cursor. The add-a-video form. The
  tap-along sync editor. The time-map module with unit tests. A smoke test with
  a stub video provider (CI has no YouTube): add a performance, save a sync,
  click a bar, assert the stub was seeked to the expected time.
- **Phase 2, comparison:** passage select and loop. `[` / `]` to cycle performers
  at the same position. Deep links with `bars=`. "Not played in this performance."
- **Phase 3, insight:** tempo-curve overlay. Two videos side by side for A/B.
  Automatic alignment for uploaded audio. Sync reuse across sources by bar
  number.

## Open questions

1. Who may add videos and syncs: any signed-in user, or a trusted role?
   Open contribution scales better, but it needs the hide/flag moderation above.
2. Should a sync carry a `published` vs `draft` distinction from day one, or is
   every save public?
3. YouTube only in v1, or are uploaded recordings (needed for automatic
   alignment) wanted early?
4. Should this page replace the inline score preview as the main study
   surface for a source, or stay a separate mode?

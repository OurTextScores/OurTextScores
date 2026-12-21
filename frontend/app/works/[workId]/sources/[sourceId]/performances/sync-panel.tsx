"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { PerformanceSyncView, PerformanceView } from "../../../../../lib/performances";
import { ALIGNER_VERSION } from "../../../../../lib/performance-sync/anchors-from-alignment";
import {
  micCaptureSupported,
  startAudioCapture,
  tabCaptureSupported,
  type AudioCapture,
  type CaptureSource,
} from "../../../../../lib/performance-sync/audio-capture";
import { CaptureAssembler } from "../../../../../lib/performance-sync/capture-assembler";
import { parseNotes, type HostTimeline, type ScorePlayerHost } from "../../../../../lib/performance-sync/score-player-host";
import { VideoClock } from "../../../../../lib/performance-sync/video-clock";
import { YT_STATE, type YoutubePlayer } from "../../../../../lib/performance-sync/youtube-player";
import type { AlignRequest, AlignResponse } from "../../../../../lib/performance-sync/align.worker";
import { saveSyncAction } from "./performance-actions";

type Phase =
  | { kind: "idle" }
  | { kind: "preparing" }
  | { kind: "capturing"; source: CaptureSource; capturedSec: number; warning?: string }
  | { kind: "aligning" }
  | { kind: "done"; message: string }
  | { kind: "error"; message: string };

const MIN_CAPTURE_SEC = 15;

type Props = {
  workId: string;
  sourceId: string;
  revisionId: string | null;
  performance: PerformanceView;
  sync: PerformanceSyncView | null;
  signedIn: boolean;
  host: MutableRefObject<ScorePlayerHost | null>;
  timeline: HostTimeline | null;
  youtube: MutableRefObject<YoutubePlayer | null>;
  onSaved: (sync: PerformanceSyncView) => void | Promise<void>;
};

type Session = {
  source: CaptureSource;
  capture: AudioCapture;
  assembler: CaptureAssembler;
  notes: NonNullable<ReturnType<typeof parseNotes>>;
  timeline: HostTimeline;
  flags: { rateWarning: boolean };
};

const button =
  "rounded border border-slate-300 px-3 py-1.5 text-sm font-semibold disabled:opacity-50 dark:border-slate-700";

export default function SyncPanel(props: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  // Known only in the browser; reading it while rendering would differ from the server's HTML.
  const [support, setSupport] = useState<{ tab: boolean; mic: boolean } | null>(null);
  useEffect(() => setSupport({ tab: tabCaptureSupported(), mic: micCaptureSupported() }), []);
  const session = useRef<Session | null>(null);
  const latest = useRef(props);
  latest.current = props;

  // A new performance cancels whatever was under way for the last one.
  const performanceId = props.performance.performanceId;
  useEffect(() => {
    setPhase({ kind: "idle" });
    return () => {
      session.current?.capture.stop();
      session.current = null;
    };
  }, [performanceId]);

  // Progress, and finish by itself when the video ends.
  const capturing = phase.kind === "capturing";
  useEffect(() => {
    if (!capturing) return;
    const timer = window.setInterval(() => {
      const s = session.current;
      if (!s) return;
      setPhase({
        kind: "capturing",
        source: s.source,
        capturedSec: s.assembler.capturedSec,
        ...(s.flags.rateWarning ? { warning: "Play at normal speed: audio at other speeds is not used." } : {}),
      });
      if (latest.current.youtube.current?.getPlayerState() === YT_STATE.ENDED && s.assembler.capturedSec > 0) {
        void finish();
      }
    }, 500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- finish reads refs only
  }, [capturing]);

  if (!props.signedIn) {
    return (
      <p className="text-sm text-slate-600 dark:text-slate-300">
        <Link href="/api/auth/signin" className="font-semibold text-cyan-700 underline dark:text-cyan-400">Sign in</Link>{" "}
        to sync this performance to the score.
      </p>
    );
  }
  if (!props.revisionId) return null;

  async function start(source: CaptureSource) {
    const { host, timeline, youtube } = latest.current;
    if (!host.current || !timeline) {
      setPhase({ kind: "error", message: "The score is still loading. Try again in a moment." });
      return;
    }
    setPhase({ kind: "preparing" });
    try {
      const detail = await host.current.request("get-note-events", "note-events");
      if (typeof detail.error === "string") throw new Error(detail.error);
      const notes = parseNotes(detail);
      if (!notes?.length) throw new Error("The score has no notes to match.");
      if (detail.tempoMultiplier !== 1 || detail.playRepeats !== true) {
        throw new Error("The score player is not at written tempo with repeats; reload the page.");
      }
      const clock = new VideoClock();
      // Chunks can arrive before the capture's sample rate is known; until then there is nowhere to put them.
      let assembler: CaptureAssembler | null = null;
      const flags = { rateWarning: false };
      const capture = await startAudioCapture(source, ({ frame, samples }) => {
        if (!assembler) return;
        const player = youtube.current;
        const playing = player?.getPlayerState() === YT_STATE.PLAYING;
        const rate = player?.getPlaybackRate?.() ?? 1;
        if (playing && rate !== 1) flags.rateWarning = true;
        const t = player ? clock.sample(player.getCurrentTime(), playing, rate, performance.now()) : null;
        assembler.add(frame, samples, playing && rate === 1 ? t : null);
      });
      assembler = new CaptureAssembler(capture.sampleRate);
      const started: Session = { source, capture, assembler, notes, timeline, flags };
      session.current = started;
      void capture.ended.then(() => {
        if (session.current === started) void finish();
      });
      setPhase({ kind: "capturing", source, capturedSec: 0 });
    } catch (error) {
      session.current?.capture.stop();
      session.current = null;
      const message = error instanceof Error ? error.message : "Could not start listening.";
      setPhase({
        kind: "error",
        message: /Permission|NotAllowed/i.test(message) ? "Sharing was not allowed." : message,
      });
    }
  }

  async function finish() {
    const s = session.current;
    if (!s) return;
    session.current = null;
    s.capture.stop();
    const audio = s.assembler.build();
    if (!audio || audio.capturedSec < MIN_CAPTURE_SEC) {
      setPhase({ kind: "error", message: "Too little of the performance was heard. Play it through, then finish." });
      return;
    }
    setPhase({ kind: "aligning" });
    const result = await align({
      samples: audio.samples,
      sampleRate: audio.sampleRate,
      startT: audio.startT,
      notes: s.notes,
      occurrences: s.timeline.occurrences,
    });
    if (!result.ok) {
      setPhase({ kind: "error", message: result.error });
      return;
    }
    if (result.anchors.length < 2) {
      setPhase({ kind: "error", message: "The recording could not be matched to this score with confidence." });
      return;
    }
    const { workId, sourceId, revisionId, sync } = latest.current;
    const saved = await saveSyncAction(workId, sourceId, latest.current.performance.performanceId, {
      anchors: result.anchors,
      skips: [],
      occurrenceCount: s.timeline.occurrences.length,
      method: s.source === "tab" ? "auto-tab" : "auto-mic",
      alignerVersion: ALIGNER_VERSION,
      revisionId: revisionId!,
      publish: true,
      ...(sync ? { baseVersion: sync.version } : {}),
    });
    if (!saved.ok) {
      setPhase({ kind: "error", message: saved.error });
      return;
    }
    const pct = Math.round(saved.value.coverage * 100);
    setPhase({
      kind: "done",
      message:
        saved.value.status === "published"
          ? `Synced: ${pct}% of the score. Everyone can now use this sync.`
          : `Saved as a draft: ${pct}% of the score was matched with confidence; 90% is needed to publish. Another playthrough, or one with tab audio, may do better.`,
    });
    await latest.current.onSaved(saved.value);
  }

  function cancel() {
    session.current?.capture.stop();
    session.current = null;
    setPhase({ kind: "idle" });
  }

  const tab = support?.tab ?? false;
  const mic = support?.mic ?? false;
  const published = props.sync?.status === "published" && !props.sync.stale;

  return (
    <div className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800" data-testid="sync-panel">
      <p className="font-semibold">{published ? "Sync again" : "Sync automatically"}</p>
      {(phase.kind === "idle" || phase.kind === "error" || phase.kind === "done") && (
        <>
          <p className="mt-1 text-slate-600 dark:text-slate-300">
            Play the performance here from start to end while this page listens. The sound stays in your browser; only
            the timings are saved.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {tab && (
              <button type="button" className={button} onClick={() => void start("tab")}>
                Listen to this tab
              </button>
            )}
            {mic && (
              <button type="button" className={button} onClick={() => void start("mic")}>
                Listen with the microphone
              </button>
            )}
            {support && !tab && !mic && <span className="text-slate-500">This browser cannot capture audio.</span>}
          </div>
          {tab && (
            <p className="mt-1 text-xs text-slate-500">
              For this tab, choose it in the sharing dialog and keep &ldquo;Share tab audio&rdquo; ticked (Chrome, Edge).
            </p>
          )}
        </>
      )}
      {phase.kind === "preparing" && <p className="mt-1">Getting ready…</p>}
      {phase.kind === "capturing" && (
        <div className="mt-1">
          <p>
            Listening: {Math.round(phase.capturedSec)} s heard. Play the performance through; pausing and seeking are
            fine. It finishes by itself at the end of the video.
          </p>
          {phase.warning && <p className="text-amber-700 dark:text-amber-400">{phase.warning}</p>}
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={button}
              onClick={() => {
                const player = props.youtube.current;
                player?.seekTo(props.performance.startSec ?? 0, true);
                player?.playVideo();
              }}
            >
              Play from the start
            </button>
            <button type="button" className={button} onClick={() => void finish()}>
              Finish and sync
            </button>
            <button type="button" className={button} onClick={cancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {phase.kind === "aligning" && <p className="mt-1">Matching the recording to the score…</p>}
      {phase.kind === "done" && <p className="mt-2 text-emerald-700 dark:text-emerald-400" role="status">{phase.message}</p>}
      {phase.kind === "error" && <p className="mt-2 text-rose-600" role="alert">{phase.message}</p>}
    </div>
  );
}

function align(request: AlignRequest): Promise<AlignResponse> {
  return new Promise((resolve) => {
    const worker = new Worker(new URL("../../../../../lib/performance-sync/align.worker.ts", import.meta.url));
    worker.onmessage = (event: MessageEvent<AlignResponse>) => {
      worker.terminate();
      resolve(event.data);
    };
    worker.onerror = () => {
      worker.terminate();
      resolve({ ok: false, error: "Matching failed in this browser." });
    };
    worker.postMessage(request, [request.samples.buffer]);
  });
}

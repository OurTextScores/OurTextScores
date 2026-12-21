"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getPublicApiBase } from "../../../../../lib/api";
import { buildScoreEditorLaunchUrl, canonicalScoreUrl } from "../../../score-editor-launch";
import {
  performanceLabel,
  syncLabel,
  type PerformanceSyncView,
  type PerformanceView,
} from "../../../../../lib/performances";
import {
  buildTimeMap,
  scorePositionForVideoTime,
  syncedSpan,
  videoTimeForMeasure,
} from "../../../../../lib/performance-sync/time-map";
import {
  parseSeeked,
  parseTimeline,
  ScorePlayerHost,
  type HostTimeline,
} from "../../../../../lib/performance-sync/score-player-host";
import { YT_STATE } from "../../../../../lib/performance-sync/youtube-player";
import AddPerformanceForm from "./add-performance-form";
import SyncPanel from "./sync-panel";
import { getSyncAction, listPerformancesAction } from "./performance-actions";
import { useYoutubePlayer } from "./use-youtube-player";

const FOLLOW_INTERVAL_MS = 80;
/** Cursor moves smaller than this are not sent: the player redraws on each. */
const CURSOR_STEP_MS = 30;

export type PerformanceComparisonProps = {
  workId: string;
  sourceId: string;
  revisionId: string | null;
  title: string;
  initialPerformances: PerformanceView[];
  initialPerformanceId?: string;
  signedIn: boolean;
};

export default function PerformanceComparison(props: PerformanceComparisonProps) {
  const { workId, sourceId } = props;
  const [performances, setPerformances] = useState(props.initialPerformances);
  const [selectedId, setSelectedId] = useState<string | null>(
    props.initialPerformances.find((p) => p.performanceId === props.initialPerformanceId)?.performanceId ??
      props.initialPerformances.find((p) => p.sync?.status === "published")?.performanceId ??
      props.initialPerformances[0]?.performanceId ??
      null,
  );
  const selected = performances.find((p) => p.performanceId === selectedId) ?? null;
  const [sync, setSync] = useState<PerformanceSyncView | null>(null);
  const [syncLoading, setSyncLoading] = useState(false);
  const [timeline, setTimeline] = useState<HostTimeline | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const playerId = useMemo(() => `perf-${sourceId.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 48)}`, [sourceId]);
  // Built in the browser: the score URL must be absolute, which needs the page's own address.
  const [playerUrl, setPlayerUrl] = useState<string | null>(null);
  useEffect(() => {
    const scoreUrl = canonicalScoreUrl({ apiBase: getPublicApiBase(), workId, sourceId });
    setPlayerUrl(`${buildScoreEditorLaunchUrl({ scoreUrl, embed: true, playerId })}&audio=off`);
  }, [playerId, workId, sourceId]);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const hostRef = useRef<ScorePlayerHost | null>(null);
  const videoMount = useRef<HTMLDivElement>(null);
  const video = useMemo(
    () => (selected ? { videoId: selected.videoId, startSec: selected.startSec } : null),
    [selected],
  );
  const youtube = useYoutubePlayer(videoMount, video);

  const map = useMemo(() => {
    if (!sync || !timeline) return null;
    return buildTimeMap(sync.anchors, sync.skips, timeline.occurrences, sync.occurrenceCount);
  }, [sync, timeline]);
  const mapRef = useRef(map);
  mapRef.current = map;

  // Remember the selection in the address, so a link opens the same performance.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedId) url.searchParams.set("p", selectedId);
    else url.searchParams.delete("p");
    window.history.replaceState(null, "", url);
  }, [selectedId]);

  const loadSync = useCallback(
    async (performanceId: string) => {
      setSyncLoading(true);
      const result = await getSyncAction(workId, sourceId, performanceId);
      setSyncLoading(false);
      if (!result.ok) {
        setNotice(result.error);
        setSync(null);
        return;
      }
      setSync(result.value.sync);
    },
    [workId, sourceId],
  );

  useEffect(() => {
    setSync(null);
    setNotice(null);
    if (selectedId) void loadSync(selectedId);
  }, [selectedId, loadSync]);

  // Score player: timeline once ready; a click in the score takes the video there.
  useEffect(() => {
    const host = new ScorePlayerHost(() => frameRef.current, playerId, (event) => {
      if (event.event === "ready") {
        host
          .request("get-timeline", "timeline")
          .then((detail) => setTimeline(parseTimeline(detail)))
          .catch(() => setNotice("The score player did not send its timeline."));
      }
      if (event.event === "seeked") {
        const seeked = parseSeeked(event.detail);
        const player = youtube.playerRef.current;
        const current = mapRef.current;
        if (!seeked || !player || seeked.measureIndex === null) return;
        if (!current) {
          setNotice("This performance is not synced to this score yet.");
          return;
        }
        const t = videoTimeForMeasure(current, seeked.measureIndex, seeked.measureFraction ?? 0, player.getCurrentTime());
        if (t === null) {
          setNotice("That passage is not in the synced part of this performance.");
          return;
        }
        setNotice(null);
        player.seekTo(t, true);
      }
    });
    hostRef.current = host;
    return () => {
      host.dispose();
      hostRef.current = null;
    };
  }, [playerId, youtube.playerRef]);

  // Video drives the score cursor.
  useEffect(() => {
    if (!youtube.ready) return;
    let lastT = -1;
    let lastMs = -1;
    const timer = window.setInterval(() => {
      const player = youtube.playerRef.current;
      const current = mapRef.current;
      if (!player || !current || !timeline) return;
      const t = player.getCurrentTime();
      if (t === lastT && player.getPlayerState() !== YT_STATE.PLAYING) return;
      lastT = t;
      const position = scorePositionForVideoTime(current, t);
      if (!position) return;
      const ms = Math.min(Math.max(position.scoreMs, 0), timeline.durationMs);
      if (Math.abs(ms - lastMs) < CURSOR_STEP_MS) return;
      lastMs = ms;
      hostRef.current?.send("set-cursor", { value: Math.round(ms) });
    }, FOLLOW_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [youtube.ready, youtube.playerRef, timeline]);

  const refreshList = useCallback(async () => {
    const result = await listPerformancesAction(workId, sourceId);
    if (result.ok) setPerformances(result.value);
    return result.ok ? result.value : null;
  }, [workId, sourceId]);

  const span = map ? syncedSpan(map) : null;
  const misfit = sync && timeline && !map;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="performance-select" className="text-sm font-semibold text-slate-700 dark:text-slate-200">
          Performance
        </label>
        {performances.length > 0 ? (
          <select
            id="performance-select"
            className="min-w-[16rem] rounded border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900"
            value={selectedId ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {performances.map((p) => (
              <option key={p.performanceId} value={p.performanceId}>
                {performanceLabel(p)} — {syncLabel(p.sync)}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-sm text-slate-500">None yet.</span>
        )}
        {props.signedIn ? (
          <button
            type="button"
            className="rounded border border-slate-300 px-2 py-1 text-sm font-semibold dark:border-slate-700"
            aria-expanded={adding}
            onClick={() => setAdding((v) => !v)}
          >
            {adding ? "Close" : "Add a performance"}
          </button>
        ) : (
          <Link href="/api/auth/signin" className="text-sm font-semibold text-cyan-700 underline dark:text-cyan-400">
            Sign in to add a performance
          </Link>
        )}
      </div>
      {adding && (
        <AddPerformanceForm
          workId={workId}
          onAdded={(performance) => {
            setPerformances((list) => [...list, { ...performance, sync: null }]);
            setSelectedId(performance.performanceId);
            setAdding(false);
          }}
          onExisting={async (performanceId) => {
            if (!performances.some((p) => p.performanceId === performanceId)) await refreshList();
            setSelectedId(performanceId);
            setAdding(false);
          }}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <iframe
          ref={frameRef}
          data-testid="performance-score-frame"
          src={playerUrl ?? undefined}
          title={`Score: ${props.title}`}
          className="order-2 h-[min(80vh,52rem)] min-h-[24rem] w-full rounded-lg border border-slate-200 bg-white dark:border-slate-800 lg:order-1"
        />
        <div className="order-1 flex flex-col gap-3 lg:order-2">
          <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-slate-900">
            <div ref={videoMount} data-testid="performance-video" className="h-full w-full" />
            {!selected && (
              <p className="absolute inset-0 p-6 text-sm text-slate-300">
                Add a YouTube performance of this work to compare it with the score.
              </p>
            )}
          </div>
          {youtube.error && <p role="alert" className="text-sm text-rose-600">{youtube.error}</p>}
          {selected && (
            <div className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
              <p className="font-semibold">{performanceLabel(selected)}</p>
              <p className="text-slate-500">
                {selected.title}
                {selected.channelTitle ? ` · ${selected.channelTitle}` : ""}
              </p>
              <p className="mt-2" data-testid="sync-status">
                {syncLoading
                  ? "Loading the sync…"
                  : misfit
                    ? "This sync was made for a different version of the score and cannot be used with it. Sync it again."
                    : sync
                      ? `${sync.status === "published" ? "Synced" : "Partly synced"}: click a note in the score to jump the video there.${
                          span ? ` Covers ${formatTime(span.fromT)}–${formatTime(span.toT)}.` : ""
                        }${sync.stale ? " Made against an earlier revision of this score." : ""}`
                      : "Not synced to this score yet."}
              </p>
              {notice && <p className="mt-1 text-amber-700 dark:text-amber-400" role="status">{notice}</p>}
            </div>
          )}
          {selected && (
            <SyncPanel
              workId={workId}
              sourceId={sourceId}
              revisionId={props.revisionId}
              performance={selected}
              sync={sync}
              signedIn={props.signedIn}
              host={hostRef}
              timeline={timeline}
              youtube={youtube.playerRef}
              onSaved={async (saved) => {
                setSync(saved);
                await refreshList();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function formatTime(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

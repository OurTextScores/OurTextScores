import type { SyncAnchor, SyncSkip } from "./performance-sync/time-map";

export type SyncMethod = "auto-tab" | "auto-mic" | "tap" | "mixed";

export type SyncSummary = {
  status: "draft" | "published";
  coverage: number;
  method: SyncMethod;
  stale: boolean;
  updatedAt?: string;
};

export type PerformanceView = {
  performanceId: string;
  workId: string;
  provider: "youtube";
  videoId: string;
  title: string;
  channelTitle?: string;
  thumbnailUrl?: string;
  performer?: string;
  recordedYear?: number;
  startSec?: number;
  availability: "ok" | "removed" | "not_embeddable";
  canEdit: boolean;
  hidden?: boolean;
  createdAt?: string;
  /** Present when listed for a source. */
  sync?: SyncSummary | null;
};

export type PerformanceSyncView = SyncSummary & {
  performanceId: string;
  sourceId: string;
  revisionId: string;
  version: number;
  anchors: SyncAnchor[];
  skips: SyncSkip[];
  occurrenceCount: number;
  alignerVersion?: string;
  contributors: number;
};

export type SaveSyncInput = {
  anchors: SyncAnchor[];
  skips: SyncSkip[];
  occurrenceCount: number;
  method: SyncMethod;
  alignerVersion?: string;
  revisionId: string;
  publish: boolean;
  baseVersion?: number;
};

/** "Martha Argerich (1965)", else the video title. */
export function performanceLabel(p: PerformanceView): string {
  const who = p.performer?.trim();
  if (!who) return p.recordedYear ? `${p.title} (${p.recordedYear})` : p.title;
  return p.recordedYear ? `${who} (${p.recordedYear})` : who;
}

export function syncLabel(sync: SyncSummary | null | undefined): string {
  if (!sync) return "not synced";
  if (sync.status === "draft") return `partly synced (${Math.round(sync.coverage * 100)}%)`;
  return sync.stale ? "synced to an earlier revision" : "synced";
}

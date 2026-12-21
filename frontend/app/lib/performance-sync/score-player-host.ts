/**
 * The host side of the embedded score player's message protocol
 * (OTS_WebEditor docs/EMBED_CONTRACT.md), for a same-origin player iframe.
 */

export type PlayerEventMessage = {
  type: "ots-player:event";
  version: 1;
  playerId: string;
  event: string;
  detail?: Record<string, unknown>;
};

export type HostOccurrence = {
  occurrenceIndex: number;
  measureIndex: number;
  startMs: number;
  endMs: number;
};

export type HostTimeline = { durationMs: number; occurrences: HostOccurrence[] };

export type PlayerNote = {
  startMs: number;
  endMs: number;
  pitch: number;
  occurrenceIndex: number;
  measureIndex: number;
};

export type SeekedDetail = {
  positionMs: number;
  occurrenceIndex: number | null;
  measureIndex: number | null;
  measureFraction: number | null;
  source: "score" | "controls";
};

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function parsePlayerEvent(data: unknown, playerId: string): PlayerEventMessage | null {
  if (!isRecord(data)) return null;
  if (data.type !== "ots-player:event" || data.version !== 1 || data.playerId !== playerId) return null;
  if (typeof data.event !== "string") return null;
  if (data.detail !== undefined && !isRecord(data.detail)) return null;
  return data as PlayerEventMessage;
}

export function parseTimeline(detail: Record<string, unknown> | undefined): HostTimeline | null {
  if (!detail || !isNum(detail.durationMs) || !Array.isArray(detail.occurrences)) return null;
  const occurrences: HostOccurrence[] = [];
  for (const o of detail.occurrences) {
    if (!isRecord(o) || !isNum(o.occurrenceIndex) || !isNum(o.measureIndex) || !isNum(o.startMs) || !isNum(o.endMs)) {
      return null;
    }
    occurrences.push({ occurrenceIndex: o.occurrenceIndex, measureIndex: o.measureIndex, startMs: o.startMs, endMs: o.endMs });
  }
  return { durationMs: detail.durationMs, occurrences };
}

export function parseNotes(detail: Record<string, unknown> | undefined): PlayerNote[] | null {
  if (!detail || !Array.isArray(detail.notes)) return null;
  const notes: PlayerNote[] = [];
  for (const n of detail.notes) {
    if (!isRecord(n) || !isNum(n.startMs) || !isNum(n.endMs) || !isNum(n.pitch)) return null;
    notes.push({
      startMs: n.startMs,
      endMs: n.endMs,
      pitch: n.pitch,
      occurrenceIndex: isNum(n.occurrenceIndex) ? n.occurrenceIndex : 0,
      measureIndex: isNum(n.measureIndex) ? n.measureIndex : 0,
    });
  }
  return notes;
}

export function parseSeeked(detail: Record<string, unknown> | undefined): SeekedDetail | null {
  if (!detail || !isNum(detail.positionMs)) return null;
  const orNull = (v: unknown) => (isNum(v) ? v : null);
  return {
    positionMs: detail.positionMs,
    occurrenceIndex: orNull(detail.occurrenceIndex),
    measureIndex: orNull(detail.measureIndex),
    measureFraction: orNull(detail.measureFraction),
    source: detail.source === "controls" ? "controls" : "score",
  };
}

/** Talks to one player iframe: events to a listener, queries answered by request id. */
export class ScorePlayerHost {
  private readonly pending = new Map<string, { event: string; resolve: (d: Record<string, unknown>) => void }>();
  private counter = 0;
  private readonly onMessage = (message: MessageEvent) => {
    if (message.origin !== window.location.origin || message.source !== this.frame()?.contentWindow) return;
    const event = parsePlayerEvent(message.data, this.playerId);
    if (!event) return;
    const requestId = event.detail?.requestId;
    if (typeof requestId === "string") {
      const waiting = this.pending.get(requestId);
      if (waiting && waiting.event === event.event) {
        this.pending.delete(requestId);
        waiting.resolve(event.detail ?? {});
        return;
      }
    }
    this.listener(event);
  };

  constructor(
    private readonly frame: () => HTMLIFrameElement | null,
    private readonly playerId: string,
    private readonly listener: (event: PlayerEventMessage) => void,
  ) {
    window.addEventListener("message", this.onMessage);
  }

  dispose() {
    window.removeEventListener("message", this.onMessage);
    this.pending.clear();
  }

  send(command: string, extra: Record<string, unknown> = {}) {
    this.frame()?.contentWindow?.postMessage(
      { type: "ots-player:command", version: 1, playerId: this.playerId, command, ...extra },
      window.location.origin,
    );
  }

  /** A query command; resolves with the answer's detail, rejects after the timeout. */
  request(command: "get-timeline" | "get-note-events", answer: string, timeoutMs = 30_000) {
    const requestId = `q${++this.counter}-${Date.now().toString(36)}`;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`The score player did not answer ${command}`));
      }, timeoutMs);
      this.pending.set(requestId, {
        event: answer,
        resolve: (detail) => {
          window.clearTimeout(timer);
          resolve(detail);
        },
      });
      this.send(command, { requestId });
    });
  }
}

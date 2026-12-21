"use server";

import { getApiBase } from "../../../../../lib/api";
import { getApiAuthHeaders } from "../../../../../lib/authToken";
import type { PerformanceSyncView, PerformanceView, SaveSyncInput } from "../../../../../lib/performances";

export type ActionResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; error: string; version?: number; performanceId?: string };

const workPath = (workId: string) => `${getApiBase()}/works/${encodeURIComponent(workId)}`;
const syncPath = (workId: string, sourceId: string, performanceId: string) =>
  `${workPath(workId)}/sources/${encodeURIComponent(sourceId)}/performances/${encodeURIComponent(performanceId)}/sync`;

async function call<T>(url: string, init: RequestInit = {}): Promise<ActionResult<T>> {
  const headers = { Accept: "application/json", ...(await getApiAuthHeaders()), ...(init.headers ?? {}) };
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, cache: "no-store" });
  } catch {
    return { ok: false, status: 0, error: "The server could not be reached" };
  }
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, value: body as T };
  const message = body && typeof body === "object" ? (body as { message?: unknown }).message : undefined;
  const error = Array.isArray(message) ? message.join("; ") : typeof message === "string" ? message : "";
  const details = body && Array.isArray((body as { errors?: unknown }).errors)
    ? (body as { errors: unknown[] }).errors.filter((e): e is string => typeof e === "string").slice(0, 3)
    : [];
  const version = body && typeof (body as { version?: unknown }).version === "number"
    ? (body as { version: number }).version
    : undefined;
  const performanceId = body && typeof (body as { performanceId?: unknown }).performanceId === "string"
    ? (body as { performanceId: string }).performanceId
    : undefined;
  return {
    ok: false,
    status: res.status,
    error: res.status === 401
      ? "Sign in to do this"
      : [error || `The server answered ${res.status}`, ...details].join(": "),
    ...(version !== undefined ? { version } : {}),
    ...(performanceId ? { performanceId } : {}),
  };
}

export async function listPerformancesAction(workId: string, sourceId: string) {
  return call<PerformanceView[]>(`${workPath(workId)}/performances?sourceId=${encodeURIComponent(sourceId)}`);
}

export async function addPerformanceAction(
  workId: string,
  input: { url: string; performer?: string; recordedYear?: string; startSec?: string },
) {
  return call<PerformanceView>(`${workPath(workId)}/performances`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function getSyncAction(workId: string, sourceId: string, performanceId: string) {
  return call<{ performance: PerformanceView; sync: PerformanceSyncView | null }>(
    syncPath(workId, sourceId, performanceId),
  );
}

export async function saveSyncAction(workId: string, sourceId: string, performanceId: string, input: SaveSyncInput) {
  return call<PerformanceSyncView>(syncPath(workId, sourceId, performanceId), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

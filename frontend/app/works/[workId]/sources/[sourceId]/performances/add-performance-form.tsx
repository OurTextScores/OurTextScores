"use client";

import { useState } from "react";
import type { PerformanceView } from "../../../../../lib/performances";
import { addPerformanceAction } from "./performance-actions";

const field =
  "w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100";

export default function AddPerformanceForm({
  workId,
  onAdded,
  onExisting,
}: {
  workId: string;
  onAdded: (performance: PerformanceView) => void;
  onExisting: (performanceId: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [performer, setPerformer] = useState("");
  const [recordedYear, setRecordedYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="grid gap-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-[2fr_1fr_6rem_auto] sm:items-end"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        const result = await addPerformanceAction(workId, {
          url: url.trim(),
          ...(performer.trim() ? { performer: performer.trim() } : {}),
          ...(recordedYear.trim() ? { recordedYear: recordedYear.trim() } : {}),
        });
        setBusy(false);
        if (result.ok) {
          setUrl("");
          setPerformer("");
          setRecordedYear("");
          onAdded(result.value);
        } else if (result.status === 409 && result.performanceId) {
          setUrl("");
          onExisting(result.performanceId);
        } else {
          setError(result.error);
        }
      }}
    >
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
        YouTube link
        <input className={field} required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />
      </label>
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
        Performer
        <input className={field} value={performer} onChange={(e) => setPerformer(e.target.value)} maxLength={200} placeholder="Optional" />
      </label>
      <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
        Year
        <input className={field} value={recordedYear} onChange={(e) => setRecordedYear(e.target.value)} inputMode="numeric" placeholder="Optional" />
      </label>
      <button
        type="submit"
        disabled={busy || !url.trim()}
        className="rounded bg-cyan-700 hover:bg-cyan-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
      >
        {busy ? "Adding…" : "Add"}
      </button>
      {error && <p role="alert" className="text-sm text-rose-600 sm:col-span-4">{error}</p>}
      <p className="text-xs text-slate-500 sm:col-span-4">
        Add a performance of this work that its owner lets other sites embed. We store only the link, title and channel.
      </p>
    </form>
  );
}

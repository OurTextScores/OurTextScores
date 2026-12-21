import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fetchWorkDetail, getApiBase } from "../../../../../lib/api";
import { getApiAuthHeaders } from "../../../../../lib/authToken";
import { fetchBackendSession } from "../../../../../lib/server-session";
import type { PerformanceView } from "../../../../../lib/performances";
import PerformanceComparison from "./performance-comparison";

type Params = { workId: string; sourceId: string };

async function loadPerformances(workId: string, sourceId: string): Promise<PerformanceView[]> {
  const res = await fetch(
    `${getApiBase()}/works/${encodeURIComponent(workId)}/performances?sourceId=${encodeURIComponent(sourceId)}`,
    { headers: { Accept: "application/json", ...(await getApiAuthHeaders()) }, cache: "no-store" },
  );
  if (!res.ok) return [];
  return (await res.json()) as PerformanceView[];
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  try {
    const work = await fetchWorkDetail(params.workId);
    return { title: `Performances · ${work.title ?? params.workId}` };
  } catch {
    return { title: "Performances" };
  }
}

export default async function PerformancesPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams?: { p?: string };
}) {
  const work = await fetchWorkDetail(params.workId).catch(() => null);
  const source = work?.sources.find((s) => s.sourceId === params.sourceId);
  if (!work || !source) notFound();

  const [performances, session] = await Promise.all([
    loadPerformances(params.workId, params.sourceId),
    fetchBackendSession().catch(() => ({ user: null })),
  ]);
  const title = [work.title ?? `Work ${work.workId}`, source.label].filter(Boolean).join(" · ");

  return (
    <main className="mx-auto flex max-w-[110rem] flex-col gap-4 px-4 py-6">
      <nav className="text-sm">
        <Link href={`/works/${encodeURIComponent(work.workId)}`} className="text-cyan-700 underline dark:text-cyan-400">
          ← {work.title ?? `Work ${work.workId}`}
        </Link>
      </nav>
      <header>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">Performances</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {work.composer ? `${work.composer} · ` : ""}
          {title}. Click a note in the score to hear how each performer plays it.
        </p>
      </header>
      <PerformanceComparison
        workId={work.workId}
        sourceId={source.sourceId}
        revisionId={source.latestRevisionId ?? null}
        title={title}
        initialPerformances={performances}
        initialPerformanceId={searchParams?.p}
        signedIn={Boolean(session.user)}
      />
    </main>
  );
}

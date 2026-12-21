"use client";

import { observedUpload } from "../../lib/observed-upload";

import { useState, Suspense, useTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SourceView, SourceRevisionView, StorageLocator, BackendSessionUser } from "../../lib/api";
import { getPublicApiBase } from "../../lib/api";
import StopPropagation from "../../components/stop-propagation";
import EditSourceForm from "./edit-source-form";
import DeleteSourceButton from "./delete-source-button";
import LazyDetails from "../../components/lazy-details";
import UploadRevisionForm from "./upload-revision-form";
import ScorePlayerPreview from "./score-player-preview";
import { verifySourceAction, removeVerificationAction, flagSourceAction, removeFlagAction, migrateSourceAction } from "./admin-actions";
import { buildPerformUrl, buildScoreEditorLaunchUrl, canonicalScoreUrl, performEnabled } from "./score-editor-launch";

const PUBLIC_API_BASE = getPublicApiBase();

function formatDate(value?: string) {
    if (!value) return "—";
    return new Date(value).toLocaleString();
}

function formatBytes(bytes?: number) {
    if (bytes == null) return "—";
    const units = ["B", "KB", "MB", "GB"];
    let index = 0;
    let size = bytes;
    while (size >= 1024 && index < units.length - 1) {
        size /= 1024;
        index += 1;
    }
    return `${size.toFixed(size < 10 && index > 0 ? 1 : 0)} ${units[index]}`;
}

function AdminActionsPanel({
    workId,
    sourceId,
    source
}: {
    workId: string;
    sourceId: string;
    source: SourceView;
}) {
    const [verifyNote, setVerifyNote] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [migrateError, setMigrateError] = useState<string | null>(null);
    const [migrateUrl, setMigrateUrl] = useState("");
    const [isPending, startTransition] = useTransition();
    const router = useRouter();

    const handleVerify = () => {
        setError(null);
        startTransition(async () => {
            try {
                await verifySourceAction(workId, sourceId, verifyNote.trim() || undefined);
            } catch (err: any) {
                setError(err.message || "Failed to verify source");
            }
        });
    };

    const handleRemoveVerification = () => {
        setError(null);
        startTransition(async () => {
            try {
                await removeVerificationAction(workId, sourceId);
            } catch (err: any) {
                setError(err.message || "Failed to remove verification");
            }
        });
    };

    const handleMigrate = () => {
        if (!migrateUrl.trim()) {
            setMigrateError("IMSLP URL is required");
            return;
        }
        setMigrateError(null);
        startTransition(async () => {
            try {
                const result = await migrateSourceAction(workId, sourceId, migrateUrl.trim());
                if (result?.newWorkId && result?.newSourceId) {
                    router.push(`/works/${encodeURIComponent(result.newWorkId)}?source=${encodeURIComponent(result.newSourceId)}`);
                } else if (result?.newWorkId) {
                    router.push(`/works/${encodeURIComponent(result.newWorkId)}`);
                }
            } catch (err: any) {
                setMigrateError(err.message || "Failed to migrate source");
            }
        });
    };

    return (
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/30">
            <h3 className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Admin Actions</h3>
            {error && (
                <div className="mb-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                    {error}
                </div>
            )}
            <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    Source Verification
                </p>
                {source.adminVerified ? (
                    <div className="space-y-2">
                        <div className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200">
                            <p className="font-semibold">✅ Verified</p>
                            {source.adminVerificationNote && (
                                <p className="mt-1 text-xs">Note: {source.adminVerificationNote}</p>
                            )}
                            {source.adminVerifiedAt && (
                                <p className="mt-1 text-xs">
                                    {new Date(source.adminVerifiedAt).toLocaleString()}
                                </p>
                            )}
                        </div>
                        <button
                            onClick={handleRemoveVerification}
                            disabled={isPending}
                            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            <span aria-hidden="true">× </span>
                            Remove Verification
                        </button>
                    </div>
                ) : (
                    <div className="space-y-2">
                        <input
                            type="text"
                            placeholder="Optional note..."
                            value={verifyNote}
                            onChange={(e) => setVerifyNote(e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-500"
                        />
                        <button
                            onClick={handleVerify}
                            disabled={isPending}
                            className="w-full rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200 dark:hover:bg-emerald-900"
                        >
                            <span aria-hidden="true">✓ </span>
                            Verify Source
                        </button>
                    </div>
                )}
            </div>
            <div className="mt-4 space-y-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                    Migrate Source
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                    Move this source (and all revisions) to a different IMSLP work. This generates a new source ID.
                </p>
                {migrateError && (
                    <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                        {migrateError}
                    </div>
                )}
                <input
                    type="text"
                    placeholder="https://imslp.org/wiki/Work_Title"
                    value={migrateUrl}
                    onChange={(e) => setMigrateUrl(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-500"
                />
                <button
                    onClick={handleMigrate}
                    disabled={isPending}
                    className="w-full rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-700 transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-200 dark:hover:bg-amber-900/60"
                >
                    <span aria-hidden="true">→ </span>
                    Migrate Source
                </button>
            </div>
        </div>
    );
}

function ReferencePdfUploadPanel({
    workId,
    sourceId
}: {
    workId: string;
    sourceId: string;
}) {
    const [file, setFile] = useState<File | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [isPending, startTransition] = useTransition();
    const router = useRouter();

    const handleUpload = () => {
        if (!file) {
            setError("Please select a PDF file.");
            return;
        }
        setError(null);
        startTransition(async () => {
            try {
                const form = new FormData();
                form.append("referencePdf", file);
                const res = await observedUpload(
                    `/api/proxy/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/reference.pdf`,
                    {
                        method: "POST",
                        body: form,
                        cache: "no-store"
                    }
                );

                if (res.status === 401) {
                    throw new Error("Sign in required");
                }
                if (!res.ok) {
                    const text = await res.text();
                    let message = "Failed to upload reference PDF";
                    try {
                        const json = JSON.parse(text);
                        message = json.message || json.error || message;
                    } catch {
                        if (text && text.length < 200) message = text;
                    }
                    throw new Error(message);
                }

                setFile(null);
                router.refresh();
            } catch (err: any) {
                setError(err.message || "Failed to upload reference PDF");
            }
        });
    };

    return (
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-4 dark:border-slate-800 dark:bg-slate-900/30">
            <h3 className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Reference PDF</h3>
            <p className="mb-3 text-xs text-slate-600 dark:text-slate-400">
                Upload a reference PDF that matches the IMSLP hash. This can only be done once.
            </p>
            {error && (
                <div className="mb-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                    {error}
                </div>
            )}
            <div className="flex flex-col gap-2">
                <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                    className="text-sm text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-slate-200 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-300 dark:text-slate-200 dark:file:bg-slate-700 dark:file:text-slate-100 dark:hover:file:bg-slate-600"
                />
                {file && (
                    <span className="text-xs text-slate-500 dark:text-slate-400">{file.name}</span>
                )}
                <button
                    onClick={handleUpload}
                    disabled={isPending}
                    className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                    <span aria-hidden="true">↑ </span>
                    Upload Reference PDF
                </button>
            </div>
        </div>
    );
}

function FlagSourcePanel({
    workId,
    sourceId,
    source,
    isAdmin
}: {
    workId: string;
    sourceId: string;
    source: SourceView;
    isAdmin: boolean;
}) {
    const [flagReason, setFlagReason] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [isPending, startTransition] = useTransition();

    const handleFlag = () => {
        if (!flagReason.trim()) {
            setError("Flag reason is required");
            return;
        }
        setError(null);
        startTransition(async () => {
            try {
                await flagSourceAction(workId, sourceId, flagReason.trim());
            } catch (err: any) {
                setError(err.message || "Failed to flag source");
            }
        });
    };

    const handleRemoveFlag = () => {
        setError(null);
        startTransition(async () => {
            try {
                await removeFlagAction(workId, sourceId);
            } catch (err: any) {
                setError(err.message || "Failed to remove flag");
            }
        });
    };

    return (
        <div className="border-t border-slate-200 px-5 py-4 dark:border-slate-800">
            <h3 className="mb-3 text-sm font-semibold text-slate-800 dark:text-slate-200">Report Issue</h3>
            {error && (
                <div className="mb-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                    {error}
                </div>
            )}
            <div className="space-y-2">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                    Flag this source if it contains inappropriate content, is not a valid transcription, or violates terms of use.
                </p>
                {source.adminFlagged ? (
                    <div className="space-y-2">
                        <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-200">
                            <p className="font-semibold">⚠️ Flagged for Review</p>
                            {source.adminFlagReason && (
                                <p className="mt-1 text-xs">Reason: {source.adminFlagReason}</p>
                            )}
                            {source.adminFlaggedAt && (
                                <p className="mt-1 text-xs">
                                    {new Date(source.adminFlaggedAt).toLocaleString()}
                                </p>
                            )}
                        </div>
                        {isAdmin && (
                            <button
                                onClick={handleRemoveFlag}
                                disabled={isPending}
                                className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                            >
                                <span aria-hidden="true">× </span>
                                Remove Flag
                            </button>
                        )}
                    </div>
                ) : (
                    <div className="space-y-2">
                        <input
                            type="text"
                            placeholder="Reason for flagging (required)..."
                            value={flagReason}
                            onChange={(e) => setFlagReason(e.target.value)}
                            className="w-full rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder-slate-500"
                        />
                        <button
                            onClick={handleFlag}
                            disabled={isPending}
                            className="w-full rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-700 dark:bg-rose-900/50 dark:text-rose-200 dark:hover:bg-rose-900"
                        >
                            <span aria-hidden="true">! </span>
                            Flag for Review
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

function StorageBadge({
    label,
    kind,
    locator,
    workId,
    sourceId,
    revisionId,
    missingText,
    validationStatus
}: {
    label: string;
    kind: 'normalizedMxl' | 'canonicalXml' | 'pdf' | 'mscz' | 'krn' | 'abc' | 'mei' | 'mnx' | 'referencePdf' | 'manifest';
    locator?: StorageLocator;
    workId: string;
    sourceId: string;
    revisionId?: string;
    missingText?: string;
    validationStatus?: string;
}) {
    if (!locator) {
        let text = missingText;
        if (!text) {
            text = validationStatus === 'pending' ? 'pending' : 'unavailable';
        }
        return (
            <span className="rounded bg-slate-100 px-3 py-1 text-xs text-slate-500 ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700">
                {label}: {text}
            </span>
        );
    }

    let href = '';
    const r = revisionId ? `?r=${encodeURIComponent(revisionId)}` : '';
    switch (kind) {
        case 'normalizedMxl':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/normalized.mxl${r}`;
            break;
        case 'canonicalXml':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/canonical.xml${r}`;
            break;
        case 'pdf':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/score.pdf${r}`;
            break;
        case 'mscz':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/score.mscz${r}`;
            break;
        case 'krn':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/score.krn${r}`;
            break;
        case 'abc':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/score.abc${r}`;
            break;
        case 'mei':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/score.mei${r}`;
            break;
        case 'mnx':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/score.mnx${r}`;
            break;
        case 'referencePdf':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/reference.pdf`;
            break;
        case 'manifest':
            href = `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(sourceId)}/manifest.json${r}`;
            break;
    }

    const content = (
        <>
            <span className="font-semibold text-slate-700 dark:text-slate-200">{label}</span>
            <span className="text-slate-500 dark:text-slate-400">• {formatBytes(locator.sizeBytes)}</span>
        </>
    );

    return href ? (
        <Link
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded bg-cyan-50 px-3 py-1 text-xs text-cyan-700 ring-1 ring-cyan-200 transition hover:bg-cyan-100 dark:bg-cyan-500/20 dark:text-cyan-200 dark:ring-cyan-400/40 dark:hover:bg-cyan-500/30"
        >
            {content}
        </Link>
    ) : (
        <span className="rounded bg-slate-100 px-3 py-1 text-xs text-slate-700 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
            {content}
        </span>
    );
}

function MenuLink({ href, children }: { href: string; children: React.ReactNode }) {
    return (
        <Link
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
        >
            {children}
        </Link>
    );
}

export default function SourceCard({
    source,
    workId,
    workTitle,
    composer,
    imslpPermalink,
    currentUser,
    watchControlsSlot,
    branchesPanelSlot,
    autoOpen = false,
    recommended = false,
    startOpen = false,
}: {
    source: SourceView;
    workId: string;
    workTitle?: string;
    composer?: string;
    imslpPermalink?: string;
    currentUser: BackendSessionUser | null;
    watchControlsSlot: React.ReactNode;
    branchesPanelSlot: React.ReactNode;
    autoOpen?: boolean;
    recommended?: boolean;
    /** Open the card without badging it: the only source of a work. */
    startOpen?: boolean;
    autoOpenPanel?: "source-pdf";
}) {
    const [isOpen, setIsOpen] = useState(false);
    const [isSourcePdfOpen, setIsSourcePdfOpen] = useState(false);

    // The card body is client-only: it formats dates in the reader's locale and builds absolute
    // URLs from window.location, neither of which the server can reproduce. So a card that
    // starts open (the first source of a work, or a source deep link) opens after mount rather
    // than in the server HTML, where its text would not match what the browser renders.
    useEffect(() => {
        if (startOpen || recommended || autoOpen) setIsOpen(true);
        // A deep link also opens the source PDF.
        if (autoOpen && source.derivatives?.pdf) setIsSourcePdfOpen(true);
    }, [autoOpen, recommended, startOpen, source.derivatives?.pdf]);
    const latest = source.revisions[0];
    const initialBranches = Array.from(new Set(["trunk", ...source.revisions.map((r: any) => r.fossilBranch).filter(Boolean)]));
    const isOwner =
        !!currentUser &&
        !!(source as any).provenance?.uploadedByUserId &&
        currentUser.userId === (source as any).provenance.uploadedByUserId;
    const isAdmin = Array.isArray(currentUser?.roles) && (currentUser.roles as string[]).includes("admin");

    const canUploadReferencePdf = (isAdmin || isOwner) && !source.hasReferencePdf;

    // Check if source has revisions from multiple users
    const distinctCreators = Array.from(
        new Set(
            source.revisions
                .map((r: any) => r.createdBy)
                .filter((id: any) => id && id !== 'system')
        )
    );
    const hasMultipleCreators = distinctCreators.length > 1;

    // Can only delete if:
    // 1. Admin (always allowed), OR
    // 2. Owner/sole creator AND no revisions from other users
    const canDeleteSource = isAdmin || (isOwner && !hasMultipleCreators);

    const fileHref = (file: string) =>
        `${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/${file}`;
    const hasDownloads = Boolean(
        source.derivatives?.normalizedMxl ||
        source.derivatives?.mscz ||
        source.derivatives?.pdf ||
        source.derivatives?.krn ||
        source.derivatives?.abc ||
        source.derivatives?.mei ||
        source.derivatives?.mnx ||
        source.hasReferencePdf
    );

    return (
        <article
            id={`source-${source.sourceId}`}
            className="rounded-xl bg-white shadow-sm ring-1 ring-slate-900/5 transition-all duration-300 hover:shadow-xl dark:bg-midnight-900/50 dark:shadow-none dark:ring-white/10"
        >
            <div
                data-testid="source-card-header"
                className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800 md:flex-row md:items-center md:justify-between cursor-pointer"
                onClick={() => setIsOpen(!isOpen)}
            >
                <div className="flex items-start gap-4">
                    {source.derivatives?.thumbnail && (
                        <div className="group relative shrink-0">
                            <div className="h-20 w-14 overflow-hidden rounded border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                    src={`${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/thumbnail.png`}
                                    alt={`Thumbnail for ${source.label}`}
                                    className="h-full w-full object-cover"
                                />
                            </div>
                            <div className="pointer-events-none absolute left-full top-0 z-30 hidden translate-x-3 rounded-lg border border-slate-200 bg-white p-1 shadow-xl group-hover:block dark:border-slate-700 dark:bg-slate-900">
                                <img
                                    src={`${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/thumbnail.png`}
                                    alt={`Thumbnail for ${source.label}`}
                                    className="h-auto w-[300px] max-w-[300px] object-cover"
                                />
                            </div>
                        </div>
                    )}
                    <div>
                        <h2 className="text-xl font-semibold flex items-center gap-2">
                            <span className={`text-slate-400 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}>▶</span>
                            {source.label}
                            {recommended && (
                                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300">
                                    Recommended
                                </span>
                            )}
                        </h2>
                        {source.provenance?.uploadedByUsername && (
                            <StopPropagation className="pl-6">
                                <Link
                                    href={`/users/${encodeURIComponent(source.provenance.uploadedByUsername)}`}
                                    className="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-indigo-300 transition hover:bg-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300 dark:ring-indigo-400/40 dark:hover:bg-indigo-500/30"
                                >
                                    {source.provenance.uploadedByUsername}
                                </Link>
                            </StopPropagation>
                        )}
                        {isOpen && (
                            <>
                                <p className="text-sm text-slate-600 dark:text-slate-400 pl-6">
                                    Original filename: {source.originalFilename || "—"}
                                </p>
                                {source.description && (
                                    <p className="text-sm text-slate-700 dark:text-slate-300 pl-6">{source.description}</p>
                                )}
                                <StopPropagation className="mt-2 pl-6">
                                    <EditSourceForm
                                        workId={workId}
                                        sourceId={source.sourceId}
                                        initial={{ label: source.label, description: source.description }}
                                    />
                                </StopPropagation>
                                {source.license && (
                                    <StopPropagation className="mt-2 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 pl-6">
                                        <span className="font-semibold">License:</span>
                                        {source.license === 'Other' && source.licenseUrl ? (
                                            <a
                                                href={source.licenseUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-cyan-600 underline-offset-2 hover:underline dark:text-cyan-400"
                                            >
                                                {source.license} →
                                            </a>
                                        ) : source.license.startsWith('CC') ? (
                                            <a
                                                href={`https://creativecommons.org/licenses/${source.license.toLowerCase().replace('cc-', '').replace('-4.0', '')}/4.0/`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="text-cyan-600 underline-offset-2 hover:underline dark:text-cyan-400"
                                            >
                                                {source.license} →
                                            </a>
                                        ) : (
                                            <span>{source.license}</span>
                                        )}
                                        {source.licenseAttribution && (
                                            <span className="text-slate-500 dark:text-slate-500">
                                                · Attribution: {source.licenseAttribution}
                                            </span>
                                        )}
                                    </StopPropagation>
                                )}
                            </>
                        )}
                    </div>
                </div>
                <StopPropagation className="flex flex-wrap items-center gap-2 pl-6 md:pl-0">
                    {source.adminVerified && (
                        <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-emerald-700 ring-1 ring-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:ring-emerald-400/40" title={source.adminVerificationNote || 'Verified by admin'}>
                            ✅ Admin Verified
                        </span>
                    )}
                    {source.adminFlagged && (
                        <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-rose-700 ring-1 ring-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:ring-rose-400/40" title={source.adminFlagReason || 'Flagged for deletion by admin'}>
                            ⚠️ Flagged for Deletion
                        </span>
                    )}
                    {(source.projectBadges ?? []).slice(0, 2).map((project) => (
                        <Link
                            key={project.projectId}
                            href={`/projects/${encodeURIComponent(project.projectId)}`}
                            className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-violet-700 ring-1 ring-violet-200 transition hover:bg-violet-100 dark:bg-violet-500/20 dark:text-violet-200 dark:ring-violet-400/40 dark:hover:bg-violet-500/30"
                        >
                            {project.title}
                        </Link>
                    ))}
                    {(source.projectBadges?.length ?? 0) > 2 && (
                        <span className="rounded-full bg-violet-50 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-violet-700 ring-1 ring-violet-200 dark:bg-violet-500/20 dark:text-violet-200 dark:ring-violet-400/40">
                            +{(source.projectBadges?.length ?? 0) - 2}
                        </span>
                    )}
                    {source.derivatives?.normalizedMxl && (
                    <button
                            onClick={() => {
                                const canonicalUrl = canonicalScoreUrl({
                                    apiBase: PUBLIC_API_BASE,
                                    workId,
                                    sourceId: source.sourceId,
                                });
                                const editorUrl = buildScoreEditorLaunchUrl({
                                    scoreUrl: canonicalUrl,
                                    launchContext: {
                                        source: 'ourtextscores',
                                        workId,
                                        sourceId: source.sourceId,
                                        branchName: latest?.fossilBranch || 'trunk',
                                        revisionId: latest?.revisionId,
                                        sourceType: source.sourceType,
                                        sourceLabel: source.label,
                                        workTitle,
                                        composer,
                                        imslpUrl: imslpPermalink,
                                        canonicalXmlUrl: canonicalUrl,
                                    },
                                });
                                window.open(editorUrl, '_blank');
                            }}
                            className="rounded border border-cyan-300 bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-700 transition hover:bg-cyan-100 dark:border-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-200 dark:hover:bg-cyan-900"
                        >
                            <span aria-hidden="true">✎ </span>
                            Open Score in Editor
                        </button>
                    )}
                    {source.derivatives?.normalizedMxl && performEnabled() && (
                        <button
                            onClick={() => {
                                const canonicalUrl = canonicalScoreUrl({
                                    apiBase: PUBLIC_API_BASE,
                                    workId,
                                    sourceId: source.sourceId,
                                });
                                window.open(buildPerformUrl(canonicalUrl), '_blank');
                            }}
                            title="Read this score on stage: page turns, half pages, annotations, setlists (iPad)"
                            className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            <span aria-hidden="true">♪ </span>
                            Perform
                        </button>
                    )}
                    {source.derivatives?.canonicalXml && (
                        <Link
                            href={`/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/performances`}
                            data-testid="source-performances-link"
                            title="Compare YouTube performances of this work against this score"
                            className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                            <span aria-hidden="true">▶ </span>
                            Performances
                        </Link>
                    )}
                    {hasDownloads && (
                        <details className="relative">
                            <summary className="cursor-pointer list-none rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
                                <span aria-hidden="true">↓ </span>
                                Download <span aria-hidden="true">▾</span>
                            </summary>
                            <div className="absolute right-0 z-20 mt-1 flex w-52 flex-col rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                                {source.derivatives?.normalizedMxl && (
                                    <MenuLink href={fileHref('normalized.mxl')}>Download MXL</MenuLink>
                                )}
                                {source.derivatives?.mscz && (
                                    <MenuLink href={fileHref('score.mscz')}>Download MSCZ</MenuLink>
                                )}
                                {source.derivatives?.pdf && (
                                    <MenuLink href={fileHref('score.pdf')}>Download Source PDF</MenuLink>
                                )}
                                {source.derivatives?.krn && (
                                    <MenuLink href={fileHref('score.krn')}>Download KRN</MenuLink>
                                )}
                                {source.derivatives?.abc && (
                                    <MenuLink href={fileHref('score.abc')}>Download ABC</MenuLink>
                                )}
                                {source.derivatives?.mei && (
                                    <MenuLink href={fileHref('score.mei')}>Download MEI</MenuLink>
                                )}
                                {source.derivatives?.mnx && (
                                    <MenuLink href={fileHref('score.mnx')}>Download MNX</MenuLink>
                                )}
                                {source.hasReferencePdf && (
                                    <MenuLink href={fileHref('reference.pdf')}>Download Reference PDF</MenuLink>
                                )}
                            </div>
                        </details>
                    )}
                    {/* Watch toggle */}
                    {watchControlsSlot}
                    {canDeleteSource && (
                        <DeleteSourceButton workId={workId} sourceId={source.sourceId} />
                    )}
                </StopPropagation>
            </div>

            {isOpen && (
                <div data-testid="source-card-body">
                    {latest && (
                        /*
                            The score itself, engraved by MuseScore — the same
                            engine the editor and the scanner comparator use.
                            `LazyDetails` mounts the frame only once the reader
                            asks for it, so a work with a dozen sources does not
                            start a dozen score engines on expand.
                        */
                        <LazyDetails
                            unmountOnClose
                            open
                            className="border-b border-slate-200 px-5 py-3 dark:border-slate-800"
                            summary={
                                <summary className="cursor-pointer text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                                    Preview score
                                    <span className="ml-2 font-normal text-slate-500 dark:text-slate-400">
                                        live from the current canonical XML
                                    </span>
                                </summary>
                            }
                        >
                            <div className="mt-3">
                                <ScorePlayerPreview
                                    scoreUrl={canonicalScoreUrl({
                                        apiBase: PUBLIC_API_BASE,
                                        workId,
                                        sourceId: source.sourceId,
                                    })}
                                    sourceId={source.sourceId}
                                    title={`Playback of ${source.label || source.sourceId}`}
                                />
                            </div>
                        </LazyDetails>
                    )}
                    {latest && (
                        <details className="group border-b border-slate-200 dark:border-slate-800">
                            <summary className="cursor-pointer px-5 py-3 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/50">
                                Revision &amp; file details
                                <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                                    latest #{latest.sequenceNumber}
                                </span>
                            </summary>
                        <div className="flex flex-col gap-4 px-5 py-4 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300 md:flex-row md:items-start md:justify-between">
                            <div>
                                <p>
                                    Latest revision: <span className="font-mono text-cyan-700 dark:text-cyan-300">#{latest.sequenceNumber}</span>
                                </p>
                                <p className="text-slate-600 dark:text-slate-400">{formatDate(latest.createdAt as unknown as string)}</p>
                            </div>
                            <div className="flex flex-wrap gap-2 text-xs">
                                <StorageBadge
                                    label="Canonical XML"
                                    kind="canonicalXml"
                                    locator={latest.derivatives?.canonicalXml}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="MXL"
                                    kind="normalizedMxl"
                                    locator={latest.derivatives?.normalizedMxl}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="PDF"
                                    kind="pdf"
                                    locator={latest.derivatives?.pdf}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="MSCZ"
                                    kind="mscz"
                                    locator={latest.derivatives?.mscz}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="KRN"
                                    kind="krn"
                                    locator={latest.derivatives?.krn}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="ABC"
                                    kind="abc"
                                    locator={latest.derivatives?.abc}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="MEI"
                                    kind="mei"
                                    locator={latest.derivatives?.mei}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                <StorageBadge
                                    label="MNX"
                                    kind="mnx"
                                    locator={latest.derivatives?.mnx}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                                {source.hasReferencePdf && (
                                    <StorageBadge
                                        label="Reference PDF"
                                        kind="referencePdf"
                                        locator={
                                            latest.derivatives?.referencePdf ??
                                            source.derivatives?.referencePdf ??
                                            source.revisions.find((r) => r.derivatives?.referencePdf)?.derivatives?.referencePdf
                                        }
                                        workId={workId}
                                        sourceId={source.sourceId}
                                        revisionId={latest.revisionId}
                                        validationStatus={latest.validation.status}
                                    />
                                )}
                                <StorageBadge
                                    label="Manifest"
                                    kind="manifest"
                                    locator={latest.manifest}
                                    workId={workId}
                                    sourceId={source.sourceId}
                                    revisionId={latest.revisionId}
                                    validationStatus={latest.validation.status}
                                />
                            </div>
                        </div>
                        </details>
                    )}

                    <div className="border-t border-slate-200 px-5 py-4 dark:border-slate-800">
                        {branchesPanelSlot}
                    </div>

                    {source.hasReferencePdf && (
                        <LazyDetails
                            className="group border-t border-slate-200 dark:border-slate-800"
                            summary={
                                <summary className="cursor-pointer px-5 py-3 text-sm text-slate-700 transition hover:bg-slate-100 group-open:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/40 dark:group-open:text-slate-100">
                                    Browse Reference
                                </summary>
                            }
                        >
                            <div className="px-5 pb-5">
                                <object
                                    data={`${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/reference.pdf`}
                                    type="application/pdf"
                                    className="h-[800px] w-full rounded border border-slate-200 dark:border-slate-700"
                                >
                                    <p className="p-4 text-sm text-slate-600 dark:text-slate-400">
                                        Your browser does not support PDF viewing.{' '}
                                        <a
                                            href={`${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/reference.pdf`}
                                            className="text-primary-600 hover:underline dark:text-primary-400"
                                            download
                                        >
                                            Download Reference PDF
                                        </a>
                                    </p>
                                </object>
                            </div>
                        </LazyDetails>
                    )}

                    {source.derivatives?.pdf && (
                        <LazyDetails
                            className="group border-t border-slate-200 dark:border-slate-800"
                            open={isSourcePdfOpen}
                            onToggle={(event) => setIsSourcePdfOpen(event.currentTarget.open)}
                            summary={
                                <summary className="cursor-pointer px-5 py-3 text-sm text-slate-700 transition hover:bg-slate-100 group-open:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/40 dark:group-open:text-slate-100">
                                    Generated PDF
                                    {/*
                                        Named and dated because this and the
                                        preview above are two renderings of the
                                        same source, and only one of them is
                                        necessarily current. The PDF is
                                        engraved by MuseScore when the
                                        derivative pipeline runs; a revision
                                        uploaded since then is not in it.
                                    */}
                                    <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                                        rendered {formatDate(source.derivatives?.pdf?.lastModifiedAt)}
                                    </span>
                                </summary>
                            }
                        >
                            <div className="px-5 pb-5">
                                <object
                                    data={`${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/score.pdf${source.latestRevisionId ? `?r=${encodeURIComponent(source.latestRevisionId)}` : ''}`}
                                    type="application/pdf"
                                    className="h-[800px] w-full rounded border border-slate-200 dark:border-slate-700"
                                >
                                    <p className="p-4 text-sm text-slate-600 dark:text-slate-400">
                                        Your browser does not support PDF viewing.{' '}
                                        <a
                                            href={`${PUBLIC_API_BASE}/works/${encodeURIComponent(workId)}/sources/${encodeURIComponent(source.sourceId)}/score.pdf${source.latestRevisionId ? `?r=${encodeURIComponent(source.latestRevisionId)}` : ''}`}
                                            className="text-primary-600 hover:underline dark:text-primary-400"
                                            download
                                        >
                                            Download Generated PDF
                                        </a>
                                    </p>
                                </object>
                            </div>
                        </LazyDetails>
                    )}

                    {currentUser ? (
                        <details className="group border-t border-slate-200 dark:border-slate-800">
                            <summary className="cursor-pointer px-5 py-3 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/50">
                                Contribute to this source
                                <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                                    upload a revision{canUploadReferencePdf ? ", add reference PDF" : ""}, report an issue{isAdmin ? ", admin" : ""}
                                </span>
                            </summary>
                    <div className="border-t border-slate-200 px-5 py-4 dark:border-slate-800">
                        <h3 className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-200">Upload a new revision</h3>
                        <UploadRevisionForm
                            workId={workId}
                            sourceId={source.sourceId}
                            defaultBranch={(source.revisions[0]?.fossilBranch as any) ?? 'trunk'}
                            initialBranches={initialBranches}
                            imslpPermalink={imslpPermalink}
                        />
                    </div>
                    {canUploadReferencePdf && (
                        <ReferencePdfUploadPanel
                            workId={workId}
                            sourceId={source.sourceId}
                        />
                    )}
                    {isAdmin && (
                        <AdminActionsPanel
                            workId={workId}
                            sourceId={source.sourceId}
                            source={source}
                        />
                    )}
                    {currentUser && (
                        <FlagSourcePanel
                            workId={workId}
                            sourceId={source.sourceId}
                            source={source}
                            isAdmin={isAdmin}
                        />
                    )}
                        </details>
                    ) : (
                        <p className="border-t border-slate-200 px-5 py-4 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
                            <Link href="/signin" className="font-semibold text-emerald-700 hover:underline dark:text-emerald-400">
                                Sign in
                            </Link>{' '}
                            to upload a revision, rate, or comment.
                        </p>
                    )}
                </div>
            )}
        </article>
    );
}

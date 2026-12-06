"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import {
  CheckCircle2,
  ChevronDown,
  FileText,
  FileUp,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  UploadCloud,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { apiBaseUrl, isRemoteEnabled } from "@/lib/chat/remote-engine";
import { ACCEPTED_TYPES, MAX_UPLOAD_MB, ingestWithProgress, readJson, type IngestProgress } from "@/lib/api";
import { AppShell } from "@/components/layout/app-shell";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";

interface SourceRow {
  source: string;
  origin: string;
  chunks: number;
  timestamp: string;
}

interface SecurityRow {
  logId: string;
  document: string;
  flagType: string;
  flaggedText: string;
  actionTaken: string;
  timestamp: string;
}

interface UploadJob {
  id: string;
  name: string;
  size: number;
  progress: number;
  state: "uploading" | "indexing" | "done" | "failed";
  /** While indexing: what the backend is doing, e.g. "Reading pages · 3 of 12". */
  stage?: string;
  detail?: string;
  /** Pages the backend says to check (low OCR confidence, nothing found). */
  warnings?: string[];
}

const STAGE_LABELS: Record<string, string> = {
  queued: "Waiting for the reader",
  starting: "Starting",
  "checking for hidden text": "Checking for hidden text",
  "reading pages": "Reading pages",
  "reading document": "Reading the document",
  "reading image": "Reading the image",
  indexing: "Indexing",
};

function stageLabel(progress: IngestProgress): string {
  const label = STAGE_LABELS[progress.stage ?? ""] ?? "Checking and indexing";
  return progress.total && progress.total > 1 ? `${label} · ${progress.done ?? 0} of ${progress.total}` : label;
}

type OriginFilter = "all" | "upload" | "corpus";

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const SECTION = "rounded-2xl border border-bone/80 bg-surface";

export default function DocumentsPage() {
  const remote = isRemoteEnabled();
  const toast = useToast();
  const [sources, setSources] = useState<SourceRow[] | null>(null);
  const [security, setSecurity] = useState<SecurityRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState("");
  const [origin, setOrigin] = useState<OriginFilter>("all");
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [flagFilter, setFlagFilter] = useState<string>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    if (!remote) return;
    try {
      const [sourceBody, securityBody] = await Promise.all([
        fetch(`${apiBaseUrl()}/sources`).then((r) => readJson<{ sources: SourceRow[] }>(r)),
        fetch(`${apiBaseUrl()}/security/log?limit=200`).then((r) => readJson<{ entries: SecurityRow[] }>(r)),
      ]);
      setSources(sourceBody.sources);
      setSecurity(securityBody.entries);
      setLoadError(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load the library.");
      setSources((current) => current ?? []);
    }
  }, [remote]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const updateJob = (id: string, patch: Partial<UploadJob>) =>
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...patch } : job)));

  async function uploadFiles(files: File[]) {
    const queued = files.map((file) => ({
      file,
      job: {
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        size: file.size,
        progress: 0,
        state: "uploading" as const,
      },
    }));
    setJobs((current) => [...queued.map((item) => item.job), ...current].slice(0, 8));

    // One at a time: the backend reads one document at a time (layout and OCR models) and
    // reloads its retriever after each file.
    let indexed = 0;
    for (const { file, job } of queued) {
      if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
        updateJob(job.id, { state: "failed", detail: `Larger than ${MAX_UPLOAD_MB} MB` });
        continue;
      }
      try {
        const report = await ingestWithProgress(apiBaseUrl(), file, (progress) =>
          updateJob(
            job.id,
            progress.phase === "uploading"
              ? { progress: progress.fraction, state: "uploading" }
              : { progress: progress.fraction, state: "indexing", stage: stageLabel(progress) },
          ),
        );
        const quarantined = Object.values(report.quarantined).reduce((sum, count) => sum + count, 0);
        const pages = report.pages.length;
        indexed += 1;
        updateJob(job.id, {
          state: "done",
          progress: 1,
          detail: [
            `${report.chunks} chunks`,
            pages > 1 ? `${pages} pages` : null,
            report.ocrPages ? `${report.ocrPages === pages && pages ? "read by OCR" : `${report.ocrPages} read by OCR`}` : null,
            quarantined ? `${quarantined} hidden or unsafe passages quarantined` : null,
            report.metadataStripped ? "metadata removed" : null,
          ]
            .filter(Boolean)
            .join(" · "),
          warnings: report.warnings,
        });
      } catch (error) {
        updateJob(job.id, { state: "failed", detail: error instanceof Error ? error.message : "Upload failed" });
      }
    }
    await refresh();
    const failed = queued.length - indexed;
    if (failed === 0) toast({ title: indexed === 1 ? `Indexed ${queued[0].file.name}` : `Indexed ${indexed} files` });
    else toast({ title: `${failed} of ${queued.length} uploads failed`, description: "See the list for details.", tone: "error" });
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const files = [...event.dataTransfer.files];
    if (files.length) void uploadFiles(files);
  };

  const library = sources ?? [];
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return library.filter(
      (row) => (origin === "all" || row.origin === origin) && row.source.toLowerCase().includes(needle),
    );
  }, [library, origin, search]);
  const deletable = shown.filter((row) => row.origin === "upload");
  const allSelected = deletable.length > 0 && deletable.every((row) => selected.includes(row.source));
  const totalChunks = library.reduce((sum, row) => sum + row.chunks, 0);

  async function deleteSelected() {
    setDeleting(true);
    const failures: string[] = [];
    for (const source of selected) {
      try {
        await readJson(await fetch(`${apiBaseUrl()}/sources/${encodeURIComponent(source)}`, { method: "DELETE" }));
      } catch {
        failures.push(source);
      }
    }
    setDeleting(false);
    setConfirmOpen(false);
    setSelected(failures);
    await refresh();
    if (failures.length) toast({ title: `Could not delete ${failures.length} of them`, tone: "error" });
    else toast({ title: "Documents deleted" });
  }

  const flagTypes = useMemo(() => [...new Set(security.map((entry) => entry.flagType))].sort(), [security]);
  const shownFlags = flagFilter === "all" ? security : security.filter((entry) => entry.flagType === flagFilter);

  if (!remote) {
    return (
      <AppShell title="Documents" description="The library your questions are answered from.">
        <div className={cn(SECTION, "p-6")}>
          <p className="text-sm leading-relaxed text-navy/75">
            Document upload needs the CGSO-RAG API. Set <code className="font-mono">NEXT_PUBLIC_API_BASE_URL</code> in{" "}
            <code className="font-mono">frontend/.env.local</code> and restart the web app. The in-browser demo answers
            from a small built-in set of passages instead.
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Documents"
      description="Every document is checked before it becomes searchable. Anything that looks like an injected instruction is quarantined instead of indexed."
      actions={
        <Button variant="outline" size="sm" onClick={() => void refresh()}>
          <RefreshCw aria-hidden="true" className="size-3.5" />
          Refresh
        </Button>
      }
    >
      <div className="space-y-6">
        {/* ---------- upload */}
        <section aria-labelledby="upload-heading" className={cn(SECTION, "p-5 sm:p-6")}>
          <h2 id="upload-heading" className="text-sm font-semibold text-navy">
            Add documents
          </h2>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "mt-4 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors",
              dragging ? "border-coral bg-coral-soft/50" : "border-navy/15 bg-cream/40",
            )}
          >
            <UploadCloud aria-hidden="true" className={cn("size-8", dragging ? "text-coral-deep" : "text-navy/40")} />
            <p className="mt-3 text-sm font-medium text-navy">Drop files here</p>
            <p className="mt-1 text-xs text-ink-muted">
              PDF, DOCX, PPTX, HTML, TXT, MD, CSV, XLSX, PNG or JPG · up to {MAX_UPLOAD_MB} MB each
            </p>
            <Button size="sm" className="mt-4" onClick={() => fileRef.current?.click()}>
              <FileUp aria-hidden="true" className="size-4" />
              Choose files
            </Button>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={ACCEPTED_TYPES}
              className="hidden"
              aria-label="Documents to upload"
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                if (files.length) void uploadFiles(files);
              }}
            />
          </div>
          <p className="mt-3 text-xs text-ink-muted">Uploading a file with the same name replaces its earlier content.</p>

          {jobs.length > 0 ? (
            <ul aria-label="Uploads" className="mt-4 divide-y divide-bone/70 rounded-xl border border-bone/70">
              {jobs.map((job) => (
                <li key={job.id} className="flex items-center gap-3 px-4 py-3">
                  {job.state === "done" ? (
                    <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-accept" />
                  ) : job.state === "failed" ? (
                    <XCircle aria-hidden="true" className="size-4 shrink-0 text-danger" />
                  ) : (
                    <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin text-navy/50" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate text-sm text-navy">{job.name}</p>
                      <span className="shrink-0 text-[11px] text-ink-muted">{formatSize(job.size)}</span>
                    </div>
                    {job.state === "uploading" || job.state === "indexing" ? (
                      <div
                        role="progressbar"
                        aria-label={job.state === "uploading" ? `Uploading ${job.name}` : `Reading ${job.name}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(job.progress * 100)}
                        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-navy/[0.07]"
                      >
                        <div
                          className={cn("h-full rounded-full bg-coral transition-[width]", job.state === "indexing" && "animate-pulse")}
                          style={{ width: `${Math.max(4, job.progress * 100)}%` }}
                        />
                      </div>
                    ) : null}
                    <p className={cn("mt-1 text-xs", job.state === "failed" ? "text-danger" : "text-ink-muted")}>
                      {job.state === "uploading"
                        ? `Uploading · ${Math.round(job.progress * 100)}%`
                        : job.state === "indexing"
                          ? `${job.stage ?? "Checking and indexing"}…`
                          : job.detail}
                    </p>
                    {job.state === "done" && job.warnings?.length ? (
                      <ul className="mt-1 space-y-0.5 text-xs text-verify">
                        {job.warnings.map((warning) => (
                          <li key={warning} className="flex gap-1.5">
                            <ShieldAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                            <span>{warning}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {/* ---------- library */}
        <section aria-labelledby="library-heading" className={SECTION}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bone/70 p-5 sm:px-6">
            <div>
              <h2 id="library-heading" className="text-sm font-semibold text-navy">
                Library
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                {sources === null
                  ? "Loading…"
                  : `${library.length} documents · ${totalChunks.toLocaleString()} searchable chunks`}
              </p>
            </div>
            {selected.length > 0 ? (
              <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)} className="border-danger/40 text-danger hover:bg-danger/5">
                <Trash2 aria-hidden="true" className="size-3.5" />
                Delete {selected.length}
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 px-5 py-3 sm:px-6">
            <label className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-bone bg-cream/50 px-3 py-1.5 focus-within:border-navy/30">
              <Search aria-hidden="true" className="size-3.5 text-ink-muted" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Find a document"
                aria-label="Find a document"
                className="min-w-0 flex-1 bg-transparent text-sm text-navy outline-none placeholder:text-ink-muted"
              />
            </label>
            <div role="radiogroup" aria-label="Show" className="flex rounded-lg bg-navy/[0.05] p-0.5">
              {(
                [
                  ["all", "All"],
                  ["upload", "Uploaded"],
                  ["corpus", "Seed corpus"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={origin === value}
                  onClick={() => setOrigin(value)}
                  className={cn(
                    "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                    origin === value ? "bg-surface text-navy shadow-[0_1px_2px_rgba(20,33,61,0.12)]" : "text-ink-muted hover:text-navy",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {loadError ? (
            <p role="alert" className="mx-5 mb-4 rounded-lg bg-coral-soft/70 px-4 py-3 text-sm text-navy sm:mx-6">
              {loadError}
            </p>
          ) : null}

          <div role="table" aria-label="Indexed documents" className="pb-2">
            <div
              role="row"
              className="hidden grid-cols-[2rem_1fr_8rem_5rem_9rem] items-center gap-3 border-y border-bone/70 bg-cream/40 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted sm:grid sm:px-6"
            >
              <span role="columnheader">
                <input
                  type="checkbox"
                  aria-label="Select all uploaded documents shown"
                  checked={allSelected}
                  disabled={deletable.length === 0}
                  onChange={() =>
                    setSelected(allSelected ? [] : deletable.map((row) => row.source))
                  }
                  className="size-4 accent-navy"
                />
              </span>
              <span role="columnheader">Name</span>
              <span role="columnheader">Source</span>
              <span role="columnheader" className="text-right">
                Chunks
              </span>
              <span role="columnheader">Added</span>
            </div>

            {shown.length === 0 ? (
              <p className="px-6 py-10 text-center text-sm text-ink-muted">
                {library.length === 0 ? "Nothing is indexed yet. Add a document above." : "No documents match."}
              </p>
            ) : (
              shown.map((row) => {
                const isUpload = row.origin === "upload";
                const checked = selected.includes(row.source);
                return (
                  <div
                    key={`${row.origin}:${row.source}`}
                    role="row"
                    className={cn(
                      "grid grid-cols-[2rem_1fr_auto] items-center gap-x-3 gap-y-1 border-b border-bone/50 px-5 py-3 text-sm last:border-b-0 sm:grid-cols-[2rem_1fr_8rem_5rem_9rem] sm:px-6",
                      checked && "bg-coral-soft/30",
                    )}
                  >
                    <span role="cell">
                      <input
                        type="checkbox"
                        aria-label={isUpload ? `Select ${row.source}` : `${row.source} is part of the seed corpus and cannot be deleted here`}
                        checked={checked}
                        disabled={!isUpload}
                        onChange={() =>
                          setSelected((current) =>
                            checked ? current.filter((item) => item !== row.source) : [...current, row.source],
                          )
                        }
                        className="size-4 accent-navy disabled:opacity-30"
                      />
                    </span>
                    <span role="cell" className="flex min-w-0 items-center gap-2">
                      <FileText aria-hidden="true" className="size-4 shrink-0 text-navy/40" />
                      <span className="truncate text-navy">{row.source}</span>
                    </span>
                    <span role="cell">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          isUpload ? "bg-coral-soft text-coral-deep" : "bg-navy/[0.06] text-navy/70",
                        )}
                      >
                        {isUpload ? "Uploaded" : "Seed corpus"}
                      </span>
                    </span>
                    <span role="cell" className="col-start-2 font-mono text-xs text-ink-muted sm:col-start-auto sm:text-right">
                      {row.chunks}
                      <span className="sm:hidden"> chunks · {formatDate(row.timestamp)}</span>
                    </span>
                    <span role="cell" className="hidden text-xs text-ink-muted sm:block">
                      {formatDate(row.timestamp)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* ---------- security log */}
        <section aria-labelledby="security-heading" className={SECTION}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-bone/70 p-5 sm:px-6">
            <div>
              <h2 id="security-heading" className="flex items-center gap-2 text-sm font-semibold text-navy">
                <ShieldAlert aria-hidden="true" className="size-4 text-coral-deep" />
                Security log
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">Blocks that were quarantined, and metadata that was removed.</p>
            </div>
            {flagTypes.length > 1 ? (
              <label className="flex items-center gap-2 text-xs text-ink-muted">
                Show
                <select
                  value={flagFilter}
                  onChange={(event) => setFlagFilter(event.target.value)}
                  className="rounded-lg border border-bone bg-surface px-2 py-1.5 text-xs text-navy"
                >
                  <option value="all">All flags ({security.length})</option>
                  {flagTypes.map((type) => (
                    <option key={type} value={type}>
                      {type} ({security.filter((entry) => entry.flagType === type).length})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>

          {shownFlags.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-ink-muted">No flags so far.</p>
          ) : (
            <ul className="divide-y divide-bone/60">
              {shownFlags.map((entry) => {
                const open = expanded === entry.logId;
                return (
                  <li key={entry.logId}>
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={`flag-${entry.logId}`}
                      onClick={() => setExpanded(open ? null : entry.logId)}
                      className="flex w-full items-start gap-3 px-5 py-3 text-left transition-colors hover:bg-cream/50 sm:px-6"
                    >
                      <span className="mt-0.5 rounded-full bg-coral-soft px-2 py-0.5 text-[11px] font-medium text-coral-deep">
                        {entry.flagType}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-navy">{entry.document}</span>
                        <span className="mt-0.5 block truncate text-xs text-ink-muted">
                          {entry.actionTaken} · {formatDate(entry.timestamp)}
                        </span>
                      </span>
                      <ChevronDown
                        aria-hidden="true"
                        className={cn("mt-1 size-4 shrink-0 text-navy/40 transition-transform", open && "rotate-180")}
                      />
                    </button>
                    {open ? (
                      <div id={`flag-${entry.logId}`} className="px-5 pb-4 sm:px-6">
                        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-navy px-4 py-3 font-mono text-xs leading-relaxed text-cream">
                          {entry.flaggedText || "(no text recorded)"}
                        </pre>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <Sheet open={confirmOpen} onClose={() => setConfirmOpen(false)} label="Delete documents" title="Delete documents?" side="center">
        <div className="px-5 py-4">
          <p className="text-sm leading-relaxed text-navy/80">
            {selected.length === 1 ? "This document" : `These ${selected.length} documents`} will be removed from the
            index. Chats that searched {selected.length === 1 ? "it" : "them"} will no longer find {selected.length === 1 ? "it" : "them"}.
            This cannot be undone.
          </p>
          <ul className="scroll-region mt-3 max-h-40 space-y-1 rounded-lg bg-cream/60 p-3 text-xs text-navy">
            {selected.map((source) => (
              <li key={source} className="truncate">
                {source}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-end gap-2 border-t border-bone/70 px-5 py-3">
          <Button variant="ghost" size="sm" onClick={() => setConfirmOpen(false)} data-autofocus>
            Cancel
          </Button>
          <Button size="sm" loading={deleting} onClick={() => void deleteSelected()} className="bg-danger text-cream hover:bg-danger/90">
            Delete
          </Button>
        </div>
      </Sheet>
    </AppShell>
  );
}

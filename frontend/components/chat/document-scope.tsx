"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FileText, FileUp, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiBaseUrl } from "@/lib/chat/remote-engine";
import { cn } from "@/lib/cn";

export const ACCEPTED_TYPES = ".pdf,.docx,.pptx,.html,.htm,.txt,.md,.csv,.xlsx,.png,.jpg,.jpeg";
const MAX_MB = 50;

/** One document in the shared library (uploads and the seed corpus). */
export interface LibraryDocument {
  source: string;
  origin: string; // "upload" | "corpus"
  chunks: number;
  timestamp: string;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as { detail?: unknown } & T;
  if (!response.ok) {
    const detail = typeof body.detail === "string" ? body.detail : `Request failed (${response.status})`;
    throw new Error(detail);
  }
  return body;
}

/**
 * Chat-level document scope. Above the composer, centred:
 *   [Documents (n)]  [Upload document]   — the two entry points
 *   chips for the selected documents, and the search scope in words
 * The Documents panel lists the shared library with tick boxes. An empty selection
 * means the chat searches everything.
 */
export function DocumentScope({
  selected,
  onChange,
  disabled = false,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [library, setLibrary] = useState<LibraryDocument[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const panelId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadLibrary = useCallback(async () => {
    try {
      const body = await readJson<{ sources: LibraryDocument[] }>(await fetch(`${apiBaseUrl()}/sources`));
      setLibrary(body.sources);
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not load documents." });
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = (source: string) => {
    onChange(selected.includes(source) ? selected.filter((s) => s !== source) : [...selected, source]);
  };

  async function upload(file: File) {
    if (file.size > MAX_MB * 1024 * 1024) {
      setMessage({ tone: "error", text: `That file is larger than ${MAX_MB} MB.` });
      return;
    }
    setBusy(true);
    setMessage({ tone: "info", text: `Reading ${file.name}…` });
    try {
      const form = new FormData();
      form.append("file", file);
      const report = await readJson<{ source: string; chunks: number }>(
        await fetch(`${apiBaseUrl()}/ingest`, { method: "POST", body: form }),
      );
      if (!selected.includes(report.source)) onChange([...selected, report.source]);
      setMessage({
        tone: "info",
        text: `${report.source} is ready: ${report.chunks} searchable chunks, selected for this chat.`,
      });
      await loadLibrary();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Upload failed." });
    } finally {
      setBusy(false);
    }
  }

  async function remove(source: string) {
    try {
      await readJson(await fetch(`${apiBaseUrl()}/sources/${encodeURIComponent(source)}`, { method: "DELETE" }));
      onChange(selected.filter((s) => s !== source));
      await loadLibrary();
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : "Could not remove the document." });
    }
  }

  const documents = library ?? [];
  const shown = documents.filter((doc) => doc.source.toLowerCase().includes(query.trim().toLowerCase()));
  const scopeText =
    selected.length === 0
      ? documents.length > 0
        ? `Searching all ${documents.length} documents`
        : "No documents yet. Ask anything, or upload one."
      : `Searching ${selected.length} selected ${selected.length === 1 ? "document" : "documents"}`;

  return (
    <div ref={wrapperRef} className="relative mx-auto mb-3 mt-2 flex w-full max-w-3xl flex-col items-center gap-2.5 px-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="gap-2 bg-surface/80 backdrop-blur transition-transform duration-200 active:scale-[0.97]"
        >
          <FileText aria-hidden="true" className="size-3.5" />
          Documents
          {selected.length > 0 ? (
            <span className="ml-0.5 inline-flex min-w-5 items-center justify-center rounded-full bg-navy px-1.5 text-[10px] font-semibold text-cream">
              {selected.length}
            </span>
          ) : null}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={disabled || busy}
          loading={busy}
          onClick={() => fileRef.current?.click()}
          className="gap-2 transition-transform duration-200 active:scale-[0.97]"
        >
          <FileUp aria-hidden="true" className="size-3.5" />
          {busy ? "Indexing" : "Upload document"}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPTED_TYPES}
          className="hidden"
          aria-label="Upload a document to this chat"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
      </div>

      {selected.length > 0 ? (
        <div className="flex max-w-full flex-wrap items-center justify-center gap-1.5">
          {selected.map((source, index) => (
            <span
              key={source}
              className="animate-pop-in inline-flex max-w-[16rem] items-center gap-1 rounded-full border border-coral/30 bg-coral-soft py-1 pl-2.5 pr-1 text-[11px] text-navy"
              style={{ animationDelay: `${index * 40}ms` }}
            >
              <FileText aria-hidden="true" className="size-3 shrink-0 text-coral-deep" />
              <span className="truncate">{source}</span>
              <button
                type="button"
                onClick={() => toggle(source)}
                aria-label={`Remove ${source} from this chat`}
                className="flex size-4 shrink-0 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/10 hover:text-navy"
              >
                <X aria-hidden="true" className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <p className="text-center text-[11px] text-ink-muted" aria-live="polite">
        {scopeText}
      </p>

      {message ? (
        <p
          role="status"
          className={cn(
            "animate-fade-up max-w-md text-center text-[12px]",
            message.tone === "error" ? "text-coral-deep" : "text-navy/70",
          )}
        >
          {message.text}
        </p>
      ) : null}

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Documents for this chat"
          className="animate-pop-in absolute bottom-full left-1/2 z-30 mb-3 flex max-h-[min(60vh,28rem)] w-[min(100%,28rem)] -translate-x-1/2 flex-col overflow-hidden rounded-2xl border border-bone bg-surface shadow-[var(--shadow-panel)]"
        >
          <div className="border-b border-bone/70 px-5 pb-3 pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-lg font-semibold tracking-tight text-navy">Your documents</h2>
              <span className="text-[11px] text-ink-muted">
                {documents.length} in library
              </span>
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-muted">
              Tick the documents this chat should search. Leave them unticked to search everything.
            </p>
            <label className="mt-3 flex items-center gap-2 rounded-xl border border-bone bg-cream/60 px-3 py-2 focus-within:border-navy/30">
              <Search aria-hidden="true" className="size-3.5 text-ink-muted" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a document"
                aria-label="Find a document"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-navy outline-none placeholder:text-ink-muted/60"
              />
            </label>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {library === null ? (
              <p className="px-3 py-6 text-center text-[12px] text-ink-muted">Loading your documents…</p>
            ) : shown.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="font-display text-base text-navy">
                  {documents.length === 0 ? "No documents yet" : "No matches"}
                </p>
                <p className="mt-1 text-[12px] text-ink-muted">
                  {documents.length === 0
                    ? "Upload a PDF, Word file, spreadsheet or note to ground answers in it."
                    : "Try a different name."}
                </p>
              </div>
            ) : (
              <ul className="space-y-0.5">
                {shown.map((doc, index) => {
                  const checked = selected.includes(doc.source);
                  return (
                    <li
                      key={`${doc.origin}:${doc.source}`}
                      className="animate-fade-up group flex items-center gap-2 rounded-xl pr-1 transition-colors hover:bg-cream-deep/60"
                      style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(doc.source)}
                          className="size-4 shrink-0 cursor-pointer accent-navy"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium text-navy">{doc.source}</span>
                          <span className="mt-0.5 flex items-center gap-2 text-[11px] text-ink-muted">
                            <span
                              className={cn(
                                "rounded-full px-1.5 py-px text-[10px] font-medium",
                                doc.origin === "upload"
                                  ? "bg-coral-soft text-coral-deep"
                                  : "bg-navy/[0.06] text-navy/70",
                              )}
                            >
                              {doc.origin === "upload" ? "Uploaded" : "Seed corpus"}
                            </span>
                            <span className="tabular-nums">{doc.chunks} {doc.chunks === 1 ? "chunk" : "chunks"}</span>
                          </span>
                        </span>
                      </label>
                      {doc.origin === "upload" ? (
                        <button
                          type="button"
                          onClick={() => void remove(doc.source)}
                          aria-label={`Delete ${doc.source} from the library`}
                          className="flex size-8 shrink-0 items-center justify-center rounded-full text-navy/40 opacity-0 transition-all hover:bg-coral/10 hover:text-coral-deep focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {selected.length > 0 ? (
            <div className="flex items-center justify-between border-t border-bone/70 px-5 py-3">
              <span className="text-[12px] text-navy/70">{selected.length} selected</span>
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[12px] font-medium text-navy underline underline-offset-4 transition-colors hover:text-coral-deep"
              >
                Clear selection
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

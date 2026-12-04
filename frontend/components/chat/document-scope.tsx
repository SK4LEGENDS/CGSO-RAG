"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronUp, FileText, Loader2, Paperclip, Search, Trash2, X } from "lucide-react";
import { apiBaseUrl } from "@/lib/chat/remote-engine";
import { ACCEPTED_TYPES, MAX_UPLOAD_MB, readJson } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useToast } from "@/components/ui/toast";
import { Tooltip } from "@/components/ui/tooltip";

/** One document in the shared library (uploads and the seed corpus). */
export interface LibraryDocument {
  source: string;
  origin: string; // "upload" | "corpus"
  chunks: number;
  timestamp: string;
}

/**
 * Chat-level document scope, shown as a toolbar inside the message box:
 *   [📎] [All documents ▴]  chips for the selected documents
 * The paperclip uploads a document and selects it for this chat. The Documents button opens the
 * shared library with tick boxes. An empty selection means the chat searches everything.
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
  const panelId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const loadLibrary = useCallback(async () => {
    try {
      const body = await readJson<{ sources: LibraryDocument[] }>(await fetch(`${apiBaseUrl()}/sources`));
      setLibrary(body.sources);
    } catch {
      setLibrary([]);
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
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const toggle = (source: string) => {
    onChange(selected.includes(source) ? selected.filter((s) => s !== source) : [...selected, source]);
  };

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      toast({ title: "File too large", description: `${file.name} is over ${MAX_UPLOAD_MB} MB.`, tone: "error" });
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const report = await readJson<{ source: string; chunks: number }>(
        await fetch(`${apiBaseUrl()}/ingest`, { method: "POST", body: form }),
      );
      if (!selected.includes(report.source)) onChange([...selected, report.source]);
      toast({
        title: `${report.source} is ready`,
        description: `${report.chunks} searchable chunks, selected for this chat.`,
      });
      await loadLibrary();
    } catch (error) {
      toast({ title: "Upload failed", description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  async function remove(source: string) {
    try {
      await readJson(await fetch(`${apiBaseUrl()}/sources/${encodeURIComponent(source)}`, { method: "DELETE" }));
      onChange(selected.filter((s) => s !== source));
      toast({ title: `Removed ${source} from the library` });
      await loadLibrary();
    } catch (error) {
      toast({
        title: "Could not remove the document",
        description: error instanceof Error ? error.message : undefined,
        tone: "error",
      });
    }
  }

  const documents = library ?? [];
  const shown = documents.filter((doc) => doc.source.toLowerCase().includes(query.trim().toLowerCase()));
  const scopeLabel =
    selected.length === 0
      ? documents.length > 0
        ? `All documents · ${documents.length}`
        : "No documents"
      : `${selected.length} selected`;

  return (
    <div ref={wrapperRef} className="relative flex min-w-0 flex-wrap items-center gap-1.5">
      <Tooltip content={busy ? "Indexing…" : "Upload a document"} plain>
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => fileRef.current?.click()}
          aria-label="Upload a document to this chat"
          className="flex size-8 items-center justify-center rounded-lg text-navy/65 transition-colors hover:bg-navy/[0.06] hover:text-navy disabled:opacity-50"
        >
          {busy ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <Paperclip aria-hidden="true" className="size-4" />
          )}
        </button>
      </Tooltip>
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPTED_TYPES}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />

      <button
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Documents for this chat: ${scopeLabel}`}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors disabled:opacity-50",
          selected.length > 0 ? "bg-navy text-cream hover:bg-navy-soft" : "text-navy/70 hover:bg-navy/[0.06] hover:text-navy",
        )}
      >
        <FileText aria-hidden="true" className="size-3.5" />
        {scopeLabel}
        <ChevronUp aria-hidden="true" className={cn("size-3 transition-transform", !open && "rotate-180")} />
      </button>

      {selected.slice(0, 2).map((source) => (
        <span
          key={source}
          className="animate-pop-in inline-flex max-w-[11rem] items-center gap-1 rounded-full border border-coral/30 bg-coral-soft py-0.5 pl-2 pr-0.5 text-[11px] text-navy"
        >
          <span className="truncate">{source}</span>
          <button
            type="button"
            onClick={() => toggle(source)}
            aria-label={`Remove ${source} from this chat`}
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/10 hover:text-navy"
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        </span>
      ))}
      {selected.length > 2 ? (
        <span className="text-[11px] text-ink-muted">+{selected.length - 2} more</span>
      ) : null}

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Documents for this chat"
          className="animate-pop-in absolute bottom-[calc(100%+14px)] left-0 z-30 flex max-h-[min(60vh,28rem)] w-[min(calc(100vw-2rem),28rem)] flex-col overflow-hidden rounded-2xl border border-bone bg-surface shadow-[var(--shadow-panel)]"
        >
          <div className="border-b border-bone/70 px-5 pb-3 pt-4">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-lg font-semibold tracking-tight text-navy">Your documents</h2>
              <span className="text-[11px] text-ink-muted">{documents.length} in library</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              Tick the documents this chat should search. Leave them unticked to search everything.
            </p>
            <label className="mt-3 flex items-center gap-2 rounded-xl border border-bone bg-cream/60 px-3 py-2 focus-within:border-navy/30">
              <Search aria-hidden="true" className="size-3.5 text-ink-muted" />
              <input
                type="search"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a document"
                aria-label="Find a document"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-navy outline-none placeholder:text-ink-muted"
              />
            </label>
          </div>

          <div className="scroll-region min-h-0 flex-1 px-2 py-2">
            {library === null ? (
              <p className="px-3 py-6 text-center text-xs text-ink-muted">Loading your documents…</p>
            ) : shown.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="font-display text-base text-navy">
                  {documents.length === 0 ? "No documents yet" : "No matches"}
                </p>
                <p className="mt-1 text-xs text-ink-muted">
                  {documents.length === 0
                    ? "Upload a PDF, Word file, spreadsheet or note to ground answers in it."
                    : "Try a different name."}
                </p>
              </div>
            ) : (
              <ul className="space-y-0.5">
                {shown.map((doc) => {
                  const checked = selected.includes(doc.source);
                  return (
                    <li
                      key={`${doc.origin}:${doc.source}`}
                      className="group flex items-center gap-2 rounded-xl pr-1 transition-colors hover:bg-cream-deep/60"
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
                                "rounded-full px-1.5 py-px text-[11px] font-medium",
                                doc.origin === "upload" ? "bg-coral-soft text-coral-deep" : "bg-navy/[0.06] text-navy/70",
                              )}
                            >
                              {doc.origin === "upload" ? "Uploaded" : "Seed corpus"}
                            </span>
                            <span className="tabular-nums">
                              {doc.chunks} {doc.chunks === 1 ? "chunk" : "chunks"}
                            </span>
                          </span>
                        </span>
                      </label>
                      {doc.origin === "upload" ? (
                        <button
                          type="button"
                          onClick={() => void remove(doc.source)}
                          aria-label={`Delete ${doc.source} from the library`}
                          className="flex size-8 shrink-0 items-center justify-center rounded-full text-navy/45 opacity-0 transition-all hover:bg-coral/10 hover:text-coral-deep focus-visible:opacity-100 group-hover:opacity-100"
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
              <span className="text-xs text-navy/70">{selected.length} selected</span>
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-xs font-medium text-navy underline underline-offset-4 transition-colors hover:text-coral-deep"
              >
                Search everything instead
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

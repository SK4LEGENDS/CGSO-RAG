"use client";

import { useEffect, useRef } from "react";
import { FileText, X } from "lucide-react";
import type { SourceRef } from "@/lib/chat/types";

export function SourceList({
  sources,
  onSelect,
}: {
  sources: SourceRef[];
  onSelect: (source: SourceRef) => void;
}) {
  return (
    <div data-source-list data-count={sources.length}>
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          Sources
        </h3>
        <span className="font-mono text-[10px] text-ink-muted/70">{sources.length}</span>
      </div>
      <ul className="mt-3 space-y-1.5">
        {sources.map((source, index) => (
          <li key={source.id}>
            <button
              type="button"
              onClick={() => onSelect(source)}
              className="w-full rounded-xl border border-bone/80 p-2.5 text-left transition-colors hover:border-navy/25 hover:bg-cream/60"
            >
              <span className="flex items-center gap-2">
                <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-navy/[0.06] font-mono text-[9px] text-navy/70">
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-navy">
                  {source.title}
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-coral-deep">
                  {source.score.toFixed(2)}
                </span>
              </span>
              <span className="mt-1 block truncate pl-7 text-[10px] text-ink-muted">
                {source.doc}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SourceDrawer({
  source,
  onClose,
}: {
  source: SourceRef | null;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!source) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [source, onClose]);

  if (!source) return null;

  return (
    <div className="fixed inset-0 z-[80] flex justify-end">
      <button
        type="button"
        aria-label="Close source"
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-navy/35 backdrop-blur-[2px]"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={source.title}
        className="relative flex h-full w-[min(28rem,92vw)] flex-col overflow-y-auto bg-surface shadow-[-24px_0_60px_-30px_rgba(20,33,61,0.6)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-bone/80 p-5">
          <div className="min-w-0">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-coral-deep">
              Evidence · {source.score.toFixed(2)}
            </p>
            <h2 className="mt-1.5 text-base font-semibold leading-snug text-navy">
              {source.title}
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-ink-muted">
              <FileText aria-hidden="true" className="size-3" />
              {source.doc}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-8 shrink-0 items-center justify-center rounded-full border border-navy/15 text-navy transition-colors hover:bg-navy/[0.06]"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>

        <blockquote className="m-5 rounded-xl border-l-2 border-coral bg-cream/60 p-4 font-mono text-[11px] leading-relaxed text-navy/75">
          “{source.snippet}”
        </blockquote>

        <p className="px-5 pb-6 text-[11px] leading-relaxed text-ink-muted">
          Retrieved passage shown as stored in the gold knowledge base. The similarity score is the
          passage&apos;s ranker score; the gap between the first and second result feeds the RSG
          signal.
        </p>
      </aside>
    </div>
  );
}

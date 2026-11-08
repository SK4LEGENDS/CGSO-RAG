"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";
import { ArrowUp, Square } from "lucide-react";
import { cn } from "@/lib/cn";

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  modeLabel = "in-browser mock",
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  modeLabel?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [value]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!running && value.trim()) onSubmit();
    }
  };

  return (
    <div className="border-t border-bone/80 bg-cream/80 px-4 pb-4 pt-3 backdrop-blur sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-end gap-2 rounded-2xl border border-bone bg-surface p-2 shadow-[0_12px_30px_-24px_rgba(20,33,61,0.6)] focus-within:border-navy/25">
          <label htmlFor="composer" className="sr-only">
            Ask a question
          </label>
          <textarea
            id="composer"
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about the pipeline, thresholds or an answer…"
            className="max-h-40 min-h-[2.5rem] flex-1 resize-none bg-transparent px-2 py-2 text-sm leading-relaxed text-navy outline-none placeholder:text-ink-muted/60"
          />

          {running ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-navy text-cream transition-colors hover:bg-navy-soft"
            >
              <Square aria-hidden="true" className="size-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSubmit}
              disabled={!value.trim()}
              aria-label="Send message"
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors",
                value.trim()
                  ? "bg-coral text-navy hover:bg-coral-deep"
                  : "bg-navy/[0.06] text-navy/25",
              )}
            >
              <ArrowUp aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>

        <p className="mt-2 text-center text-[10px] text-ink-muted/70">
          Answers come from the {modeLabel} · Enter to send · Shift+Enter for a new line
        </p>
      </div>
    </div>
  );
}

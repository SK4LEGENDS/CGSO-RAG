"use client";

import { useEffect, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowUp, Square } from "lucide-react";
import { cn } from "@/lib/cn";

/** The backend rejects questions longer than this (QueryRequest.question max_length). */
export const MAX_QUESTION = 2000;

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  modeLabel = "in-browser mock",
  toolbar,
  disabledReason,
  inputRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  running: boolean;
  modeLabel?: string;
  /** Controls shown under the text box, such as attach and document scope. */
  toolbar?: ReactNode;
  /** Why sending is not possible right now (e.g. the API is offline). */
  disabledReason?: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const length = value.length;
  const tooLong = length > MAX_QUESTION;
  const canSend = value.trim().length > 0 && !tooLong && !disabledReason;

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [value, inputRef]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!running && canSend) onSubmit();
    }
  };

  return (
    <div className="border-t border-bone/80 bg-cream/80 px-4 pb-3 pt-3 backdrop-blur sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="rounded-2xl border border-bone bg-surface p-2 shadow-[0_12px_30px_-24px_rgba(20,33,61,0.6)] transition-colors focus-within:border-navy/25">
          <label htmlFor="composer" className="sr-only">
            Ask a question
          </label>
          <textarea
            id="composer"
            ref={inputRef}
            rows={1}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            aria-describedby="composer-hint"
            aria-invalid={tooLong || undefined}
            aria-keyshortcuts="/"
            placeholder={disabledReason ? "Waiting for the CGSO-RAG API…" : "Ask about your documents, the pipeline or an answer…"}
            className="block max-h-[200px] min-h-[2.75rem] w-full resize-none bg-transparent px-2 py-2 text-[15px] leading-relaxed text-navy outline-none placeholder:text-ink-muted"
          />

          <div className="flex items-center gap-2 pl-1 pt-1">
            <div className="min-w-0 flex-1">{toolbar}</div>

            {length > MAX_QUESTION * 0.8 ? (
              <span
                className={cn("shrink-0 font-mono text-[11px] tabular-nums", tooLong ? "text-danger" : "text-ink-muted")}
                aria-live="polite"
              >
                {length}/{MAX_QUESTION}
              </span>
            ) : null}

            {running ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop generating"
                aria-keyshortcuts="Escape"
                className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-navy text-cream transition-colors hover:bg-navy-soft"
              >
                <Square aria-hidden="true" className="size-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onSubmit}
                disabled={!canSend}
                aria-label="Send message"
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-xl transition-colors",
                  canSend ? "bg-coral text-on-coral hover:bg-coral-deep" : "bg-navy/[0.06] text-navy/30",
                )}
              >
                <ArrowUp aria-hidden="true" className="size-4" />
              </button>
            )}
          </div>
        </div>

        <p id="composer-hint" className="mt-2 text-center text-[11px] text-ink-muted">
          {disabledReason ? (
            <span className="text-coral-deep">{disabledReason}</span>
          ) : tooLong ? (
            <span className="text-danger">Questions can be up to {MAX_QUESTION} characters.</span>
          ) : (
            <>
              Answers come from the {modeLabel} · Enter to send · Shift+Enter for a new line ·{" "}
              <kbd className="font-mono">?</kbd> for shortcuts
            </>
          )}
        </p>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import { Check, Copy, RotateCcw, SearchX, ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatMessage, SourceRef } from "@/lib/chat/types";
import { GateBadge } from "@/components/confidence/gate-badge";
import { AnswerMarkdown } from "@/components/chat/answer-markdown";
import { GatePath } from "@/components/chat/gate-path";
import { useToast } from "@/components/ui/toast";

function formatLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

const iconButton =
  "flex size-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-navy/[0.06] hover:text-navy";

export function MessageBubble({
  message,
  canRegenerate,
  onRegenerate,
  onFeedback,
  onOpenSource,
  feedback = null,
  progress,
}: {
  message: ChatMessage;
  canRegenerate: boolean;
  onRegenerate: () => void;
  onFeedback?: (correct: boolean) => void;
  onOpenSource?: (source: SourceRef) => void;
  feedback?: "up" | "down" | null;
  /** What the pipeline is doing right now, shown while the answer is still being written. */
  progress?: string;
}) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  if (message.role === "user") {
    return (
      <div className="flex justify-end" data-message-id={message.id}>
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-navy px-4 py-2.5 text-[15px] leading-relaxed text-cream sm:max-w-[70%]">
          {message.content}
        </div>
      </div>
    );
  }

  const meta = message.meta;
  const streaming = message.status === "streaming";
  const abstained = meta?.abstained === true;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      toast({ title: "Answer copied" });
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({ title: "Could not copy", description: "The browser blocked clipboard access.", tone: "error" });
    }
  };

  return (
    <div className="flex gap-3" data-message-id={message.id}>
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-navy font-display text-[11px] font-semibold text-cream"
      >
        CG
      </span>

      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "rounded-2xl rounded-tl-md border px-4 py-3",
            abstained ? "border-dashed border-navy/25 bg-cream/60" : "border-bone/80 bg-surface",
          )}
        >
          {abstained ? (
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.1em] text-ink-muted">
              <SearchX aria-hidden="true" className="size-3.5" />
              No answer in your documents
            </p>
          ) : null}

          {!message.content && streaming ? (
            <p role="status" className="flex items-center gap-2.5 text-sm text-ink-muted">
              <span className="flex items-center gap-1" aria-hidden="true">
                {[0, 1, 2].map((dot) => (
                  <span
                    key={dot}
                    className="size-1.5 animate-bounce rounded-full bg-coral"
                    style={{ animationDelay: `${dot * 150}ms` }}
                  />
                ))}
              </span>
              {progress ?? "Thinking…"}
            </p>
          ) : (
            <AnswerMarkdown
              text={message.content}
              sources={meta?.sources}
              streaming={streaming}
              onOpenSource={onOpenSource}
            />
          )}

          {meta?.unverified ? (
            <p className="mt-3 border-t border-bone/70 pt-2 text-xs text-verify">
              Shown unverified: the answer could not be confirmed against your documents.
            </p>
          ) : null}
          {meta?.truncated ? (
            <p className="mt-2 text-xs text-ink-muted">Trimmed at the length limit.</p>
          ) : null}

          {message.status === "stopped" ? (
            <p className="mt-2 text-xs italic text-ink-muted">Stopped by you.</p>
          ) : null}
          {message.status === "error" ? (
            <div role="alert" className="mt-3 flex flex-wrap items-center gap-3 border-t border-bone/70 pt-3">
              <p className="text-xs text-danger">This answer could not be finished.</p>
              {canRegenerate ? (
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="inline-flex items-center gap-1.5 rounded-full bg-navy px-3 py-1.5 text-xs font-medium text-cream transition-colors hover:bg-navy-soft"
                >
                  <RotateCcw aria-hidden="true" className="size-3" />
                  Try again
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {meta ? (
          <div className="mt-2 space-y-1.5 px-1">
            <GatePath meta={meta} />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <GateBadge decision={meta.decision} />
              <span className="font-mono text-[11px] text-ink-muted">
                C {meta.confidence.toFixed(2)} · θ {meta.firedThreshold.toFixed(2)}
              </span>
              {meta.groundedness ? (
                <span className="text-xs text-navy/70">{meta.groundedness}</span>
              ) : null}
              <span className="font-mono text-[11px] text-ink-muted">
                {meta.tier} · {formatLatency(meta.latencyMs)}
              </span>

              <div className="ml-auto flex items-center gap-0.5">
                {onFeedback && meta.traceId ? (
                  <>
                    <button
                      type="button"
                      onClick={() => onFeedback(true)}
                      aria-label="Mark answer correct"
                      aria-pressed={feedback === "up"}
                      disabled={feedback !== null}
                      className={cn(
                        iconButton,
                        "disabled:cursor-default",
                        feedback === "up" && "bg-accept/15 text-accept hover:bg-accept/15 hover:text-accept",
                      )}
                    >
                      <ThumbsUp aria-hidden="true" className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onFeedback(false)}
                      aria-label="Mark answer incorrect"
                      aria-pressed={feedback === "down"}
                      disabled={feedback !== null}
                      className={cn(
                        iconButton,
                        "disabled:cursor-default",
                        feedback === "down" && "bg-coral/15 text-coral-deep hover:bg-coral/15 hover:text-coral-deep",
                      )}
                    >
                      <ThumbsDown aria-hidden="true" className="size-3.5" />
                    </button>
                    <span aria-hidden="true" className="mx-1 h-4 w-px bg-bone" />
                  </>
                ) : null}
                <button type="button" onClick={copy} aria-label="Copy answer" className={iconButton}>
                  {copied ? (
                    <Check aria-hidden="true" className="size-3.5 text-accept" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3.5" />
                  )}
                </button>
                {canRegenerate ? (
                  <button type="button" onClick={onRegenerate} aria-label="Regenerate answer" className={iconButton}>
                    <RotateCcw aria-hidden="true" className="size-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

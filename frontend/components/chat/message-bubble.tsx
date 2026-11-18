"use client";

import { useState } from "react";
import { Check, Copy, RotateCcw, ThumbsDown, ThumbsUp } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatMessage } from "@/lib/chat/types";
import { GateBadge } from "@/components/confidence/gate-badge";

export function MessageBubble({
  message,
  canRegenerate,
  onRegenerate,
  onFeedback,
  feedback = null,
  progress,
}: {
  message: ChatMessage;
  canRegenerate: boolean;
  onRegenerate: () => void;
  onFeedback?: (correct: boolean) => void;
  feedback?: "up" | "down" | null;
  /** What the pipeline is doing right now, shown while the answer is still being written. */
  progress?: string;
}) {
  const [copied, setCopied] = useState(false);

  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-navy px-4 py-2.5 text-sm leading-relaxed text-cream sm:max-w-[70%]">
          {message.content}
        </div>
      </div>
    );
  }

  const paragraphs = message.content.split("\n\n").filter(Boolean);

  return (
    <div className="flex gap-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-navy font-display text-[11px] font-semibold text-cream"
      >
        CG
      </span>

      <div className="min-w-0 flex-1">
        <div className="rounded-2xl rounded-tl-md border border-bone/80 bg-surface px-4 py-3">
          {paragraphs.length === 0 && message.status === "streaming" ? (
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
            paragraphs.map((paragraph, index) => (
              <p
                key={index}
                className="text-sm leading-relaxed text-navy/85 [&:not(:first-child)]:mt-2.5"
              >
                {paragraph}
                {message.status === "streaming" &&
                index === paragraphs.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 inline-block h-4 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-coral"
                  />
                ) : null}
              </p>
            ))
          )}
          {message.status === "stopped" ? (
            <p className="mt-2 text-[11px] italic text-ink-muted">Stopped by you.</p>
          ) : null}
          {message.status === "error" ? (
            <p className="mt-2 text-[11px] text-danger">
              Generation failed. Try again or send a new question.
            </p>
          ) : null}
        </div>

        {message.meta ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 px-1">
            <GateBadge decision={message.meta.decision} />
            <span className="font-mono text-[10px] text-ink-muted">
              C {message.meta.confidence.toFixed(2)} · θ {message.meta.firedThreshold.toFixed(2)}
            </span>
            {message.meta.groundedness ? (
              <span className="text-[11px] text-navy/70">{message.meta.groundedness}</span>
            ) : null}
            <span className="font-mono text-[10px] text-ink-muted/70">
              {message.meta.tier} ·{" "}
              {message.meta.latencyMs >= 1000
                ? `${(message.meta.latencyMs / 1000).toFixed(1)}s`
                : `${message.meta.latencyMs}ms`}
            </span>

            <div className="ml-auto flex items-center gap-0.5">
              {onFeedback && message.meta?.traceId ? (
                <>
                  <button
                    type="button"
                    onClick={() => onFeedback(true)}
                    aria-label="Mark answer correct"
                    aria-pressed={feedback === "up"}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full transition-colors",
                      feedback === "up"
                        ? "bg-accept/15 text-accept"
                        : "text-ink-muted hover:bg-navy/[0.05] hover:text-navy",
                    )}
                  >
                    <ThumbsUp aria-hidden="true" className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onFeedback(false)}
                    aria-label="Mark answer incorrect"
                    aria-pressed={feedback === "down"}
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full transition-colors",
                      feedback === "down"
                        ? "bg-coral/15 text-coral-deep"
                        : "text-ink-muted hover:bg-navy/[0.05] hover:text-navy",
                    )}
                  >
                    <ThumbsDown aria-hidden="true" className="size-3.5" />
                  </button>
                  <span aria-hidden="true" className="mx-1 h-4 w-px bg-bone" />
                </>
              ) : null}
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(message.content);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  } catch {
                    setCopied(false);
                  }
                }}
                aria-label="Copy answer"
                className="flex size-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-navy/[0.05] hover:text-navy"
              >
                {copied ? (
                  <Check aria-hidden="true" className="size-3.5 text-accept" />
                ) : (
                  <Copy aria-hidden="true" className="size-3.5" />
                )}
              </button>
              {canRegenerate ? (
                <button
                  type="button"
                  onClick={onRegenerate}
                  aria-label="Regenerate answer"
                  className={cn(
                    "flex size-7 items-center justify-center rounded-full text-ink-muted transition-colors",
                    "hover:bg-navy/[0.05] hover:text-navy",
                  )}
                >
                  <RotateCcw aria-hidden="true" className="size-3.5" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

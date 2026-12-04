"use client";

import { useId, type ComponentProps } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/cn";
import type { SourceRef } from "@/lib/chat/types";

const CITE_PREFIX = "#cite-";

/**
 * Turn the model's bare "[2]" markers into links the renderer can swap for citation chips.
 * Left alone: markers that are already links ("[2](…)") and markdown link definitions
 * ("[2]: https://…" at the start of a line).
 */
function linkCitations(text: string): string {
  return text.replace(/\[(\d{1,2})\](?!\()/g, (match, n: string, offset: number) => {
    const atLineStart = offset === 0 || text[offset - 1] === "\n";
    if (atLineStart && text[offset + match.length] === ":") return match;
    return `[${n}](${CITE_PREFIX}${n})`;
  });
}

function CitationChip({
  index,
  source,
  onOpen,
}: {
  index: number;
  source?: SourceRef;
  onOpen?: (source: SourceRef) => void;
}) {
  const previewId = useId();

  if (!source) {
    // Sources arrive with the final answer; while streaming the marker is shown but inert.
    return <span className="cite-chip cite-chip-pending">{index}</span>;
  }

  return (
    <span className="group/cite relative inline-block">
      <button
        type="button"
        onClick={() => onOpen?.(source)}
        aria-label={`Source ${index}: ${source.title}`}
        aria-describedby={previewId}
        className="cite-chip"
      >
        {index}
      </button>
      <span
        id={previewId}
        role="tooltip"
        className="invisible pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 z-40 w-[min(18rem,75vw)] -translate-x-1/2 rounded-xl border border-bone bg-surface p-3 text-left opacity-0 shadow-[var(--shadow-panel)] transition-opacity duration-150 group-hover/cite:visible group-hover/cite:opacity-100 group-focus-within/cite:visible group-focus-within/cite:opacity-100"
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-xs font-semibold text-navy">{source.title}</span>
          <span className="shrink-0 font-mono text-[11px] text-coral-deep">{source.score.toFixed(2)}</span>
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-ink-muted">{source.doc}</span>
        <span className="mt-2 line-clamp-3 block text-xs leading-relaxed text-navy/80">{source.snippet}</span>
        <span className="mt-2 block text-[11px] font-medium text-coral-deep">Click to open the passage</span>
      </span>
    </span>
  );
}

/**
 * Renders an answer as GitHub-flavoured markdown. Raw HTML is not rendered, images are dropped,
 * and [n] citation markers become chips that preview and open the matching source.
 */
export function AnswerMarkdown({
  text,
  sources,
  streaming = false,
  onOpenSource,
}: {
  text: string;
  sources?: SourceRef[];
  streaming?: boolean;
  onOpenSource?: (source: SourceRef) => void;
}) {
  const components: Components = {
    a: ({ href, children, ...props }: ComponentProps<"a">) => {
      if (href?.startsWith(CITE_PREFIX)) {
        const index = Number(href.slice(CITE_PREFIX.length));
        return <CitationChip index={index} source={sources?.[index - 1]} onOpen={onOpenSource} />;
      }
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
          {children}
        </a>
      );
    },
  };

  return (
    <div className={cn("answer-prose", streaming && "is-streaming")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={components}
        disallowedElements={["img"]}
        unwrapDisallowed
      >
        {linkCitations(text)}
      </ReactMarkdown>
    </div>
  );
}

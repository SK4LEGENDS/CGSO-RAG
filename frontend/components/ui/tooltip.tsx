"use client";

import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { GLOSSARY, type GlossaryTerm } from "@/lib/chat/glossary";

/**
 * A short explanation that shows on hover and on keyboard focus.
 *
 * By default the trigger is the children wrapped in a focusable, dotted-underlined span (for
 * terms in running text). With `plain`, the children are left as they are: use it around a
 * control that is already focusable and labelled, such as an icon button or link.
 */
export function Tooltip({
  content,
  children,
  className,
  align = "start",
  placement,
  plain = false,
}: {
  content: ReactNode;
  children: ReactNode;
  className?: string;
  align?: "start" | "end";
  placement?: "top" | "bottom";
  plain?: boolean;
}) {
  const id = useId();
  const where = placement ?? (plain ? "top" : "bottom");
  return (
    <span className={cn("group/tip relative inline-flex", className)}>
      {plain ? (
        children
      ) : (
        <span
          tabIndex={0}
          aria-describedby={id}
          className="cursor-help rounded-sm underline decoration-navy/25 decoration-dotted underline-offset-[3px] outline-none focus-visible:ring-2 focus-visible:ring-coral"
        >
          {children}
        </span>
      )}
      <span
        id={id}
        role="tooltip"
        aria-hidden={plain || undefined}
        className={cn(
          "pointer-events-none absolute z-50 rounded-lg bg-navy px-3 py-2 text-left font-sans text-xs font-normal normal-case leading-relaxed tracking-normal text-cream opacity-0 shadow-[var(--shadow-lift)] transition-opacity duration-150",
          "invisible group-hover/tip:visible group-hover/tip:opacity-100 group-focus-within/tip:visible group-focus-within/tip:opacity-100",
          plain ? "w-max max-w-60 whitespace-nowrap" : "w-60",
          where === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
          align === "start" ? "left-0" : "right-0",
        )}
      >
        {content}
      </span>
    </span>
  );
}

/** An abbreviation from the glossary, explained on hover or focus. */
export function Term({
  term,
  children,
  className,
  align,
}: {
  term: GlossaryTerm;
  children?: ReactNode;
  className?: string;
  align?: "start" | "end";
}) {
  return (
    <Tooltip content={GLOSSARY[term]} className={className} align={align}>
      {children ?? term}
    </Tooltip>
  );
}

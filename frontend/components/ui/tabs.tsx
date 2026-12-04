"use client";

import { useRef, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export const tabId = (base: string, id: string) => `${base}-tab-${id}`;
export const panelId = (base: string, id: string) => `${base}-panel-${id}`;

/**
 * An accessible tab list (arrow keys, Home and End move between tabs). The caller renders
 * the panels with `role="tabpanel"`, `id={panelId(base, id)}` and `aria-labelledby={tabId(base, id)}`.
 */
export function Tabs<T extends string>({
  base,
  items,
  value,
  onChange,
  label,
  className,
}: {
  base: string;
  items: TabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = items.findIndex((item) => item.id === value);
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % items.length;
    if (event.key === "ArrowLeft") next = (index - 1 + items.length) % items.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = items.length - 1;
    if (next === -1) return;
    event.preventDefault();
    onChange(items[next].id);
    listRef.current?.querySelector<HTMLElement>(`#${CSS.escape(tabId(base, items[next].id))}`)?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn("flex gap-1 rounded-xl bg-navy/[0.05] p-1", className)}
    >
      {items.map((item) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            id={tabId(base, item.id)}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={panelId(base, item.id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
              selected ? "bg-surface text-navy shadow-[0_1px_2px_rgba(20,33,61,0.12)]" : "text-ink-muted hover:text-navy",
            )}
          >
            {item.label}
            {item.count !== undefined ? (
              <span
                className={cn(
                  "min-w-4 rounded-full px-1 font-mono text-[11px] tabular-nums",
                  selected ? "bg-navy/[0.07] text-navy" : "text-ink-muted",
                )}
              >
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/cn";

type Side = "left" | "right" | "panel" | "center" | "top";

const SIDES: Record<Side, string> = {
  left: "left-0 top-0 h-full w-[min(19rem,85vw)] animate-slide-in-left shadow-[24px_0_60px_-30px_rgba(20,33,61,0.6)]",
  right: "right-0 top-0 h-full w-[min(24rem,92vw)] animate-slide-in-right shadow-[-24px_0_60px_-30px_rgba(20,33,61,0.6)]",
  // A bottom sheet on phones, a right-hand sheet from the sm breakpoint up.
  panel:
    "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl animate-slide-in-up shadow-[0_-24px_60px_-30px_rgba(20,33,61,0.6)] sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-0 sm:h-full sm:max-h-none sm:w-[min(24rem,92vw)] sm:rounded-none sm:animate-slide-in-right",
  top: "inset-x-0 top-[12vh] mx-auto h-fit w-[min(38rem,calc(100vw-2rem))] rounded-2xl animate-pop-in shadow-[var(--shadow-panel)]",
  center:
    "inset-0 m-auto h-fit max-h-[85dvh] w-[min(28rem,calc(100vw-2rem))] rounded-2xl animate-pop-in shadow-[var(--shadow-panel)]",
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A modal surface: slide-over sheet, phone bottom sheet, or centred dialog.
 * Keeps keyboard focus inside while open, closes on Escape or a backdrop click,
 * and returns focus to whatever opened it.
 */
export function Sheet({
  open,
  onClose,
  label,
  side = "center",
  title,
  children,
  className,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  side?: Side;
  /** Optional visible heading with a close button. */
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first = panel?.querySelector<HTMLElement>("[data-autofocus]") ?? panel?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? panel)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((node) => node.offsetParent !== null);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80]" data-sheet-open>
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
        className="animate-fade-in absolute inset-0 cursor-default bg-navy/35 backdrop-blur-[2px]"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={cn("absolute flex flex-col overflow-hidden bg-surface outline-none", SIDES[side], className)}
      >
        {side === "panel" ? (
          <span aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-navy/15 sm:hidden" />
        ) : null}
        {title ? (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-bone/80 px-5 py-4">
            <h2 className="font-display text-lg font-semibold tracking-tight text-navy">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/[0.06] hover:text-navy"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          </div>
        ) : null}
        {children}
      </div>
    </div>
  );
}

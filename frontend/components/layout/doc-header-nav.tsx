"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { DOC_PAGES, type DocPageInfo, type DocSectionLink } from "@/lib/doc-sections";

/** Pages offered by the switcher, in reading order. */
export const SITE_PAGES = [
  { href: "/", label: "Home" },
  ...DOC_PAGES.map((page) => ({ href: page.href, label: page.title })),
  { href: "/#faq", label: "FAQ" },
];

const HEADER_HEIGHT = 68;

/**
 * The id of the section being read: the last one whose top has passed just below the header.
 * Null above the first section (the page title is in view).
 */
export function useActiveSection(sections: DocSectionLink[]): string | null {
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      let current: string | null = null;
      for (const section of sections) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= HEADER_HEIGHT + 24)
          current = section.id;
      }
      // At the very bottom, the last section counts even if it is too short to reach the top.
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
        current = sections[sections.length - 1]?.id ?? current;
      }
      setActive(current);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [sections]);

  return active;
}

/** "How it works ▾": a small menu of the site's pages, with the current one ticked. */
function PageSwitcher({ page }: { page: DocPageInfo }) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    wrapperRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointer = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const items = [
        ...(wrapperRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
      ];
      const index = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(index + 1) % items.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[(index - 1 + items.length) % items.length]?.focus();
      } else if (event.key === "Tab") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1.5 rounded-full bg-navy px-3.5 py-2 text-sm font-medium text-cream transition-colors hover:bg-navy-soft"
      >
        <span className="sr-only">Current page: </span>
        {page.title}
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label="Pages"
          className="animate-pop-in absolute left-0 top-[calc(100%+8px)] z-50 w-56 rounded-2xl border border-bone bg-surface p-1.5 shadow-panel"
        >
          {SITE_PAGES.map((item) => {
            const current = item.href === page.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                role="menuitem"
                tabIndex={-1}
                aria-current={current ? "page" : undefined}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm text-navy outline-none transition-colors hover:bg-navy/[0.05] focus:bg-navy/[0.06]"
              >
                {item.label}
                {current ? <Check aria-hidden="true" className="size-4 text-coral-deep" /> : null}
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

/** Desktop: page switcher plus the page's sections, the one in view highlighted. */
export function DocHeaderNav({ page }: { page: DocPageInfo }) {
  const active = useActiveSection(page.sections);
  const stripRef = useRef<HTMLUListElement>(null);

  // Keep the highlighted section visible inside the strip, without scrolling the page.
  useEffect(() => {
    const strip = stripRef.current;
    const chip = active ? strip?.querySelector<HTMLElement>(`[data-section="${active}"]`) : null;
    if (!strip || !chip) return;
    const target = chip.offsetLeft - strip.clientWidth / 2 + chip.offsetWidth / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
  }, [active]);

  return (
    <div className="hidden min-w-0 flex-1 items-center gap-2 lg:flex">
      <PageSwitcher page={page} />
      <nav aria-label={`${page.title}: sections`} className="relative min-w-0 flex-1">
        <ul
          ref={stripRef}
          className="flex items-center gap-0.5 overflow-x-auto [mask-image:linear-gradient(90deg,transparent,black_16px,black_calc(100%-16px),transparent)] [scrollbar-width:none] px-3"
        >
          {page.sections.map((section) => {
            const current = section.id === active;
            return (
              <li key={section.id} className="shrink-0">
                <a
                  href={`#${section.id}`}
                  data-section={section.id}
                  aria-current={current ? "location" : undefined}
                  className={cn(
                    "block rounded-full px-3 py-1.5 text-[13px] transition-colors",
                    current
                      ? "bg-coral/15 font-medium text-coral-deep"
                      : "text-navy/65 hover:bg-navy/[0.05] hover:text-navy",
                  )}
                >
                  {section.label}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

/** Phone menu: the page's sections first, then the other pages. */
export function DocMobileNav({ page, onNavigate }: { page: DocPageInfo; onNavigate: () => void }) {
  const active = useActiveSection(page.sections);
  return (
    <div className="flex flex-col gap-5 px-4 py-5">
      <nav aria-label={`${page.title}: sections`}>
        <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-coral-deep">
          {page.title} · on this page
        </p>
        <ul className="space-y-0.5">
          {page.sections.map((section) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                onClick={onNavigate}
                aria-current={section.id === active ? "location" : undefined}
                className={cn(
                  "flex items-center justify-between rounded-xl px-3 py-2.5 text-[15px] text-navy transition-colors hover:bg-navy/[0.05]",
                  section.id === active && "bg-coral/12 font-medium text-coral-deep",
                )}
              >
                {section.label}
                {section.id === active ? (
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-coral" />
                ) : null}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <nav aria-label="Pages" className="border-t border-navy/10 pt-4">
        <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          Pages
        </p>
        <ul className="space-y-0.5">
          {SITE_PAGES.filter((item) => item.href !== page.href).map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={onNavigate}
                className="block rounded-xl px-3 py-2.5 font-display text-lg text-navy transition-colors hover:bg-navy/[0.05]"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown, LogOut, Menu, MessageSquare, Settings, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/context/auth-context";
import { Button, buttonVariants } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";
import { DocHeaderNav, DocMobileNav } from "@/components/layout/doc-header-nav";
import { docPageFor } from "@/lib/doc-sections";

const NAV_LINKS = [
  // The header is the site map: the same links on every page, opening the detail pages.
  // FAQ has no page of its own, so it goes to the FAQ section of the home page.
  { label: "How it works", href: "/how-it-works" },
  { label: "Features", href: "/features" },
  { label: "Benchmarks", href: "/benchmarks" },
  { label: "FAQ", href: "/#faq" },
] as const;

function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "U"
  );
}

export function SiteHeader() {
  const { user, signOut } = useAuth();
  const pathname = usePathname();
  // On a detail page the header shows that page's sections; elsewhere, the site-wide links.
  const docPage = docPageFor(pathname);
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  // True while the header sits over a dark hero (an element marked data-hero).
  const [overHero, setOverHero] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 8);
      const hero = document.querySelector("[data-hero]");
      setOverHero(Boolean(hero && hero.getBoundingClientRect().bottom > 68));
    };
    onScroll();
    // The new page renders after this effect; measure again once it has painted.
    const frame = requestAnimationFrame(onScroll);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [pathname]);

  useEffect(() => {
    if (!accountOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  }, []);

  const handleSignOut = useCallback(async () => {
    setAccountOpen(false);
    setMenuOpen(false);
    await signOut();
    // A full load clears the auth guard race: the protected layout would otherwise
    // bounce to /login before the router can return the user to the landing page.
    window.location.assign("/");
  }, [signOut]);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    menuPanelRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
        return;
      }
      if (event.key !== "Tab" || !menuPanelRef.current) return;

      const focusable = menuPanelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, closeMenu]);

  return (
    <header
      // Over the dark hero the header swaps to the dark tokens, so its text and logo stay legible.
      data-theme={overHero ? "dark" : undefined}
      className={cn(
        "sticky top-0 z-50 transition-[background-color,border-color,box-shadow] duration-300",
        overHero
          ? scrolled
            ? "border-b border-navy/10 bg-[#0b1322]/70 backdrop-blur-xl"
            : "border-b border-transparent bg-transparent"
          : scrolled
            ? "border-b border-navy/10 bg-cream/85 shadow-[0_10px_30px_-26px_rgba(20,33,61,0.8)] backdrop-blur-xl"
            : "border-b border-transparent bg-cream/40 backdrop-blur-sm",
      )}
    >
      <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between gap-6 px-5 sm:px-8">
        <Logo />

        {docPage ? (
          <DocHeaderNav page={docPage} />
        ) : (
          <nav aria-label="Primary" className="hidden items-center gap-0.5 lg:flex">
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href;
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "rounded-full px-3.5 py-2 text-sm transition-colors",
                    active
                      ? "bg-navy/[0.08] font-medium text-navy"
                      : "text-navy/70 hover:bg-navy/[0.05] hover:text-navy",
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        )}

        <div className="hidden items-center gap-2 lg:flex">
          {user ? (
            <>
              <Link
                href="/chat"
                className={buttonVariants({ variant: "secondary", size: "sm", className: "px-4" })}
              >
                Open chat
              </Link>
              <div className="relative" ref={accountRef}>
                <button
                  type="button"
                  onClick={() => setAccountOpen((open) => !open)}
                  aria-haspopup="menu"
                  aria-expanded={accountOpen}
                  aria-label="Account menu"
                  className="flex items-center gap-1.5 rounded-full p-0.5 pr-2 transition-colors hover:bg-navy/[0.06]"
                >
                  <span className="flex size-8 items-center justify-center rounded-full bg-navy text-[11px] font-semibold tracking-wide text-cream">
                    {initials(user.name)}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      "size-4 text-navy/50 transition-transform duration-200",
                      accountOpen && "rotate-180",
                    )}
                  />
                </button>

                {accountOpen ? (
                  <div
                    data-theme="light"
                    role="menu"
                    aria-label="Account"
                    className="absolute right-0 top-[calc(100%+10px)] w-60 overflow-hidden rounded-2xl border border-bone bg-surface p-1.5 shadow-panel"
                  >
                    <div className="px-3 py-2.5">
                      <p className="truncate text-sm font-medium text-navy">{user.name}</p>
                      <p className="truncate text-xs text-ink-muted">{user.email}</p>
                    </div>
                    <div className="my-1 h-px bg-bone/80" />
                    <Link
                      href="/chat"
                      role="menuitem"
                      className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-navy transition-colors hover:bg-navy/[0.05]"
                    >
                      <MessageSquare aria-hidden="true" className="size-4 text-navy/60" />
                      Workspace
                    </Link>
                    <Link
                      href="/settings"
                      role="menuitem"
                      className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-navy transition-colors hover:bg-navy/[0.05]"
                    >
                      <Settings aria-hidden="true" className="size-4 text-navy/60" />
                      Settings
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAccountOpen(false);
                        void handleSignOut();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-navy transition-colors hover:bg-coral/10 hover:text-coral-deep"
                    >
                      <LogOut aria-hidden="true" className="size-4" />
                      Sign out
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="rounded-full px-4 py-2 text-sm font-medium text-navy transition-colors hover:bg-navy/[0.06]"
              >
                Log in
              </Link>
              <Link href="/signup" className={buttonVariants({ size: "sm", className: "px-4" })}>
                Get started
              </Link>
            </>
          )}
        </div>

        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
          className="flex size-10 items-center justify-center rounded-full border border-navy/15 text-navy transition-colors hover:bg-navy/[0.05] lg:hidden"
        >
          <Menu aria-hidden="true" className="size-5" />
        </button>
      </div>

      {menuOpen && typeof document !== "undefined"
        ? createPortal(
            <div data-theme="light" className="fixed inset-0 z-[60] lg:hidden">
              <button
                type="button"
                aria-label="Close menu"
                tabIndex={-1}
                onClick={closeMenu}
                className="absolute inset-0 cursor-default bg-navy/35 backdrop-blur-[2px]"
              />
              <div
                id="mobile-menu"
                ref={menuPanelRef}
                role="dialog"
                aria-modal="true"
                aria-label="Site menu"
                className="absolute right-0 top-0 flex h-full w-[min(21rem,88vw)] flex-col bg-cream shadow-[-24px_0_60px_-30px_rgba(20,33,61,0.6)]"
              >
                <div className="flex h-[68px] items-center justify-between border-b border-navy/10 px-5">
                  <Logo />
                  <button
                    data-autofocus
                    type="button"
                    onClick={closeMenu}
                    aria-label="Close menu"
                    className="flex size-9 items-center justify-center rounded-full border border-navy/15 text-navy transition-colors hover:bg-navy/[0.06]"
                  >
                    <X aria-hidden="true" className="size-4.5" />
                  </button>
                </div>

                {docPage ? (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <DocMobileNav page={docPage} onNavigate={() => setMenuOpen(false)} />
                  </div>
                ) : (
                  <nav aria-label="Mobile" className="flex flex-col gap-1 px-4 py-5">
                    {NAV_LINKS.map((link) => {
                      const active = pathname === link.href;
                      return (
                        <Link
                          key={link.href}
                          href={link.href}
                          onClick={() => setMenuOpen(false)}
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "flex items-center justify-between rounded-xl px-3 py-3 font-display text-lg text-navy transition-colors hover:bg-navy/[0.05]",
                            active && "bg-navy/[0.07]",
                          )}
                        >
                          {link.label}
                          {active ? (
                            <span aria-hidden="true" className="size-1.5 rounded-full bg-coral" />
                          ) : null}
                        </Link>
                      );
                    })}
                  </nav>
                )}

                <div className="mt-auto space-y-2 border-t border-navy/10 p-4">
                  {user ? (
                    <>
                      <div className="mb-2 flex items-center gap-3 px-1">
                        <span className="flex size-9 items-center justify-center rounded-full bg-navy text-[11px] font-semibold text-cream">
                          {initials(user.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-navy">{user.name}</p>
                          <p className="truncate text-xs text-ink-muted">{user.email}</p>
                        </div>
                      </div>
                      <Link
                        href="/chat"
                        onClick={() => setMenuOpen(false)}
                        className={buttonVariants({
                          variant: "secondary",
                          className: "w-full justify-center",
                        })}
                      >
                        Open chat
                      </Link>
                      <Button
                        variant="outline"
                        className="w-full"
                        onClick={() => {
                          void handleSignOut();
                        }}
                      >
                        <LogOut aria-hidden="true" className="size-4" />
                        Sign out
                      </Button>
                    </>
                  ) : (
                    <>
                      <Link
                        href="/signup"
                        onClick={() => setMenuOpen(false)}
                        className={buttonVariants({ className: "w-full justify-center" })}
                      >
                        Get started
                      </Link>
                      <Link
                        href="/login"
                        onClick={() => setMenuOpen(false)}
                        className={buttonVariants({
                          variant: "outline",
                          className: "w-full justify-center",
                        })}
                      >
                        Log in
                      </Link>
                    </>
                  )}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </header>
  );
}

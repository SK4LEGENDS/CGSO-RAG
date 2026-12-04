"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FileText, LogOut, Menu as MenuIcon, MessageSquare, Settings } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/context/auth-context";
import { Logo } from "@/components/layout/logo";
import { Sheet } from "@/components/ui/sheet";

export const APP_NAV = [
  { href: "/chat", label: "Chat", icon: MessageSquare },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "U"
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="App" className="space-y-0.5">
      {APP_NAV.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors",
              active ? "bg-navy text-cream" : "text-navy/75 hover:bg-navy/[0.06] hover:text-navy",
            )}
          >
            <Icon aria-hidden="true" className="size-4" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function UserCard() {
  const { user, signOut } = useAuth();
  return (
    <div className="flex items-center gap-2.5 rounded-xl px-1 py-1">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-navy text-[11px] font-semibold text-cream">
        {user ? initials(user.name) : "?"}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-navy">{user?.name ?? "Guest"}</p>
        <p className="truncate text-[11px] text-ink-muted">{user?.email}</p>
      </div>
      <button
        type="button"
        onClick={async () => {
          await signOut();
          window.location.assign("/");
        }}
        aria-label="Sign out"
        className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-coral/10 hover:text-coral-deep"
      >
        <LogOut aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

/** The frame for app pages other than the chat: navigation rail, page title, content. */
export function AppShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();

  return (
    <div className="flex min-h-dvh bg-cream">
      <aside className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-bone/80 bg-cream-deep/35 px-3 lg:flex">
        <div className="flex h-[60px] items-center px-1">
          <Logo href="/chat" />
        </div>
        <div className="mt-2 flex-1">
          <NavList />
        </div>
        <div className="border-t border-bone/80 py-3">
          <UserCard />
        </div>
      </aside>

      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} label="Navigation" side="left" className="bg-cream-deep px-3">
        <div className="flex h-[60px] items-center px-1">
          <Logo href="/chat" />
        </div>
        <div className="mt-2 flex-1">
          <NavList onNavigate={() => setMenuOpen(false)} />
        </div>
        <div className="border-t border-bone/80 py-3">
          <UserCard />
        </div>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-[60px] items-center gap-2 border-b border-bone/80 bg-cream/85 px-3 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation"
            className="flex size-9 items-center justify-center rounded-lg text-navy/70 transition-colors hover:bg-navy/[0.06] hover:text-navy"
          >
            <MenuIcon aria-hidden="true" className="size-5" />
          </button>
          <Logo href="/chat" />
        </header>

        <main key={pathname} className="animate-fade-up mx-auto w-full max-w-4xl flex-1 px-5 py-8 sm:px-8 sm:py-12">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="font-display text-3xl font-semibold tracking-tight text-navy">{title}</h1>
              {description ? <p className="mt-2 max-w-2xl text-sm leading-relaxed text-navy/70">{description}</p> : null}
            </div>
            {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
          </div>
          <div className="mt-8">{children}</div>
        </main>
      </div>
    </div>
  );
}

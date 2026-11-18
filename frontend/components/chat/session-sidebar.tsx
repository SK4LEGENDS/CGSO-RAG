"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { FileText, LogOut, MessageSquarePlus, Search, Settings, Trash2, X } from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatSession } from "@/lib/chat/types";
import type { AuthUser } from "@/lib/types";
import { Logo } from "@/components/layout/logo";

function startOfDay(date: Date): number {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy.getTime();
}

function bucketFor(timestamp: string): string {
  const time = Date.parse(timestamp);
  const today = startOfDay(new Date());
  const day = 24 * 60 * 60 * 1000;
  if (time >= today) return "Today";
  if (time >= today - day) return "Yesterday";
  if (time >= today - 7 * day) return "Previous 7 days";
  return "Earlier";
}

function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  const today = startOfDay(new Date());
  const time = date.getTime();

  if (time >= today) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  if (time >= today - 6 * 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString([], { weekday: "short" });
  }
  return date.toLocaleDateString([], { day: "2-digit", month: "short" });
}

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

export function SessionSidebar({
  sessions,
  activeId,
  user,
  onSelect,
  onNew,
  onDelete,
  onSignOut,
  onClose,
}: {
  sessions: ChatSession[];
  activeId: string | null;
  user: AuthUser | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onSignOut: () => void;
  onClose?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const groups = useMemo(() => {
    const filtered = sessions.filter((session) =>
      session.title.toLowerCase().includes(search.trim().toLowerCase()),
    );
    const order = ["Today", "Yesterday", "Previous 7 days", "Earlier"];
    const map = new Map<string, ChatSession[]>();

    for (const session of filtered) {
      const bucket = bucketFor(session.updatedAt);
      map.set(bucket, [...(map.get(bucket) ?? []), session]);
    }

    return order
      .filter((bucket) => (map.get(bucket)?.length ?? 0) > 0)
      .map((bucket) => ({ bucket, items: map.get(bucket) ?? [] }));
  }, [sessions, search]);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-[60px] shrink-0 items-center justify-between px-4">
        <Logo />
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conversations"
            className="flex size-8 items-center justify-center rounded-full text-navy/60 hover:bg-navy/[0.06] hover:text-navy xl:hidden"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-coral px-3 py-2.5 text-[13px] font-semibold text-navy transition-colors hover:bg-coral-deep"
        >
          <MessageSquarePlus aria-hidden="true" className="size-4" />
          New chat
        </button>

        <div className="relative mt-3">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted/60"
          />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="h-9 w-full rounded-lg border border-transparent bg-navy/[0.045] pl-8 pr-3 text-xs text-navy outline-none transition-colors placeholder:text-ink-muted/60 focus:border-navy/15 focus:bg-surface"
          />
        </div>
      </div>

      <nav aria-label="Conversations" className="mt-4 flex-1 overflow-y-auto px-2 pb-3">
        {groups.length === 0 ? (
          <p className="px-3 py-6 text-center text-[11px] leading-relaxed text-ink-muted">
            {sessions.length === 0
              ? "No conversations yet. Ask something to start one."
              : "No conversations match that search."}
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.bucket} className="mb-3">
              <p className="px-3 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-muted/70">
                {group.bucket}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((session) => {
                  const active = session.id === activeId;
                  const confirming = confirmId === session.id;

                  return (
                    <li key={session.id} className="group relative">
                      <button
                        type="button"
                        onClick={() => onSelect(session.id)}
                        disabled={confirming}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition-colors",
                          active ? "bg-navy/[0.08]" : "hover:bg-navy/[0.05]",
                        )}
                      >
                        <span
                          className={cn(
                            "min-w-0 flex-1 truncate text-[12px]",
                            active ? "font-medium text-navy" : "text-navy/75",
                          )}
                        >
                          {session.title}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] text-ink-muted/60 group-hover:opacity-0">
                          {formatTime(session.updatedAt)}
                        </span>
                      </button>

                      {confirming ? (
                        <div className="absolute inset-y-0 right-1 flex items-center gap-1 rounded-lg bg-cream px-1">
                          <span className="text-[10px] text-ink-muted">Delete?</span>
                          <button
                            type="button"
                            onClick={() => {
                              onDelete(session.id);
                              setConfirmId(null);
                            }}
                            className="rounded px-1.5 py-1 text-[10px] font-medium text-danger hover:bg-danger/10"
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="rounded px-1.5 py-1 text-[10px] text-ink-muted hover:bg-navy/[0.06]"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmId(session.id)}
                          aria-label={`Delete ${session.title}`}
                          className="absolute inset-y-0 right-1 flex w-7 items-center justify-center rounded opacity-0 transition-opacity hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Trash2 aria-hidden="true" className="size-3.5" />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </nav>

      <div className="shrink-0 border-t border-bone/80 p-3">
        <div className="flex items-center gap-2.5 rounded-xl px-1 py-1">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-navy text-[10px] font-semibold text-cream">
            {user ? initials(user.name) : "?"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-medium text-navy">{user?.name ?? "Guest"}</p>
            <p className="truncate text-[10px] text-ink-muted">{user?.email}</p>
          </div>
          <Link
            href="/documents"
            aria-label="Documents"
            className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/[0.06] hover:text-navy"
          >
            <FileText aria-hidden="true" className="size-4" />
          </Link>
          <Link
            href="/settings"
            aria-label="Settings"
            className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/[0.06] hover:text-navy"
          >
            <Settings aria-hidden="true" className="size-4" />
          </Link>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-coral/10 hover:text-coral-deep"
          >
            <LogOut aria-hidden="true" className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

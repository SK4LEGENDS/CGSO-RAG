"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import Link from "next/link";
import {
  FileText,
  LogOut,
  MessageSquarePlus,
  Pencil,
  Pin,
  PinOff,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type { ChatSession } from "@/lib/chat/types";
import type { AuthUser } from "@/lib/types";
import { Logo } from "@/components/layout/logo";
import { initials } from "@/components/layout/app-shell";
import { Menu } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";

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

const BUCKET_ORDER = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Earlier"];

function SessionRow({
  session,
  active,
  onSelect,
  onRename,
  onTogglePin,
  onDelete,
}: {
  session: ChatSession;
  active: boolean;
  onSelect: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) return;
    setDraft(session.title);
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing, session.title]);

  const commit = () => {
    const title = draft.replace(/\s+/g, " ").trim();
    if (title && title !== session.title) onRename(session.id, title.slice(0, 80));
    setEditing(false);
  };

  if (editing) {
    return (
      <li className="px-1 py-0.5">
        <label className="sr-only" htmlFor={`rename-${session.id}`}>
          Conversation name
        </label>
        <input
          id={`rename-${session.id}`}
          ref={inputRef}
          value={draft}
          maxLength={80}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") commit();
            if (event.key === "Escape") {
              event.stopPropagation();
              setEditing(false);
            }
          }}
          className="h-9 w-full rounded-lg border border-navy/25 bg-surface px-2.5 text-[13px] text-navy outline-none focus:border-coral"
        />
      </li>
    );
  }

  return (
    <li className="group relative">
      <Link
        href={`/chat/${session.id}`}
        onClick={(event) => {
          // A plain click switches conversations in place; modified clicks open a new tab as usual.
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onSelect(session.id);
        }}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex w-full items-center gap-2 rounded-lg py-2 pl-3 pr-9 text-left transition-colors",
          active ? "bg-navy/[0.08]" : "hover:bg-navy/[0.05]",
        )}
      >
        {session.pinned ? <Pin aria-label="Pinned" className="size-3 shrink-0 text-coral-deep" /> : null}
        <span className={cn("min-w-0 flex-1 truncate text-[13px]", active ? "font-medium text-navy" : "text-navy/80")}>
          {session.title}
        </span>
        <span className="shrink-0 font-mono text-[11px] text-ink-muted transition-opacity group-focus-within:opacity-0 group-hover:opacity-0">
          {formatTime(session.updatedAt)}
        </span>
      </Link>

      {confirming ? (
        <div className="absolute inset-y-0 right-1 flex items-center gap-1 rounded-lg bg-cream px-1 shadow-[0_0_0_1px_var(--color-bone)]">
          <span className="text-[11px] text-ink-muted">Delete?</span>
          <button
            type="button"
            autoFocus
            onClick={() => {
              onDelete(session.id);
              setConfirming(false);
            }}
            className="rounded px-1.5 py-1 text-[11px] font-medium text-danger hover:bg-danger/10"
          >
            Yes
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="rounded px-1.5 py-1 text-[11px] text-ink-muted hover:bg-navy/[0.06]"
          >
            No
          </button>
        </div>
      ) : (
        <Menu
          label={`Actions for ${session.title}`}
          className="absolute inset-y-0 right-1 flex items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 has-[[aria-expanded=true]]:opacity-100"
          items={[
            { label: "Rename", icon: Pencil, onSelect: () => setEditing(true) },
            {
              label: session.pinned ? "Unpin" : "Pin to top",
              icon: session.pinned ? PinOff : Pin,
              onSelect: () => onTogglePin(session.id),
            },
            { label: "Delete", icon: Trash2, tone: "danger", onSelect: () => setConfirming(true) },
          ]}
        />
      )}
    </li>
  );
}

export function SessionSidebar({
  sessions,
  activeId,
  user,
  searchRef,
  onSelect,
  onNew,
  onRename,
  onTogglePin,
  onDelete,
  onSignOut,
  onClose,
}: {
  sessions: ChatSession[];
  activeId: string | null;
  user: AuthUser | null;
  searchRef?: RefObject<HTMLInputElement | null>;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
  onSignOut: () => void;
  onClose?: () => void;
}) {
  const [search, setSearch] = useState("");

  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = sessions.filter((session) => session.title.toLowerCase().includes(needle));
    const map = new Map<string, ChatSession[]>();
    for (const session of filtered) {
      const bucket = session.pinned ? "Pinned" : bucketFor(session.updatedAt);
      map.set(bucket, [...(map.get(bucket) ?? []), session]);
    }
    return BUCKET_ORDER.filter((bucket) => (map.get(bucket)?.length ?? 0) > 0).map((bucket) => ({
      bucket,
      items: map.get(bucket) ?? [],
    }));
  }, [sessions, search]);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-[60px] shrink-0 items-center justify-between px-4">
        <Logo href="/chat" />
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conversations"
            className="flex size-8 items-center justify-center rounded-full text-navy/60 hover:bg-navy/[0.06] hover:text-navy"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </div>

      <div className="px-3">
        <button
          type="button"
          onClick={onNew}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-coral px-3 py-2.5 text-[13px] font-semibold text-on-coral transition-colors hover:bg-coral-deep"
        >
          <MessageSquarePlus aria-hidden="true" className="size-4" />
          New chat
        </button>

        <div className="relative mt-3">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-muted"
          />
          <input
            ref={searchRef}
            id="conversation-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && search) {
                event.stopPropagation();
                setSearch("");
              }
            }}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="h-9 w-full rounded-lg border border-transparent bg-navy/[0.045] pl-8 pr-3 text-[13px] text-navy outline-none transition-colors placeholder:text-ink-muted focus:border-navy/15 focus:bg-surface"
          />
        </div>
      </div>

      <nav aria-label="Conversations" className="scroll-region mt-4 flex-1 px-2 pb-3">
        {groups.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs leading-relaxed text-ink-muted">
            {sessions.length === 0
              ? "No conversations yet. Ask something to start one."
              : "No conversations match that search."}
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.bucket} className="mb-3">
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                {group.bucket}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    active={session.id === activeId}
                    onSelect={onSelect}
                    onRename={onRename}
                    onTogglePin={onTogglePin}
                    onDelete={onDelete}
                  />
                ))}
              </ul>
            </div>
          ))
        )}
      </nav>

      <div className="shrink-0 border-t border-bone/80 p-3">
        <div className="flex items-center gap-1.5 rounded-xl px-1 py-1">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-navy text-[11px] font-semibold text-cream">
            {user ? initials(user.name) : "?"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-navy">{user?.name ?? "Guest"}</p>
            <p className="truncate text-[11px] text-ink-muted">{user?.email}</p>
          </div>
          <Tooltip content="Documents" align="end" plain>
            <Link
              href="/documents"
              aria-label="Documents"
              className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/[0.06] hover:text-navy"
            >
              <FileText aria-hidden="true" className="size-4" />
            </Link>
          </Tooltip>
          <Tooltip content="Settings" align="end" plain>
            <Link
              href="/settings"
              aria-label="Settings"
              className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/[0.06] hover:text-navy"
            >
              <Settings aria-hidden="true" className="size-4" />
            </Link>
          </Tooltip>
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

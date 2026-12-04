"use client";

import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  CornerDownLeft,
  Download,
  FileText,
  Keyboard,
  MessageSquare,
  MessageSquarePlus,
  Moon,
  PanelRight,
  Pin,
  Printer,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/context/auth-context";
import { loadSessions } from "@/lib/chat/storage";
import type { ChatSession } from "@/lib/chat/types";
import { sendCommand } from "@/lib/commands";
import { useTheme } from "@/lib/theme";
import { Sheet } from "@/components/ui/sheet";

interface PaletteItem {
  id: string;
  group: "Actions" | "Go to" | "Conversations";
  label: string;
  hint?: string;
  icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  run: () => void;
}

/** Every token of the query must appear in the label (in any order). */
function matches(label: string, query: string): boolean {
  const haystack = label.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => haystack.includes(token));
}

/**
 * Ctrl/⌘+K anywhere in the app: search conversations and run actions from one box.
 * Mounted once in the app layout so it works on the chat, Documents and Settings alike.
 */
export function CommandPalette() {
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const listRef = useRef<HTMLUListElement>(null);

  const onChat = pathname.startsWith("/chat");

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpen = () => setOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener("pluto:palette", onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("pluto:palette", onOpen);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    if (user) setSessions(loadSessions(user.id));
  }, [open, user]);

  const items = useMemo<PaletteItem[]>(() => {
    const close = (fn: () => void) => () => {
      setOpen(false);
      fn();
    };
    const actions: PaletteItem[] = [
      {
        id: "new-chat",
        group: "Actions",
        label: "New chat",
        hint: "Ctrl Shift O",
        icon: MessageSquarePlus,
        run: close(() => (onChat ? sendCommand({ type: "new-chat" }) : router.push("/chat?new=1"))),
      },
      {
        id: "theme",
        group: "Actions",
        label: theme.resolved === "dark" ? "Switch to light theme" : "Switch to dark theme",
        icon: theme.resolved === "dark" ? Sun : Moon,
        run: close(() => theme.setPreference(theme.resolved === "dark" ? "light" : "dark")),
      },
    ];
    if (onChat) {
      actions.push(
        {
          id: "panel",
          group: "Actions",
          label: "Show or hide the evidence panel",
          hint: "Ctrl .",
          icon: PanelRight,
          run: close(() => sendCommand({ type: "toggle-panel" })),
        },
        {
          id: "export-md",
          group: "Actions",
          label: "Export this conversation as Markdown",
          icon: Download,
          run: close(() => sendCommand({ type: "export", format: "markdown" })),
        },
        {
          id: "export-pdf",
          group: "Actions",
          label: "Print or save this conversation as PDF",
          icon: Printer,
          run: close(() => sendCommand({ type: "export", format: "pdf" })),
        },
        {
          id: "shortcuts",
          group: "Actions",
          label: "Keyboard shortcuts",
          hint: "?",
          icon: Keyboard,
          run: close(() => sendCommand({ type: "shortcuts" })),
        },
      );
    }
    const pages = (
      [
        { id: "go-chat", group: "Go to", label: "Chat", icon: MessageSquare, run: close(() => router.push("/chat")) },
        { id: "go-docs", group: "Go to", label: "Documents", icon: FileText, run: close(() => router.push("/documents")) },
        { id: "go-settings", group: "Go to", label: "Settings", icon: Settings, run: close(() => router.push("/settings")) },
      ] satisfies PaletteItem[]
    ).filter((item) => !pathname.startsWith(`/${item.label.toLowerCase()}`)) as PaletteItem[];
    const conversations: PaletteItem[] = [...sessions]
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
      .map((session) => ({
        id: `chat-${session.id}`,
        group: "Conversations" as const,
        label: session.title,
        icon: session.pinned ? Pin : MessageSquare,
        run: close(() =>
          onChat ? sendCommand({ type: "open-chat", id: session.id }) : router.push(`/chat/${session.id}`),
        ),
      }));

    const filtered = [...actions, ...pages, ...conversations].filter((item) => matches(item.label, query));
    // Keep the list short: all matching actions and pages, up to eight conversations.
    let shownChats = 0;
    return filtered.filter((item) => item.group !== "Conversations" || ++shownChats <= 8);
  }, [onChat, pathname, query, router, sessions, theme]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onInputKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(items.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[active]?.run();
    }
  };

  let lastGroup = "";

  return (
    <Sheet open={open} onClose={() => setOpen(false)} label="Command palette" side="top">
      <div className="flex items-center gap-3 border-b border-bone/80 px-4">
        <Search aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
        <input
          data-autofocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items[active] ? `palette-${items[active].id}` : undefined}
          aria-autocomplete="list"
          aria-label="Search conversations and actions"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onInputKey}
          placeholder="Search conversations, or type a command…"
          className="h-14 min-w-0 flex-1 bg-transparent text-[15px] text-navy outline-none placeholder:text-ink-muted"
        />
        <kbd className="hidden rounded border border-bone px-1.5 py-0.5 font-mono text-[11px] text-ink-muted sm:block">Esc</kbd>
      </div>

      <ul id="palette-list" ref={listRef} role="listbox" aria-label="Results" className="scroll-region max-h-[min(60vh,26rem)] p-2">
        {items.length === 0 ? (
          <li className="px-3 py-8 text-center text-sm text-ink-muted">Nothing matches “{query}”.</li>
        ) : (
          items.map((item, index) => {
            const heading = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            const Icon = item.icon;
            const selected = index === active;
            return (
              <li key={item.id} role="presentation">
                {heading ? (
                  <p role="presentation" className="px-3 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-muted">
                    {heading}
                  </p>
                ) : null}
                <div
                  id={`palette-${item.id}`}
                  role="option"
                  aria-selected={selected}
                  data-index={index}
                  onMouseMove={() => setActive(index)}
                  onClick={item.run}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm",
                    selected ? "bg-navy/[0.07] text-navy" : "text-navy/80",
                  )}
                >
                  <Icon aria-hidden={true} className={cn("size-4 shrink-0", selected ? "text-coral-deep" : "text-navy/45")} />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.hint ? <kbd className="shrink-0 font-mono text-[11px] text-ink-muted">{item.hint}</kbd> : null}
                  {selected ? <CornerDownLeft aria-hidden="true" className="size-3.5 shrink-0 text-ink-muted" /> : null}
                </div>
              </li>
            );
          })
        )}
      </ul>
    </Sheet>
  );
}

"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, Download, Keyboard, Menu, PanelRight, Plus, Printer, Search, Sparkles } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/context/auth-context";
import {
  DECISION_META,
  DEFAULT_THRESHOLDS,
  type ChatMessage,
  type ChatSession,
  type GateStage,
  type SourceRef,
  type Thresholds,
  type TraceStep,
} from "@/lib/chat/types";
import {
  SUGGESTED_PROMPTS,
  lastAssistantMeta,
  titleFromQuery,
} from "@/lib/chat/mock-engine";
import { getChatEngine } from "@/lib/chat/engine";
import { adjustThresholds } from "@/lib/chat/thresholds";
import {
  loadActiveId,
  loadDrafts,
  loadSessions,
  loadThresholds,
  saveActiveId,
  saveDrafts,
  saveSessions,
  saveThresholds,
} from "@/lib/chat/storage";
import { SessionSidebar } from "@/components/chat/session-sidebar";
import { MessageBubble } from "@/components/chat/message-bubble";
import { Composer } from "@/components/chat/composer";
import { DocumentScope } from "@/components/chat/document-scope";
import { ConfidencePanel } from "@/components/confidence/confidence-panel";
import { SourceDrawer } from "@/components/confidence/sources";
import { StatusBanner } from "@/components/chat/status-banner";
import { useToast } from "@/components/ui/toast";
import { useApiStatus } from "@/lib/chat/use-api-status";
import { useChatScroll } from "@/lib/chat/use-chat-scroll";
import { Sheet } from "@/components/ui/sheet";
import { ShortcutsDialog } from "@/components/chat/shortcuts-dialog";
import { Menu as ActionMenu } from "@/components/ui/menu";
import { onCommand } from "@/lib/commands";
import { downloadMarkdown, printConversation } from "@/lib/chat/export";

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Plain-language progress for each pipeline stage, shown while an answer is being written. */
const STAGE_LABELS: Record<GateStage, string> = {
  classify: "Reading your question",
  draft: "Drafting an answer from your documents",
  score: "Checking how confident the draft is",
  gate: "Deciding whether to trust it",
};

/** The document scope of the active chat, or the draft scope for a chat not yet started. */
function scopeOf(activeId: string | null, sessions: ChatSession[], draft: string[]): string[] {
  const session = sessions.find((item) => item.id === activeId);
  return session ? (session.sources ?? []) : draft;
}

/** True when the keystroke is going into a text field, where single-key shortcuts must not fire. */
function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName);
}

export function ChatWorkspace({ initialId }: { initialId?: string } = {}) {
  const { user, signOut } = useAuth();
  // The greeting depends on the clock and the signed-in name, so it is set after mount
  // to keep the server and client markup identical.
  const [greeting, setGreeting] = useState("Welcome to CGSO-RAG");
  useEffect(() => {
    const hour = new Date().getHours();
    const part = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
    const first = user?.name?.trim().split(/\s+/)[0];
    setGreeting(first ? `${part}, ${first}` : `${part}`);
  }, [user]);
  const engine = useMemo(() => getChatEngine(), []);
  const apiStatus = useApiStatus();
  const toast = useToast();
  const { scrollRef, contentRef, onScroll, showJump, scrollToBottom } = useChatScroll();
  // The question sent in this view; its turn is held at one viewport tall so it sits at the top.
  const [pinnedId, setPinnedId] = useState<string | null>(null);

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [thresholds, setThresholds] = useState<Thresholds>(DEFAULT_THRESHOLDS);
  const [hydrated, setHydrated] = useState(false);
  const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});

  const [query, setQuery] = useState("");
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const [stage, setStage] = useState<GateStage | null>(null);
  const [liveTrace, setLiveTrace] = useState<TraceStep[]>([]);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelSheet, setPanelSheet] = useState(false);
  const [drawerSource, setDrawerSource] = useState<SourceRef | null>(null);
  // Scope for a chat that has no session yet; it is saved on the session at the first message.
  const [draftScope, setDraftScope] = useState<string[]>([]);

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Spoken to screen readers when an answer finishes.
  const [announcement, setAnnouncement] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // Unsent text per conversation ("new" for a chat not started yet).
  const draftsRef = useRef<Record<string, string>>({});
  const draftKey = activeId ?? "new";

  const streaming = streamingId !== null;

  useEffect(() => {
    if (!user) return;
    const stored = loadSessions(user.id);
    const storedActive = loadActiveId(user.id);

    setSessions(stored);
    setThresholds(loadThresholds(user.id));
    draftsRef.current = loadDrafts(user.id);

    const exists = (id: string | null | undefined) => Boolean(id && stored.some((session) => session.id === id));
    let nextActive: string | null;
    const wantsNew = new URLSearchParams(window.location.search).has("new");
    if (wantsNew) nextActive = null;
    else if (initialId && exists(initialId)) nextActive = initialId;
    else if (exists(storedActive)) nextActive = storedActive;
    else nextActive = stored[0]?.id ?? null;
    if (initialId && !exists(initialId)) {
      toast({
        title: "Conversation not found",
        description: "It may have been deleted, or it was saved in a different browser.",
        tone: "info",
      });
    }
    setActiveId(nextActive);
    setQuery(draftsRef.current[nextActive ?? "new"] ?? "");
    setHydrated(true);
    // Only on sign-in: the URL id is read once, then the workspace owns the URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Keep the address bar on /chat/<id> so a conversation can be bookmarked or shared on this device.
  useEffect(() => {
    if (!hydrated) return;
    const path = activeId ? `/chat/${activeId}` : "/chat";
    if (window.location.pathname + window.location.search !== path) window.history.replaceState(null, "", path);
  }, [activeId, hydrated]);

  // Save unsent text as it is typed.
  useEffect(() => {
    if (!hydrated || !user) return;
    draftsRef.current = { ...draftsRef.current, [draftKey]: query };
    const timer = window.setTimeout(() => saveDrafts(user.id, draftsRef.current), 300);
    return () => window.clearTimeout(timer);
  }, [query, draftKey, hydrated, user]);

  useEffect(() => {
    if (hydrated && user) saveSessions(user.id, sessions);
  }, [sessions, hydrated, user]);

  useEffect(() => {
    if (hydrated && user) saveThresholds(user.id, thresholds);
  }, [thresholds, hydrated, user]);

  useEffect(() => {
    if (hydrated && user) saveActiveId(user.id, activeId);
  }, [activeId, hydrated, user]);

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeId) ?? null,
    [sessions, activeId],
  );

  const meta = activeSession ? lastAssistantMeta(activeSession.messages) : undefined;

  // Opening a conversation, or sending into one, lands at the bottom of the thread.
  useLayoutEffect(() => {
    scrollToBottom();
  }, [activeId, pinnedId, hydrated, scrollToBottom]);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || streaming || !user) return;

      const now = new Date().toISOString();
      const userId = newId();
      const assistantId = newId();

      const userMessage: ChatMessage = {
        id: userId,
        role: "user",
        content: text,
        createdAt: now,
      };
      const assistantMessage: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        createdAt: now,
        status: "streaming",
      };

      let targetId = activeId;
      let created: ChatSession | null = null;
      const scopeAtSend = scopeOf(activeId, sessions, draftScope);

      if (!targetId) {
        targetId = newId();
        created = {
          id: targetId,
          title: titleFromQuery(text),
          createdAt: now,
          updatedAt: now,
          messages: [userMessage, assistantMessage],
          sources: scopeAtSend,
        };
      }

      const sessionId = targetId;
      setSessions((previous) =>
        created
          ? [created, ...previous]
          : previous.map((session) =>
              session.id === sessionId
                ? {
                    ...session,
                    updatedAt: now,
                    messages: [...session.messages, userMessage, assistantMessage],
                  }
                : session,
            ),
      );
      draftsRef.current = { ...draftsRef.current, [activeId ?? "new"]: "" };
      setActiveId(sessionId);
      setPinnedId(userId);
      setQuery("");
      setAnnouncement("");
      setStreamingId(assistantId);
      setStage(null);
      setLiveTrace([]);

      const controller = new AbortController();
      abortRef.current = controller;

      const updateAssistant = (updater: (message: ChatMessage) => ChatMessage) => {
        setSessions((previous) =>
          previous.map((session) =>
            session.id === sessionId
              ? {
                  ...session,
                  messages: session.messages.map((message) =>
                    message.id === assistantId ? updater(message) : message,
                  ),
                }
              : session,
          ),
        );
      };

      try {
        const result = await engine.stream({
          query: text,
          thresholds,
          sources: scopeAtSend,
          signal: controller.signal,
          onStage: (nextStage, partial) => {
            setStage(nextStage);
            if (partial.trace) setLiveTrace(partial.trace);
          },
          onDelta: (delta) => {
            updateAssistant((message) => ({ ...message, content: message.content + delta }));
          },
          onReset: () => updateAssistant((message) => ({ ...message, content: "" })),
          onFinal: (text) => updateAssistant((message) => ({ ...message, content: text })),
        });

        updateAssistant((message) => ({ ...message, status: "complete", meta: result }));
        setAnnouncement(
          `Answer ready. Gate decision: ${DECISION_META[result.decision].label}, confidence ${result.confidence.toFixed(2)}.`,
        );
        setSessions((previous) =>
          previous.map((session) =>
            session.id === sessionId
              ? { ...session, updatedAt: new Date().toISOString() }
              : session,
          ),
        );
      } catch (error) {
        const aborted = error instanceof DOMException && error.name === "AbortError";
        const detail = error instanceof Error ? error.message : "unknown error";
        updateAssistant((message) => ({
          ...message,
          status: aborted ? "stopped" : "error",
          // Keep any partial text; otherwise say what went wrong instead of leaving the bubble empty.
          content: aborted || message.content
            ? message.content
            : `I could not finish this answer (${detail}). Try again, or ask a shorter question.`,
        }));
      } finally {
        setStreamingId(null);
        setStage(null);
        abortRef.current = null;
      }
    },
    [activeId, draftScope, engine, sessions, streaming, thresholds, user],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const regenerate = useCallback(() => {
    if (!activeSession || streaming) return;
    const messages = activeSession.messages;
    const lastUserIndex = [...messages].reverse().findIndex((message) => message.role === "user");
    if (lastUserIndex === -1) return;
    const index = messages.length - 1 - lastUserIndex;
    const lastUser = messages[index];

    setSessions((previous) =>
      previous.map((session) =>
        session.id === activeSession.id
          ? { ...session, messages: session.messages.slice(0, index + 1) }
          : session,
      ),
    );
    void send(lastUser.content);
  }, [activeSession, send, streaming]);

  const selectSession = useCallback((id: string) => {
    setActiveId(id);
    setQuery(draftsRef.current[id] ?? "");
    setPinnedId(null);
    setSidebarOpen(false);
  }, []);

  const renameSession = useCallback(
    (id: string, title: string) => {
      setSessions((previous) => previous.map((session) => (session.id === id ? { ...session, title } : session)));
      toast({ title: "Conversation renamed", description: title });
    },
    [toast],
  );

  const togglePin = useCallback(
    (id: string) => {
      const session = sessions.find((item) => item.id === id);
      setSessions((previous) =>
        previous.map((item) => (item.id === id ? { ...item, pinned: !item.pinned } : item)),
      );
      toast({ title: session?.pinned ? "Unpinned" : "Pinned to the top", tone: "info" });
    },
    [sessions, toast],
  );

  const startNewChat = useCallback(() => {
    abortRef.current?.abort();
    setActiveId(null);
    setPinnedId(null);
    setQuery(draftsRef.current.new ?? "");
    setLiveTrace([]);
    setStage(null);
    setSidebarOpen(false);
  }, []);

  const removeSession = useCallback(
    (id: string) => {
      if (streamingId) {
        const session = sessions.find((item) => item.id === id);
        const isStreamingHere = session?.messages.some((message) => message.id === streamingId);
        if (isStreamingHere) abortRef.current?.abort();
      }
      const removed = sessions.find((session) => session.id === id);
      const next = sessions.filter((session) => session.id !== id);
      setSessions(next);
      if (activeId === id) {
        setActiveId(next[0]?.id ?? null);
        setPinnedId(null);
      }
      toast({ title: "Conversation deleted", description: removed?.title });
    },
    [activeId, sessions, streamingId, toast],
  );

  const updateThreshold = useCallback((key: keyof Thresholds, value: number) => {
    setThresholds((previous) => adjustThresholds(previous, key, value));
  }, []);

  const handleSignOut = useCallback(async () => {
    abortRef.current?.abort();
    await signOut();
    window.location.assign("/");
  }, [signOut]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // A modal (sheet, dialog, source drawer) owns the keyboard while it is open.
      if (document.querySelector('[aria-modal="true"]')) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && event.shiftKey && key === "o") {
        event.preventDefault();
        startNewChat();
        window.setTimeout(() => composerRef.current?.focus(), 0);
      } else if (mod && key === ".") {
        event.preventDefault();
        if (window.matchMedia("(min-width: 1280px)").matches) setPanelOpen((open) => !open);
        else setPanelSheet((open) => !open);
      } else if (event.key === "Escape" && streaming) {
        event.preventDefault();
        stop();
      } else if (!mod && !event.altKey && !isTyping(event.target)) {
        if (event.key === "/") {
          event.preventDefault();
          composerRef.current?.focus();
        } else if (event.key === "?") {
          event.preventDefault();
          setShortcutsOpen(true);
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [startNewChat, stop, streaming]);

  const exportActive = useCallback(
    (format: "markdown" | "pdf") => {
      if (!activeSession || activeSession.messages.length === 0) {
        toast({ title: "Nothing to export yet", description: "Open a conversation with at least one answer.", tone: "info" });
        return;
      }
      if (format === "markdown") {
        downloadMarkdown(activeSession);
        toast({ title: "Conversation exported", description: "Saved as a Markdown file." });
      } else if (!printConversation(activeSession)) {
        toast({ title: "The print window was blocked", description: "Allow pop-ups for this site and try again.", tone: "error" });
      }
    },
    [activeSession, toast],
  );

  useEffect(
    () =>
      onCommand((command) => {
        if (command.type === "new-chat") startNewChat();
        else if (command.type === "open-chat") {
          if (sessions.some((session) => session.id === command.id)) selectSession(command.id);
        } else if (command.type === "toggle-panel") {
          if (window.matchMedia("(min-width: 1280px)").matches) setPanelOpen((open) => !open);
          else setPanelSheet((open) => !open);
        } else if (command.type === "shortcuts") setShortcutsOpen(true);
        else if (command.type === "export") exportActive(command.format);
      }),
    [exportActive, selectSession, sessions, startNewChat],
  );

  const submitFeedback = useCallback(
    async (message: ChatMessage, correct: boolean) => {
      // One label per answer: a second click would double-count in the TSO update.
      if (feedback[message.id]) return;
      setFeedback((previous) => ({ ...previous, [message.id]: correct ? "up" : "down" }));
      if (!engine.feedback || !message.meta?.traceId) return;
      try {
        await engine.feedback(message.meta.traceId, correct);
        toast({
          title: "Thanks, feedback recorded",
          description: "The gate uses it to tune its thresholds for this kind of question.",
        });
      } catch {
        toast({ title: "Feedback not sent", description: "The API could not be reached.", tone: "error" });
      }
    },
    [engine, feedback, toast],
  );

  const messages = activeSession?.messages ?? [];
  const lastAssistantId = [...messages].reverse().find((message) => message.role === "assistant")?.id;

  // Messages before the pinned question, and the pinned turn itself.
  const turns = useMemo(() => {
    const index = pinnedId ? messages.findIndex((message) => message.id === pinnedId) : -1;
    return index === -1
      ? { before: messages, pinned: [] as ChatMessage[] }
      : { before: messages.slice(0, index), pinned: messages.slice(index) };
  }, [messages, pinnedId]);

  const renderMessage = (message: ChatMessage) => (
    <MessageBubble
      key={message.id}
      message={message}
      progress={message.id === streamingId ? STAGE_LABELS[stage ?? "classify"] : undefined}
      canRegenerate={
        !streaming && message.id === lastAssistantId && message.status !== "streaming"
      }
      onRegenerate={regenerate}
      onFeedback={(correct) => void submitFeedback(message, correct)}
      onOpenSource={setDrawerSource}
      feedback={feedback[message.id] ?? null}
    />
  );

  const panelProps = {
    meta,
    thresholds,
    onThresholdsChange: updateThreshold,
    onResetThresholds: () => {
      setThresholds(DEFAULT_THRESHOLDS);
      toast({ title: "Thresholds reset to defaults", tone: "info" });
    },
    trace: liveTrace,
    running: streaming,
    activeStage: stage,
    onSelectSource: (source: SourceRef) => setDrawerSource(source),
  };

  /** Set the document scope of the active chat, or of the chat about to be started. */
  const setScope = (next: string[]) => {
    if (activeId && sessions.some((session) => session.id === activeId)) {
      setSessions((previous) => previous.map((session) => (session.id === activeId ? { ...session, sources: next } : session)));
    } else {
      setDraftScope(next);
    }
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-cream">
      <aside className="hidden w-[272px] shrink-0 border-r border-bone/80 bg-cream-deep/35 lg:flex">
        <SessionSidebar
          sessions={sessions}
          activeId={activeId}
          user={user}
          searchRef={searchRef}
          onSelect={selectSession}
          onNew={startNewChat}
          onRename={renameSession}
          onTogglePin={togglePin}
          onDelete={removeSession}
          onSignOut={handleSignOut}
        />
      </aside>

      <Sheet
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        label="Conversations"
        side="left"
        className="bg-cream-deep lg:hidden"
      >
        <SessionSidebar
          sessions={sessions}
          activeId={activeId}
          user={user}
          onSelect={selectSession}
          onNew={startNewChat}
          onRename={renameSession}
          onTogglePin={togglePin}
          onDelete={removeSession}
          onSignOut={handleSignOut}
          onClose={() => setSidebarOpen(false)}
        />
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[60px] shrink-0 items-center gap-2 border-b border-bone/80 px-3 sm:px-5">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open conversations"
            className="flex size-9 items-center justify-center rounded-lg text-navy/70 transition-colors hover:bg-navy/[0.06] hover:text-navy lg:hidden"
          >
            <Menu aria-hidden="true" className="size-5" />
          </button>

          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-navy">
              {activeSession?.title ?? "New conversation"}
            </p>
            <p className="truncate text-[11px] text-ink-muted">
              Confidence-gated pipeline · {engine.label}
            </p>
          </div>

          <button
            type="button"
            onClick={startNewChat}
            aria-label="New chat"
            className="flex size-9 items-center justify-center rounded-lg text-navy/70 transition-colors hover:bg-navy/[0.06] hover:text-navy lg:hidden"
          >
            <Plus aria-hidden="true" className="size-5" />
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event("pluto:palette"))}
            aria-label="Search and commands"
            aria-keyshortcuts="Control+K Meta+K"
            className="flex size-9 items-center justify-center rounded-lg text-navy/70 transition-colors hover:bg-navy/[0.06] hover:text-navy"
          >
            <Search aria-hidden="true" className="size-5" />
          </button>

          {activeSession && activeSession.messages.length > 0 ? (
            <ActionMenu
              label="Conversation actions"
              triggerClassName="size-9 rounded-lg text-navy/70"
              items={[
                { label: "Export as Markdown", icon: Download, onSelect: () => exportActive("markdown") },
                { label: "Print or save as PDF", icon: Printer, onSelect: () => exportActive("pdf") },
              ]}
            />
          ) : null}

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label="Keyboard shortcuts"
            aria-keyshortcuts="Shift+?"
            className="hidden size-9 items-center justify-center rounded-lg text-navy/70 transition-colors hover:bg-navy/[0.06] hover:text-navy sm:flex"
          >
            <Keyboard aria-hidden="true" className="size-5" />
          </button>

          <button
            type="button"
            onClick={() => setPanelSheet(true)}
            aria-label="Open confidence panel"
            className="flex size-9 items-center justify-center rounded-lg text-navy/70 transition-colors hover:bg-navy/[0.06] hover:text-navy xl:hidden"
          >
            <PanelRight aria-hidden="true" className="size-5" />
          </button>

          <button
            type="button"
            onClick={() => setPanelOpen((open) => !open)}
            aria-pressed={panelOpen}
            aria-label={panelOpen ? "Hide confidence panel" : "Show confidence panel"}
            className={cn(
              "hidden size-9 items-center justify-center rounded-lg transition-colors xl:flex",
              panelOpen
                ? "bg-navy/[0.08] text-navy"
                : "text-navy/70 hover:bg-navy/[0.06] hover:text-navy",
            )}
          >
            <PanelRight aria-hidden="true" className="size-5" />
          </button>
        </header>

        <StatusBanner status={apiStatus} />

        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            onScroll={onScroll}
            tabIndex={-1}
            className="scroll-region h-full overflow-x-hidden outline-none [container-type:size]"
          >
            <div ref={contentRef}>
              {!hydrated ? (
                <ThreadSkeleton />
              ) : messages.length === 0 ? (
                <div className="mx-auto flex min-h-[100cqh] max-w-2xl flex-col items-center justify-center px-5 py-10 text-center">
                  <span className="animate-pop-in flex size-12 items-center justify-center rounded-2xl bg-navy text-cream shadow-[var(--shadow-lift)]">
                    <Sparkles aria-hidden="true" className="size-5 text-coral" />
                  </span>
                  <h1 className="animate-fade-up mt-6 font-display text-4xl font-semibold tracking-tight text-navy sm:text-[2.6rem]">
                    {greeting}
                  </h1>
                  <p className="animate-fade-up mt-3 max-w-md text-[15px] leading-relaxed text-navy/70" style={{ animationDelay: "80ms" }}>
                    Ask anything, or add a document and ask about it. Every answer shows how confident the
                    pipeline is and which passages it used.
                  </p>

                  <div className="mt-9 grid w-full gap-2.5 sm:grid-cols-2">
                    {SUGGESTED_PROMPTS.map((prompt, index) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void send(prompt)}
                        className="animate-fade-up group rounded-2xl border border-bone/80 bg-surface px-4 py-3.5 text-left text-sm leading-snug text-navy/80 shadow-[0_1px_0_rgba(20,33,61,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:border-coral/50 hover:text-navy hover:shadow-[var(--shadow-lift)]"
                        style={{ animationDelay: `${160 + index * 70}ms` }}
                      >
                        <span className="flex items-center justify-between gap-3">
                          {prompt}
                          <span aria-hidden="true" className="text-coral opacity-0 transition-opacity group-hover:opacity-100">→</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
                  {turns.before.map(renderMessage)}
                  {turns.pinned.length > 0 ? (
                    <div className="space-y-6" style={{ minHeight: "calc(100cqh - 48px)" }}>
                      {turns.pinned.map(renderMessage)}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>

          {showJump && messages.length > 0 ? (
            <button
              type="button"
              onClick={() => scrollToBottom(true)}
              className="animate-pop-in absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-bone bg-surface px-3.5 py-2 text-xs font-medium text-navy shadow-[var(--shadow-lift)] transition-colors hover:border-navy/25"
            >
              <ArrowDown aria-hidden="true" className="size-3.5" />
              {streaming ? "Follow the answer" : "Jump to latest"}
            </button>
          ) : null}
        </div>

        <Composer
          value={query}
          onChange={setQuery}
          onSubmit={() => void send(query)}
          onStop={stop}
          running={streaming}
          inputRef={composerRef}
          modeLabel={engine.id === "remote" ? "FastAPI backend" : "in-browser mock pipeline"}
          disabledReason={
            apiStatus.state === "offline"
              ? "The CGSO-RAG API is offline. Start the backend to ask questions."
              : apiStatus.state === "failed"
                ? "The model failed to load, so questions cannot be answered."
                : undefined
          }
          thresholds={thresholds}
          onThresholdsChange={setThresholds}
          scope={scopeOf(activeId, sessions, draftScope)}
          onMention={
            engine.id === "remote" && !streaming
              ? (source) => {
                  const current = scopeOf(activeId, sessions, draftScope);
                  if (!current.includes(source)) setScope([...current, source]);
                }
              : undefined
          }
          toolbar={
            engine.id === "remote" ? (
              <DocumentScope selected={scopeOf(activeId, sessions, draftScope)} disabled={streaming} onChange={setScope} />
            ) : null
          }
        />
      </div>

      {panelOpen ? (
        <div className="hidden w-[360px] shrink-0 xl:block">
          <ConfidencePanel {...panelProps} />
        </div>
      ) : null}

      <Sheet
        open={panelSheet}
        onClose={() => setPanelSheet(false)}
        label="Evidence and confidence"
        side="panel"
        className="xl:hidden"
      >
        <ConfidencePanel {...panelProps} onClose={() => setPanelSheet(false)} />
      </Sheet>

      <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <SourceDrawer source={drawerSource} onClose={() => setDrawerSource(null)} />
    </div>
  );
}

/** Placeholder bubbles while the saved conversations load. */
function ThreadSkeleton() {
  return (
    <div aria-hidden="true" className="mx-auto max-w-3xl animate-pulse space-y-6 px-4 py-6 sm:px-6">
      <div className="ml-auto h-10 w-2/5 rounded-2xl bg-navy/[0.07]" />
      <div className="flex gap-3">
        <div className="size-7 rounded-lg bg-navy/[0.08]" />
        <div className="flex-1 space-y-2.5 rounded-2xl border border-bone/70 bg-surface/70 p-4">
          <div className="h-3 w-11/12 rounded bg-navy/[0.07]" />
          <div className="h-3 w-4/5 rounded bg-navy/[0.07]" />
          <div className="h-3 w-3/5 rounded bg-navy/[0.07]" />
        </div>
      </div>
      <div className="ml-auto h-10 w-1/3 rounded-2xl bg-navy/[0.07]" />
    </div>
  );
}

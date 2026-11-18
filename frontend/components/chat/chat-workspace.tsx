"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Menu, PanelRight, Plus, Sparkles } from "lucide-react";
import { cn } from "@/lib/cn";
import { useAuth } from "@/context/auth-context";
import {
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
import {
  loadActiveId,
  loadSessions,
  loadThresholds,
  saveActiveId,
  saveSessions,
  saveThresholds,
} from "@/lib/chat/storage";
import { SessionSidebar } from "@/components/chat/session-sidebar";
import { MessageBubble } from "@/components/chat/message-bubble";
import { Composer } from "@/components/chat/composer";
import { DocumentScope } from "@/components/chat/document-scope";
import { ConfidencePanel } from "@/components/confidence/confidence-panel";
import { SourceDrawer } from "@/components/confidence/sources";

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

const clamp = (value: number) => Math.round(Math.min(0.98, Math.max(0.02, value)) * 100) / 100;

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

export function ChatWorkspace() {
  const { user, signOut } = useAuth();
  // The greeting depends on the clock and the signed-in name, so it is set after mount
  // to keep the server and client markup identical.
  const [greeting, setGreeting] = useState("Welcome to Pluto");
  useEffect(() => {
    const hour = new Date().getHours();
    const part = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
    const first = user?.name?.trim().split(/\s+/)[0];
    setGreeting(first ? `${part}, ${first}` : `${part}`);
  }, [user]);
  const engine = useMemo(() => getChatEngine(), []);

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

  const abortRef = useRef<AbortController | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  const streaming = streamingId !== null;

  useEffect(() => {
    if (!user) return;
    const stored = loadSessions(user.id);
    const storedActive = loadActiveId(user.id);

    setSessions(stored);
    setThresholds(loadThresholds(user.id));
    setActiveId(
      storedActive && stored.some((session) => session.id === storedActive)
        ? storedActive
        : (stored[0]?.id ?? null),
    );
    setHydrated(true);
  }, [user]);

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

  useEffect(() => {
    const element = threadRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [activeSession?.messages, streaming]);

  useEffect(() => {
    if (!sidebarOpen && !panelSheet) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setSidebarOpen(false);
      setPanelSheet(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sidebarOpen, panelSheet]);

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
      setActiveId(sessionId);
      setQuery("");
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

  const startNewChat = useCallback(() => {
    abortRef.current?.abort();
    setActiveId(null);
    setQuery("");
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
      const next = sessions.filter((session) => session.id !== id);
      setSessions(next);
      if (activeId === id) setActiveId(next[0]?.id ?? null);
    },
    [activeId, sessions, streamingId],
  );

  const updateThreshold = useCallback((key: keyof Thresholds, value: number) => {
    setThresholds((previous) => {
      const next = { ...previous, [key]: value };
      if (key === "high") next.mid = clamp(Math.min(next.mid, value - 0.05));
      if (key === "mid") {
        next.low = clamp(Math.min(next.low, value - 0.05));
        next.high = clamp(Math.max(next.high, value + 0.05));
      }
      if (key === "low") next.mid = clamp(Math.max(next.mid, value + 0.05));
      next.low = clamp(Math.min(next.low, next.mid - 0.05));
      return next;
    });
  }, []);

  const handleSignOut = useCallback(async () => {
    abortRef.current?.abort();
    await signOut();
    window.location.assign("/");
  }, [signOut]);

  const submitFeedback = useCallback(
    async (message: ChatMessage, correct: boolean) => {
      // One label per answer: a second click would double-count in the TSO update.
      if (feedback[message.id]) return;
      setFeedback((previous) => ({ ...previous, [message.id]: correct ? "up" : "down" }));
      if (!engine.feedback || !message.meta?.traceId) return;
      try {
        await engine.feedback(message.meta.traceId, correct);
      } catch {
        // Keep the local state; the next feedback attempt will retry.
      }
    },
    [engine, feedback],
  );

  const messages = activeSession?.messages ?? [];
  const lastAssistantId = [...messages].reverse().find((message) => message.role === "assistant")?.id;

  const panelProps = {
    meta,
    thresholds,
    onThresholdsChange: updateThreshold,
    onResetThresholds: () => setThresholds(DEFAULT_THRESHOLDS),
    trace: liveTrace,
    running: streaming,
    activeStage: stage,
    onSelectSource: (source: SourceRef) => setDrawerSource(source),
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-cream">
      <aside className="hidden w-[272px] shrink-0 border-r border-bone/80 bg-cream-deep/35 lg:flex">
        <SessionSidebar
          sessions={sessions}
          activeId={activeId}
          user={user}
          onSelect={(id) => {
            setActiveId(id);
            setSidebarOpen(false);
          }}
          onNew={startNewChat}
          onDelete={removeSession}
          onSignOut={handleSignOut}
        />
      </aside>

      {sidebarOpen ? (
        <div className="fixed inset-0 z-[70] lg:hidden">
          <button
            type="button"
            aria-label="Close conversations"
            tabIndex={-1}
            onClick={() => setSidebarOpen(false)}
            className="absolute inset-0 cursor-default bg-navy/35 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Conversations"
            className="absolute left-0 top-0 h-full w-[min(19rem,85vw)] bg-cream-deep shadow-[24px_0_60px_-30px_rgba(20,33,61,0.6)]"
          >
            <SessionSidebar
              sessions={sessions}
              activeId={activeId}
              user={user}
              onSelect={(id) => {
                setActiveId(id);
                setSidebarOpen(false);
              }}
              onNew={startNewChat}
              onDelete={removeSession}
              onSignOut={handleSignOut}
              onClose={() => setSidebarOpen(false)}
            />
          </div>
        </div>
      ) : null}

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
            <p className="truncate text-[10px] text-ink-muted">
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

        <div ref={threadRef} className="flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-5 py-10 text-center">
              <span className="animate-pop-in flex size-12 items-center justify-center rounded-2xl bg-navy text-cream shadow-[var(--shadow-lift)]">
                <Sparkles aria-hidden="true" className="size-5 text-coral" />
              </span>
              <h1 className="animate-fade-up mt-6 font-display text-4xl font-semibold tracking-tight text-navy sm:text-[2.6rem]">
                {greeting}
              </h1>
              <p className="animate-fade-up mt-3 max-w-md text-[15px] leading-relaxed text-navy/60" style={{ animationDelay: "80ms" }}>
                Ask anything, or add a document and ask about it. Every answer shows how confident the
                pipeline is and which passages it used.
              </p>

              <div className="mt-9 grid w-full gap-2.5 sm:grid-cols-2">
                {SUGGESTED_PROMPTS.map((prompt, index) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void send(prompt)}
                    className="animate-fade-up group rounded-2xl border border-bone/80 bg-surface px-4 py-3.5 text-left text-[13px] leading-snug text-navy/75 shadow-[0_1px_0_rgba(20,33,61,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:border-coral/50 hover:text-navy hover:shadow-[var(--shadow-lift)]"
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
              {messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  progress={message.id === streamingId ? STAGE_LABELS[stage ?? "classify"] : undefined}
                  canRegenerate={
                    !streaming && message.id === lastAssistantId && message.status === "complete"
                  }
                  onRegenerate={regenerate}
                  onFeedback={(correct) => void submitFeedback(message, correct)}
                  feedback={feedback[message.id] ?? null}
                />
              ))}
            </div>
          )}
        </div>

        {engine.id === "remote" ? (
          <DocumentScope
            selected={scopeOf(activeId, sessions, draftScope)}
            disabled={streaming}
            onChange={(next) => {
              if (activeId && sessions.some((session) => session.id === activeId)) {
                setSessions((previous) =>
                  previous.map((session) =>
                    session.id === activeId ? { ...session, sources: next } : session,
                  ),
                );
              } else {
                setDraftScope(next);
              }
            }}
          />
        ) : null}

        <Composer
          value={query}
          onChange={setQuery}
          onSubmit={() => void send(query)}
          onStop={stop}
          running={streaming}
          modeLabel={engine.id === "remote" ? "FastAPI backend" : "in-browser mock pipeline"}
        />
      </div>

      {panelOpen ? (
        <div className="hidden w-[360px] shrink-0 xl:block">
          <ConfidencePanel {...panelProps} />
        </div>
      ) : null}

      {panelSheet ? (
        <div className="fixed inset-0 z-[70] xl:hidden">
          <button
            type="button"
            aria-label="Close confidence panel"
            tabIndex={-1}
            onClick={() => setPanelSheet(false)}
            className="absolute inset-0 cursor-default bg-navy/35 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Evidence and confidence"
            className="absolute right-0 top-0 h-full w-[min(24rem,92vw)] shadow-[-24px_0_60px_-30px_rgba(20,33,61,0.6)]"
          >
            <ConfidencePanel {...panelProps} onClose={() => setPanelSheet(false)} />
          </div>
        </div>
      ) : null}

      <SourceDrawer source={drawerSource} onClose={() => setDrawerSource(null)} />
    </div>
  );
}

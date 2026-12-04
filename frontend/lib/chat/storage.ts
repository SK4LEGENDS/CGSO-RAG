import type { ChatSession, Thresholds } from "@/lib/chat/types";
import { DEFAULT_THRESHOLDS } from "@/lib/chat/types";

const MAX_SESSIONS = 30;
const MAX_MESSAGES = 80;

const key = (suffix: string, userId: string) => `cgso.chat.${suffix}.v2.${userId}`;

function readJson<T>(storageKey: string): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(storageKey: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // quota exceeded — the in-memory session keeps working for this tab
  }
}

export function loadSessions(userId: string): ChatSession[] {
  const sessions = readJson<ChatSession[]>(key("sessions", userId));
  if (!Array.isArray(sessions)) return [];
  return sessions
    .filter((session) => session && typeof session.id === "string" && Array.isArray(session.messages))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function saveSessions(userId: string, sessions: ChatSession[]): void {
  const trimmed = [...sessions]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_SESSIONS)
    .map((session) => ({
      ...session,
      messages: session.messages.slice(-MAX_MESSAGES),
    }));
  writeJson(key("sessions", userId), trimmed);
}

export function loadThresholds(userId: string): Thresholds {
  const stored = readJson<Thresholds>(key("thresholds", userId));
  if (
    stored &&
    typeof stored.high === "number" &&
    typeof stored.mid === "number" &&
    typeof stored.low === "number"
  ) {
    return stored;
  }
  return DEFAULT_THRESHOLDS;
}

export function saveThresholds(userId: string, thresholds: Thresholds): void {
  writeJson(key("thresholds", userId), thresholds);
}

/** Unsent composer text, keyed by conversation id ("new" for a chat not started yet). */
export function loadDrafts(userId: string): Record<string, string> {
  const drafts = readJson<Record<string, string>>(key("drafts", userId));
  return drafts && typeof drafts === "object" ? drafts : {};
}

export function saveDrafts(userId: string, drafts: Record<string, string>): void {
  const kept = Object.fromEntries(Object.entries(drafts).filter(([, text]) => text.trim().length > 0));
  writeJson(key("drafts", userId), kept);
}

/** Every conversation and setting this browser holds for the user, for export. */
export function exportUserData(userId: string): { sessions: ChatSession[]; thresholds: Thresholds; exportedAt: string } {
  return { sessions: loadSessions(userId), thresholds: loadThresholds(userId), exportedAt: new Date().toISOString() };
}

/** Remove the user's conversations, drafts and active-chat pointer. Thresholds are kept. */
export function clearConversations(userId: string): void {
  if (typeof window === "undefined") return;
  for (const suffix of ["sessions", "drafts", "active"]) {
    try {
      window.localStorage.removeItem(key(suffix, userId));
    } catch {
      // storage blocked; nothing to clear
    }
  }
}

export function loadActiveId(userId: string): string | null {
  const value = readJson<string | null>(key("active", userId));
  return typeof value === "string" ? value : null;
}

export function saveActiveId(userId: string, sessionId: string | null): void {
  writeJson(key("active", userId), sessionId);
}

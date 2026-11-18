import type { AssistantMeta, GateStage, Thresholds } from "@/lib/chat/types";
import { streamMockAnswer } from "@/lib/chat/mock-engine";
import { isRemoteEnabled, sendFeedback, streamRemoteAnswer } from "@/lib/chat/remote-engine";

export interface StreamOptions {
  query: string;
  thresholds: Thresholds;
  /** Library documents to search; empty means all. The mock engine ignores it. */
  sources?: string[];
  signal: AbortSignal;
  onStage: (stage: GateStage, partial: Partial<AssistantMeta>) => void;
  onDelta: (delta: string) => void;
  /** A new draft is starting: discard any text streamed for the previous attempt. */
  onReset?: () => void;
  /** The final answer, which replaces the streamed text (verification may change it). */
  onFinal?: (text: string) => void;
}

export interface ChatEngine {
  id: "mock" | "remote";
  label: string;
  stream(options: StreamOptions): Promise<AssistantMeta>;
  feedback?(traceId: string, correct: boolean): Promise<void>;
}

const mockEngine: ChatEngine = {
  id: "mock",
  label: "in-browser mock",
  stream: (options) => streamMockAnswer(options),
};

const remoteEngine: ChatEngine = {
  id: "remote",
  label: "FastAPI backend",
  stream: (options) => streamRemoteAnswer(options),
  feedback: sendFeedback,
};

/**
 * The engine is chosen at build time. With `NEXT_PUBLIC_API_BASE_URL` set the UI
 * talks to FastAPI; without it the in-browser mock keeps the demo working.
 */
export function getChatEngine(): ChatEngine {
  return isRemoteEnabled() ? remoteEngine : mockEngine;
}

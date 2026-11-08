export type GateDecision = "accept" | "re-retrieve" | "verify" | "regenerate";

export interface ConfidenceSignals {
  ets: number;
  scs: number;
  rsg: number;
}

export interface Thresholds {
  high: number;
  mid: number;
  low: number;
}

export interface SourceRef {
  id: string;
  title: string;
  doc: string;
  snippet: string;
  score: number;
}

export interface TraceStep {
  id: string;
  label: string;
  detail: string;
  atMs: number;
}

export interface AssistantMeta {
  confidence: number;
  signals: ConfidenceSignals;
  decision: GateDecision;
  thresholds: Thresholds;
  firedThreshold: number;
  queryClass: "simple" | "factoid" | "multi-hop" | "open-ended";
  tier: string;
  latencyMs: number;
  tokens: number;
  sources: SourceRef[];
  trace: TraceStep[];
  /** Present when the answer came from the FastAPI backend; enables feedback. */
  traceId?: string;
}

export type MessageStatus = "streaming" | "complete" | "stopped" | "error";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  status?: MessageStatus;
  meta?: AssistantMeta;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export type GateStage = "classify" | "draft" | "score" | "gate";

export const DEFAULT_THRESHOLDS: Thresholds = { high: 0.8, mid: 0.55, low: 0.35 };

export const DECISION_META: Record<
  GateDecision,
  { label: string; tone: "accept" | "navy" | "verify" | "coral"; description: string }
> = {
  accept: {
    label: "Accept",
    tone: "accept",
    description: "Confident answer returned without extra retrieval.",
  },
  "re-retrieve": {
    label: "Re-retrieve",
    tone: "navy",
    description: "Right direction, thin context — more documents were fetched.",
  },
  verify: {
    label: "Verify",
    tone: "verify",
    description: "Claims were cross-checked and corrected against the sources.",
  },
  regenerate: {
    label: "Regenerate",
    tone: "coral",
    description: "Wrong direction — the query was rewritten and generation restarted.",
  },
};

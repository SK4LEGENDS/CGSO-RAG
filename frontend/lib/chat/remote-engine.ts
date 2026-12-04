import type { AssistantMeta, GateStage, Thresholds, TraceStep } from "@/lib/chat/types";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/+$/, "");

/** True when the FastAPI backend is configured for this build. */
export function isRemoteEnabled(): boolean {
  return API_BASE.length > 0;
}

export function apiBaseUrl(): string {
  return API_BASE;
}

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

interface BackendResult {
  traceId: string;
  answer: string;
  action: AssistantMeta["decision"];
  confidence: number;
  signals: AssistantMeta["signals"];
  scsMeasured?: boolean;
  groundedness?: string;
  thresholds: Thresholds;
  firedThreshold: number;
  queryClass: AssistantMeta["queryClass"];
  sources: AssistantMeta["sources"];
  trace: TraceStep[];
  model?: string;
  cost: { latencyMs: number; tokens: number };
  actions?: AssistantMeta["decision"][];
  abstained?: boolean;
  unverified?: boolean;
  truncated?: boolean;
  notes?: string[];
}

function parseEvent(block: string): SseEvent | null {
  let event = "message";
  const dataLines: string[] = [];

  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
  }

  if (dataLines.length === 0) return null;

  let data: Record<string, unknown> = {};
  for (const raw of dataLines) {
    if (!raw) continue;
    try {
      data = { ...data, ...(JSON.parse(raw) as Record<string, unknown>) };
    } catch {
      data = { message: raw };
    }
  }
  return { event, data };
}

// The UI trace shows four stages; backend-only stages are folded into the closest one.
const STAGE_MAP: Record<string, GateStage> = {
  classify: "classify",
  retrieve: "classify",
  draft: "draft",
  score: "score",
  gate: "gate",
  ncm: "draft", // NCM writes the summary draft for overview questions
};

function toMeta(result: BackendResult): AssistantMeta {
  return {
    confidence: result.confidence,
    signals: result.signals,
    scsMeasured: result.scsMeasured ?? true,
    groundedness: result.groundedness ?? "",
    decision: result.action,
    thresholds: result.thresholds,
    firedThreshold: result.firedThreshold,
    queryClass: result.queryClass,
    tier: result.model ?? "backend",
    latencyMs: result.cost?.latencyMs ?? 0,
    tokens: result.cost?.tokens ?? 0,
    sources: result.sources ?? [],
    trace: (result.trace ?? []).map((step) => ({
      id: step.id,
      label: step.label,
      detail: step.detail,
      atMs: step.atMs,
    })),
    traceId: result.traceId,
    actions: result.actions ?? [],
    abstained: result.abstained ?? false,
    unverified: result.unverified ?? false,
    truncated: result.truncated ?? false,
    notes: result.notes ?? [],
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reveal the completed answer progressively so the thread still feels alive. */
async function typeOut(text: string, onDelta: (delta: string) => void, signal: AbortSignal) {
  const chunks = text.match(/\S+\s*/g) ?? [text];
  for (const chunk of chunks) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    onDelta(chunk);
    await sleep(6);
  }
}

export async function streamRemoteAnswer({
  query,
  thresholds,
  sources,
  signal,
  onStage,
  onDelta,
  onReset,
  onFinal,
}: {
  query: string;
  thresholds: Thresholds;
  sources?: string[];
  signal: AbortSignal;
  onStage: (stage: GateStage, partial: Partial<AssistantMeta>) => void;
  onDelta: (delta: string) => void;
  onReset?: () => void;
  onFinal?: (text: string) => void;
}): Promise<AssistantMeta> {
  const params = new URLSearchParams({
    question: query,
    theta_high: thresholds.high.toFixed(2),
    theta_mid: thresholds.mid.toFixed(2),
    theta_low: thresholds.low.toFixed(2),
  });
  for (const source of sources ?? []) params.append("sources", source);

  const response = await fetch(`${API_BASE}/query/stream?${params.toString()}`, {
    signal,
    headers: { Accept: "text/event-stream" },
  });

  if (!response.ok || !response.body) {
    throw new Error(`Backend responded ${response.status}. Is the API running at ${API_BASE}?`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let meta: AssistantMeta | null = null;
  let answer = "";
  let streamedTokens = false;

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    // SSE frames on the wire are CRLF-separated; normalise before scanning.
    buffer = buffer.replace(/\r\n/g, "\n");
    let boundary = buffer.indexOf("\n\n");

    while (boundary !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf("\n\n");

      const event = parseEvent(block);
      if (!event) continue;

      if (event.event === "error") {
        throw new Error(String(event.data.message ?? "Backend error"));
      }
      if (event.event === "stage") {
        const name = String(event.data.stage);
        if (name === "token") {
          // Tokens arrive while the draft is being written.
          streamedTokens = true;
          onDelta(String(event.data.text ?? ""));
        } else {
          if (name === "draft" && streamedTokens) onReset?.();
          const stage = STAGE_MAP[name];
          if (stage) onStage(stage, {});
        }
      }
      if (event.event === "result") {
        const payload = event.data as unknown as BackendResult;
        answer = payload.answer;
        meta = toMeta(payload);
      }
    }
  }

  if (!meta) throw new Error("The stream ended without a result.");
  if (streamedTokens) {
    // The streamed text is the draft; the final answer may differ after verification.
    onFinal?.(answer);
  } else {
    await typeOut(answer, onDelta, signal);
  }
  return meta;
}

export async function sendFeedback(traceId: string, correct: boolean): Promise<void> {
  if (!API_BASE) return;
  await fetch(`${API_BASE}/feedback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ traceId, correct }),
  });
}

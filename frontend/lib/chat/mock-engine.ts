import type {
  AssistantMeta,
  ChatMessage,
  ConfidenceSignals,
  GateDecision,
  GateStage,
  SourceRef,
  Thresholds,
  TraceStep,
} from "@/lib/chat/types";

interface AnswerTemplate {
  body: string;
  sources: Omit<SourceRef, "id" | "score">[];
}

const TEMPLATES: Record<string, AnswerTemplate> = {
  definition: {
    body: "Retrieval-augmented generation pairs a language model with a document index: relevant passages are retrieved, then the answer is conditioned on them [1]. In the 2.0 pipeline that retrieval step is conditional rather than automatic — the query is classified first, and documents are fetched only when the projected confidence needs outside evidence [2]. The practical effect is a shorter context window, fewer irrelevant passages competing for attention, and a lower token bill for questions the model can already answer.",
    sources: [
      {
        title: "§2.1 — Conditional retrieval",
        doc: "architecture.md",
        snippet:
          "Retrieval is treated as an intervention gated by the confidence estimate, not as a mandatory pre-step for every query.",
      },
      {
        title: "Problem 1 — RAG is blind",
        doc: "problem-statement.pdf",
        snippet:
          "Every current RAG system fetches documents for every single query, whether the question is trivial or genuinely needs evidence.",
      },
    ],
  },
  gate: {
    body: `Confidence is estimated from three external signals rather than from the model's own report [1]:

- **Token confidence** — how probable the model found the words it chose
- **Self-consistency** — whether independently sampled answers agree
- **Retrieval gap** — how clearly the top passage beat the runner-up

They combine into a single score C in [0,1], which is compared against θ_high, θ_mid and θ_low [2]. The band that C lands in selects exactly one action: accept, re-retrieve, verify claims, or regenerate from a rewritten query. That matters because small models sound equally sure whether they are right or wrong [3].`,
    sources: [
      {
        title: "§3 — Composite confidence estimator",
        doc: "architecture.md",
        snippet:
          "C = w1·TC + w2·SCS + w3·RSG, with weights tuned per query class and never read from the model's own probability statements.",
      },
      {
        title: "§4 — Decision gate",
        doc: "architecture.md",
        snippet:
          "Four thresholds partition the confidence space into accept, re-retrieve, verify and regenerate paths.",
      },
      {
        title: "Problem 2 — Compact models don't know what they don't know",
        doc: "problem-statement.pdf",
        snippet:
          "Small models generate wrong answers with the same tone and certainty as correct ones; asking whether they are sure does not help.",
      },
    ],
  },
  retrieval: {
    body: "Each retrieval call costs latency and tokens, so the pipeline treats it as an intervention rather than a default [1]. When C clears θ_high the answer returns immediately; between θ_mid and θ_high the system fetches more context and regenerates; below θ_mid it verifies specific claims, and below θ_low it rewrites the query and starts over. That is why an identical-looking answer can cost one retrieval on a factoid question and three on a multi-hop one [2] — the gate is spending context where the score says it will help.",
    sources: [
      {
        title: "§5 — Cost-aware recovery",
        doc: "architecture.md",
        snippet:
          "Recovery paths are selected to minimise additional retrieval and generation while maximising the probability of a correct answer.",
      },
      {
        title: "Problem 3 — One recovery strategy for four failures",
        doc: "problem-statement.pdf",
        snippet:
          "There are four different reasons an answer can be bad, and each needs a different fix.",
      },
    ],
  },
  models: {
    body: "The reference configuration routes across three local Qwen3 tiers: 8B for simple and short queries, 14B for everyday questions, and 30B-A3B for multi-hop or recovered attempts [2]. Routing follows the query class from the classifier and the gate outcome, so a hard query escalates only when the cheap tier is not confident enough [1]. Everything runs through Ollama, which keeps the evaluation reproducible on a single workstation and keeps query text off third-party APIs.",
    sources: [
      {
        title: "§6 — Model routing",
        doc: "architecture.md",
        snippet:
          "Tier selection combines the query complexity class with the gate outcome and a recovery budget.",
      },
      {
        title: "README — local inference tiers",
        doc: "README.md",
        snippet:
          "qwen3:8b for lightweight queries, qwen3:14b for everyday ones, qwen3:30b-a3b as the recovery tier.",
      },
    ],
  },
  default: {
    body: "Here is what the pipeline did for this request: it classified the query, produced a coarse answer, scored that answer against the three external signals, and routed it through the decision gate [1]. The passages in the evidence panel are what the answer was conditioned on. If the gate chose verify or regenerate, the trace records the correction path that ran \u2014 which is the part a conventional retrieve-everything pipeline cannot show you.",
    sources: [
      {
        title: "§1 — Pipeline overview",
        doc: "architecture.md",
        snippet:
          "The query is classified, answered coarsely, scored, then routed through the decision gate before any expensive recovery runs.",
      },
      {
        title: "§4.2 — Trace format",
        doc: "architecture.md",
        snippet:
          "Every gate decision is recorded with its signals, thresholds and the recovery path taken.",
      },
    ],
  },
};

function pickTemplate(query: string): AnswerTemplate {
  const q = query.toLowerCase();
  if (/(what is rag|retrieval.augmented|what does rag|definition)/.test(q)) return TEMPLATES.definition;
  if (/(confidence|gate|threshold|theta|score|cce|cdg)/.test(q)) return TEMPLATES.gate;
  if (/(cost|latency|retriev|compute|token)/.test(q)) return TEMPLATES.retrieval;
  if (/(model|qwen|ollama|tier|llm)/.test(q)) return TEMPLATES.models;
  return TEMPLATES.default;
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const clamp = (value: number, min = 0.04, max = 0.98) => Math.min(max, Math.max(min, value));
const round = (value: number) => Math.round(value * 100) / 100;

export function decideGate(
  confidence: number,
  thresholds: Thresholds,
): { decision: GateDecision; firedThreshold: number } {
  if (confidence >= thresholds.high) return { decision: "accept", firedThreshold: thresholds.high };
  if (confidence >= thresholds.mid)
    return { decision: "re-retrieve", firedThreshold: thresholds.mid };
  if (confidence >= thresholds.low) return { decision: "verify", firedThreshold: thresholds.low };
  return { decision: "regenerate", firedThreshold: thresholds.low };
}

function classifyQuery(query: string): AssistantMeta["queryClass"] {
  const q = query.toLowerCase();
  if (/(compare|why|how does .* relate|multi.step)/.test(q) || query.length > 140) return "multi-hop";
  if (/(what is|who is|when did|define|how many)/.test(q)) return "factoid";
  if (query.length < 32) return "simple";
  return "open-ended";
}

function computeSignals(query: string, queryClass: AssistantMeta["queryClass"]): ConfidenceSignals {
  const hash = hashString(query);

  const signals: ConfidenceSignals = {
    ets: round(clamp(0.32 + ((hash % 61) / 100) * 0.95)),
    scs: round(clamp(0.28 + (((hash >>> 5) % 67) / 100) * 0.95)),
    rsg: round(clamp(0.38 + (((hash >>> 10) % 56) / 100) * 0.95)),
  };

  const penalty =
    queryClass === "multi-hop" ? 0.16 : queryClass === "open-ended" ? 0.07 : queryClass === "simple" ? -0.03 : 0;

  return {
    ets: round(clamp(signals.ets - penalty)),
    scs: round(clamp(signals.scs - penalty)),
    rsg: round(clamp(signals.rsg - penalty * 0.8)),
  };
}

function combine(signals: ConfidenceSignals): number {
  return round(0.4 * signals.ets + 0.35 * signals.scs + 0.25 * signals.rsg);
}

function buildSources(template: AnswerTemplate, rsg: number): SourceRef[] {
  const top = round(0.58 + rsg * 0.38);
  return template.sources.map((source, index) => ({
    ...source,
    id: `src-${index + 1}`,
    score: round(Math.max(0.24, top - index * (0.05 + (1 - rsg) * 0.12))),
  }));
}

function prefixFor(decision: GateDecision): string {
  switch (decision) {
    case "re-retrieve":
      return "Retrieved two additional passages before answering. ";
    case "verify":
      return "Two claims were cross-checked against the sources. ";
    case "regenerate":
      return "The first attempt was discarded; this answer follows a rewritten query. ";
    default:
      return "";
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface StreamMockInput {
  query: string;
  thresholds: Thresholds;
  signal: AbortSignal;
  onStage: (stage: GateStage, partial: Partial<AssistantMeta>) => void;
  onDelta: (delta: string) => void;
}

export async function streamMockAnswer({
  query,
  thresholds,
  signal,
  onStage,
  onDelta,
}: StreamMockInput): Promise<AssistantMeta> {
  const startedAt = performance.now();
  const queryClass = classifyQuery(query);
  const signals = computeSignals(query, queryClass);
  const confidence = combine(signals);
  const { decision, firedThreshold } = decideGate(confidence, thresholds);
  const template = pickTemplate(query);
  const sources = buildSources(template, signals.rsg);
  const tier =
    decision === "regenerate"
      ? "qwen3:30b-a3b"
      : queryClass === "multi-hop"
        ? "qwen3:30b-a3b"
        : queryClass === "factoid"
          ? "qwen3:14b"
          : "qwen3:8b";

  const trace: TraceStep[] = [];

  const stage = async (
    id: GateStage,
    label: string,
    detail: string,
    delay: number,
  ): Promise<void> => {
    await sleep(delay, signal);
    trace.push({ id, label, detail, atMs: Math.round(performance.now() - startedAt) });
    onStage(id, { queryClass, signals, confidence, decision, tier, trace: [...trace] });
  };

  await stage("classify", "Query classified", `${queryClass} · rare entities flagged`, 320);
  await stage(
    "draft",
    "Coarse answer drafted",
    decision === "regenerate"
      ? "first attempt rejected"
      : `${sources.length} passages in context`,
    460,
  );
  await stage(
    "score",
    "Confidence estimated",
    `TC ${signals.ets.toFixed(2)} · SCS ${signals.scs.toFixed(2)} · RSG ${signals.rsg.toFixed(2)} → C ${confidence.toFixed(2)}`,
    420,
  );
  await stage(
    "gate",
    "Gate decision",
    `${decision.toUpperCase()} at θ ${firedThreshold.toFixed(2)}`,
    300,
  );

  const text = `${prefixFor(decision)}${template.body}`;
  const chunks = text.match(/\S+\s*/g) ?? [text];

  for (let index = 0; index < chunks.length; index += 1) {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    onDelta(chunks[index]);
    const pause = 14 + (hashString(`${query}-${index}`) % 22);
    await sleep(pause, signal);
  }

  return {
    confidence,
    signals,
    decision,
    thresholds,
    firedThreshold,
    queryClass,
    tier,
    latencyMs: Math.round(performance.now() - startedAt),
    tokens: Math.round(text.length / 4),
    sources,
    trace,
    actions: [decision],
    abstained: false,
    notes: [],
  };
}

export const SUGGESTED_PROMPTS = [
  "How is the confidence score computed?",
  "Why not just retrieve documents for every query?",
  "Which models does the pipeline route between?",
  "What is retrieval-augmented generation?",
];

export function titleFromQuery(query: string): string {
  const clean = query.replace(/\s+/g, " ").trim();
  if (clean.length <= 48) return clean;
  return `${clean.slice(0, 45).trimEnd()}…`;
}

export function lastAssistantMeta(messages: ChatMessage[]): AssistantMeta | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === "assistant" && messages[index].meta) return messages[index].meta;
  }
  return undefined;
}

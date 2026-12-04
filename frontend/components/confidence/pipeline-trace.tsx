import { Check } from "lucide-react";
import type { GateStage, TraceStep } from "@/lib/chat/types";

const STAGE_ORDER: GateStage[] = ["classify", "draft", "score", "gate"];

export function PipelineTrace({
  trace,
  activeStage,
  running,
}: {
  trace: TraceStep[];
  activeStage: GateStage | null;
  running: boolean;
}) {
  const completedIds = new Set(trace.map((step) => step.id));
  // Overview questions add an NCM row (coarse-to-fine summary checked by RSI-Jev). When
  // that summary was accepted, the Reader never drafted, so its rows are left out.
  const rows: string[] = completedIds.has("ncm")
    ? completedIds.has("draft")
      ? ["classify", "ncm", "draft", "score", "gate"]
      : ["classify", "ncm", "gate"]
    : STAGE_ORDER;

  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
        Pipeline trace
      </h3>
      <ol className="mt-3 space-y-1">
        {rows.map((stage) => {
          const step = trace.find((entry) => entry.id === stage);
          const done = completedIds.has(stage);
          const active = running && activeStage === stage;

          return (
            <li key={stage} className="relative flex gap-2.5 pb-2.5 last:pb-0">
              <span
                aria-hidden="true"
                className={[
                  "mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                  done
                    ? "border-accept bg-accept text-cream"
                    : active
                      ? "border-coral bg-coral/15"
                      : "border-navy/15 bg-transparent",
                ].join(" ")}
              >
                {done ? (
                  <Check className="size-2.5" />
                ) : active ? (
                  <span className="size-1.5 animate-pulse rounded-full bg-coral" />
                ) : null}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p
                    className={[
                      "text-[11px] font-medium",
                      done || active ? "text-navy" : "text-navy/55",
                    ].join(" ")}
                  >
                    {step?.label ?? stageLabel(stage)}
                  </p>
                  {step ? (
                    <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                      {step.atMs}ms
                    </span>
                  ) : null}
                </div>
                {step ? (
                  <p className="mt-0.5 font-mono text-[11px] leading-relaxed text-ink-muted">
                    {step.detail}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function stageLabel(stage: string): string {
  switch (stage) {
    case "classify":
      return "Query classified";
    case "ncm":
      return "NCM summary";
    case "draft":
      return "Coarse answer drafted";
    case "score":
      return "Confidence estimated";
    case "gate":
      return "Gate decision";
    default:
      return stage;
  }
}

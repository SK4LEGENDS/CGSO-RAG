import { cn } from "@/lib/cn";
import type { ConfidenceSignals } from "@/lib/chat/types";
import { Term } from "@/components/ui/tooltip";

type SignalKey = "ets" | "scs" | "grounding" | "rsg";
type SignalLabel = "TC" | "SCS" | "RSG" | "GRD";

/**
 * The rows and weights follow the backend's two formulas:
 *   several drafts: C = 0.40·TC + 0.35·SCS + 0.25·RSG (grounding is shown but not weighted)
 *   one draft:      C = 0.40·TC + 0.35·GRD + 0.25·RSG (self-consistency was not measured)
 */
function rowsFor(scsMeasured: boolean): { key: SignalKey; label: SignalLabel; name: string; weight: string }[] {
  return scsMeasured
    ? [
        { key: "ets", label: "TC", name: "Token confidence", weight: "w₁ 0.40" },
        { key: "scs", label: "SCS", name: "Self-consistency", weight: "w₂ 0.35" },
        { key: "rsg", label: "RSG", name: "Retrieval gap", weight: "w₃ 0.25" },
        { key: "grounding", label: "GRD", name: "Grounding", weight: "not in C" },
      ]
    : [
        { key: "ets", label: "TC", name: "Token confidence", weight: "w₁ 0.40" },
        { key: "grounding", label: "GRD", name: "Grounding", weight: "w₂ 0.35" },
        { key: "rsg", label: "RSG", name: "Retrieval gap", weight: "w₃ 0.25" },
      ];
}

export function SignalRows({
  signals,
  scsMeasured = true,
}: {
  signals: ConfidenceSignals;
  scsMeasured?: boolean;
}) {
  return (
    <dl className="space-y-3">
      {rowsFor(scsMeasured)
        // The in-browser mock does not compute grounding; skip the row rather than show 0.00.
        .filter((row) => row.key !== "grounding" || signals.grounding !== undefined)
        .map((row) => {
        const value = signals[row.key] ?? 0;
        return (
          <div key={row.key}>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="min-w-0 text-xs text-navy/80">
                <Term term={row.label} className="font-mono text-[11px] text-coral-deep">{row.label}</Term>{" "}
                {row.name}
              </dt>
              <dd className="flex items-baseline gap-2">
                <span className="font-mono text-[11px] text-ink-muted">{row.weight}</span>
                <span className="font-mono text-[11px] tabular-nums text-navy">
                  {value.toFixed(2)}
                </span>
              </dd>
            </div>
            <div
              className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-navy/[0.07]"
              role="meter"
              aria-valuemin={0}
              aria-valuemax={1}
              aria-valuenow={value}
              aria-label={`${row.name} ${value.toFixed(2)}`}
            >
              <div
                className={cn("h-full rounded-full bg-navy/70")}
                style={{
                  width: `${value * 100}%`,
                  transition: "width 500ms cubic-bezier(0.22,1,0.36,1)",
                }}
              />
            </div>
          </div>
        );
      })}
    </dl>
  );
}

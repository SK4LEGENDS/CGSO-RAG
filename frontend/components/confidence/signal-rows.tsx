import { cn } from "@/lib/cn";
import type { ConfidenceSignals } from "@/lib/chat/types";

const ROWS = [
  { key: "ets" as const, label: "ETS", name: "Entropy trend", weight: "w₁ 0.40" },
  { key: "scs" as const, label: "SCS", name: "Self-consistency", weight: "w₂ 0.35" },
  { key: "rsg" as const, label: "RSG", name: "Retrieval gap", weight: "w₃ 0.25" },
];

export function SignalRows({ signals }: { signals: ConfidenceSignals }) {
  return (
    <dl className="space-y-3">
      {ROWS.map((row) => {
        const value = signals[row.key];
        return (
          <div key={row.key}>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="min-w-0 truncate text-xs text-navy/80">
                <span className="font-mono text-[11px] text-coral-deep">{row.label}</span>{" "}
                {row.name}
              </dt>
              <dd className="flex items-baseline gap-2">
                <span className="font-mono text-[10px] text-ink-muted/70">{row.weight}</span>
                <span className="font-mono text-[11px] tabular-nums text-navy">{value.toFixed(2)}</span>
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

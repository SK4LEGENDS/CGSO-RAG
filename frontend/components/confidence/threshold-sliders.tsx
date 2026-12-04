"use client";

import { RotateCcw } from "lucide-react";
import type { Thresholds } from "@/lib/chat/types";
import { Term } from "@/components/ui/tooltip";

const ROWS = [
  { key: "high" as const, label: "θ_high" as const, action: "accept", min: 0.55, max: 0.95 },
  { key: "mid" as const, label: "θ_mid" as const, action: "re-retrieve", min: 0.25, max: 0.85 },
  { key: "low" as const, label: "θ_low" as const, action: "verify", min: 0.05, max: 0.55 },
];

export function ThresholdSliders({
  thresholds,
  onChange,
  onReset,
}: {
  thresholds: Thresholds;
  onChange: (key: keyof Thresholds, value: number) => void;
  onReset: () => void;
}) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          Thresholds
        </h3>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] text-ink-muted transition-colors hover:bg-navy/[0.05] hover:text-navy"
        >
          <RotateCcw aria-hidden="true" className="size-3" />
          Reset
        </button>
      </div>

      <div className="mt-3 space-y-3.5">
        {ROWS.map((row) => (
          <div key={row.key}>
            <div className="flex items-baseline justify-between">
              <span className="flex items-baseline gap-2">
                <Term term={row.label} className="font-mono text-[11px] text-navy/80" />
                <label htmlFor={`threshold-${row.key}`} className="text-[11px] text-ink-muted">
                  {row.action}
                </label>
              </span>
              <span className="font-mono text-[11px] tabular-nums text-navy">
                {thresholds[row.key].toFixed(2)}
              </span>
            </div>
            <input
              id={`threshold-${row.key}`}
              type="range"
              min={row.min}
              max={row.max}
              step={0.01}
              value={thresholds[row.key]}
              onChange={(event) => onChange(row.key, Number(event.target.value))}
              className="mt-1.5 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-navy/10 accent-coral"
            />
          </div>
        ))}
      </div>

      <p className="mt-3 text-[11px] leading-relaxed text-ink-muted">
        Applied to the next answer. The self-optimizer adjusts these per query class over time.
      </p>
    </div>
  );
}

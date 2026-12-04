"use client";

import type { GateDecision } from "@/lib/chat/types";
import { useCountUp } from "@/lib/use-count-up";

export const DECISION_COLORS: Record<GateDecision, string> = {
  accept: "var(--color-accept)",
  "re-retrieve": "var(--color-retrieve)",
  verify: "var(--color-verify)",
  regenerate: "var(--color-coral)",
};

export function ConfidenceGauge({
  value,
  decision,
  size = 128,
}: {
  value: number;
  decision: GateDecision;
  size?: number;
}) {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const color = DECISION_COLORS[decision];
  // The ring and the number both sweep from the previous answer's score to this one.
  const shown = useCountUp(value);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 128 128" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="64" cy="64" r={radius} fill="none" stroke="currentColor" strokeWidth="9" className="text-navy/10" />
        <circle
          cx="64"
          cy="64"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${circumference * shown} ${circumference}`}
          style={{ transition: "stroke 400ms ease" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span aria-hidden="true" className="font-mono text-2xl font-medium tabular-nums tracking-tight text-navy">
          {shown.toFixed(2)}
        </span>
        <span className="text-[11px] uppercase tracking-wider text-ink-muted">C score</span>
      </div>
      <span className="sr-only">
        Confidence {value.toFixed(2)} out of 1, decision {decision}
      </span>
    </div>
  );
}

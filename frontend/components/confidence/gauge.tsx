import type { GateDecision } from "@/lib/chat/types";

export const DECISION_COLORS: Record<GateDecision, string> = {
  accept: "#2E7D5B",
  "re-retrieve": "#3D5AFE",
  verify: "#C9842A",
  regenerate: "#FF6B5B",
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

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 128 128" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="64" cy="64" r={radius} fill="none" stroke="rgba(20,33,61,0.08)" strokeWidth="9" />
        <circle
          cx="64"
          cy="64"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${circumference * value} ${circumference}`}
          style={{ transition: "stroke-dasharray 600ms cubic-bezier(0.22,1,0.36,1), stroke 300ms" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-2xl font-medium tracking-tight text-navy">
          {value.toFixed(2)}
        </span>
        <span className="text-[10px] uppercase tracking-wider text-ink-muted">C score</span>
      </div>
      <span className="sr-only">
        Confidence {value.toFixed(2)} out of 1, decision {decision}
      </span>
    </div>
  );
}

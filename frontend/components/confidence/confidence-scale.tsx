import type { GateDecision, Thresholds } from "@/lib/chat/types";
import { Term } from "@/components/ui/tooltip";

const BANDS: { decision: GateDecision; label: string; color: string }[] = [
  { decision: "regenerate", label: "Regenerate", color: "var(--color-coral)" },
  { decision: "verify", label: "Verify", color: "var(--color-verify)" },
  { decision: "re-retrieve", label: "Re-retrieve", color: "var(--color-retrieve)" },
  { decision: "accept", label: "Accept", color: "var(--color-accept)" },
];

const pct = (value: number) => `${Math.min(100, Math.max(0, value * 100))}%`;

/**
 * The score axis from 0 to 1, split into the four gate bands by θ_low, θ_mid and θ_high,
 * with a marker where this answer's C landed. Makes "why this decision" readable at a glance.
 */
export function ConfidenceScale({
  confidence,
  thresholds,
  decision,
}: {
  confidence: number;
  thresholds: Thresholds;
  decision: GateDecision;
}) {
  const edges = [0, thresholds.low, thresholds.mid, thresholds.high, 1];
  const ticks = [
    { value: thresholds.low, term: "θ_low" as const },
    { value: thresholds.mid, term: "θ_mid" as const },
    { value: thresholds.high, term: "θ_high" as const },
  ];

  return (
    <figure
      aria-label={`C = ${confidence.toFixed(2)}: ${BANDS.find((band) => band.decision === decision)?.label} band`}
      className="pt-6"
    >
      <div className="relative">
        <div
          className="absolute -top-6 -translate-x-1/2 rounded-md bg-navy px-1.5 py-0.5 font-mono text-[11px] text-cream transition-[left] duration-500"
          style={{ left: pct(confidence) }}
        >
          C {confidence.toFixed(2)}
        </div>
        <div className="flex h-2.5 overflow-hidden rounded-full">
          {BANDS.map((band, index) => (
            <span
              key={band.decision}
              className="h-full transition-[width] duration-500"
              style={{
                width: pct(edges[index + 1] - edges[index]),
                background: band.color,
                opacity: band.decision === decision ? 1 : 0.28,
              }}
            />
          ))}
        </div>
        <span
          aria-hidden="true"
          className="absolute -top-1 h-[18px] w-[3px] -translate-x-1/2 rounded-full bg-navy ring-2 ring-surface transition-[left] duration-500"
          style={{ left: pct(confidence) }}
        />
      </div>
      <div className="relative mt-1.5 h-4 font-mono text-[11px] text-ink-muted">
        <span className="absolute left-0">0</span>
        {ticks.map((tick) => (
          <span key={tick.term} className="absolute -translate-x-1/2" style={{ left: pct(tick.value) }}>
            <Term term={tick.term}>{tick.value.toFixed(2)}</Term>
          </span>
        ))}
        <span className="absolute right-0">1</span>
      </div>
      <figcaption className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-muted">
        {BANDS.map((band) => (
          <span key={band.decision} className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="size-2 rounded-full" style={{ background: band.color }} />
            <span className={band.decision === decision ? "font-semibold text-navy" : undefined}>{band.label}</span>
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

import { ArrowRight } from "lucide-react";
import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";

const BANDS = [
  {
    name: "Accept",
    rule: "C ≥ θ_high",
    color: "#5FD0A0",
    tag: "Compute saved",
    body: "Correct and confident. Return immediately — no extra retrieval, no extra tokens, no second pass.",
  },
  {
    name: "Re-retrieve",
    rule: "θ_mid ≤ C < θ_high",
    color: "#8AB4FF",
    tag: "More context",
    body: "Right direction, thin context. Fetch more or better documents, then regenerate with them in hand.",
  },
  {
    name: "Verify",
    rule: "θ_low ≤ C < θ_mid",
    color: "#F0B259",
    tag: "Claim-level fix",
    body: "Specific claims may be wrong. Extract each fact, cross-check the sources, and fix only what is contradicted.",
  },
  {
    name: "Regenerate",
    rule: "C < θ_low",
    color: "#FF8B7E",
    tag: "Fresh start",
    body: "Wrong direction. Use the failed answer as a clue, rewrite the query, and start generation over from scratch.",
  },
];

const BAND_WIDTHS: Record<string, string> = {
  Regenerate: "25%",
  Verify: "25%",
  "Re-retrieve": "30%",
  Accept: "20%",
};

const AXIS = [
  { label: "0.00", left: 0, align: "left" as const },
  { label: "θ_low", left: 25, align: "center" as const },
  { label: "θ_mid", left: 50, align: "center" as const },
  { label: "θ_high", left: 80, align: "center" as const },
  { label: "1.00", left: 100, align: "right" as const },
];

export function DecisionGate() {
  return (
    <section
      id="decision-gate"
      aria-labelledby="gate-heading"
      className="relative overflow-hidden bg-navy py-20 text-cream sm:py-28 lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-[clamp(1.25rem,4.5svh,4rem)]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 paper-grid opacity-20"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-32 top-1/3 size-[26rem] rounded-full bg-coral/10 blur-[120px]"
      />

      <div className="relative mx-auto w-full max-w-7xl px-5 sm:px-8">
        <Reveal>
          <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <SectionHeading
              tone="inverse"
              eyebrow="Decision gate"
              title={<span id="gate-heading">The answer is scored before it is trusted.</span>}
              description="Four confidence bands, four different responses. This is the part every other RAG system collapses into a single retry."
            />
            <div className="hidden shrink-0 text-right lg:block">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-cream/40">
                Composite score
              </p>
              <p className="mt-1 font-mono text-2xl text-coral">C ∈ [0, 1]</p>
            </div>
          </div>
        </Reveal>

        <Reveal delay={80}>
          <div className="mt-12 lg:mt-[clamp(1.25rem,4svh,3rem)]">
            <div
              className="flex h-2.5 overflow-hidden rounded-full"
              role="img"
              aria-label="Confidence bands on a scale from zero to one: regenerate, verify, re-retrieve, accept"
            >
              {[...BANDS].reverse().map((band) => (
                <div
                  key={band.name}
                  style={{
                    width: BAND_WIDTHS[band.name],
                    backgroundColor: band.color,
                  }}
                />
              ))}
            </div>
            <div className="relative mt-2 h-3.5 font-mono text-[10px] uppercase tracking-wider text-cream/40">
              {AXIS.map((tick) => (
                <span
                  key={tick.label}
                  className="absolute top-0"
                  style={{
                    left: `${tick.left}%`,
                    transform:
                      tick.align === "center"
                        ? "translateX(-50%)"
                        : tick.align === "right"
                          ? "translateX(-100%)"
                          : undefined,
                  }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          </div>
        </Reveal>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:mt-[clamp(1rem,3svh,2rem)] lg:grid-cols-4">
          {BANDS.map((band, index) => (
            <Reveal key={band.name} delay={120 + index * 60}>
              <article className="h-full rounded-2xl border border-cream/12 bg-cream/[0.045] p-5 transition-colors hover:border-cream/25 hover:bg-cream/[0.07]">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="size-2 rounded-full"
                      style={{ backgroundColor: band.color }}
                    />
                    <h3 className="text-base font-semibold tracking-tight text-cream">
                      {band.name}
                    </h3>
                  </div>
                  <span className="rounded-full border border-cream/15 px-2 py-0.5 text-[10px] uppercase tracking-wide text-cream/45">
                    {band.tag}
                  </span>
                </div>
                <p className="mt-3 font-mono text-[11px] tracking-tight text-cream/50">
                  {band.rule}
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-cream/70">{band.body}</p>
              </article>
            </Reveal>
          ))}
        </div>

        <Reveal delay={320}>
          <p className="mt-8 flex flex-wrap items-center gap-2 text-xs text-cream/45 lg:mt-[clamp(0.75rem,2.5svh,2rem)]">
            <ArrowRight aria-hidden="true" className="size-3.5 text-coral" />
            Thresholds are set per query class, and the self-optimizer moves them as outcomes
            accumulate.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

import { Info } from "lucide-react";
import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";
import { Badge } from "@/components/ui/badge";

const ROWS = [
  { metric: "Retrieval calls per query", baseline: "1 per query", variant: "—" },
  { metric: "Answers accepted without retrieval", baseline: "0%", variant: "—" },
  { metric: "Answer accuracy (factoid set)", baseline: "—", variant: "—" },
  { metric: "Hallucinated claims per answer", baseline: "—", variant: "—" },
  { metric: "p95 response latency", baseline: "—", variant: "—" },
];

export function Benchmarks() {
  return (
    <section
      id="benchmarks"
      aria-labelledby="benchmarks-heading"
      className="scroll-mt-24 border-y border-bone/70 bg-cream-deep/45 py-20 sm:py-24"
    >
      <div className="mx-auto grid max-w-7xl gap-10 px-5 sm:px-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16">
        <Reveal>
          <SectionHeading
            eyebrow="Benchmarks"
            title={<span id="benchmarks-heading">The claim is measurable.</span>}
            description="Retrieval count, accuracy and latency are compared against an always-retrieve baseline on the same corpus, the same models and the same evaluation set."
          />
          <div className="mt-6 flex flex-wrap gap-2">
            <Badge variant="muted">Same corpus</Badge>
            <Badge variant="muted">Same model tiers</Badge>
            <Badge variant="muted">Repeated runs</Badge>
          </div>
        </Reveal>

        <Reveal delay={80}>
          <div className="overflow-hidden rounded-2xl border border-bone/90 bg-surface">
            <div className="flex items-center justify-between gap-3 border-b border-bone/80 px-5 py-3.5">
              <p className="text-sm font-medium text-navy">Evaluation set · v2.0</p>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-verify/12 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wide text-verify">
                <Info aria-hidden="true" className="size-3" />
                Awaiting run
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] border-collapse text-left">
                <caption className="sr-only">
                  Comparison of an always-retrieve baseline against CGSO-RAG 2.0. Values are
                  pending the 2.0 evaluation run.
                </caption>
                <thead>
                  <tr className="border-b border-bone/70 text-[11px] uppercase tracking-wide text-ink-muted">
                    <th scope="col" className="px-5 py-2.5 font-medium">
                      Metric
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Baseline RAG
                    </th>
                    <th scope="col" className="px-5 py-2.5 text-right font-medium">
                      <span className="hidden sm:inline">CGSO-RAG </span>2.0
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map((row) => (
                    <tr key={row.metric} className="border-b border-bone/50 last:border-b-0">
                      <th scope="row" className="px-5 py-3 text-[13px] font-normal text-navy/80">
                        {row.metric}
                      </th>
                      <td className="px-3 py-3 font-mono text-[12px] text-ink-muted">
                        {row.baseline}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[12px] text-coral-deep">
                        {row.variant}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="border-t border-bone/70 bg-cream/40 px-5 py-3 text-[11px] leading-relaxed text-ink-muted">
              Numbers populate from <span className="font-mono">evaluation/results</span> once the
              2.0 pipeline run completes. Nothing on this page is estimated.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

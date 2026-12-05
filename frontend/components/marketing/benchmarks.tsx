import Link from "next/link";
import { ArrowRight, CircleCheck } from "lucide-react";
import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";
import { Badge } from "@/components/ui/badge";
import { BENCHMARK_META, metricValue } from "@/content/benchmarks";
import { formatMetric } from "@/lib/format-metric";

// The headline comparison, read from content/benchmarks.ts so the two pages never disagree.
// Includes the rows where CGSO-RAG is worse (wrong refusals, latency): the full page explains them.
const ROWS = [
  { section: "accuracy", label: "SQuAD 2.0 exact match", show: "SQuAD 2.0 exact match", higherIsBetter: true },
  { section: "accuracy", label: "HotpotQA token F1", show: "HotpotQA token F1", higherIsBetter: true },
  { section: "accuracy", label: "Unanswerable questions refused", show: "Unanswerable refused", higherIsBetter: true },
  { section: "accuracy", label: "Answerable questions wrongly refused", show: "Answerable wrongly refused", higherIsBetter: false },
  { section: "efficiency", label: "End-to-end latency (median)", show: "Median latency", higherIsBetter: false },
].map((row) => {
  const baseline = metricValue(row.section, row.label, "Always retrieve");
  const ours = metricValue(row.section, row.label, "CGSO-RAG");
  const a = formatMetric(baseline.value, baseline.unit);
  const b = formatMetric(ours.value, ours.unit);
  const better =
    a === b || baseline.value === null || ours.value === null
      ? null
      : (ours.value > baseline.value) === row.higherIsBetter
        ? "ours"
        : "baseline";
  return { metric: row.show, baseline: a, variant: b, better };
});

export function Benchmarks() {
  return (
    <section
      id="benchmarks"
      aria-labelledby="benchmarks-heading"
      className="border-y border-bone/70 bg-cream-deep/45 py-20 sm:py-24 lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-[clamp(1.25rem,4.5svh,4rem)]"
    >
      {/* min-w-0 on the cells lets the wide table scroll inside its box instead of widening the page on phones. */}
      <div className="mx-auto grid w-full max-w-7xl gap-10 px-5 sm:px-8 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16 [&>*]:min-w-0">
        <Reveal>
          <SectionHeading
            eyebrow="Benchmarks"
            title={<span id="benchmarks-heading">The claim is measurable.</span>}
            description="CGSO-RAG against a standard always-retrieve pipeline: same Reader, same corpus, 610 questions each. It answers a little better and refuses unanswerable questions more often, at about three times the latency."
          />
          <div className="mt-6 flex flex-wrap gap-2">
            <Badge variant="muted">Same corpus</Badge>
            <Badge variant="muted">Same Reader</Badge>
            <Badge variant="muted">610 questions each</Badge>
          </div>
          <Link
            href="/benchmarks"
            className="group mt-6 inline-flex items-center gap-2 rounded-full border border-navy/20 px-4 py-2 text-sm font-medium text-navy transition-colors hover:border-navy/40 hover:bg-navy/[0.04]"
          >
            All metrics &amp; Pluto V1.0 results
            <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </Reveal>

        <Reveal delay={80}>
          <div className="overflow-hidden rounded-2xl border border-bone/90 bg-surface">
            <div className="flex items-center justify-between gap-3 border-b border-bone/80 px-5 py-3.5">
              <p className="text-sm font-medium text-navy">SQuAD 2.0 · HotpotQA · own corpus</p>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accept/12 px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-accept">
                <CircleCheck aria-hidden="true" className="size-3" />
                Measured
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[28rem] border-collapse text-left">
                <caption className="sr-only">
                  An always-retrieve baseline against CGSO-RAG 2.0 on 610 questions. The better value in
                  each row is marked.
                </caption>
                <thead>
                  <tr className="border-b border-bone/70 text-[11px] uppercase tracking-wide text-ink-muted">
                    <th scope="col" className="px-5 py-2.5 font-medium">
                      Metric
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Always retrieve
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
                      <td
                        className={`px-3 py-3 font-mono text-[12px] ${row.better === "baseline" ? "font-semibold text-accept" : "text-ink-muted"}`}
                      >
                        {row.baseline}
                        {row.better === "baseline" ? <span className="sr-only"> (better)</span> : null}
                      </td>
                      <td
                        className={`px-5 py-3 text-right font-mono text-[12px] ${row.better === "ours" ? "font-semibold text-accept" : "text-navy"}`}
                      >
                        {row.variant}
                        {row.better === "ours" ? <span className="sr-only"> (better)</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="border-t border-bone/70 bg-cream/40 px-5 py-3 text-[11px] leading-relaxed text-ink-muted">
              Measured {BENCHMARK_META.updated}; the better value in each row is in green. Calibration,
              the gate and retrieval results are on the Benchmarks page.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

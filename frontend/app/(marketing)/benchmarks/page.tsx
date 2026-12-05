import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CircleCheck, CircleDashed, CircleDot } from "lucide-react";
import { cn } from "@/lib/cn";
import { DocHero, DocSection } from "@/components/docs/doc-kit";
import {
  BENCHMARK_META,
  SECTIONS,
  metricValue,
  type MetricRow,
  type MetricSection,
} from "@/content/benchmarks";
import { formatMetric } from "@/lib/format-metric";
import { AtAGlance, SectionCharts } from "@/components/charts/bench-section-charts";

export const metadata: Metadata = {
  title: "Benchmarks",
  description:
    "Measured results for CGSO-RAG and Pluto V1.0: accuracy against baselines, cost per answer, calibration of the confidence score, the decision gate, retrieval, verification and security.",
};


type Status = "measured" | "partial" | "awaiting";

function statusOf(section: MetricSection): Status {
  const values = section.rows.flatMap((row) => row.values);
  const filled = values.filter((value) => value !== null).length;
  if (filled === 0) return "awaiting";
  return filled === values.length || section.rows.every((row) => row.values.some((value) => value !== null))
    ? "measured"
    : "partial";
}

const STATUS = {
  measured: { label: "Measured", icon: CircleCheck, className: "bg-accept/12 text-accept" },
  partial: { label: "Partly measured", icon: CircleDot, className: "bg-verify/12 text-verify" },
  awaiting: { label: "Awaiting run", icon: CircleDashed, className: "bg-navy/[0.06] text-ink-muted" },
} as const;


/** Columns holding the best value in a row (all of them on a tie), for highlighting. */
function bestColumns(row: MetricRow): Set<number> {
  const filled = row.values.flatMap((value, index) => (value === null ? [] : [{ value, index }]));
  if (row.higherIsBetter === undefined || filled.length < 2) return new Set();
  const pick = row.higherIsBetter ? Math.max : Math.min;
  const best = pick(...filled.map((item) => item.value));
  // Compare as displayed, so 0.4461 and 0.4451 (both 45%) do not count as different.
  const shown = formatMetric(best, row.unit);
  const winners = filled.filter((item) => formatMetric(item.value, row.unit) === shown).map((item) => item.index);
  // Every column equal is no winner at all.
  return winners.length === filled.length ? new Set() : new Set(winners);
}

function MetricTable({ section }: { section: MetricSection }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-bone/90 bg-surface">
      <table className={cn("w-full border-collapse text-left text-sm", section.columns.length > 2 && "min-w-[40rem]")}>
        <caption className="sr-only">{section.title}</caption>
        <thead>
          <tr className="border-b border-bone bg-cream/50 text-[11px] uppercase tracking-wide text-ink-muted">
            <th scope="col" className="px-4 py-3 font-semibold">
              Metric
            </th>
            {section.columns.map((column) => (
              <th key={column} scope="col" className="px-4 py-3 text-right font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row) => {
            const best = bestColumns(row);
            return (
              <tr key={row.label} className="border-b border-bone/60 last:border-b-0">
                <th scope="row" className="px-4 py-3 font-normal text-navy">
                  {row.label}
                  {row.hint ? <span className="mt-0.5 block text-xs text-ink-muted">{row.hint}</span> : null}
                </th>
                {row.values.map((value, index) => (
                  <td
                    key={index}
                    className={cn(
                      "whitespace-nowrap px-4 py-3 text-right font-mono text-[13px] tabular-nums",
                      value === null ? "text-navy/30" : "text-navy",
                      best.has(index) && "font-semibold text-accept",
                    )}
                  >
                    {formatMetric(value, row.unit)}
                    {best.has(index) ? <span className="sr-only"> (best)</span> : null}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function BenchmarksPage() {
  const statuses = SECTIONS.map(statusOf);
  const measured = statuses.filter((status) => status !== "awaiting").length;
  const filledValues = SECTIONS.flatMap((section) => section.rows.flatMap((row) => row.values)).filter((value) => value !== null).length;
  const totalValues = SECTIONS.flatMap((section) => section.rows.flatMap((row) => row.values)).length;

  return (
    <>
      <DocHero
        eyebrow="Benchmarks"
        title={
          <>
            The claim, <span className="text-gradient-warm">measured.</span>
          </>
        }
        intro={
          <>
            <p>Measured results for CGSO-RAG and Pluto V1.0. A dash means not measured yet.</p>
            <p className="mt-3 text-sm text-navy/55">
              Last updated {BENCHMARK_META.updated} · {BENCHMARK_META.hardware}
            </p>
          </>
        }
        facts={[
          { value: "610", label: "questions per system, 4 systems" },
          {
            value: formatMetric(metricValue("calibration", "AUROC of C (right vs wrong)", "Value").value, "score"),
            label: "AUROC: C separates right from wrong",
          },
          {
            value: formatMetric(metricValue("accuracy", "SQuAD 2.0 exact match", "CGSO-RAG").value, "%"),
            label: `SQuAD 2.0 exact match (always-retrieve: ${formatMetric(metricValue("accuracy", "SQuAD 2.0 exact match", "Always retrieve").value, "%")})`,
          },
          { value: `${filledValues} / ${totalValues}`, label: `metrics measured, ${measured} of ${SECTIONS.length} groups` },
        ]}
      />

      <DocSection
        id="findings"
        eyebrow="At a glance"
        title="CGSO-RAG against always-retrieve."
        intro={<p>610 questions per system, {BENCHMARK_META.updated}. Change is in percentage points, or × for cost.</p>}
      >
        <AtAGlance />
      </DocSection>

      {SECTIONS.map((section, index) => {
        const status = STATUS[statuses[index]];
        const StatusIcon = status.icon;
        return (
          <DocSection
            key={section.id}
            id={section.id}
            eyebrow={section.label}
            title={section.title}
            intro={
              <>
                <p>{section.intro}</p>
                <p className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold", status.className)}>
                    <StatusIcon aria-hidden="true" className="size-3.5" />
                    {status.label}
                  </span>
                  {section.source ? <span className="text-ink-muted">Source: {section.source}</span> : null}
                </p>
              </>
            }
            tone={index % 2 === 0 ? "tinted" : "default"}
          >
            <div className="space-y-6">
              <SectionCharts id={section.id} />
              <MetricTable section={section} />
            </div>
          </DocSection>
        );
      })}

      <DocSection id="setup" eyebrow="Setup" title="How the numbers are produced." tone="tinted">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-bone/90 bg-surface p-5">
            <h3 className="text-sm font-semibold text-navy">Systems compared</h3>
            <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-navy/70">
              <li><b className="text-navy">Reader only:</b> Pluto V1.0 with no retrieval.</li>
              <li><b className="text-navy">Always retrieve:</b> top 5 passages for every question, one answer, no gate.</li>
              <li><b className="text-navy">CGSO-RAG (rules):</b> the full pipeline with the rule gate.</li>
              <li><b className="text-navy">CGSO-RAG:</b> the full pipeline with the RSI-Jev gate.</li>
            </ul>
          </div>
          <div className="rounded-2xl border border-bone/90 bg-surface p-5">
            <h3 className="text-sm font-semibold text-navy">Datasets</h3>
            <ul className="mt-3 list-disc space-y-1.5 pl-4 text-[13px] leading-relaxed text-navy/70">
              {BENCHMARK_META.datasets.map((dataset) => (
                <li key={dataset}>{dataset}</li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl border border-bone/90 bg-surface p-5">
            <h3 className="text-sm font-semibold text-navy">Method</h3>
            <p className="mt-3 text-[13px] leading-relaxed text-navy/70">
              Same corpus, same Reader and same questions for every system. {BENCHMARK_META.runs} Experiment mode
              labels the threshold optimiser with gold answers; the live demo uses your feedback instead.
            </p>
          </div>
        </div>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/how-it-works" className="inline-flex items-center gap-2 rounded-full bg-navy px-5 py-2.5 text-sm font-medium text-cream hover:bg-navy-soft">
            See how it works <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
          <Link href="/features" className="inline-flex items-center gap-2 rounded-full border border-navy/20 px-5 py-2.5 text-sm font-medium text-navy hover:bg-navy/[0.05]">
            See every feature <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
      </DocSection>
    </>
  );
}

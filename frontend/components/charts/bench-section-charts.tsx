import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Equal } from "lucide-react";
import { cn } from "@/lib/cn";
import { AT_A_GLANCE, DEFAULT_THRESHOLDS, RELIABILITY, SECTIONS, metricValue, type MetricRow } from "@/content/benchmarks";
import { formatMetric } from "@/lib/format-metric";
import { FlowSankey, SystemsRadar, type FlowLink, type FlowNode } from "@/components/charts/bench-flow-charts";
import {
  ChartCard,
  ComposedCalibration,
  Dumbbell,
  GroupedBars,
  Heatmap,
  Scatter,
  StackedShare,
  StatTiles,
  ThresholdDots,
  type Series,
} from "@/components/charts/bench-charts";

/*
 * The charts for each section of the Benchmarks page, all read from content/benchmarks.ts.
 * A chart only appears once its numbers exist.
 */

const SYSTEM_SERIES: Series[] = [
  { name: "Reader only", fill: "fill-navy/25", swatch: "bg-navy/25" },
  { name: "Always retrieve", fill: "fill-navy/60", swatch: "bg-navy/60" },
  { name: "CGSO-RAG (rules)", fill: "fill-verify", swatch: "bg-verify" },
  { name: "CGSO-RAG", fill: "fill-coral", swatch: "bg-coral" },
];

function section(id: string) {
  const found = SECTIONS.find((item) => item.id === id);
  if (!found) throw new Error(`No benchmark section ${id}`);
  return found;
}

function rowOf(id: string, label: string): MetricRow {
  const found = section(id).rows.find((row) => row.label === label);
  if (!found) throw new Error(`No row ${label} in ${id}`);
  return found;
}

const has = (values: (number | null)[]) => values.some((value) => value !== null);

/** Rows → GroupedBars input, for rows sharing a unit. */
function bars(id: string, labels: string[], short?: string[]) {
  const rows = labels.map((label) => rowOf(id, label));
  return { categories: short ?? labels, values: rows.map((row) => row.values) };
}

/* ------------------------------------------------------------------ at a glance */

export function AtAGlance() {
  const rows = AT_A_GLANCE.map((item) => {
    const row = rowOf(item.section, item.label);
    const baseline = metricValue(item.section, item.label, "Always retrieve").value;
    const ours = metricValue(item.section, item.label, "CGSO-RAG").value;
    let change = "—";
    let verdict: "better" | "worse" | "same" | null = null;
    if (baseline !== null && ours !== null) {
      if (formatMetric(baseline, row.unit) === formatMetric(ours, row.unit)) {
        verdict = "same";
        change = "no change";
      } else {
        const up = ours > baseline;
        verdict = up === Boolean(row.higherIsBetter) ? "better" : "worse";
        change =
          row.unit === "%"
            ? `${up ? "+" : "−"}${Math.abs(Math.round((ours - baseline) * 1000) / 10)} pts`
            : baseline > 0
              ? `×${(ours / baseline).toFixed(1)}`
              : "—";
      }
    }
    return { name: item.short, unit: row.unit, baseline, ours, change, verdict };
  });
  const tally = {
    better: rows.filter((row) => row.verdict === "better").length,
    same: rows.filter((row) => row.verdict === "same").length,
    worse: rows.filter((row) => row.verdict === "worse").length,
  };
  const VERDICT = {
    better: { label: "Better", icon: ArrowUpRight, className: "bg-accept/12 text-accept" },
    worse: { label: "Worse", icon: ArrowDownRight, className: "bg-coral/12 text-coral-deep" },
    same: { label: "Same", icon: Equal, className: "bg-navy/[0.06] text-ink-muted" },
  } as const;

  return (
    <div className="space-y-6">
    <div className="grid gap-6 lg:grid-cols-[1fr_17rem]">
      <div className="overflow-x-auto rounded-2xl border border-bone/90 bg-surface">
        <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
          <caption className="sr-only">Always-retrieve against CGSO-RAG on the main metrics</caption>
          <thead>
            <tr className="border-b border-bone bg-cream/50 text-[11px] uppercase tracking-wide text-ink-muted">
              <th scope="col" className="px-4 py-3 font-semibold">Metric</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Always retrieve</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">CGSO-RAG</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Change</th>
              <th scope="col" className="px-4 py-3 font-semibold">Verdict</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const verdict = row.verdict ? VERDICT[row.verdict] : null;
              const Icon = verdict?.icon;
              return (
                <tr key={row.name} className="border-b border-bone/60 last:border-b-0">
                  <th scope="row" className="px-4 py-2.5 font-normal text-navy">{row.name}</th>
                  <td className="px-4 py-2.5 text-right font-mono text-[13px] text-navy/70">{formatMetric(row.baseline, row.unit)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[13px] font-semibold text-navy">{formatMetric(row.ours, row.unit)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-[12px] text-navy/70">{row.change}</td>
                  <td className="px-4 py-2.5">
                    {verdict && Icon ? (
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", verdict.className)}>
                        <Icon aria-hidden="true" className="size-3" />
                        {verdict.label}
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ChartCard title="Score" note={`CGSO-RAG against always-retrieve, ${rows.length} metrics`}>
        <StackedShare
          label={`Better on ${tally.better}, the same on ${tally.same}, worse on ${tally.worse} of ${rows.length} metrics`}
          parts={[
            { name: "Better", value: tally.better, fill: "fill-accept", swatch: "bg-accept" },
            { name: "Same", value: tally.same, fill: "fill-navy/30", swatch: "bg-navy/30" },
            { name: "Worse", value: tally.worse, fill: "fill-coral", swatch: "bg-coral" },
          ]}
        />
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          {(["better", "same", "worse"] as const).map((key) => (
            <div key={key} className="rounded-xl bg-cream/60 py-2">
              <dt className="text-[11px] text-ink-muted">{VERDICT[key].label}</dt>
              <dd className="font-display text-2xl font-semibold text-navy">{tally[key]}</dd>
            </div>
          ))}
        </dl>
      </ChartCard>
    </div>
    <SystemsProfile />
    </div>
  );
}

const RADAR_SYSTEMS = [
  { name: "Always retrieve", color: "var(--chart-2)", column: 1 },
  { name: "CGSO-RAG (rules)", color: "var(--color-verify)", column: 2 },
  { name: "CGSO-RAG", color: "var(--color-coral)", column: 3 },
];

/** The three retrieving systems on one radar; every axis points outward for better. */
function SystemsProfile() {
  const value = (id: string, label: string, column: number) => rowOf(id, label).values[column];
  const latency = rowOf("efficiency", "End-to-end latency (median)").values;
  const fastest = Math.min(...RADAR_SYSTEMS.map((system) => latency[system.column] ?? Infinity));
  const metrics = [
    { key: "em", label: "SQuAD EM", get: (c: number) => value("accuracy", "SQuAD 2.0 exact match", c) },
    { key: "f1", label: "SQuAD F1", get: (c: number) => value("accuracy", "SQuAD 2.0 token F1", c) },
    { key: "hotpot", label: "HotpotQA F1", get: (c: number) => value("accuracy", "HotpotQA token F1", c) },
    { key: "cite", label: "Citations", get: (c: number) => value("accuracy", "Citation precision", c) },
    { key: "refuse", label: "Refuses unanswerable", get: (c: number) => value("accuracy", "Unanswerable questions refused", c) },
    {
      key: "keep",
      label: "Answers answerable",
      get: (c: number) => {
        const wrong = value("accuracy", "Answerable questions wrongly refused", c);
        return wrong === null ? null : 1 - wrong;
      },
    },
    { key: "speed", label: "Speed", get: (c: number) => (latency[c] ? fastest / (latency[c] as number) : null) },
  ];
  if (!RADAR_SYSTEMS.every((system) => metrics.every((metric) => metric.get(system.column) !== null))) return null;
  const series = RADAR_SYSTEMS.map((system) => ({
    label: system.name,
    color: system.color,
    values: Object.fromEntries(metrics.map((metric) => [metric.key, Math.round((metric.get(system.column) as number) * 1000) / 10])),
  }));
  return (
    <ChartCard title="Profile of each system" note="Outward is better on every axis. Speed is the fastest median latency divided by each system's. Reader only is left out: it cites nothing.">
      <div className="grid items-center gap-6 md:grid-cols-[1fr_15rem]">
        <SystemsRadar metrics={metrics.map(({ key, label }) => ({ key, label }))} series={series} />
        <ul className="space-y-3 text-sm">
          {series.map((item) => (
            <li key={item.label} className="flex items-start gap-2.5">
              <span aria-hidden="true" className="mt-1.5 size-2.5 shrink-0 rounded-full" style={{ background: item.color }} />
              <span>
                <span className="font-medium text-navy">{item.label}</span>
                <span className="block font-mono text-[11px] text-ink-muted">
                  {metrics.map((metric) => `${metric.label} ${item.values[metric.key]}`).join(" · ")}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ per section */

function ReaderCharts() {
  const rows = ["HotpotQA answer match", "HotpotQA citation precision", "SQuAD answer match (answerable)", "SQuAD answerable, not refused", "SQuAD unanswerable, correctly refused"];
  const data = bars("reader", rows, ["HotpotQA answer match", "HotpotQA citation precision", "SQuAD answer match", "SQuAD not refused (answerable)", "SQuAD refused (unanswerable)"]);
  const series: Series[] = [
    { name: "Round 1", fill: "fill-navy/45", swatch: "bg-navy/45" },
    { name: "Round 2", fill: "fill-coral", swatch: "bg-coral" },
    { name: "Round 3", fill: "fill-accept", swatch: "bg-accept" },
  ];
  const round3 = has(section("reader").rows.map((row) => row.values[2]));
  return (
    <ChartCard title="Round by round" note="Held-out questions, higher is better">
      <GroupedBars
        label="Pluto V1.0 rounds compared"
        categories={data.categories}
        series={round3 ? series : series.slice(0, 2)}
        values={data.values.map((values) => (round3 ? values : values.slice(0, 2)))}
        unit="%"
        wide
      />
    </ChartCard>
  );
}

function AccuracyCharts() {
  const data = bars(
    "accuracy",
    ["SQuAD 2.0 exact match", "SQuAD 2.0 token F1", "HotpotQA exact match", "HotpotQA token F1", "Citation precision", "Unanswerable questions refused", "Answerable questions wrongly refused"],
    ["SQuAD 2.0 exact match", "SQuAD 2.0 F1", "HotpotQA exact match", "HotpotQA F1", "Citation precision", "Unanswerable refused", "Answerable wrongly refused ↓"],
  );
  return (
    <ChartCard title="All four systems, every metric" note="Colour ranks the four systems within each column: deepest is best. On the column marked ↓ lower is better.">
      <Heatmap
        label="Accuracy of the four systems on each metric"
        rows={SYSTEM_SERIES.map((item) => item.name)}
        columns={data.categories.map((name) => ({ label: name.replace(" ↓", ""), lowerIsBetter: name.endsWith("↓") }))}
        values={SYSTEM_SERIES.map((_, system) => data.values.map((row) => row[system] ?? null))}
      />
    </ChartCard>
  );
}

function EfficiencyCharts() {
  const em = rowOf("accuracy", "SQuAD 2.0 exact match").values;
  const latency = rowOf("efficiency", "End-to-end latency (median)").values;
  const p95 = rowOf("efficiency", "End-to-end latency (95th percentile)").values;
  const calls = rowOf("efficiency", "Model calls per question (mean)").values;
  const retrievals = rowOf("efficiency", "Retrievals per question (mean)").values;
  const budget = rowOf("efficiency", "Questions that hit the budget").values;
  const systems = SYSTEM_SERIES.map((item) => item.name);
  const points = SYSTEM_SERIES.flatMap((item, index) =>
    em[index] !== null && latency[index] !== null ? [{ label: item.name, x: latency[index] as number, y: em[index] as number, fill: item.fill }] : [],
  );
  const maxLatency = Math.max(...latency.filter((value): value is number => value !== null), 1);
  const two = (a: string, b: string): Series[] => [
    { name: a, fill: "fill-navy/60", swatch: "bg-navy/60" },
    { name: b, fill: "fill-coral", swatch: "bg-coral" },
  ];
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {points.length ? (
        <ChartCard title="Accuracy against latency" note="SQuAD 2.0 exact match vs median latency; up and to the left is better" className="lg:col-span-2">
          <Scatter
            label="Accuracy against median latency for each system"
            points={points}
            xLabel="median latency per question"
            yLabel="SQuAD 2.0 exact match"
            xUnit="s"
            yUnit="%"
            xMax={Math.ceil(maxLatency * 1.2 * 2) / 2}
            yMin={0}
            yMax={1}
            wide
          />
        </ChartCard>
      ) : null}
      <ChartCard title="Latency" note="Seconds per question, lower is better">
        <GroupedBars
          label="Median and 95th-percentile latency per system"
          categories={systems}
          series={two("Median", "95th percentile")}
          values={systems.map((_, index) => [latency[index], p95[index]])}
          unit="s"
        />
      </ChartCard>
      <ChartCard title="Work per question" note="Lower is cheaper">
        <GroupedBars
          label="Model calls and retrievals per question per system"
          categories={systems}
          series={two("Retrievals", "Model calls")}
          values={systems.map((_, index) => [retrievals[index], calls[index]])}
          unit="count"
        />
      </ChartCard>
      <ChartCard title="Questions that hit the budget" note="Share stopped by the 2-retrieval / 1-regeneration / 6-call limits" className="lg:col-span-2">
        <GroupedBars label="Share of questions that hit the budget" categories={["Hit the budget ↓"]} series={SYSTEM_SERIES} values={[budget]} unit="%" wide />
      </ChartCard>
    </div>
  );
}

function CalibrationCharts() {
  if (!RELIABILITY.some((bin) => (bin.count ?? 0) > 0)) return null;
  return (
    <ChartCard
      title="Reliability of C"
      note="Line: share right in each confidence bin, placed at the bin's mean C. Bars: how many first drafts fell in the bin. On the dashed diagonal, C would be exactly right."
    >
      <ComposedCalibration label="Accuracy and number of first drafts per confidence bin, against perfect calibration" bins={RELIABILITY} wide />
    </ChartCard>
  );
}

function GateCharts() {
  const gate = section("gate");
  const share = rowOf("gate", "Share of questions").values;
  const before = rowOf("gate", "First-draft accuracy in this band").values;
  const after = rowOf("gate", "Final accuracy after the action").values;
  const fills = [
    { fill: "fill-accept", swatch: "bg-accept" },
    { fill: "fill-retrieve", swatch: "bg-retrieve" },
    { fill: "fill-verify", swatch: "bg-verify" },
    { fill: "fill-coral", swatch: "bg-coral" },
  ];
  if (!has(share)) return null;
  const known = share.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const parts = gate.columns.map((name, index) => ({ name, value: share[index] ?? 0, ...fills[index] }));
  if (known < 0.999) parts.push({ name: "Refused before the gate", value: 1 - known, fill: "fill-navy/25", swatch: "bg-navy/25" });
  const pairs = gate.columns
    .map((name, index) => ({ label: name, a: before[index], b: after[index] }))
    .filter((pair) => pair.a !== null || pair.b !== null);
  const flow = gateFlow(gate.columns, share, after, 1 - known);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ChartCard title="Where every question goes" note={`${TOTAL_QUESTIONS} questions: refused before the gate, or the gate's first decision, then right or wrong after the action. Hover a band for its count.`} className="lg:col-span-2">
        <FlowSankey nodes={flow.nodes} links={flow.links} />
      </ChartCard>
      <ChartCard title="What the gate decided" note="Share of all questions, first decision">
        <StackedShare label="Share of questions per gate decision" parts={parts} />
      </ChartCard>
      {pairs.length ? (
        <ChartCard title="Did the action help?" note="Accuracy of the drafts before and after the action">
          <Dumbbell
            label="Accuracy before and after each gate action"
            rows={pairs}
            from={{ name: "First draft", fill: "fill-navy/40", swatch: "bg-navy/40" }}
            to={{ name: "After the action", fill: "fill-coral", swatch: "bg-coral" }}
            unit="%"
          />
        </ChartCard>
      ) : null}
    </div>
  );
}

const TOTAL_QUESTIONS = 610;

/** Sankey input for the gate: questions → refused or a decision → right / wrong. */
function gateFlow(columns: string[], share: (number | null)[], after: (number | null)[], refused: number) {
  const DECISION_COLOR: Record<string, string> = {
    Accept: "var(--color-accept)",
    "Re-retrieve": "var(--color-retrieve)",
    Verify: "var(--color-verify)",
    Regenerate: "var(--color-coral)",
  };
  const nodes: FlowNode[] = [{ name: "Questions", color: "var(--color-navy)", category: "source" }];
  const links: FlowLink[] = [];
  const right = { name: "Right", color: "var(--color-accept)" };
  const wrong = { name: "Wrong", color: "var(--color-danger)" };
  const refusedNode = { name: "Refused", color: "color-mix(in oklab, var(--color-navy) 35%, transparent)" };
  const decisions = columns.flatMap((name, index) => {
    const count = Math.round((share[index] ?? 0) * TOTAL_QUESTIONS);
    return count > 0 ? [{ name, count, accuracy: after[index] }] : [];
  });
  const at = (name: string) => nodes.findIndex((node) => node.name === name);
  for (const decision of decisions) nodes.push({ name: decision.name, color: DECISION_COLOR[decision.name] ?? "var(--chart-1)" });
  nodes.push(right, wrong, refusedNode);
  const refusedCount = Math.round(refused * TOTAL_QUESTIONS);
  if (refusedCount > 0) links.push({ source: 0, target: at("Refused"), value: refusedCount });
  for (const decision of decisions) {
    links.push({ source: 0, target: at(decision.name), value: decision.count });
    const good = Math.round((decision.accuracy ?? 0) * decision.count);
    if (good > 0) links.push({ source: at(decision.name), target: at("Right"), value: good });
    if (decision.count - good > 0) links.push({ source: at(decision.name), target: at("Wrong"), value: decision.count - good });
  }
  return { nodes, links };
}

function ClassCharts() {
  const classes = section("classes");
  const accuracy = rowOf("classes", "Final accuracy").values;
  const meanC = rowOf("classes", "Mean C of the first draft").values;
  const count = rowOf("classes", "Questions in the set").values;
  const high = rowOf("classes", "Learned θ_high").values;
  const mid = rowOf("classes", "Learned θ_mid").values;
  const low = rowOf("classes", "Learned θ_low").values;
  if (!has(accuracy)) return null;
  const labels = classes.columns.map((name, index) => `${name} (${count[index] ?? "?"})`);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ChartCard title="Accuracy and confidence by class" note="Number of questions in brackets">
        <GroupedBars
          label="Final accuracy and mean confidence per question class"
          categories={labels}
          series={[
            { name: "Final accuracy", fill: "fill-coral", swatch: "bg-coral" },
            { name: "Mean C of first draft", fill: "fill-navy/50", swatch: "bg-navy/50" },
          ]}
          values={classes.columns.map((_, index) => [accuracy[index], meanC[index]])}
          unit="%"
        />
      </ChartCard>
      <ChartCard title="Thresholds: default → learned" note="After replaying the gold labels through the optimiser">
        <ThresholdDots
          label="Default and learned thresholds per question class"
          rows={classes.columns.map((name, index) => ({
            label: name,
            defaults: DEFAULT_THRESHOLDS[name] ?? [0.8, 0.55, 0.35],
            learned: [high[index], mid[index], low[index]],
          }))}
        />
      </ChartCard>
    </div>
  );
}

function SignalCharts() {
  const signals = section("signals");
  const right = rowOf("signals", "Mean when the answer is right").values;
  const wrong = rowOf("signals", "Mean when the answer is wrong").values;
  const alone = rowOf("signals", "AUROC of the signal alone").values;
  const without = rowOf("signals", "AUROC of C without this signal").values;
  if (!has(right)) return null;
  const full = metricValue("calibration", "AUROC of C (right vs wrong)", "Value").value;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <ChartCard title="Right vs wrong drafts" note="Mean value of each signal; a wider gap separates better">
        <Dumbbell
          label="Mean signal value on wrong and right first drafts"
          rows={signals.columns.map((name, index) => ({ label: name, a: wrong[index], b: right[index] }))}
          from={{ name: "Wrong answers", fill: "fill-navy/40", swatch: "bg-navy/40" }}
          to={{ name: "Right answers", fill: "fill-accept", swatch: "bg-accept" }}
          unit="score"
        />
      </ChartCard>
      <ChartCard title="How much each signal carries" note={full !== null ? `AUROC; the full C scores ${full.toFixed(2)}, 0.5 is chance` : "AUROC; 0.5 is chance"}>
        <GroupedBars
          label="AUROC of each signal alone and of C without it"
          categories={signals.columns}
          series={[
            { name: "This signal alone", fill: "fill-coral", swatch: "bg-coral" },
            { name: "C without it", fill: "fill-navy/50", swatch: "bg-navy/50" },
          ]}
          values={signals.columns.map((_, index) => [alone[index], without[index]])}
          unit="score"
          reference={{ value: 0.5, label: "chance" }}
        />
      </ChartCard>
    </div>
  );
}

function RetrievalCharts() {
  const retrieval = section("retrieval");
  const data = bars("retrieval", ["Recall@1", "Recall@5", "Mean reciprocal rank (MRR@5)"], ["Recall@1", "Recall@5", "MRR@5"]);
  if (!has(data.values.flat())) return null;
  const series: Series[] = [
    { name: retrieval.columns[0], fill: "fill-navy/60", swatch: "bg-navy/60" },
    { name: retrieval.columns[1], fill: "fill-navy/25", swatch: "bg-navy/25" },
    { name: retrieval.columns[2], fill: "fill-coral", swatch: "bg-coral" },
    { name: retrieval.columns[3], fill: "fill-verify", swatch: "bg-verify" },
  ];
  return (
    <ChartCard title="Retrievers compared" note="Higher is better">
      <GroupedBars label="Recall and MRR for each retriever" categories={data.categories} series={series} values={data.values} unit="%" wide />
    </ChartCard>
  );
}

function VerificationCharts() {
  const claims = metricValue("verification", "Claims checked per answer (mean)", "Value").value;
  const supported = metricValue("verification", "Claims judged supported", "Value").value;
  const unverified = metricValue("verification", "Answers shown as unverified", "Value").value;
  if (claims === null && supported === null) return null;
  return (
    <StatTiles
      items={[
        { label: "Claims checked per answer", value: formatMetric(claims, "count"), hint: "Most answers are one short sentence" },
        { label: "Claims judged supported", value: formatMetric(supported, "%") },
        { label: "Answers shown as unverified", value: formatMetric(unverified, "%") },
      ]}
    />
  );
}

function NcmCharts() {
  const data = bars("ncm", ["ROUGE-1 on an XSum sample", "ROUGE-2", "ROUGE-L"], ["ROUGE-1", "ROUGE-2", "ROUGE-L"]);
  if (!has(data.values.flat())) return null;
  return (
    <ChartCard title="Summary quality on XSum" note="ROUGE F-score, 200 test articles">
      <GroupedBars label="NCM ROUGE scores" categories={data.categories} series={[{ name: "NCM (XSum checkpoint)", fill: "fill-coral", swatch: "bg-coral" }]} values={data.values} unit="score" wide />
    </ChartCard>
  );
}

const CHARTS: Record<string, () => ReactNode> = {
  reader: ReaderCharts,
  accuracy: AccuracyCharts,
  efficiency: EfficiencyCharts,
  calibration: CalibrationCharts,
  gate: GateCharts,
  classes: ClassCharts,
  signals: SignalCharts,
  retrieval: RetrievalCharts,
  verification: VerificationCharts,
  ncm: NcmCharts,
};

/** The charts for one section, or null when it has none (or no data yet). */
export function SectionCharts({ id }: { id: string }) {
  const Chart = CHARTS[id];
  return Chart ? <Chart /> : null;
}

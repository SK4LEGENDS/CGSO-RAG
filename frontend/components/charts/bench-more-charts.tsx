"use client";

import { AreaChart } from "./bklit/area-chart";
import { Area } from "./bklit/area";
import { Bar } from "./bklit/bar";
import { BarChart } from "./bklit/bar-chart";
import { BarXAxis } from "./bklit/bar-x-axis";
import { FunnelChart } from "./bklit/funnel-chart";
import { Gauge } from "./bklit/gauge";
import { Grid } from "./bklit/grid";
import { Line } from "./bklit/line";
import { LineChart } from "./bklit/line-chart";
import { ProfitLossLine } from "./bklit/profit-loss-line";
import { RadialAxis } from "./bklit/radial-axis";
import { RadialChart } from "./bklit/radial-chart";
import { RadialRingBar } from "./bklit/radial-ring-bar";
import { Ring } from "./bklit/ring";
import { RingCenter } from "./bklit/ring-center";
import { RingChart } from "./bklit/ring-chart";
import { BarSparkline } from "./bklit/sparkline";
import { ChartTooltip } from "./bklit/tooltip";
import { XAxis } from "./bklit/x-axis";
import { curveLinear } from "d3-shape";

/*
 * Client wrappers around the second batch of Bklit charts (funnel, gauge, ring, radial, bar,
 * sparkline, line, area, profit/loss). The page computes the numbers on the server; colours
 * are brand CSS variables.
 *
 * Line, Area and Profit/Loss sit on a time axis. Our x values are ordered steps (training
 * rounds, label counts, confidence bins), so each step gets a stand-in date one day apart and
 * the axis and tooltip show the step's own label instead; no date is ever displayed.
 */

/** Value formats by name: functions cannot cross from the server page into these client charts. */
const FORMATS = {
  percent: (value: number) => `${Math.round(value * 10) / 10}%`,
  points: (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)} pts`,
  fixed2: (value: number) => value.toFixed(2),
};
export type FormatName = keyof typeof FORMATS;

/** Ordered steps → rows on a stand-in daily time axis. */
function onSteps<T extends Record<string, unknown>>(rows: T[]) {
  return rows.map((row, index) => ({ ...row, date: new Date(Date.UTC(2026, 0, 1 + index)) }));
}

export interface SeriesKey {
  key: string;
  label: string;
  color: string;
}

function KeyLegend({ items }: { items: { label: string; color: string; detail?: string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-muted">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: item.color }} />
          <span className="text-navy">{item.label}</span>
          {item.detail ? <span className="font-mono text-[11px]">{item.detail}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ funnel */

export interface FunnelStep {
  label: string;
  value: number;
  color: string;
}

/** How many questions survive each step. */
export function StepFunnel({ steps, label }: { steps: FunnelStep[]; label: string }) {
  return (
    <div role="img" aria-label={label} className="h-[220px] w-full min-w-0 overflow-hidden">
      <FunnelChart
        data={steps}
        edges="curved"
        formatValue={(value) => value.toLocaleString("en")}
        gap={6}
        grid={{ bandColor: "color-mix(in oklab, var(--color-bone) 35%, transparent)", lineColor: "var(--color-bone)" }}
        layers={3}
        style={{ height: "100%" }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ gauge */

/** One 0–100 score on an arc, with an optional shaded zone (e.g. "no better than chance"). */
export function ScoreGauge({
  value,
  caption,
  color = "var(--color-coral)",
  zone,
  suffix = "%",
}: {
  value: number;
  caption: string;
  color?: string;
  zone?: { from: number; to: number; color: string };
  suffix?: string;
}) {
  return (
    <Gauge
      activeFill={color}
      arcStyle="notches"
      centerValue={Math.round(value * 10) / 10}
      defaultLabel={caption}
      formatOptions={{ maximumFractionDigits: 1 }}
      inactiveFill="var(--color-navy)"
      inactiveFillOpacity={0.1}
      minWidth={180}
      suffix={suffix}
      totalNotches={36}
      value={Math.max(0, Math.min(100, value))}
      zones={zone ? [zone] : undefined}
    />
  );
}

/* ------------------------------------------------------------------ ring */

export interface RingItem {
  label: string;
  value: number;
  maxValue: number;
  color: string;
}

/** A few scores on the same scale as concentric rings; hover a ring for its value. */
export function ScoreRings({ items, centerLabel, label }: { items: RingItem[]; centerLabel: string; label: string }) {
  return (
    <div className="grid items-center gap-6 sm:grid-cols-[minmax(0,15rem)_1fr]">
      <div role="img" aria-label={label} className="mx-auto aspect-square w-full max-w-[15rem]">
        <RingChart data={items} baseInnerRadius={52} ringGap={8} strokeWidth={14}>
          {items.map((item, index) => (
            <Ring key={item.label} color={item.color} index={index} />
          ))}
          <RingCenter>
            {({ isHovered, data }) => (
              <div className="text-center">
                <div className="font-display text-2xl font-semibold text-navy">{isHovered ? data.value.toFixed(1) : centerLabel}</div>
                <div className="text-[11px] text-ink-muted">{isHovered ? data.label : "hover a ring"}</div>
              </div>
            )}
          </RingCenter>
        </RingChart>
      </div>
      <KeyLegend items={items.map((item) => ({ label: item.label, color: item.color, detail: `${item.value.toFixed(1)} / ${item.maxValue}` }))} />
    </div>
  );
}

/* ------------------------------------------------------------------ radial */

/** One ring per category; the arc's sweep is the value (0–100). */
export function CategoryRadial({
  rows,
  color = "var(--color-coral)",
  seriesLabel,
  label,
}: {
  rows: { name: string; value: number }[];
  color?: string;
  seriesLabel: string;
  label: string;
}) {
  return (
    <div role="img" aria-label={label} className="mx-auto w-full max-w-[22rem]">
      <RadialChart
        angleType="band"
        data={rows.map((row) => ({ name: row.name, value: row.value }))}
        endAngle={270}
        maxValue={100}
        orientation="angular"
        ringGap={0.35}
        series={[{ dataKey: "value", label: seriesLabel, color }]}
        xDataKey="name"
      >
        <RadialAxis showRingLabels valueTickFormat={(value) => `${value}%`} valueTicks={[0, 25, 50, 75, 100]} />
        <RadialRingBar cornerRadius="round" />
      </RadialChart>
    </div>
  );
}

/* ------------------------------------------------------------------ bar */

/** Grouped vertical bars: one group per category, one bar per key. */
export function KeyedBars({
  rows,
  keys,
  label,
  format: formatName = "percent",
}: {
  rows: Record<string, string | number>[];
  keys: SeriesKey[];
  label: string;
  format?: FormatName;
}) {
  const format = FORMATS[formatName];
  return (
    <div role="img" aria-label={label}>
      <BarChart aspectRatio="2.8 / 1" barGap={0.25} data={rows} margin={{ top: 28, right: 12, bottom: 36, left: 12 }} xDataKey="category">
        <Grid horizontal numTicksRows={4} />
        {keys.map((key) => (
          <Bar key={key.key} dataKey={key.key} fill={key.color} lineCap={3} showValue valueLabelClassName="hidden font-mono text-[10px] sm:block" valueLabelFormatter={format} />
        ))}
        <BarXAxis showAllLabels />
        <ChartTooltip
          rows={(point) => keys.map((key) => ({ color: key.color, label: key.label, value: format(Number(point[key.key] ?? 0)) }))}
          showDatePill={false}
        />
      </BarChart>
      <KeyLegend items={keys} />
    </div>
  );
}

/* ------------------------------------------------------------------ sparkline */

/** A tiny bar per system, for a table cell. Missing values draw as empty slots. */
export function SystemsSparkline({ values, color = "var(--color-coral)", label }: { values: (number | null)[]; color?: string; label: string }) {
  return (
    <span role="img" aria-label={label} className="inline-block align-middle">
      <BarSparkline
        barGap={2}
        barRadius={1.5}
        color={color}
        data={values.map((value, index) => ({ index, value: value ?? 0 }))}
        dataKey="value"
        height={22}
        interactive={false}
        width={64}
        yDomain={[0, undefined]}
      />
    </span>
  );
}

/* ------------------------------------------------------------------ line */

/** One line per key across ordered steps (e.g. training rounds). Values in % (0–100). */
export function StepLines({
  steps,
  rows,
  keys,
  label,
  format: formatName = "percent",
}: {
  steps: string[];
  rows: Record<string, number | null>[];
  keys: SeriesKey[];
  label: string;
  format?: FormatName;
}) {
  const format = FORMATS[formatName];
  const data = onSteps(rows);
  return (
    <div role="img" aria-label={label}>
      <LineChart aspectRatio="3.4 / 1" data={data} margin={{ top: 24, right: 48, bottom: 36, left: 48 }} yScaleDomainMax={100}>
        <Grid horizontal numTicksRows={4} />
        {/* reversed so the first key is drawn on top where lines overlap */}
        {[...keys].reverse().map((key) => (
          <Line key={key.key} dataKey={key.key} markers={{ radius: 4 }} showMarkers stroke={key.color} strokeWidth={2.25} />
        ))}
        <XAxis labels={steps} numTicks={steps.length} />
        <ChartTooltip
          dateLabels={steps}
          rows={(point) =>
            keys.flatMap((key) => (typeof point[key.key] === "number" ? [{ color: key.color, label: key.label, value: format(point[key.key] as number) }] : []))
          }
          showDatePill={false}
        />
      </LineChart>
      <KeyLegend
        items={keys.map((key) => ({
          label: key.label,
          color: key.color,
          detail: rows.map((row) => (typeof row[key.key] === "number" ? format(row[key.key] as number) : "—")).join(" → "),
        }))}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ area */

/** One filled series across ordered steps, value printed on each point. */
export function StepArea({
  steps,
  values,
  name,
  color = "var(--color-coral)",
  label,
  format: formatName,
}: {
  steps: string[];
  values: number[];
  name: string;
  color?: string;
  label: string;
  format: FormatName;
}) {
  const format = FORMATS[formatName];
  const data = onSteps(values.map((value) => ({ value })));
  return (
    <div role="img" aria-label={label}>
      <AreaChart aspectRatio="3.6 / 1" data={data} margin={{ top: 32, right: 48, bottom: 36, left: 48 }}>
        <Grid horizontal numTicksRows={3} />
        <Area dataKey="value" fill={color} fillOpacity={0.35} showMarkers showValue stroke={color} valueLabelFormatter={format} />
        <XAxis labels={steps} numTicks={steps.length} />
        <ChartTooltip dateLabels={steps} rows={(point) => [{ color, label: name, value: format(Number(point.value ?? 0)) }]} showDatePill={false} />
      </AreaChart>
    </div>
  );
}

/* ------------------------------------------------------------------ profit / loss */

/** A signed series across ordered steps: green above zero, red below. */
export function SignedLine({
  steps,
  values,
  name,
  label,
  format: formatName,
}: {
  steps: string[];
  values: number[];
  name: string;
  label: string;
  format: FormatName;
}) {
  const format = FORMATS[formatName];
  const data = onSteps(values.map((value) => ({ value })));
  return (
    <div role="img" aria-label={label}>
      <LineChart aspectRatio="3.2 / 1" data={data} margin={{ top: 24, right: 40, bottom: 36, left: 40 }}>
        <Grid highlightRowStroke="var(--color-navy)" highlightRowStrokeOpacity={0.35} highlightRowValues={[0]} horizontal numTicksRows={4} />
        {/* hidden twin: registers the series for the y-domain and tooltip (as the Bklit docs pair it) */}
        <Line curve={curveLinear} dataKey="value" fadeEdges={false} showHighlight={false} stroke="transparent" strokeWidth={0} />
        <ProfitLossLine dataKey="value" strokeWidth={2.5} />
        <XAxis labels={steps} numTicks={steps.length} />
        <ChartTooltip
          dateLabels={steps}
          indicatorColor={(point) => (Number(point.value ?? 0) >= 0 ? "var(--chart-positive)" : "var(--chart-negative)")}
          rows={(point) => {
            const value = Number(point.value ?? 0);
            return [{ color: value >= 0 ? "var(--chart-positive)" : "var(--chart-negative)", label: name, value: format(value) }];
          }}
          showDatePill={false}
        />
      </LineChart>
      {/* values under their points: the plot spans the width minus the 40px side margins */}
      <ol className="relative mt-1 hidden h-4 font-mono text-[10px] sm:block">
        {values.map((value, index) => (
          <li
            key={steps[index]}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{
              left: `calc(40px + (100% - 80px) * ${values.length > 1 ? index / (values.length - 1) : 0.5})`,
              color: value >= 0 ? "var(--chart-positive)" : "var(--chart-negative)",
            }}
          >
            {format(value)}
          </li>
        ))}
      </ol>
    </div>
  );
}

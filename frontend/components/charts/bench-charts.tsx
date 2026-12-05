import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Unit } from "@/content/benchmarks";
import { formatMetric } from "@/lib/format-metric";

/*
 * Small, dependency-free SVG charts for the Benchmarks page. Server components: they render to
 * static SVG. Every chart has a text alternative (aria-label plus the table beside it).
 */

export interface Series {
  name: string;
  /** Tailwind fill class, e.g. "fill-coral". */
  fill: string;
  /** Matching background class for the legend swatch, e.g. "bg-coral". */
  swatch: string;
}

/** Natural width of a chart in a half-width card; wide charts use WIDE on large screens. */
const W = 480;
const WIDE = 900;

/** Keeps text near its natural size: a chart may grow a little, never balloon. */
function svgProps(width: number, height: number, label: string) {
  return {
    viewBox: `0 0 ${width} ${height}`,
    className: "w-full",
    style: { maxWidth: width * 1.35 },
    role: "img",
    "aria-label": label,
  } as const;
}

/** Rough text width in SVG units (about 0.55 of the font size per character). */
function textWidth(text: string, fontSize = 12) {
  return text.length * fontSize * 0.55;
}

/** A wide chart: the big layout on large screens, the compact one below. */
function Responsive({ wide, render }: { wide?: boolean; render: (width: number) => ReactNode }) {
  if (!wide) return <>{render(W)}</>;
  return (
    <>
      <div className="hidden lg:block">{render(WIDE)}</div>
      <div className="lg:hidden">{render(W)}</div>
    </>
  );
}

export function ChartCard({ title, note, children, className }: { title: string; note?: string; children: ReactNode; className?: string }) {
  return (
    <figure className={cn("min-w-0 rounded-2xl border border-bone/90 bg-surface p-5", className)}>
      <figcaption>
        <span className="block text-sm font-semibold text-navy">{title}</span>
        {note ? <span className="mt-0.5 block text-xs text-ink-muted">{note}</span> : null}
      </figcaption>
      <div className="mt-4">{children}</div>
    </figure>
  );
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-navy/75">
      {series.map((item) => (
        <li key={item.name} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className={cn("size-2.5 rounded-sm", item.swatch)} />
          {item.name}
        </li>
      ))}
    </ul>
  );
}

function niceMax(values: number[], unit: Unit): number {
  if (unit === "%" || unit === "score") return 1;
  const max = Math.max(...values, 0);
  if (max <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(max));
  return Math.ceil((max * 1.1) / step) * step;
}

/** Horizontal grouped bars: one block per category, one bar per series. */
export function GroupedBars({
  categories,
  series,
  values,
  unit,
  max,
  label,
  reference,
  wide,
}: {
  categories: string[];
  series: Series[];
  /** values[category][series]; null bars are skipped. */
  values: (number | null)[][];
  unit: Unit;
  max?: number;
  label: string;
  /** Optional dashed reference line, e.g. 0.5 for chance-level AUROC. */
  reference?: { value: number; label: string };
  /** Spans the full content width on large screens. */
  wide?: boolean;
}) {
  return (
    <div>
      <Legend series={series} />
      <Responsive
        wide={wide}
        render={(width) => (
          <GroupedBarsSvg width={width} categories={categories} series={series} values={values} unit={unit} max={max} label={label} reference={reference} />
        )}
      />
    </div>
  );
}

function GroupedBarsSvg({
  width,
  categories,
  series,
  values,
  unit,
  max,
  label,
  reference,
}: {
  width: number;
  categories: string[];
  series: Series[];
  values: (number | null)[][];
  unit: Unit;
  max?: number;
  label: string;
  reference?: { value: number; label: string };
}) {
  const LABEL = Math.max(44, Math.min(width * 0.36, 210, Math.max(...categories.map((category) => textWidth(category))) + 14));
  const fits = Math.floor((LABEL - 14) / 6.6);
  const VALUE = 52;
  const BAR = series.length > 2 ? 12 : 14;
  const GAP = 3;
  const BLOCK_GAP = series.length > 1 ? 16 : 10;
  const area = width - LABEL - VALUE;
  const top = max ?? niceMax(values.flat().filter((value): value is number => value !== null), unit);
  const x = (value: number) => LABEL + (Math.min(value, top) / top) * area;
  const blockHeight = series.length * BAR + (series.length - 1) * GAP;
  const height = categories.length * (blockHeight + BLOCK_GAP) + 18;

  return (
      <svg {...svgProps(width, height, label)}>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <g key={fraction}>
            <line x1={x(top * fraction)} x2={x(top * fraction)} y1={0} y2={height - 16} className="stroke-bone" strokeDasharray={fraction === 0 ? undefined : "2 4"} />
            <text x={x(top * fraction)} y={height - 3} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
              {formatMetric(top * fraction, unit)}
            </text>
          </g>
        ))}
        {reference ? (
          <g>
            <line x1={x(reference.value)} x2={x(reference.value)} y1={0} y2={height - 16} className="stroke-navy/50" strokeDasharray="5 4" />
            <text x={x(reference.value) + 4} y={10} className="fill-navy/60" fontSize={10}>
              {reference.label}
            </text>
          </g>
        ) : null}
        {categories.map((category, row) => {
          const y0 = row * (blockHeight + BLOCK_GAP) + 4;
          return (
            <g key={category}>
              <text x={0} y={y0 + blockHeight / 2 + 4} className="fill-navy" fontSize={12}>
                {category.length > fits ? `${category.slice(0, fits - 1)}…` : category}
                <title>{category}</title>
              </text>
              {series.map((item, column) => {
                const value = values[row]?.[column];
                const y = y0 + column * (BAR + GAP);
                if (value === null || value === undefined) {
                  return (
                    <text key={item.name} x={LABEL + 4} y={y + BAR - 3} className="fill-ink-muted" fontSize={10}>
                      not measured
                    </text>
                  );
                }
                return (
                  <g key={item.name}>
                    <rect x={LABEL} y={y} width={Math.max(1.5, x(value) - LABEL)} height={BAR} rx={3} className={item.fill}>
                      <title>{`${category} · ${item.name}: ${formatMetric(value, unit)}`}</title>
                    </rect>
                    <text x={x(value) + 5} y={y + BAR - 3} className="fill-navy/80 font-mono" fontSize={10.5}>
                      {formatMetric(value, unit)}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
  );
}

/** Before → after (or wrong → right) pairs on a 0..1 scale. */
export function Dumbbell({
  rows,
  from,
  to,
  unit,
  label,
}: {
  rows: { label: string; a: number | null; b: number | null }[];
  from: Series;
  to: Series;
  unit: Unit;
  label: string;
}) {
  const LABEL = Math.max(44, Math.min(160, Math.max(...rows.map((row) => textWidth(row.label))) + 16));
  const area = W - LABEL - 24;
  const ROW = 34;
  const height = rows.length * ROW + 22;
  const x = (value: number) => LABEL + value * area;
  return (
    <div>
      <Legend series={[from, to]} />
      <svg {...svgProps(W, height, label)}>
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
          <g key={tick}>
            <line x1={x(tick)} x2={x(tick)} y1={0} y2={height - 18} className="stroke-bone" strokeDasharray={tick === 0 ? undefined : "2 4"} />
            <text x={x(tick)} y={height - 4} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
              {formatMetric(tick, unit)}
            </text>
          </g>
        ))}
        {rows.map((row, index) => {
          const y = index * ROW + 16;
          return (
            <g key={row.label}>
              <text x={0} y={y + 4} className="fill-navy" fontSize={12}>
                {row.label}
              </text>
              {row.a !== null && row.b !== null ? (
                <line x1={x(row.a)} x2={x(row.b)} y1={y} y2={y} className="stroke-navy/30" strokeWidth={3} />
              ) : null}
              {row.a !== null ? (
                <circle cx={x(row.a)} cy={y} r={6} className={from.fill}>
                  <title>{`${row.label} · ${from.name}: ${formatMetric(row.a, unit)}`}</title>
                </circle>
              ) : null}
              {row.b !== null ? (
                <circle cx={x(row.b)} cy={y} r={6} className={to.fill}>
                  <title>{`${row.label} · ${to.name}: ${formatMetric(row.b, unit)}`}</title>
                </circle>
              ) : null}
              {row.a !== null && row.b !== null ? <PairLabel a={x(row.a)} b={x(row.b)} y={y} width={W} text={`${formatMetric(row.a, unit)} → ${formatMetric(row.b, unit)}`} /> : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** The "a → b" numbers beside a dumbbell; moved to the left of the pair when the right edge is too close. */
function PairLabel({ a, b, y, width, text }: { a: number; b: number; y: number; width: number; text: string }) {
  const right = Math.max(a, b) + 10;
  const fitsRight = right + textWidth(text, 10.5) <= width;
  return (
    <text x={fitsRight ? right : Math.min(a, b) - 10} y={y + 4} textAnchor={fitsRight ? "start" : "end"} className="fill-navy/75 font-mono" fontSize={10.5}>
      {text}
    </text>
  );
}

/** One 100% bar split into parts, with a legend of shares. */
export function StackedShare({ parts, label }: { parts: { name: string; value: number; fill: string; swatch: string }[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0) || 1;
  let offset = 0;
  return (
    <div>
      <svg viewBox={`0 0 ${W} 36`} preserveAspectRatio="none" className="block h-9 w-full rounded-md" role="img" aria-label={label}>
        {parts.map((part) => {
          const width = (part.value / total) * W;
          const x = offset;
          offset += width;
          if (width <= 0) return null;
          return (
            <rect key={part.name} x={x} y={0} width={width} height={36} className={part.fill}>
              <title>{`${part.name}: ${formatMetric(part.value / total, "%")}`}</title>
            </rect>
          );
        })}
      </svg>
      <div aria-hidden="true" className="-mt-9 flex h-9 font-mono text-xs font-semibold text-cream">
        {parts.map((part) =>
          part.value > 0 ? (
            <span key={part.name} style={{ width: `${(part.value / total) * 100}%` }} className="flex items-center justify-center overflow-hidden">
              {part.value / total >= 0.12 ? formatMetric(part.value / total, "%") : null}
            </span>
          ) : null,
        )}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-navy/75">
        {parts.map((part) => (
          <li key={part.name} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("size-2.5 rounded-sm", part.swatch)} />
            {part.name} · <span className="font-mono">{formatMetric(part.value / total, "%")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Points on two axes, e.g. accuracy against latency. */
export function Scatter({
  points,
  xLabel,
  yLabel,
  xUnit,
  yUnit,
  xMax,
  yMin = 0,
  yMax = 1,
  label,
  wide,
}: {
  points: { label: string; x: number; y: number; fill: string }[];
  xLabel: string;
  yLabel: string;
  xUnit: Unit;
  yUnit: Unit;
  xMax: number;
  yMin?: number;
  yMax?: number;
  label: string;
  wide?: boolean;
}) {
  return (
    <Responsive
      wide={wide}
      render={(width) => (
        <ScatterSvg width={width} points={points} xLabel={xLabel} yLabel={yLabel} xUnit={xUnit} yUnit={yUnit} xMax={xMax} yMin={yMin} yMax={yMax} label={label} />
      )}
    />
  );
}

type Box = { x0: number; x1: number; y0: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Puts each point's label beside it, trying right, left, below and above until it clears the others. */
function placeLabels<T extends { label: string; cx: number; cy: number }>(points: T[], width: number) {
  const placed: Box[] = points.map((point) => ({ x0: point.cx - 8, x1: point.cx + 8, y0: point.cy - 8, y1: point.cy + 8 }));
  return points.map((point) => {
    const w = textWidth(point.label, 11.5);
    const options = [
      { tx: point.cx + 12, ty: point.cy + 4, anchor: "start" as const, box: { x0: point.cx + 12, x1: point.cx + 12 + w, y0: point.cy - 8, y1: point.cy + 8 } },
      { tx: point.cx - 12, ty: point.cy + 4, anchor: "end" as const, box: { x0: point.cx - 12 - w, x1: point.cx - 12, y0: point.cy - 8, y1: point.cy + 8 } },
      { tx: point.cx, ty: point.cy + 24, anchor: "middle" as const, box: { x0: point.cx - w / 2, x1: point.cx + w / 2, y0: point.cy + 12, y1: point.cy + 28 } },
      { tx: point.cx, ty: point.cy - 14, anchor: "middle" as const, box: { x0: point.cx - w / 2, x1: point.cx + w / 2, y0: point.cy - 26, y1: point.cy - 10 } },
    ];
    const pick = options.find((option) => option.box.x0 >= 0 && option.box.x1 <= width && !placed.some((box) => overlaps(box, option.box))) ?? options[0];
    placed.push(pick.box);
    return { ...point, tx: pick.tx, ty: pick.ty, anchor: pick.anchor };
  });
}

function ScatterSvg({
  width: W,
  points,
  xLabel,
  yLabel,
  xUnit,
  yUnit,
  xMax,
  yMin,
  yMax,
  label,
}: {
  width: number;
  points: { label: string; x: number; y: number; fill: string }[];
  xLabel: string;
  yLabel: string;
  xUnit: Unit;
  yUnit: Unit;
  xMax: number;
  yMin: number;
  yMax: number;
  label: string;
}) {
  const H = W > 600 ? 300 : 260;
  const L = 52;
  const B = 36;
  const R = 24;
  const px = (value: number) => L + (value / xMax) * (W - L - R);
  const py = (value: number) => H - B - ((value - yMin) / (yMax - yMin)) * (H - B - 14);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => fraction * xMax);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => yMin + fraction * (yMax - yMin));
  return (
    <svg {...svgProps(W, H, label)}>
      {yTicks.map((tick) => (
        <g key={`y${tick}`}>
          <line x1={L} x2={W - R} y1={py(tick)} y2={py(tick)} className="stroke-bone" strokeDasharray="2 4" />
          <text x={L - 6} y={py(tick) + 4} textAnchor="end" className="fill-ink-muted" fontSize={10}>
            {formatMetric(tick, yUnit)}
          </text>
        </g>
      ))}
      {xTicks.map((tick) => (
        <text key={`x${tick}`} x={px(tick)} y={H - B + 16} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
          {formatMetric(tick, xUnit)}
        </text>
      ))}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" className="fill-ink-muted" fontSize={11}>
        {xLabel}
      </text>
      <text x={12} y={(H - B) / 2} textAnchor="middle" className="fill-ink-muted" fontSize={11} transform={`rotate(-90 12 ${(H - B) / 2})`}>
        {yLabel}
      </text>
      {placeLabels(points.map((point) => ({ ...point, cx: px(point.x), cy: py(point.y) })), W).map((point) => (
        <g key={point.label}>
          <circle cx={point.cx} cy={point.cy} r={7} className={point.fill}>
            <title>{`${point.label}: ${formatMetric(point.y, yUnit)} at ${formatMetric(point.x, xUnit)}`}</title>
          </circle>
          <text x={point.tx} y={point.ty} textAnchor={point.anchor} className="fill-navy" fontSize={11.5} fontWeight={600}>
            {point.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** Vertical bars over bins, e.g. how many answers fell in each confidence bin. */
export function Histogram({ bins, label, xLabel }: { bins: { label: string; value: number }[]; label: string; xLabel: string }) {
  const H = 200;
  const B = 34;
  const max = Math.max(...bins.map((bin) => bin.value), 1);
  const slot = (W - 20) / bins.length;
  return (
    <svg {...svgProps(W, H, label)}>
      {bins.map((bin, index) => {
        const height = (bin.value / max) * (H - B - 20);
        const x = 10 + index * slot;
        return (
          <g key={bin.label}>
            <rect x={x + 3} y={H - B - height} width={slot - 6} height={Math.max(height, 0.5)} rx={3} className="fill-navy/70">
              <title>{`${bin.label}: ${bin.value}`}</title>
            </rect>
            {bin.value > 0 ? (
              <text x={x + slot / 2} y={H - B - height - 4} textAnchor="middle" className="fill-navy/80 font-mono" fontSize={10.5}>
                {bin.value}
              </text>
            ) : null}
            {index % 2 === 0 ? (
              <text x={x} y={H - B + 14} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
                {bin.label.split("–")[0]}
              </text>
            ) : null}
          </g>
        );
      })}
      <text x={W - 10} y={H - B + 14} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
        1.0
      </text>
      <text x={W / 2} y={H - 3} textAnchor="middle" className="fill-ink-muted" fontSize={11}>
        {xLabel}
      </text>
    </svg>
  );
}

/** Learned thresholds against the defaults, one row per question class. */
export function ThresholdDots({
  rows,
  label,
}: {
  rows: { label: string; defaults: [number, number, number]; learned: [number | null, number | null, number | null] }[];
  label: string;
}) {
  const LABEL = Math.max(44, Math.min(130, Math.max(...rows.map((row) => textWidth(row.label))) + 16));
  const area = W - LABEL - 20;
  const ROW = 38;
  const height = rows.length * ROW + 24;
  const x = (value: number) => LABEL + value * area;
  const KINDS = [
    { name: "θ_high", fill: "fill-accept", stroke: "stroke-accept" },
    { name: "θ_mid", fill: "fill-retrieve", stroke: "stroke-retrieve" },
    { name: "θ_low", fill: "fill-verify", stroke: "stroke-verify" },
  ];
  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-navy/75">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full border-2 border-navy/60" /> default
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-full bg-navy/70" /> learned from feedback
        </li>
        {KINDS.map((kind) => (
          <li key={kind.name} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("size-2.5 rounded-sm", kind.name === "θ_high" ? "bg-accept" : kind.name === "θ_mid" ? "bg-retrieve" : "bg-verify")} />
            {kind.name}
          </li>
        ))}
      </ul>
      <svg {...svgProps(W, height, label)}>
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
          <g key={tick}>
            <line x1={x(tick)} x2={x(tick)} y1={0} y2={height - 18} className="stroke-bone" strokeDasharray={tick === 0 ? undefined : "2 4"} />
            <text x={x(tick)} y={height - 4} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
              {tick.toFixed(2)}
            </text>
          </g>
        ))}
        {rows.map((row, index) => {
          const y = index * ROW + 18;
          return (
            <g key={row.label}>
              <text x={0} y={y + 4} className="fill-navy" fontSize={12}>
                {row.label}
              </text>
              {KINDS.map((kind, k) => {
                const before = row.defaults[k];
                const after = row.learned[k];
                return (
                  <g key={kind.name}>
                    {after !== null ? <line x1={x(before)} x2={x(after)} y1={y} y2={y} className={kind.stroke} strokeWidth={2} strokeOpacity={0.5} /> : null}
                    <circle cx={x(before)} cy={y} r={5.5} className={cn("fill-surface", kind.stroke)} strokeWidth={2}>
                      <title>{`${row.label} ${kind.name} default ${before.toFixed(2)}`}</title>
                    </circle>
                    {after !== null ? (
                      <circle cx={x(after)} cy={y} r={5.5} className={kind.fill}>
                        <title>{`${row.label} ${kind.name} learned ${after.toFixed(2)}`}</title>
                      </circle>
                    ) : null}
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** A row of big numbers, for sections with a handful of single values. */
export function StatTiles({ items }: { items: { label: string; value: string; hint?: string }[] }) {
  return (
    <dl className="grid gap-px overflow-hidden rounded-2xl border border-bone bg-bone sm:grid-cols-3">
      {items.map((item) => (
        <div key={item.label} className="bg-surface px-5 py-4">
          <dt className="text-xs text-ink-muted">{item.label}</dt>
          <dd className="mt-1 font-display text-2xl font-semibold text-navy">{item.value}</dd>
          {item.hint ? <dd className="mt-0.5 text-[11px] text-ink-muted">{item.hint}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

/**
 * Calibration in one chart: answers per confidence bin as quiet bars (right axis), accuracy per bin
 * as a line with points (left axis), and the diagonal of perfect calibration.
 */
export function ComposedCalibration({
  bins,
  label,
  wide,
}: {
  bins: { range: [number, number]; meanConfidence?: number | null; accuracy: number | null; count: number | null }[];
  label: string;
  wide?: boolean;
}) {
  return <Responsive wide={wide} render={(width) => <ComposedCalibrationSvg width={width} bins={bins} label={label} />} />;
}

function ComposedCalibrationSvg({
  width: W,
  bins,
  label,
}: {
  width: number;
  bins: { range: [number, number]; meanConfidence?: number | null; accuracy: number | null; count: number | null }[];
  label: string;
}) {
  const H = W > 600 ? 320 : 280;
  const L = 48;
  const R = 48;
  const T = 14;
  const B = 40;
  const px = (value: number) => L + value * (W - L - R);
  const py = (value: number) => H - B - value * (H - B - T);
  const maxCount = Math.max(...bins.map((bin) => bin.count ?? 0), 1);
  const countTop = Math.ceil((maxCount * 1.15) / 20) * 20;
  const pc = (value: number) => H - B - (value / countTop) * (H - B - T);
  const points = bins.filter((bin) => bin.accuracy !== null && (bin.count ?? 0) > 0);
  const at = (bin: (typeof bins)[number]) => bin.meanConfidence ?? (bin.range[0] + bin.range[1]) / 2;
  const path = points.map((bin, index) => `${index ? "L" : "M"}${px(at(bin))},${py(bin.accuracy as number)}`).join(" ");
  return (
    <svg {...svgProps(W, H, label)}>
      {[0, 0.25, 0.5, 0.75, 1].map((tick) => (
        <g key={tick}>
          <line x1={L} x2={W - R} y1={py(tick)} y2={py(tick)} className="stroke-bone" strokeDasharray={tick === 0 ? undefined : "2 4"} />
          <text x={L - 6} y={py(tick) + 4} textAnchor="end" className="fill-ink-muted" fontSize={10}>
            {formatMetric(tick, "%")}
          </text>
          <text x={W - R + 6} y={pc(countTop * tick) + 4} className="fill-ink-muted" fontSize={10}>
            {Math.round(countTop * tick)}
          </text>
          <text x={px(tick)} y={H - B + 16} textAnchor="middle" className="fill-ink-muted" fontSize={10}>
            {tick.toFixed(2)}
          </text>
        </g>
      ))}
      {bins.map((bin) => {
        const count = bin.count ?? 0;
        if (count <= 0) return null;
        const x0 = px(bin.range[0]) + 3;
        const x1 = px(bin.range[1]) - 3;
        return (
          <rect key={bin.range[0]} x={x0} y={pc(count)} width={x1 - x0} height={pc(0) - pc(count)} rx={3} className="fill-navy/12">
            <title>{`C ${bin.range[0].toFixed(1)}–${bin.range[1].toFixed(1)}: ${count} answers, ${formatMetric(bin.accuracy, "%")} right`}</title>
          </rect>
        );
      })}
      <line x1={px(0)} y1={py(0)} x2={px(1)} y2={py(1)} className="stroke-navy/45" strokeDasharray="5 4" />
      <text x={px(0.97)} y={py(0.97) + 14} textAnchor="end" className="fill-navy/55" fontSize={10}>
        perfect calibration
      </text>
      <path d={path} fill="none" className="stroke-coral" strokeWidth={2.5} strokeLinejoin="round" />
      {points.map((bin) => {
        const cx = px(at(bin));
        const cy = py(bin.accuracy as number);
        return (
          <g key={bin.range[0]}>
            <circle cx={cx} cy={cy} r={4.5} className="fill-surface stroke-coral" strokeWidth={2.5}>
              <title>{`C ${bin.range[0].toFixed(1)}–${bin.range[1].toFixed(1)}: ${formatMetric(bin.accuracy, "%")} right of ${bin.count}`}</title>
            </circle>
            <text x={cx} y={cy - 10} textAnchor="middle" className="fill-navy/80 font-mono" fontSize={10}>
              {formatMetric(bin.accuracy, "%")}
            </text>
          </g>
        );
      })}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" className="fill-ink-muted" fontSize={11}>
        C (confidence of the first draft)
      </text>
      <text x={12} y={(H - B) / 2} textAnchor="middle" className="fill-ink-muted" fontSize={11} transform={`rotate(-90 12 ${(H - B) / 2})`}>
        accuracy
      </text>
      <text x={W - 10} y={(H - B) / 2} textAnchor="middle" className="fill-ink-muted" fontSize={11} transform={`rotate(90 ${W - 10} ${(H - B) / 2})`}>
        answers in the bin
      </text>
    </svg>
  );
}

/**
 * A grid of values coloured within each column: the deepest coral is the best row of that column.
 * Columns marked lowerIsBetter invert the ranking, so deep always means good.
 */
export function Heatmap({
  rows,
  columns,
  values,
  unit = "%",
  label,
}: {
  rows: string[];
  columns: { label: string; lowerIsBetter?: boolean }[];
  /** values[row][column] in 0..1; null cells show a dash. */
  values: (number | null)[][];
  unit?: Unit;
  label: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] border-separate border-spacing-1 text-left text-xs" aria-label={label}>
        <thead>
          <tr>
            <th scope="col" className="sr-only">
              System
            </th>
            {columns.map((column) => (
              <th key={column.label} scope="col" className="px-1 pb-1 text-center align-bottom font-medium leading-tight text-ink-muted">
                {column.label}
                {column.lowerIsBetter ? " ↓" : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={row}>
              <th scope="row" className="whitespace-nowrap pr-3 text-[13px] font-normal text-navy">
                {row}
              </th>
              {columns.map((column, c) => {
                const value = values[r]?.[c] ?? null;
                // Colour ranks the systems within the column: deepest is the best of them.
                const filled = values.map((row) => row[c]).filter((item): item is number => item !== null && item !== undefined);
                const low = Math.min(...filled);
                const high = Math.max(...filled);
                const rank = value === null ? 0 : high > low ? (value - low) / (high - low) : 0.5;
                const strength = column.lowerIsBetter ? 1 - rank : rank;
                const pct = Math.round((0.1 + 0.9 * strength) * 100);
                return (
                  <td
                    key={column.label}
                    title={`${row} · ${column.label}: ${formatMetric(value, unit)}`}
                    className={cn(
                      "h-11 rounded-md text-center font-mono text-[12px] tabular-nums",
                      value === null ? "bg-navy/[0.04] text-navy/30" : pct >= 55 ? "font-semibold text-navy-deep" : "text-navy",
                    )}
                    style={value === null ? undefined : { backgroundColor: `color-mix(in oklab, var(--color-coral) ${Math.round(pct * 0.85)}%, var(--color-surface))` }}
                  >
                    {formatMetric(value, unit)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div aria-hidden="true" className="mt-2 flex items-center justify-end gap-2 text-[11px] text-ink-muted">
        worst in column
        <span className="h-2 w-24 rounded-full" style={{ background: "linear-gradient(to right, var(--color-surface), color-mix(in oklab, var(--color-coral) 85%, var(--color-surface)))" }} />
        best
      </div>
    </div>
  );
}

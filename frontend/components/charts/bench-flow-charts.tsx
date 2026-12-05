"use client";

import { RadarArea } from "./bklit/radar-area";
import { RadarAxis } from "./bklit/radar-axis";
import { RadarChart } from "./bklit/radar-chart";
import { RadarGrid } from "./bklit/radar-grid";
import { RadarLabels } from "./bklit/radar-labels";
import { SankeyChart, SankeyLink, SankeyNode, SankeyTooltip } from "./bklit/sankey";
import type { SankeyNodeDatum } from "./bklit/sankey";

/*
 * Client wrappers around the Bklit Sankey and Radar charts. The benchmarks page computes the
 * data on the server and passes plain objects in; colours are brand CSS variables.
 */

export interface FlowNode {
  name: string;
  /** CSS colour, e.g. "var(--color-accept)". */
  color: string;
  /** "source" nodes count what flows out of them, the rest what flows in. */
  category?: "source";
}

export interface FlowLink {
  source: number;
  target: number;
  value: number;
}

const colorOf = (node: SankeyNodeDatum) => (typeof node.color === "string" ? node.color : "var(--chart-1)");

/** Where every question goes: the gate's first decision, then right or wrong. */
export function FlowSankey({ nodes, links, unit = "questions" }: { nodes: FlowNode[]; links: FlowLink[]; unit?: string }) {
  return (
    <div className="w-full">
      <SankeyChart
        data={{ nodes: nodes.map((node) => ({ ...node })), links: links.map((link) => ({ ...link })) }}
        aspectRatio="2 / 1"
        margin={{ top: 20, right: 150, bottom: 20, left: 110 }}
        nodeAlign="justify"
        nodePadding={22}
        nodeWidth={14}
      >
        <SankeyLink getNodeColor={colorOf} strokeOpacity={0.35} />
        <SankeyNode getNodeColor={colorOf} lineCap={4} valueUnit={unit} />
        <SankeyTooltip formatValue={(value) => `${value} ${unit}`} />
      </SankeyChart>
    </div>
  );
}

export interface RadarSeries {
  label: string;
  color: string;
  /** metric key -> 0..100 */
  values: Record<string, number>;
}

/** Several systems on one shape; every axis is scaled so outward is better. */
export function SystemsRadar({ metrics, series }: { metrics: { key: string; label: string }[]; series: RadarSeries[] }) {
  return (
    <div className="mx-auto aspect-square w-full max-w-[440px]">
      <RadarChart data={series} metrics={metrics} levels={4} margin={70}>
        <RadarGrid showLabels={false} />
        <RadarAxis />
        <RadarLabels fontSize={11} offset={18} />
        {series.map((item, index) => (
          <RadarArea key={item.label} index={index} showGlow={false} />
        ))}
      </RadarChart>
    </div>
  );
}

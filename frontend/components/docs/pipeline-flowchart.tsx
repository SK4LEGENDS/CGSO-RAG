import { useId } from "react";

/*
 * The request path through CGSO-RAG, as one SVG flowchart. Laid out on a 1000 × 1230 grid:
 *   left lane 30–210 · main column 320–680 · actions row 230–770 · right lane 790–970.
 * Loops run in the outer gutters (x = 12 and x = 988) so no two lines cross.
 * Every figure here mirrors configs/pluto-v1.yaml and cgso_rag/core/pipeline.py.
 */

type Tone = "default" | "start" | "decision" | "warn" | "accent" | "note";

const STYLE: Record<Tone, { box: string; title: string; text: string; dash?: string }> = {
  default: { box: "fill-surface stroke-bone", title: "fill-navy", text: "fill-ink-muted" },
  start: { box: "fill-navy stroke-navy", title: "fill-cream", text: "fill-cream" },
  decision: { box: "fill-coral-soft stroke-coral", title: "fill-navy", text: "fill-ink-muted", dash: "5 4" },
  warn: { box: "fill-coral-soft stroke-coral/60", title: "fill-navy", text: "fill-navy" },
  accent: { box: "fill-navy stroke-navy", title: "fill-cream", text: "fill-cream" },
  note: { box: "fill-cream-deep stroke-bone", title: "fill-navy", text: "fill-ink-muted", dash: "3 4" },
};

function Box({
  x,
  y,
  w,
  h,
  title,
  lines = [],
  tone = "default",
  center = false,
  small = false,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines?: string[];
  tone?: Tone;
  center?: boolean;
  small?: boolean;
}) {
  const style = STYLE[tone];
  const tx = center ? x + w / 2 : x + 14;
  const anchor = center ? "middle" : "start";
  const titleSize = small ? 13 : 15;
  const lineSize = small ? 11 : 11.5;
  const block = titleSize + lines.length * (lineSize + 5);
  const top = y + (h - block) / 2 + titleSize - 2;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={tone === "decision" || tone === "start" ? h / 2 : 14}
        className={style.box}
        strokeWidth={1.5}
        strokeDasharray={style.dash}
      />
      <text x={tx} y={top} textAnchor={anchor} className={style.title} fontSize={titleSize} fontWeight={600}>
        {title}
      </text>
      {lines.map((line, index) => (
        <text
          key={line}
          x={tx}
          y={top + (index + 1) * (lineSize + 5)}
          textAnchor={anchor}
          className={style.text}
          fontSize={lineSize}
        >
          {line}
        </text>
      ))}
    </g>
  );
}

function Edge({ d, marker, dashed = false }: { d: string; marker: string; dashed?: boolean }) {
  return (
    <path
      d={d}
      fill="none"
      className="stroke-navy/45"
      strokeWidth={1.6}
      strokeDasharray={dashed ? "6 5" : undefined}
      markerEnd={`url(#${marker})`}
    />
  );
}

function Label({ x, y, children, anchor = "start" }: { x: number; y: number; children: string; anchor?: "start" | "middle" | "end" }) {
  return (
    <text x={x} y={y} textAnchor={anchor} className="fill-coral-deep" fontSize={11} fontWeight={600}>
      {children}
    </text>
  );
}

export function PipelineFlowchart() {
  const marker = `arrow-${useId().replace(/:/g, "")}`;
  return (
    <figure className="overflow-x-auto rounded-3xl border border-bone/90 bg-cream/40 p-3 sm:p-6">
      <svg
        viewBox="0 0 1000 1230"
        className="mx-auto block w-full min-w-[760px] max-w-[1000px] font-sans"
        role="img"
        aria-labelledby={`${marker}-title ${marker}-desc`}
      >
        <title id={`${marker}-title`}>How CGSO-RAG answers a question</title>
        <desc id={`${marker}-desc`}>
          The question is classified, evidence is retrieved, and either NCM summarises it (for overview questions, if
          RSI-Jev verifies the summary) or Pluto V1.0 drafts an answer. A refusal ends early. Otherwise the draft is
          scored, and the decision gate accepts it, re-retrieves, verifies its claims, or regenerates from a rewritten
          query, within a fixed budget. The answer and its trace are returned, and feedback tunes the thresholds.
        </desc>
        <defs>
          <marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" className="fill-navy/60" />
          </marker>
        </defs>

        {/* ---- main column */}
        <Box x={380} y={20} w={240} h={44} title="Question + chosen documents" tone="start" center small />
        <Edge d="M500 64 V96" marker={marker} />
        <Box
          x={320}
          y={100}
          w={360}
          h={80}
          title="1 · Classify the question"
          lines={["Rules (QCC): simple · factoid · multi-hop · open-ended", "Rare entities force retrieval"]}
        />
        <Edge d="M500 180 V211" marker={marker} />
        <Box
          x={320}
          y={215}
          w={360}
          h={80}
          title="2 · Retrieve evidence"
          lines={["BM25 + dense vectors, fused by RRF (α = 0.2)", "Top 5 passages, only from the chat's documents"]}
        />
        <Edge d="M500 295 V326" marker={marker} />
        <Box x={360} y={330} w={280} h={42} title="Asks for a summary or overview?" tone="decision" center small />
        <Edge d="M500 372 V406" marker={marker} />
        <Label x={508} y={394}>no</Label>
        <Box
          x={320}
          y={410}
          w={360}
          h={80}
          title="3 · Draft with Pluto V1.0"
          lines={["Qwen3.5-2B + LoRA · GGUF · llama.cpp on the iGPU", "Streams tokens · records token log-probabilities"]}
        />
        <Edge d="M500 490 V521" marker={marker} />
        <Box x={380} y={525} w={240} h={38} title="Reader refused?" tone="decision" center small />
        <Edge d="M500 563 V596" marker={marker} />
        <Label x={508} y={584}>no</Label>
        <Box
          x={320}
          y={600}
          w={360}
          h={90}
          title="4 · Score the draft"
          lines={["C = 0.40·TC + 0.35·SCS + 0.25·RSG", "One draft: grounding (GRD) takes SCS's place", "SCS skipped when TC ≥ 0.86 and RSG ≥ 0.84"]}
        />
        <Edge d="M500 690 V721" marker={marker} />
        <Box
          x={320}
          y={725}
          w={360}
          h={90}
          title="5 · Decision gate"
          lines={["θ_high · θ_mid · θ_low set which actions are allowed", "RSI-Jev picks one; the rules decide if it can't", "Thresholds are per question class"]}
          tone="accent"
        />

        {/* ---- the four actions */}
        <Edge d="M440 815 L300 856" marker={marker} />
        <Edge d="M480 815 L432 856" marker={marker} />
        <Edge d="M520 815 L568 856" marker={marker} />
        <Edge d="M560 815 L700 856" marker={marker} />
        <Box x={230} y={860} w={125} h={110} title="Re-retrieve" lines={["θ_mid ≤ C < θ_high", "fetch more", "passages"]} center small />
        <Box x={368} y={860} w={125} h={110} title="Accept" lines={["C ≥ θ_high", "return the", "draft as is"]} center small />
        <Box x={507} y={860} w={125} h={110} title="Verify" lines={["θ_low ≤ C < θ_mid", "check each claim", "keep supported ones"]} center small />
        <Box x={645} y={860} w={125} h={110} title="Regenerate" lines={["C < θ_low", "rewrite the query,", "start again"]} center small />

        {/* loops back to retrieval, in the outer gutters */}
        <Edge d="M292 970 V995 H12 V255 H316" marker={marker} dashed />
        <Label x={40} y={1014}>more passages · at most 2 retrievals</Label>
        <Edge d="M707 970 V995 H988 V255 H684" marker={marker} dashed />
        <Label x={960} y={1014} anchor="end">rewritten query · at most 1 regeneration</Label>

        <Edge d="M430 970 V1036" marker={marker} />
        <Edge d="M570 970 V1036" marker={marker} />
        <Box
          x={40}
          y={1040}
          w={920}
          h={60}
          title="Answer + citations + the full trace"
          lines={["Streamed to the workspace over SSE · logged to LanceDB with every signal and decision"]}
          tone="start"
          center
        />
        <Edge d="M500 1100 V1131" marker={marker} />
        <Box
          x={290}
          y={1135}
          w={420}
          h={76}
          title="6 · Learn from feedback"
          lines={["Thumbs up / down moves this class's thresholds (TSO, rate 0.02)", "Verification adds a weaker automatic label (weight 0.5)"]}
          center
        />

        {/* ---- right lane: NCM summaries */}
        <Edge d="M640 351 H786" marker={marker} />
        <Label x={652} y={343}>yes</Label>
        <Box x={790} y={318} w={180} h={80} title="NCM summary" lines={["XSum checkpoint,", "coarse-to-fine draft"]} small />
        <Edge d="M880 398 V426" marker={marker} />
        <Box x={790} y={430} w={180} h={80} title="RSI-Jev check" lines={["score ≥ 0.80 and", "≥ 80% of words grounded"]} small />
        <Edge d="M790 470 H684" marker={marker} dashed />
        <Label x={737} y={462} anchor="middle">rejected</Label>
        <Edge d="M880 510 V770 H684" marker={marker} />
        <Label x={888} y={640}>verified → accept</Label>

        {/* ---- left lane: abstention and the budget */}
        <Edge d="M380 544 H214" marker={marker} />
        <Label x={300} y={536} anchor="middle">yes</Label>
        <Box x={30} y={504} w={180} h={80} title="Abstain" lines={["“Not in the documents”", "gate and checks skipped"]} tone="warn" small />
        <Box
          x={30}
          y={620}
          w={180}
          h={180}
          title="Budget per question"
          lines={["≤ 2 retrievals", "≤ 1 regeneration", "≤ 6 model calls", "30 s deadline", "hard timeout around", "the whole pipeline"]}
          tone="note"
          small
        />
      </svg>
      <figcaption className="mt-3 text-center text-xs text-ink-muted sm:hidden">Scroll sideways to see the whole chart.</figcaption>
    </figure>
  );
}

"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { AssistantMeta, GateStage, SourceRef, Thresholds, TraceStep } from "@/lib/chat/types";
import { DECISION_META } from "@/lib/chat/types";
import { ConfidenceGauge } from "@/components/confidence/gauge";
import { ConfidenceScale } from "@/components/confidence/confidence-scale";
import { GateBadge } from "@/components/confidence/gate-badge";
import { SignalRows } from "@/components/confidence/signal-rows";
import { ThresholdSliders } from "@/components/confidence/threshold-sliders";
import { PipelineTrace } from "@/components/confidence/pipeline-trace";
import { SourceList } from "@/components/confidence/sources";
import { Tabs, panelId, tabId } from "@/components/ui/tabs";
import { Term } from "@/components/ui/tooltip";

type PanelTab = "confidence" | "trace" | "sources";
const BASE = "evidence";

function formatLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function ConfidencePanel({
  meta,
  thresholds,
  onThresholdsChange,
  onResetThresholds,
  trace,
  running,
  activeStage,
  onClose,
  onSelectSource,
}: {
  meta?: AssistantMeta;
  thresholds: Thresholds;
  onThresholdsChange: (key: keyof Thresholds, value: number) => void;
  onResetThresholds: () => void;
  trace: TraceStep[];
  running: boolean;
  activeStage: GateStage | null;
  onClose?: () => void;
  onSelectSource: (source: SourceRef) => void;
}) {
  const [tab, setTab] = useState<PanelTab>("confidence");

  // While an answer is being produced the live trace is the interesting view; once it is
  // scored, the verdict is.
  useEffect(() => {
    setTab(running ? "trace" : "confidence");
  }, [running]);

  const signals = meta?.signals;
  const steps = running || !meta ? trace : meta.trace;

  const tabs = [
    { id: "confidence" as const, label: "Confidence" },
    { id: "trace" as const, label: "Trace" },
    { id: "sources" as const, label: "Sources", count: meta?.sources.length ?? 0 },
  ];

  return (
    <aside aria-label="Evidence and confidence" className="flex h-full min-h-0 w-full flex-col border-bone/80 bg-surface xl:border-l">
      <header className="flex shrink-0 items-center justify-between gap-2 px-4 pb-2 pt-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">Evidence &amp; confidence</h2>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="flex size-8 items-center justify-center rounded-full text-navy/60 transition-colors hover:bg-navy/[0.06] hover:text-navy"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </header>

      <div className="shrink-0 border-b border-bone/80 px-4 pb-3">
        <Tabs base={BASE} items={tabs} value={tab} onChange={setTab} label="Evidence views" />
      </div>

      {/* Panels stay mounted (hidden) so their state and scroll position survive tab switches. */}
      <div
        role="tabpanel"
        id={panelId(BASE, "confidence")}
        aria-labelledby={tabId(BASE, "confidence")}
        hidden={tab !== "confidence"}
        className="scroll-region min-h-0 flex-1 space-y-5 px-4 py-4"
      >
        {meta ? (
          <>
            <div
              className="rounded-2xl border border-bone/80 bg-cream/40 p-4"
              data-gate-panel
              data-decision={meta.decision}
              data-confidence={meta.confidence}
            >
              <div className="flex items-center gap-4">
                <ConfidenceGauge value={meta.confidence} decision={meta.decision} size={112} />
                <div className="min-w-0">
                  <GateBadge decision={meta.decision} />
                  <p className="mt-2 text-xs leading-relaxed text-navy/70">{DECISION_META[meta.decision].description}</p>
                </div>
              </div>

              <ConfidenceScale confidence={meta.confidence} thresholds={meta.thresholds} decision={meta.decision} />

              <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-bone/70 pt-3">
                <div>
                  <dt className="text-[11px] uppercase tracking-wide text-ink-muted">
                    <Term term="Class" />
                  </dt>
                  <dd className="mt-0.5 text-xs text-navy">{meta.queryClass}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[11px] uppercase tracking-wide text-ink-muted">
                    <Term term="Tier" />
                  </dt>
                  <dd className="mt-0.5 truncate font-mono text-[11px] text-navy">{meta.tier}</dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wide text-ink-muted">Latency</dt>
                  <dd className="mt-0.5 font-mono text-[11px] text-navy">{formatLatency(meta.latencyMs)}</dd>
                </div>
              </dl>
            </div>

            {signals ? (
              <section aria-labelledby="signals-heading">
                <h3 id="signals-heading" className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                  Signals
                </h3>
                <div className="mt-3">
                  <SignalRows signals={signals} scsMeasured={meta.scsMeasured !== false} />
                </div>
                <p className="mt-3 font-mono text-[11px] text-ink-muted">
                  {meta.scsMeasured === false
                    ? "C = 0.40·TC + 0.35·GRD + 0.25·RSG"
                    : "C = 0.40·TC + 0.35·SCS + 0.25·RSG"}
                </p>
              </section>
            ) : null}
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-navy/15 p-5 text-center">
            <p className="text-sm font-medium text-navy/80">{running ? "Scoring this answer…" : "No answer scored yet"}</p>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
              {running
                ? "The gate decision appears once the confidence estimate completes."
                : "Send a message to see the confidence score, the signals and the gate decision."}
            </p>
          </div>
        )}

        <section className="border-t border-bone/70 pt-4">
          <ThresholdSliders thresholds={thresholds} onChange={onThresholdsChange} onReset={onResetThresholds} />
        </section>
      </div>

      <div
        role="tabpanel"
        id={panelId(BASE, "trace")}
        aria-labelledby={tabId(BASE, "trace")}
        hidden={tab !== "trace"}
        className="scroll-region min-h-0 flex-1 space-y-5 px-4 py-4"
      >
        {steps.length > 0 || running ? (
          <PipelineTrace trace={steps} activeStage={running ? activeStage : null} running={running} />
        ) : (
          <p className="py-6 text-center text-xs text-ink-muted">The trace appears once you ask something.</p>
        )}
        {!running && meta?.notes && meta.notes.length > 0 ? (
          <section className="border-t border-bone/70 pt-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">Pipeline notes</h3>
            <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-navy/80">
              {meta.notes.map((note) => (
                <li key={note} className="flex gap-2">
                  <span aria-hidden="true" className="mt-1.5 size-1 shrink-0 rounded-full bg-coral" />
                  {note}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <div
        role="tabpanel"
        id={panelId(BASE, "sources")}
        aria-labelledby={tabId(BASE, "sources")}
        hidden={tab !== "sources"}
        className="scroll-region min-h-0 flex-1 px-4 py-4"
      >
        {meta && meta.sources.length > 0 ? (
          <SourceList sources={meta.sources} onSelect={onSelectSource} />
        ) : (
          <p className="py-6 text-center text-xs text-ink-muted">
            {meta ? "This answer did not use any passages." : "Sources appear with the first answer."}
          </p>
        )}
      </div>
    </aside>
  );
}

"use client";

import { X } from "lucide-react";
import type { AssistantMeta, GateStage, SourceRef, Thresholds, TraceStep } from "@/lib/chat/types";
import { DECISION_META } from "@/lib/chat/types";
import { ConfidenceGauge } from "@/components/confidence/gauge";
import { GateBadge } from "@/components/confidence/gate-badge";
import { SignalRows } from "@/components/confidence/signal-rows";
import { ThresholdSliders } from "@/components/confidence/threshold-sliders";
import { PipelineTrace } from "@/components/confidence/pipeline-trace";
import { SourceList } from "@/components/confidence/sources";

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
  const signals = meta?.signals;

  return (
    <aside className="flex h-full w-full flex-col border-bone/80 bg-surface xl:border-l">
      <header className="flex items-center justify-between gap-2 border-b border-bone/80 px-4 py-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          Evidence &amp; confidence
        </h2>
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

      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {meta ? (
          <>
            <div
              className="rounded-2xl border border-bone/80 bg-cream/40 p-4"
              data-gate-panel
              data-decision={meta.decision}
              data-confidence={meta.confidence}
            >
              <div className="flex items-center gap-4">
                <ConfidenceGauge value={meta.confidence} decision={meta.decision} />
                <div className="min-w-0">
                  <GateBadge decision={meta.decision} />
                  <p className="mt-2 text-[11px] leading-relaxed text-navy/65">
                    {DECISION_META[meta.decision].description}
                  </p>
                  <p className="mt-2 font-mono text-[10px] text-ink-muted">
                    fired at θ {meta.firedThreshold.toFixed(2)} · C = {meta.confidence.toFixed(2)}
                  </p>
                </div>
              </div>

              <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-bone/70 pt-3">
                <div>
                  <dt className="text-[9px] uppercase tracking-wide text-ink-muted">Class</dt>
                  <dd className="mt-0.5 text-[11px] text-navy">{meta.queryClass}</dd>
                </div>
                <div>
                  <dt className="text-[9px] uppercase tracking-wide text-ink-muted">Tier</dt>
                  <dd className="mt-0.5 truncate font-mono text-[10px] text-navy">{meta.tier}</dd>
                </div>
                <div>
                  <dt className="text-[9px] uppercase tracking-wide text-ink-muted">Latency</dt>
                  <dd className="mt-0.5 font-mono text-[10px] text-navy">
                    {meta.latencyMs >= 1000
                      ? `${(meta.latencyMs / 1000).toFixed(1)}s`
                      : `${meta.latencyMs}ms`}
                  </dd>
                </div>
              </dl>
            </div>

            {signals ? (
              <div className="border-t border-bone/70 pt-4">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
                  Signals
                </h3>
                <div className="mt-3">
                  <SignalRows signals={signals} scsMeasured={meta?.scsMeasured !== false} />
                </div>
                <p className="mt-3 font-mono text-[10px] text-ink-muted">
                  {meta?.scsMeasured === false
                    ? "C = 0.40·TC + 0.35·GRD + 0.25·RSG"
                    : "C = 0.40·TC + 0.35·SCS + 0.25·RSG"}
                </p>
              </div>
            ) : null}

            <div className="border-t border-bone/70 pt-4">
              <PipelineTrace trace={meta.trace} running={false} activeStage={null} />
            </div>

            <div className="border-t border-bone/70 pt-4">
              <SourceList sources={meta.sources} onSelect={onSelectSource} />
            </div>
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-navy/15 p-5 text-center">
            <p className="text-xs font-medium text-navy/70">
              {running ? "Scoring this answer…" : "No answer scored yet"}
            </p>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
              {running
                ? "The gate decision appears once the confidence estimate completes."
                : "Send a message to see the confidence score, the three signals and the gate decision."}
            </p>
          </div>
        )}

        {running && !meta ? (
          <div className="border-t border-bone/70 pt-4">
            <PipelineTrace trace={trace} activeStage={activeStage} running />
          </div>
        ) : null}

        <div className="border-t border-bone/70 pt-4">
          <ThresholdSliders
            thresholds={thresholds}
            onChange={onThresholdsChange}
            onReset={onResetThresholds}
          />
        </div>
      </div>
    </aside>
  );
}

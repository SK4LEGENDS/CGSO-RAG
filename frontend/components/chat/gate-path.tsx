import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import type { AssistantMeta, GateDecision } from "@/lib/chat/types";

const STEP_LABELS: Record<GateDecision, string> = {
  accept: "Accepted",
  "re-retrieve": "Re-retrieved",
  verify: "Verified",
  regenerate: "Regenerated",
};

const STEP_TONES: Record<GateDecision, string> = {
  accept: "text-accept",
  "re-retrieve": "text-retrieve",
  verify: "text-verify",
  regenerate: "text-coral-deep",
};

/**
 * The gate actions for one answer, in order. The backend's final `decision` is the last of
 * `actions`; older answers stored without `actions` fall back to the decision alone.
 */
export function gatePath(meta: AssistantMeta): GateDecision[] {
  const steps: GateDecision[] = [];
  for (const action of meta.actions ?? []) {
    if (steps[steps.length - 1] !== action) steps.push(action);
  }
  return steps.length > 0 ? steps : [meta.decision];
}

/**
 * What the pipeline did to reach this answer, e.g. "Drafted › Re-retrieved › Accepted",
 * so the recovery path is visible without opening the evidence panel.
 */
export function GatePath({ meta }: { meta: AssistantMeta }) {
  const steps = gatePath(meta);
  const last = steps.length - 1;

  return (
    <ol
      aria-label="What the pipeline did"
      className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] text-ink-muted"
    >
      <li>Drafted</li>
      {meta.abstained ? (
        <li className="flex items-center gap-1">
          <ChevronRight aria-hidden="true" className="size-3 text-navy/30" />
          <span className="font-medium text-navy/80">Declined to answer</span>
        </li>
      ) : (
        steps.map((step, index) => (
          <li key={`${step}-${index}`} className="flex items-center gap-1">
            <ChevronRight aria-hidden="true" className="size-3 text-navy/30" />
            <span className={cn(index === last && "font-semibold", STEP_TONES[step])}>
              {STEP_LABELS[step]}
            </span>
          </li>
        ))
      )}
    </ol>
  );
}

import { Ban, Check, RotateCcw, SearchCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import type { GateDecision } from "@/lib/chat/types";
import { DECISION_META } from "@/lib/chat/types";

const ICONS = {
  accept: Check,
  "re-retrieve": RotateCcw,
  verify: SearchCheck,
  regenerate: Ban,
} as const;

const STYLES: Record<GateDecision, string> = {
  accept: "bg-accept/12 text-accept",
  "re-retrieve": "bg-retrieve/10 text-retrieve",
  verify: "bg-verify/12 text-verify",
  regenerate: "bg-coral/15 text-coral-deep",
};

export function GateBadge({
  decision,
  className,
  showIcon = true,
}: {
  decision: GateDecision;
  className?: string;
  showIcon?: boolean;
}) {
  const Icon = ICONS[decision];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors duration-300",
        STYLES[decision],
        className,
      )}
    >
      {showIcon ? <Icon aria-hidden="true" className="size-3" /> : null}
      {DECISION_META[decision].label}
    </span>
  );
}

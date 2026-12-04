import type { Thresholds } from "@/lib/chat/types";

const clamp = (value: number) => Math.round(Math.min(0.98, Math.max(0.02, value)) * 100) / 100;

/**
 * Move one threshold and push the others so θ_low < θ_mid < θ_high always holds,
 * with at least 0.05 between neighbours (the backend rejects anything else).
 */
export function adjustThresholds(previous: Thresholds, key: keyof Thresholds, value: number): Thresholds {
  const next = { ...previous, [key]: value };
  if (key === "high") next.mid = clamp(Math.min(next.mid, value - 0.05));
  if (key === "mid") {
    next.low = clamp(Math.min(next.low, value - 0.05));
    next.high = clamp(Math.max(next.high, value + 0.05));
  }
  if (key === "low") next.mid = clamp(Math.max(next.mid, value + 0.05));
  next.low = clamp(Math.min(next.low, next.mid - 0.05));
  return next;
}

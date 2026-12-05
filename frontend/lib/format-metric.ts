import type { Unit } from "@/content/benchmarks";

/** Formats a benchmark value for display. Null means "not measured yet". */
export function formatMetric(value: number | null, unit: Unit): string {
  if (value === null) return "—";
  switch (unit) {
    case "%":
      // One decimal at most, without a trailing ".0" (0.69 → 69%, 0.955 → 95.5%).
      return `${Math.round(value * 1000) / 10}%`;
    case "s":
      return `${value < 10 ? value.toFixed(2) : value.toFixed(1)} s`;
    case "ms":
      return `${Math.round(value)} ms`;
    case "score":
      return value.toFixed(value >= 10 ? 1 : 2);
    case "tokens":
      return value.toLocaleString("en", { maximumFractionDigits: 1 });
    default:
      return value.toLocaleString("en", { maximumFractionDigits: 2 });
  }
}

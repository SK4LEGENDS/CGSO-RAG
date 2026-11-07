import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";

type Variant = "coral" | "navy" | "outline" | "muted" | "accept" | "verify";

const variants: Record<Variant, string> = {
  coral: "border-transparent bg-coral/15 text-coral-deep",
  navy: "border-transparent bg-navy text-cream",
  outline: "border-navy/15 bg-transparent text-navy",
  muted: "border-transparent bg-navy/[0.06] text-ink-muted",
  accept: "border-transparent bg-accept/12 text-accept",
  verify: "border-transparent bg-verify/12 text-verify",
};

export interface BadgeProps extends ComponentProps<"span"> {
  variant?: Variant;
}

export function Badge({ variant = "coral", className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tracking-wide",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}

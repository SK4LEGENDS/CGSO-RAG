import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "left",
  tone = "default",
  className,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  align?: "left" | "center";
  tone?: "default" | "inverse";
  className?: string;
}) {
  const inverse = tone === "inverse";

  return (
    <div
      className={cn(
        "max-w-2xl",
        align === "center" && "mx-auto text-center",
        className,
      )}
    >
      {eyebrow ? (
        <p
          className={cn(
            "text-[11px] font-semibold uppercase tracking-[0.16em]",
            inverse ? "text-coral" : "text-coral-deep",
          )}
        >
          {eyebrow}
        </p>
      ) : null}
      <h2
        className={cn(
          "mt-3 text-3xl font-semibold leading-[1.1] tracking-tight sm:text-4xl lg:text-[clamp(1.9rem,5.4svh,2.6rem)]",
          inverse ? "text-cream" : "text-navy",
        )}
      >
        {title}
      </h2>
      {description ? (
        <p
          className={cn(
            "mt-4 text-[15px] leading-relaxed sm:text-base lg:mt-[clamp(0.5rem,1.8svh,1rem)]",
            inverse ? "text-cream/65" : "text-navy/70",
          )}
        >
          {description}
        </p>
      ) : null}
    </div>
  );
}

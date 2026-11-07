import Link from "next/link";
import { cn } from "@/lib/cn";

export function Logo({
  href = "/",
  tone = "default",
  className,
  showWordmark = true,
}: {
  href?: string;
  tone?: "default" | "inverse";
  className?: string;
  showWordmark?: boolean;
}) {
  const inverse = tone === "inverse";

  return (
    <Link
      href={href}
      aria-label="CGSO-RAG home"
      className={cn("group inline-flex items-center gap-2.5 rounded-lg", className)}
    >
      <span
        className={cn(
          "relative flex size-9 shrink-0 items-center justify-center rounded-[11px] shadow-[0_8px_18px_-12px_rgba(20,33,61,0.9)] transition-transform duration-200 group-hover:-translate-y-px",
          inverse ? "bg-coral text-navy" : "bg-navy text-cream",
        )}
      >
        <span className="font-display text-[15px] font-semibold leading-none tracking-tight">CG</span>
        <span
          aria-hidden="true"
          className={cn(
            "absolute -right-0.5 -top-0.5 size-2 rounded-full ring-2",
            inverse ? "bg-cream ring-navy" : "bg-coral ring-cream",
          )}
        />
      </span>
      {showWordmark ? (
        <span
          className={cn(
            "flex items-baseline text-[15px] font-semibold tracking-tight",
            inverse ? "text-cream" : "text-navy",
          )}
        >
          CGSO
          <span className="text-coral">-</span>
          RAG
        </span>
      ) : null}
    </Link>
  );
}

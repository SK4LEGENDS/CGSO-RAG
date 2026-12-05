"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
  const pathname = usePathname();

  return (
    <Link
      href={href}
      aria-label="CGSO-RAG home"
      onClick={(event) => {
        // Already on the page the logo points to: Next.js would do nothing visible, so glide back
        // to the top and drop any #section from the address instead.
        if (pathname !== href || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        window.history.replaceState(null, "", href);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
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
          CGSO-RAG
        </span>
      ) : null}
    </Link>
  );
}

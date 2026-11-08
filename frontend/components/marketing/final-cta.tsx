import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Reveal } from "@/components/marketing/reveal";
import { buttonVariants } from "@/components/ui/button";

export function FinalCta() {
  return (
    <section className="pb-8 pt-4">
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <Reveal>
          <div className="relative overflow-hidden rounded-[1.75rem] bg-coral px-6 py-14 sm:px-12 sm:py-16 lg:px-16">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-[0.14] paper-grid"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-20 -top-24 size-72 rounded-full bg-cream/25 blur-3xl"
            />

            <div className="relative flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
              <div className="max-w-2xl">
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-navy/60">
                  Research preview
                </p>
                <h2 className="mt-3 text-3xl font-semibold leading-[1.06] tracking-tight text-navy sm:text-4xl lg:text-[3rem]">
                  Stop retrieving for everything.
                </h2>
                <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-navy/70">
                  Open the workspace, ask a question, and watch the confidence score decide what
                  happens next — accept, retrieve, verify, or start again.
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <Link
                  href="/signup"
                  className={buttonVariants({
                    variant: "secondary",
                    size: "lg",
                    className: "group gap-2",
                  })}
                >
                  Create an account
                  <ArrowRight
                    aria-hidden="true"
                    className="size-4 transition-transform group-hover:translate-x-0.5"
                  />
                </Link>
                <Link
                  href="/login"
                  className={buttonVariants({
                    variant: "outline",
                    size: "lg",
                    className: "border-navy/25 text-navy hover:border-navy/50 hover:bg-navy/10",
                  })}
                >
                  Log in
                </Link>
              </div>
            </div>

            <p className="relative mt-8 text-[11px] text-navy/70">
              Demo mode · accounts and conversations stay in your browser
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

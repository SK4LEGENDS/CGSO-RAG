import Link from "next/link";
import { ArrowRight, ChevronRight, Gauge, Route, SlidersHorizontal, Sparkles, TriangleAlert } from "lucide-react";
import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";

const STEPS = [
  {
    id: "M1",
    icon: Route,
    title: "Query classifier",
    body: "Sorts the query into simple, factoid, multi-hop or open-ended, and flags rare entities that must be retrieved regardless of confidence.",
  },
  {
    id: "M2",
    icon: Sparkles,
    title: "Coarse answer",
    body: "A concept-level sketch is generated first, with an early confidence checkpoint against the retrieved context before any polishing.",
  },
  {
    id: "M3",
    icon: Gauge,
    title: "Confidence score",
    body: "Token confidence, self-consistency and retrieval gap combine into one external score C — the model is never asked how sure it is.",
  },
  {
    id: "M4",
    icon: TriangleAlert,
    title: "Decision gate",
    body: "C routes the answer to exactly one of four paths: accept, re-retrieve, verify claims, or regenerate from a rewritten query.",
  },
  {
    id: "M7",
    icon: SlidersHorizontal,
    title: "Threshold tuning",
    body: "Outcomes are recorded per query class and the thresholds move, so the system gets cheaper where it is right and stricter where it is wrong.",
  },
];

export function Pipeline() {
  return (
    <section
      id="how-it-works"
      aria-labelledby="pipeline-heading"
      className="border-y border-bone/70 bg-cream-deep/45 py-20 sm:py-24 lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-[clamp(1.25rem,4.5svh,4rem)]"
    >
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-8">
        <Reveal>
          <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <SectionHeading
              eyebrow="How it works"
              title={<span id="pipeline-heading">Five stages, one decision.</span>}
              description="The pipeline runs the cheap parts first. Retrieval and extra generation are outcomes of a confidence score, not the default."
            />
            <Link
              href="/how-it-works"
              className="group inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-navy/20 px-4 py-2 text-sm font-medium text-navy transition-colors hover:border-navy/40 hover:bg-navy/[0.04] lg:self-end"
            >
              Full flowchart &amp; tech stack
              <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
          </div>
        </Reveal>

        <ol className="mt-12 lg:mt-[clamp(1.25rem,4svh,3rem)] grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((step, index) => (
            <li key={step.id} className="relative">
              <Reveal delay={index * 60} className="h-full">
                <div className="flex h-full flex-col rounded-2xl border border-bone/90 bg-surface p-5">
                  <div className="flex items-center justify-between">
                    <span className="rounded-md bg-navy px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wide text-cream">
                      {step.id}
                    </span>
                    <step.icon aria-hidden="true" className="size-4 text-coral-deep" />
                  </div>
                  <h3 className="mt-4 text-[15px] font-semibold tracking-tight text-navy">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-navy/60">{step.body}</p>
                </div>
              </Reveal>
              {index < STEPS.length - 1 ? (
                <ChevronRight
                  aria-hidden="true"
                  className="absolute -right-[13px] top-1/2 hidden size-4 -translate-y-1/2 text-navy/20 lg:block"
                />
              ) : null}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";

const PROBLEMS = [
  {
    index: "01",
    title: "Retrieval is unconditional",
    body: "Every query triggers a document fetch — “what is 2+2” and a multi-hop research question are treated identically. The pipeline pays for context it does not need, and irrelevant chunks can make a correct answer worse.",
    foot: "Today: retrieve, always.",
  },
  {
    index: "02",
    title: "Small models are overconfident",
    body: "A 7B model writes a wrong answer in exactly the same tone as a right one. You cannot ask it whether it is sure — it will say yes. Nothing outside the model measures how uncertain it actually was.",
    foot: "Today: trust the output.",
  },
  {
    index: "03",
    title: "One recovery path for four failures",
    body: "A bad answer can lack detail, contain a wrong fact, point in the wrong direction, or already be correct. Every existing system responds the same way — retrieve more — which fixes one of those four.",
    foot: "Today: retrieve again.",
  },
];

export function Problem() {
  return (
    <section aria-labelledby="problem-heading" className="relative py-20 sm:py-24 lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-[clamp(1.25rem,4.5svh,4rem)]">
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-8">
        <Reveal>
          <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <SectionHeading
              eyebrow="The gap"
              title={
                <span id="problem-heading">
                  Three failures every RAG system ships with.
                </span>
              }
              description="None of them are model-quality problems. They are decision problems — and they are the reason retrieval cost and hallucination keep rising together."
            />
            <p className="hidden shrink-0 font-mono text-[11px] uppercase tracking-[0.16em] text-ink-muted/70 lg:block">
              Problem statement → 2.0
            </p>
          </div>
        </Reveal>

        <div className="mt-12 lg:mt-[clamp(1.25rem,4svh,3rem)] grid gap-4 md:grid-cols-3">
          {PROBLEMS.map((problem, index) => (
            <Reveal key={problem.index} delay={index * 70}>
              <article className="group flex h-full flex-col rounded-2xl border border-bone/80 bg-surface p-6 transition-colors hover:border-navy/20">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] tracking-[0.14em] text-ink-muted/70">
                    {problem.index}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-px w-8 bg-coral/60 transition-all duration-300 group-hover:w-12"
                  />
                </div>
                <h3 className="mt-5 text-lg font-semibold tracking-tight text-navy">
                  {problem.title}
                </h3>
                <p className="mt-2.5 flex-1 text-sm leading-relaxed text-navy/65">{problem.body}</p>
                <p className="mt-5 border-t border-bone/70 pt-3 font-mono text-[11px] uppercase tracking-wide text-ink-muted/70">
                  {problem.foot}
                </p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

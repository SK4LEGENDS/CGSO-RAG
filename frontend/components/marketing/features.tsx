import Link from "next/link";
import {
  Cpu,
  Gauge,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Zap,
} from "lucide-react";
import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";

const FEATURES = [
  {
    icon: Sparkles,
    title: "Retrieval when it earns its place",
    body: "Simple and factual queries can be accepted without a single document fetch. Retrieval becomes a decision, not a reflex.",
  },
  {
    icon: Zap,
    title: "Early exit, not more polishing",
    body: "A confident answer returns as soon as it clears the high threshold. The pipeline stops instead of spending tokens on a second pass.",
  },
  {
    icon: Gauge,
    title: "Confidence measured from outside",
    body: "Token confidence, self-consistency and retrieval gap are observed from the sampling and retrieval behaviour — never by asking the model.",
  },
  {
    icon: ShieldCheck,
    title: "Claim-level verification",
    body: "When confidence is middling, individual factual claims are extracted and cross-checked. Contradictions are fixed; the rest of the answer survives.",
  },
  {
    icon: SlidersHorizontal,
    title: "Thresholds that tune themselves",
    body: "Each query class carries its own θ_high, θ_mid and θ_low. Outcomes push them down where the system is reliable and up where it is not.",
  },
  {
    icon: Cpu,
    title: "Built for small local models",
    body: "Pluto V1.0, our 2B Reader fine-tuned from Qwen3.5-2B, runs locally on llama.cpp and answers in about a third of a second.",
  },
];

export function Features() {
  return (
    <section
      id="features"
      aria-labelledby="features-heading"
      className="py-20 sm:py-24 lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-[clamp(1.25rem,4.5svh,4rem)]"
    >
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-8">
        <Reveal>
          <SectionHeading
            align="center"
            eyebrow="What it does differently"
            title={<span id="features-heading">Less retrieving. Better answers. Lower cost.</span>}
            description={
              <>
                Six design decisions that separate a confidence-gated pipeline from a retrieve-everything one.{" "}
                <Link href="/features" className="font-medium text-coral-deep underline underline-offset-4 hover:text-navy">
                  See every feature
                </Link>
              </>
            }
          />
        </Reveal>

        <div className="mt-12 lg:mt-[clamp(1.25rem,4svh,3rem)] grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <Reveal key={feature.title} delay={(index % 3) * 70}>
              <article className="group h-full rounded-2xl border border-bone/80 bg-surface p-6 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-coral/40 lg:p-[clamp(1rem,2.6svh,1.5rem)]">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:gap-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-coral/12 text-coral-deep transition-colors group-hover:bg-coral group-hover:text-on-coral lg:size-9">
                    <feature.icon aria-hidden="true" className="size-[18px]" />
                  </span>
                  <h3 className="text-base font-semibold tracking-tight text-navy">{feature.title}</h3>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-navy/65 lg:mt-[clamp(0.5rem,1.4svh,0.75rem)]">{feature.body}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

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
      className="scroll-mt-24 py-20 sm:py-24"
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        <Reveal>
          <SectionHeading
            align="center"
            eyebrow="What it does differently"
            title={<span id="features-heading">Less retrieving. Better answers. Lower cost.</span>}
            description="Six design decisions that separate a confidence-gated pipeline from a retrieve-everything one."
          />
        </Reveal>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <Reveal key={feature.title} delay={(index % 3) * 70}>
              <article className="group h-full rounded-2xl border border-bone/80 bg-surface p-6 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-coral/40">
                <span className="inline-flex size-10 items-center justify-center rounded-xl bg-coral/12 text-coral-deep transition-colors group-hover:bg-coral group-hover:text-navy">
                  <feature.icon aria-hidden="true" className="size-[18px]" />
                </span>
                <h3 className="mt-4 text-base font-semibold tracking-tight text-navy">
                  {feature.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-navy/65">{feature.body}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

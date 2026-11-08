import { Benchmarks } from "@/components/marketing/benchmarks";
import { DecisionGate } from "@/components/marketing/decision-gate";
import { Faq } from "@/components/marketing/faq";
import { Features } from "@/components/marketing/features";
import { FinalCta } from "@/components/marketing/final-cta";
import { Hero } from "@/components/marketing/hero";
import { Pipeline } from "@/components/marketing/pipeline";
import { Problem } from "@/components/marketing/problem";
import { SignalStrip } from "@/components/marketing/signal-strip";

export default function HomePage() {
  return (
    <>
      <Hero />
      <SignalStrip />
      <Problem />
      <Pipeline />
      <DecisionGate />
      <Features />
      <Benchmarks />
      <Faq />
      <FinalCta />
    </>
  );
}

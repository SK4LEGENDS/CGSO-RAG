"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { Reveal } from "@/components/marketing/reveal";
import { SectionHeading } from "@/components/marketing/section-heading";

const FAQS = [
  {
    q: "Does the system always retrieve documents?",
    a: "No. That is the point. A query is classified first, and if the answer clears the high confidence threshold it is returned without any additional retrieval. Retrieval happens when the score says it will help.",
  },
  {
    q: "How is confidence measured without asking the model?",
    a: "Three external signals: how probable the model found the words it actually chose, whether three sampled answers agree with each other, and how clearly the top retrieved document beat the second. They are combined into a single score C between 0 and 1.",
  },
  {
    q: "What happens when an answer is wrong?",
    a: "The gate distinguishes four failure types. A thin answer gets more context, a contradictable claim gets verified and corrected, a wrong-direction answer gets a rewritten query and a fresh generation, and a confident correct answer is simply returned.",
  },
  {
    q: "Which models does it run on?",
    a: "Answers come from Pluto V1.0, the project's own Reader: a 2B model fine-tuned from Qwen3.5-2B to answer only from your documents, cite every sentence and refuse when the answer is not there. It runs locally through llama.cpp, about a third of a second per answer on a laptop GPU. RSI-Jev checks claims at the gate, and NCM drafts quick document summaries that are shown only when verified.",
  },
  {
    q: "Can I see and tune the thresholds?",
    a: "Yes. The chat workspace exposes θ_high, θ_mid and θ_low, shows the three signal values for every answer, and records the gate decision and pipeline trace. Changes persist, and the self-optimizer proposes adjustments per query class.",
  },
  {
    q: "Where does my data go?",
    a: "In this prototype everything — accounts, conversations and thresholds — stays in your browser via the demo adapter. A production deployment would store accounts and history in the project database and send query text only to the configured model provider.",
  },
];

export function Faq() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faq" aria-labelledby="faq-heading" className="py-20 sm:py-24 lg:flex lg:min-h-[calc(100svh-68px)] lg:flex-col lg:justify-center lg:py-[clamp(1.25rem,4.5svh,4rem)]">
      <div className="mx-auto grid w-full max-w-7xl gap-10 px-5 sm:px-8 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
        <Reveal>
          <SectionHeading
            eyebrow="FAQ"
            title={<span id="faq-heading">Questions the paper raises.</span>}
            description="Short answers to the things reviewers ask first."
          />
        </Reveal>

        <Reveal delay={80}>
          <div className="divide-y divide-bone/80 border-y border-bone/80">
            {FAQS.map((item, index) => {
              const isOpen = openIndex === index;
              const buttonId = `faq-button-${index}`;
              const panelId = `faq-panel-${index}`;

              return (
                <div key={item.q}>
                  <h3>
                    <button
                      id={buttonId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenIndex(isOpen ? null : index)}
                      className="flex w-full items-start justify-between gap-6 py-5 text-left transition-colors hover:text-coral-deep lg:py-[clamp(0.7rem,2.2svh,1.25rem)]"
                    >
                      <span className="text-[15px] font-medium text-navy">{item.q}</span>
                      <Plus
                        aria-hidden="true"
                        className={cn(
                          "mt-0.5 size-4 shrink-0 text-coral-deep transition-transform duration-300",
                          isOpen && "rotate-45",
                        )}
                      />
                    </button>
                  </h3>
                  <div
                    id={panelId}
                    role="region"
                    aria-labelledby={buttonId}
                    className={cn(
                      "grid transition-[grid-template-rows,opacity] duration-300 ease-out",
                      isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                    )}
                  >
                    <div className="overflow-hidden">
                      <p className="max-w-2xl pb-5 pr-8 text-sm leading-relaxed text-navy/65">
                        {item.a}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

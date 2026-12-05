"use client";

import Link from "next/link";
import { motion, useReducedMotion, type Variants } from "framer-motion";
import { ArrowRight, Gauge, GitBranch, ShieldCheck } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { buttonVariants } from "@/components/ui/button";

/*
 * Full-bleed dark hero, adapted from the "Hero 37" layout: a staggered, de-blurring headline on
 * the left, a quiet stats row and a tagline along the bottom, and a slow ember glow behind it.
 * The glow is drawn in CSS in the brand coral (no remote image), and the site header sits on top
 * of the hero in its dark variant (see SiteHeader and the data-hero attribute).
 */

const spring = (damping: number, stiffness: number, extra: object = {}) => ({
  type: "spring" as const,
  damping,
  stiffness,
  ...extra,
});

const glow: Variants = {
  hidden: { opacity: 0, scale: 1.06 },
  show: { opacity: 1, scale: 1, transition: { duration: 1.8, ease: [0.22, 1, 0.36, 1] } },
};

const eyebrow: Variants = {
  hidden: { opacity: 0, y: -10, filter: "blur(6px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: spring(22, 160, { delay: 0.2 }) },
};

const headline: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.16, delayChildren: 0.35 } },
};

const headlineLine: Variants = {
  hidden: { opacity: 0, y: 52, filter: "blur(18px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: spring(28, 78, { mass: 1.3 }) },
};

const rise = (delay: number, distance = 20): Variants => ({
  hidden: { opacity: 0, y: distance, filter: "blur(6px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: spring(26, 105, { delay }) },
});

const stats: Variants = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.12, delayChildren: 1.4 } },
};

const stat: Variants = {
  hidden: { opacity: 0, y: 22, filter: "blur(7px)" },
  show: { opacity: 1, y: 0, filter: "blur(0px)", transition: spring(24, 100) },
};

const tagline: Variants = {
  hidden: { opacity: 0, x: 18, filter: "blur(5px)" },
  show: { opacity: 1, x: 0, filter: "blur(0px)", transition: spring(24, 100, { delay: 1.6 }) },
};

const STATS = [
  { icon: Gauge, value: "3 signals", label: "scored on every answer" },
  { icon: GitBranch, value: "4 recovery paths", label: "picked by the gate" },
  { icon: ShieldCheck, value: "1 decision gate", label: "acts on every answer" },
];

/** The ember glow: layered gradients plus a blurred wave, all in the brand's coral and amber. */
function Glow() {
  return (
    <div aria-hidden="true" className="absolute inset-0">
      <div className="absolute inset-0 bg-[radial-gradient(120%_80%_at_80%_115%,rgba(255,107,91,0.55),transparent_60%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(55%_45%_at_95%_95%,rgba(255,170,95,0.45),transparent_70%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_10%_110%,rgba(232,85,69,0.35),transparent_70%)]" />
      <svg
        className="hero-wave absolute inset-x-[-10%] bottom-[-6%] h-[62%] w-[120%] blur-[38px]"
        viewBox="0 0 1200 500"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="hero-wave-fill" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#e85545" stopOpacity="0.15" />
            <stop offset="45%" stopColor="#ff6b5b" stopOpacity="0.85" />
            <stop offset="100%" stopColor="#ffb36b" stopOpacity="0.9" />
          </linearGradient>
        </defs>
        <path
          d="M0 360 C 220 250, 420 420, 640 300 S 1000 120, 1200 210 L 1200 500 L 0 500 Z"
          fill="url(#hero-wave-fill)"
        />
        <path
          d="M0 430 C 260 340, 480 470, 720 380 S 1040 260, 1200 300 L 1200 500 L 0 500 Z"
          fill="#ff6b5b"
          fillOpacity="0.45"
        />
      </svg>
      {/* Keeps the headline readable where the glow is brightest. */}
      <div className="absolute inset-0 bg-gradient-to-b from-[#0b1322]/40 via-transparent to-[#0b1322]/30" />
    </div>
  );
}

export function Hero() {
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  // Reduced motion: render the final state straight away, no blur or travel.
  const initial = reduceMotion ? false : "hidden";

  return (
    <section
      data-hero
      data-theme="dark"
      aria-labelledby="hero-heading"
      className="relative -mt-[68px] flex min-h-[100svh] flex-col overflow-hidden bg-[#0b1322] text-navy"
    >
      <motion.div variants={glow} initial={initial} animate="show" className="pointer-events-none absolute inset-0 will-change-transform">
        <Glow />
      </motion.div>

      <div className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col justify-between px-5 pb-[clamp(1rem,4svh,3.5rem)] pt-[calc(68px+clamp(0.75rem,5svh,5.5rem))] sm:px-8 sm:pt-[calc(68px+clamp(1rem,7svh,5.5rem))]">
        <div className="flex max-w-3xl flex-col items-start">
          <motion.p
            variants={eyebrow}
            initial={initial}
            animate="show"
            className="inline-flex items-center gap-2 rounded-full border border-navy/15 bg-navy/[0.06] px-3 py-1 font-mono text-[11px] uppercase tracking-[0.16em] text-navy/80 backdrop-blur"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-coral shadow-[0_0_10px_2px_rgba(255,107,91,0.7)]" />
            Confidence-gated RAG
          </motion.p>

          <motion.h1
            id="hero-heading"
            variants={headline}
            initial={initial}
            animate="show"
            className="mt-[clamp(0.75rem,2.6svh,1.5rem)] font-display text-[clamp(2.1rem,min(9vw,10.5svh),6.25rem)] font-medium leading-[1.02] tracking-[-0.03em] text-navy"
          >
            <motion.span variants={headlineLine} className="block will-change-transform">
              Retrieve only
            </motion.span>
            <motion.span variants={headlineLine} className="block will-change-transform">
              when it <span className="text-gradient-warm">matters.</span>
            </motion.span>
          </motion.h1>

          <motion.p
            variants={rise(0.95)}
            initial={initial}
            animate="show"
            className="mt-[clamp(0.75rem,2.6svh,1.5rem)] max-w-[34rem] text-[14px] leading-[1.6] text-navy/70 sm:text-base sm:leading-[1.65] 2xl:text-lg"
          >
            CGSO-RAG classifies each question, scores its own answer from three independent signals, and only then
            decides: accept it, fetch more evidence, verify the claims, or start over.
          </motion.p>

          <motion.div variants={rise(1.18, 16)} initial={initial} animate="show" className="mt-[clamp(1rem,4.5svh,2.25rem)] flex flex-wrap items-center gap-3">
            <Link
              href={user ? "/chat" : "/signup"}
              className={buttonVariants({
                size: "lg",
                className:
                  "group h-11 gap-2 px-5 text-sm shadow-[0_10px_30px_-10px_rgba(255,107,91,0.8)] active:scale-[0.97] sm:h-12 sm:px-6 sm:text-[15px]",
              })}
            >
              {user ? "Open the workspace" : "Get started"}
              <ArrowRight aria-hidden="true" className="size-4 transition-transform group-hover:translate-x-0.5" />
            </Link>
            <a
              href="#how-it-works"
              className={buttonVariants({
                variant: "outline",
                size: "lg",
                className:
                  "h-11 border-navy/25 bg-navy/[0.04] px-5 text-sm backdrop-blur hover:border-navy/45 hover:bg-navy/[0.08] sm:h-12 sm:px-6 sm:text-[15px]",
              })}
            >
              See how it works
            </a>
          </motion.div>
        </div>

        <div className="mt-[clamp(1.25rem,5svh,4rem)] flex flex-col-reverse gap-[clamp(0.75rem,2.5svh,2rem)] sm:flex-row sm:items-end sm:justify-between">
          <motion.dl variants={stats} initial={initial} animate="show" className="grid grid-cols-3 gap-4 sm:flex sm:flex-wrap sm:gap-x-12 sm:gap-y-6">
            {STATS.map((item) => {
              const Icon = item.icon;
              return (
                <motion.div key={item.value} variants={stat} className="flex flex-col gap-1 will-change-transform sm:gap-1.5">
                  <dt className="flex items-center gap-1.5 text-[13px] font-semibold leading-tight tracking-[-0.01em] text-navy sm:gap-2 sm:text-[1.05rem]">
                    <Icon aria-hidden="true" className="size-3.5 shrink-0 text-coral sm:size-4" />
                    {item.value}
                  </dt>
                  <dd className="text-[11px] leading-snug text-navy/55 sm:ml-6 sm:text-[13px]">{item.label}</dd>
                </motion.div>
              );
            })}
          </motion.dl>

          <motion.p
            variants={tagline}
            initial={initial}
            animate="show"
            className="max-w-xs text-sm leading-[1.6] text-navy/85 sm:text-right sm:text-[15px]"
          >
            Small models sound just as sure when they are wrong. CGSO-RAG checks before it answers.
          </motion.p>
        </div>
      </div>
    </section>
  );
}

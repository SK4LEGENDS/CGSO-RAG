"use client";

import { useId } from "react";
import Link from "next/link";
import { motion, useReducedMotion, type Variants } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { isRemoteEnabled } from "@/lib/chat/remote-engine";

/*
 * Site footer, adapted from the "Footer 21" layout: hatched side bands, a four-cell link row,
 * a centred pitch with links either side, and the wordmark set huge in a tiled coral pattern.
 * Colours come from the CGSO-RAG tokens; links with no destination yet are marked "soon".
 */

interface FooterLink {
  label: string;
  href?: string;
  external?: boolean;
}

const TOP_LINKS: FooterLink[] = [
  { label: "GitHub", href: "https://github.com", external: true },
  { label: "LinkedIn", href: "https://www.linkedin.com", external: true },
  { label: "Paper" },
  { label: "Changelog" },
];

const LEFT_LINKS: FooterLink[] = [
  { label: "How it works", href: "/how-it-works" },
  { label: "Features", href: "/features" },
  { label: "Benchmarks", href: "/benchmarks" },
];

const RIGHT_LINKS: FooterLink[] = [
  { label: "Privacy", href: "/legal/privacy" },
  { label: "Terms", href: "/legal/terms" },
  { label: "Contact", href: "mailto:hello@pluto.dev" },
];

const container: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { staggerChildren: 0.1, delayChildren: 0.05 } },
};

const rise: Variants = {
  hidden: { opacity: 0, y: 20, filter: "blur(4px)" },
  visible: { opacity: 1, y: 0, filter: "blur(0px)", transition: { type: "spring", duration: 0.6, bounce: 0 } },
};

const giant: Variants = {
  hidden: { opacity: 0, y: 30, filter: "blur(8px)" },
  visible: { opacity: 1, y: 0, filter: "blur(0px)", transition: { type: "spring", duration: 0.8, bounce: 0 } },
};

// Shades of the brand coral for the wordmark's 4×4 tile pattern.
const TILE = [
  ["#ff6b5b", "#e85545", "#ff8a7d", "#d9483a"],
  ["#e85545", "#ff9a8c", "#ff6b5b", "#ff8a7d"],
  ["#d9483a", "#ff6b5b", "#e85545", "#ff9a8c"],
  ["#ff8a7d", "#d9483a", "#ff6b5b", "#e85545"],
];

const HATCH =
  "hidden w-5 shrink-0 md:block bg-[repeating-linear-gradient(-45deg,transparent,transparent_6px,var(--color-bone)_6px,var(--color-bone)_7px)]";

const linkText = "text-[12px] uppercase tracking-[0.18em] md:text-[13px]";

function FooterAnchor({ link, className }: { link: FooterLink; className: string }) {
  if (!link.href) {
    return (
      <span className={`${className} cursor-default text-navy/35`}>
        {link.label}
        <span className="ml-2 rounded-full border border-navy/15 px-1.5 py-0.5 align-middle text-[10px] tracking-wider">
          soon
        </span>
      </span>
    );
  }
  if (link.external || link.href.startsWith("mailto:")) {
    return (
      <a
        href={link.href}
        {...(link.external ? { target: "_blank", rel: "noreferrer" } : {})}
        className={`${className} text-navy/60 transition-colors hover:text-navy`}
      >
        {link.label}
      </a>
    );
  }
  return (
    <Link href={link.href} className={`${className} text-navy/60 transition-colors hover:text-navy`}>
      {link.label}
    </Link>
  );
}

export function SiteFooter() {
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const patternId = `tile-${useId().replace(/:/g, "")}`;
  const remote = isRemoteEnabled();

  return (
    <motion.footer
      variants={container}
      initial={reduceMotion ? false : "hidden"}
      whileInView="visible"
      viewport={{ once: true, amount: 0.15 }}
      className="relative mt-24 w-full overflow-hidden bg-cream-deep/60 text-navy"
    >
      <div className="mx-auto flex w-full max-w-[1440px]">
        <div aria-hidden="true" className={HATCH} />

        <div className="flex flex-1 flex-col">
          <div className="w-full border-t border-bone" />

          {/* Four-cell link row */}
          <motion.nav
            aria-label="Elsewhere"
            variants={container}
            className="grid grid-cols-2 border-b border-bone md:grid-cols-4"
          >
            {TOP_LINKS.map((link, index) => (
              <motion.div
                key={link.label}
                variants={rise}
                className={[
                  "flex items-center justify-center border-bone py-8",
                  index % 2 === 0 ? "border-r" : "md:border-r",
                  index < 2 ? "border-b md:border-b-0" : "",
                  index === TOP_LINKS.length - 1 ? "md:border-r-0" : "",
                ].join(" ")}
              >
                {link.href ? (
                  <a
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    className={`group inline-flex items-center gap-2 ${linkText} text-navy/50 transition-colors hover:text-navy`}
                  >
                    {link.label}
                    <ArrowUpRight
                      aria-hidden="true"
                      className="size-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
                    />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                ) : (
                  <FooterAnchor link={link} className={linkText} />
                )}
              </motion.div>
            ))}
          </motion.nav>

          {/* Pitch with links either side */}
          <div className="grid grid-cols-1 items-center gap-10 border-b border-bone px-4 py-16 md:grid-cols-12 md:gap-4 md:px-8 md:py-24 lg:px-12">
            <motion.nav aria-label="Product" variants={rise} className="flex justify-center md:col-span-3 md:justify-start">
              <div className="flex flex-col gap-6 text-center md:text-left">
                {LEFT_LINKS.map((link) => (
                  <FooterAnchor key={link.label} link={link} className={linkText} />
                ))}
              </div>
            </motion.nav>

            <motion.div variants={rise} className="flex flex-col items-center gap-8 text-center md:col-span-6">
              <p className="max-w-md text-balance font-display text-[19px] leading-relaxed text-navy/85 md:text-[22px]">
                A confidence-gated retrieval system for small language models. It measures its own certainty before it
                retrieves, then picks the recovery path that fits the failure.
              </p>
              <Link
                href={user ? "/chat" : "/signup"}
                className="rounded-full bg-coral px-8 py-3.5 text-[15px] font-semibold tracking-wide text-on-coral shadow-[0_10px_24px_-14px_rgba(255,107,91,0.9)] transition-colors hover:bg-coral-deep active:scale-[0.98]"
              >
                {user ? "Open the workspace" : "Get started"}
              </Link>
            </motion.div>

            <motion.nav aria-label="Legal and contact" variants={rise} className="flex justify-center md:col-span-3 md:justify-end">
              <div className="flex flex-col gap-6 text-center md:text-right">
                {RIGHT_LINKS.map((link) => (
                  <FooterAnchor key={link.label} link={link} className={linkText} />
                ))}
              </div>
            </motion.nav>
          </div>

          {/* Wordmark and fine print */}
          <div className="flex flex-col items-center justify-center gap-8 px-4 pb-8 pt-10 md:px-8 lg:px-12">
            <motion.div variants={giant} className="flex w-full max-w-[1040px] justify-center">
              <svg className="h-auto w-full select-none" viewBox="0 0 900 130" preserveAspectRatio="xMidYMid meet" role="img" aria-label="CGSO-RAG">
                <defs>
                  <pattern id={patternId} x="0" y="0" width="16" height="16" patternUnits="userSpaceOnUse">
                    {TILE.flatMap((row, y) =>
                      row.map((fill, x) => <rect key={`${x}-${y}`} x={x * 4} y={y * 4} width="4" height="4" fill={fill} />),
                    )}
                  </pattern>
                </defs>
                <text
                  x="50%"
                  y="110"
                  textAnchor="middle"
                  fill={`url(#${patternId})`}
                  fontSize="138"
                  fontWeight="600"
                  letterSpacing="-4"
                  style={{ fontFamily: "var(--font-fraunces), Georgia, serif" }}
                >
                  CGSO-RAG
                </text>
              </svg>
            </motion.div>

            <motion.div
              variants={rise}
              className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-center text-[12px] text-ink-muted md:text-[13px]"
            >
              <span>© 2026 CGSO-RAG</span>
              <span aria-hidden="true">/</span>
              <span>VIT · Main Project</span>
              <span aria-hidden="true">/</span>
              <span className="font-mono text-[11px]">v2.0.0-alpha</span>
              <span aria-hidden="true">/</span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-accept" />
                {remote ? "Answers from the CGSO-RAG API" : "In-browser demo"}
              </span>
            </motion.div>
          </div>
        </div>

        <div aria-hidden="true" className={HATCH} />
      </div>
    </motion.footer>
  );
}

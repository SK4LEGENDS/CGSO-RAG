import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/layout/logo";

const TRACE = [
  { label: "classify", value: "factoid · no rare entities", tone: "text-cream/55" },
  { label: "score", value: "C = 0.87", tone: "text-cream" },
  { label: "gate", value: "ACCEPT", tone: "text-[#5FD0A0]" },
  { label: "saved", value: "1 retrieval · 412 tokens", tone: "text-cream/55" },
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="light" className="grid min-h-dvh bg-cream text-navy lg:grid-cols-[1.05fr_0.95fr]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-navy p-12 text-cream lg:flex">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 paper-grid opacity-20" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 top-1/4 size-[24rem] rounded-full bg-coral/12 blur-[110px]"
        />

        <div className="relative">
          <Logo tone="inverse" />
        </div>

        <div className="relative max-w-md">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-coral">
            Confidence-gated RAG
          </p>
          <h2 className="mt-4 font-display text-[2.4rem] font-semibold leading-[1.08] tracking-tight text-cream">
            The answer is scored before it is trusted.
          </h2>
          <p className="mt-4 text-sm leading-relaxed text-cream/60">
            Sign in or create an account to see the confidence score, the three signals behind it,
            and the gate decision on every answer.
          </p>

          <div className="mt-8 rounded-2xl border border-cream/12 bg-cream/[0.045] p-4">
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-cream/35">
              Last gate trace
            </p>
            <dl className="mt-3 space-y-2">
              {TRACE.map((row) => (
                <div key={row.label} className="flex items-baseline justify-between gap-4">
                  <dt className="font-mono text-[11px] text-cream/40">{row.label}</dt>
                  <dd className={`font-mono text-[11px] ${row.tone}`}>{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <p className="relative text-[11px] text-cream/35">
          VIT · Main Project · research prototype
        </p>
      </aside>

      <div className="flex min-h-dvh flex-col bg-cream">
        <div className="flex items-center justify-between px-5 py-5 sm:px-8 lg:hidden">
          <Logo />
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-navy/60 transition-colors hover:text-navy"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Back
          </Link>
        </div>

        <div className="hidden justify-end px-8 pt-6 lg:flex">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-navy/50 transition-colors hover:text-navy"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Back to site
          </Link>
        </div>

        <main className="flex flex-1 items-start justify-center px-5 pb-10 pt-6 sm:px-8 lg:items-center lg:py-10">
          <div className="w-full max-w-[25rem]">{children}</div>
        </main>

        <p className="pb-6 text-center text-[11px] text-navy/40">
          Demo mode · accounts and sessions stay in this browser
        </p>
      </div>
    </div>
  );
}

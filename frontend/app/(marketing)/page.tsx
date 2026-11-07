import Link from "next/link";
import { ArrowRight, Check, Gauge, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

const SIGNALS = [
  { label: "ETS", name: "Entropy trend", value: 0.91 },
  { label: "SCS", name: "Self-consistency", value: 0.84 },
  { label: "RSG", name: "Retrieval gap", value: 0.79 },
];

function ConfidencePreview() {
  const score = 0.87;
  const circumference = 2 * Math.PI * 54;

  return (
    <Card className="relative overflow-hidden p-6 shadow-panel sm:p-7">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-16 size-52 rounded-full bg-coral/10 blur-3xl"
      />
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          <Gauge aria-hidden="true" className="size-3.5" />
          Composite confidence
        </div>
        <Badge variant="accept">
          <Check aria-hidden="true" className="size-3" />
          Accept
        </Badge>
      </div>

      <div className="mt-5 flex items-center gap-6">
        <div className="relative size-[132px] shrink-0">
          <svg viewBox="0 0 128 128" className="size-full -rotate-90" aria-hidden="true">
            <circle cx="64" cy="64" r="54" fill="none" stroke="rgba(20,33,61,0.08)" strokeWidth="9" />
            <circle
              cx="64"
              cy="64"
              r="54"
              fill="none"
              stroke="#2E7D5B"
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={`${circumference * score} ${circumference}`}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-mono text-2xl font-medium tracking-tight text-navy">0.87</span>
            <span className="text-[10px] uppercase tracking-wider text-ink-muted">C score</span>
          </div>
        </div>

        <dl className="min-w-0 flex-1 space-y-3">
          {SIGNALS.map((signal) => (
            <div key={signal.label}>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="truncate text-xs text-navy/80">
                  <span className="font-mono text-[11px] text-coral-deep">{signal.label}</span>{" "}
                  {signal.name}
                </dt>
                <dd className="font-mono text-[11px] text-ink-muted">{signal.value.toFixed(2)}</dd>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-navy/[0.07]">
                <div
                  className="h-full rounded-full bg-navy/75"
                  style={{ width: `${signal.value * 100}%` }}
                />
              </div>
            </div>
          ))}
        </dl>
      </div>

      <div className="mt-6 flex items-center justify-between gap-3 rounded-xl bg-cream-deep/70 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-ink-muted">Gate decision</p>
          <p className="truncate text-sm font-medium text-navy">Accept — no re-retrieval</p>
        </div>
        <span className="shrink-0 rounded-full bg-accept px-2.5 py-1 font-mono text-[10px] font-medium text-cream">
          θ_high 0.80
        </span>
      </div>
    </Card>
  );
}

export default function HomePage() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 paper-grid opacity-70 [mask-image:radial-gradient(70%_60%_at_50%_20%,black,transparent)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-40 -top-32 size-[34rem] rounded-full bg-coral/10 blur-[120px]"
        />

        <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-5 pb-16 pt-16 sm:px-8 sm:pt-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:pb-24 lg:pt-24">
          <div>
            <Badge className="mb-6 bg-coral/12">
              <Sparkles aria-hidden="true" className="size-3" />
              Confidence-gated RAG
            </Badge>

            <h1 className="text-[2.6rem] font-semibold leading-[1.04] tracking-tight text-navy sm:text-6xl lg:text-[4.1rem]">
              Retrieve only <br className="hidden sm:block" />
              when it <span className="text-gradient-warm">actually matters.</span>
            </h1>

            <p className="mt-6 max-w-xl text-base leading-relaxed text-navy/70 sm:text-[17px]">
              Most RAG systems fetch documents for every question. This one classifies the query
              first, scores its own answer confidence from three independent signals, and only then
              decides whether to accept, retrieve more, verify claims, or start over.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link
                href="/signup"
                className={buttonVariants({ size: "lg", className: "group gap-2" })}
              >
                Get started
                <ArrowRight
                  aria-hidden="true"
                  className="size-4 transition-transform group-hover:translate-x-0.5"
                />
              </Link>
              <Link
                href="#how-it-works"
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                See how it works
              </Link>
            </div>

            <dl className="mt-10 flex flex-wrap gap-x-8 gap-y-3 border-t border-navy/10 pt-6">
              {[
                ["3", "confidence signals"],
                ["4", "recovery paths"],
                ["1", "decision gate"],
              ].map(([value, label]) => (
                <div key={label} className="flex items-baseline gap-2">
                  <dt className="font-mono text-lg font-medium text-navy">{value}</dt>
                  <dd className="text-xs text-ink-muted">{label}</dd>
                </div>
              ))}
            </dl>
          </div>

          <ConfidencePreview />
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8" aria-labelledby="foundations">
        <div className="rounded-3xl border border-bone/80 bg-surface/60 p-6 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="foundations" className="text-lg font-semibold tracking-tight text-navy">
                Design foundations
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Navy, cream and coral — the tokens every page and component inherits.
              </p>
            </div>
            <p className="text-[11px] uppercase tracking-[0.14em] text-ink-muted">
              Phase 1 preview
            </p>
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-bone/70 p-4">
              <p className="text-[11px] uppercase tracking-[0.12em] text-ink-muted">Palette</p>
              <div className="mt-3 flex gap-2">
                {[
                  { name: "Navy", hex: "#14213D", className: "bg-navy" },
                  { name: "Cream", hex: "#F4EDE0", className: "bg-cream border border-bone" },
                  { name: "Coral", hex: "#FF6B5B", className: "bg-coral" },
                ].map((swatch) => (
                  <div key={swatch.name} className="flex-1">
                    <div className={["h-12 rounded-lg", swatch.className].join(" ")} />
                    <p className="mt-1.5 text-[10px] font-medium text-navy">{swatch.name}</p>
                    <p className="font-mono text-[9px] text-ink-muted">{swatch.hex}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-bone/70 p-4">
              <p className="text-[11px] uppercase tracking-[0.12em] text-ink-muted">Type</p>
              <p className="mt-3 font-display text-2xl font-semibold leading-tight text-navy">
                Fraunces display
              </p>
              <p className="mt-1 text-sm text-navy/70">Inter for interface text.</p>
              <p className="mt-1 font-mono text-xs text-coral-deep">JetBrains Mono · 0.87</p>
            </div>

            <div className="rounded-2xl border border-bone/70 p-4">
              <p className="text-[11px] uppercase tracking-[0.12em] text-ink-muted">Controls</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm">Primary</Button>
                <Button size="sm" variant="secondary">
                  Secondary
                </Button>
                <Button size="sm" variant="outline">
                  Outline
                </Button>
              </div>
              <div className="mt-3 space-y-2">
                <Input placeholder="you@example.com" className="h-9 text-xs" />
                <div className="flex gap-2">
                  <Badge variant="accept">Accept</Badge>
                  <Badge variant="verify">Verify</Badge>
                  <Badge variant="coral">Regenerate</Badge>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

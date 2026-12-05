import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { AuthAvatar, Starfield } from "@/components/auth/auth-avatar";


export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="light" className="grid min-h-dvh bg-cream text-navy lg:grid-cols-[1.05fr_0.95fr]">
      <aside className="relative hidden h-dvh flex-col justify-between overflow-hidden bg-[#0b1322] p-[clamp(1.5rem,5svh,3rem)] text-cream lg:sticky lg:top-0 lg:flex">
        <Starfield />

        <div className="relative">
          <Logo tone="inverse" />
        </div>

        {/* Strobi watches the form on the right: see components/auth/auth-avatar.tsx */}
        <div className="relative flex flex-1 items-center justify-center pt-[clamp(3rem,9svh,5rem)]">
          <AuthAvatar className="size-[clamp(170px,36svh,300px)]" />
        </div>

        <div className="relative max-w-md">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-coral">Confidence-gated RAG</p>
          <h2 className="mt-3 font-display text-[clamp(1.5rem,3.6svh,2.2rem)] font-semibold leading-[1.1] tracking-tight text-cream">
            The answer is scored before it is trusted.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-cream/60">
            Sign in to see the confidence score, the signals behind it and the gate decision on every answer.
          </p>
          <p className="mt-[clamp(1rem,3svh,2rem)] text-[11px] text-cream/35">VIT · Main Project · research prototype</p>
        </div>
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
          <div className="w-full max-w-[25rem]">
            {/* Phones and tablets: a compact Strobi above the form (the left panel is hidden there). */}
            <div className="relative mb-7 h-48 overflow-hidden rounded-3xl lg:hidden">
              <Starfield count={36} />
              <div className="relative flex h-full items-end justify-center pb-1">
                <AuthAvatar compact formSide="below" className="size-[104px]" />
              </div>
            </div>
            {children}
          </div>
        </main>

        <p className="pb-6 text-center text-[11px] text-navy/40">
          Demo mode · accounts and sessions stay in this browser
        </p>
      </div>
    </div>
  );
}

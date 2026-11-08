"use client";

import Link from "next/link";
import { ArrowLeft, LogOut } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";

export default function SettingsPage() {
  const { user, signOut } = useAuth();

  return (
    <div className="flex min-h-dvh flex-col bg-cream">
      <header className="border-b border-navy/10 bg-cream/80 backdrop-blur">
        <div className="mx-auto flex h-[68px] max-w-3xl items-center justify-between px-5 sm:px-8">
          <Logo />
          <Link
            href="/chat"
            className="inline-flex items-center gap-1.5 text-xs text-navy/60 transition-colors hover:text-navy"
          >
            <ArrowLeft aria-hidden="true" className="size-3.5" />
            Back to workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-12 sm:px-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-navy">Settings</h1>
        <p className="mt-2 text-sm text-navy/60">Account details for this demo session.</p>

        <section className="mt-8 rounded-2xl border border-bone/80 bg-surface p-6">
          <h2 className="text-sm font-semibold text-navy">Account</h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div className="flex items-center justify-between gap-4 border-b border-bone/60 pb-3">
              <dt className="text-ink-muted">Name</dt>
              <dd className="text-navy">{user?.name ?? "—"}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 border-b border-bone/60 pb-3">
              <dt className="text-ink-muted">Email</dt>
              <dd className="text-navy">{user?.email ?? "—"}</dd>
            </div>
            <div className="flex items-center justify-between gap-4">
              <dt className="text-ink-muted">Account ID</dt>
              <dd className="font-mono text-[11px] text-navy/70">{user?.id ?? "—"}</dd>
            </div>
          </dl>
          <Button
            variant="outline"
            size="sm"
            className="mt-5"
            onClick={async () => {
              await signOut();
              window.location.assign("/");
            }}
          >
            <LogOut aria-hidden="true" className="size-4" />
            Sign out
          </Button>
        </section>

        <section className="mt-4 rounded-2xl border border-bone/80 bg-surface p-6">
          <h2 className="text-sm font-semibold text-navy">Gate thresholds</h2>
          <p className="mt-2 text-xs leading-relaxed text-navy/55">
            θ_high, θ_mid and θ_low controls ship with the conversation workspace, alongside the
            per-answer confidence trace.
          </p>
        </section>
      </main>
    </div>
  );
}

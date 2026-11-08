"use client";

import { LogOut, MessageSquare, SlidersHorizontal } from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { Logo } from "@/components/layout/logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export default function ChatPage() {
  const { user, signOut } = useAuth();

  const handleSignOut = async () => {
    await signOut();
    window.location.assign("/");
  };

  return (
    <div className="flex min-h-dvh flex-col bg-cream">
      <header className="border-b border-navy/10 bg-cream/80 backdrop-blur">
        <div className="mx-auto flex h-[68px] max-w-7xl items-center justify-between px-5 sm:px-8">
          <Logo />
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-ink-muted sm:block">{user?.email}</span>
            <Button variant="ghost" size="sm" onClick={handleSignOut}>
              <LogOut aria-hidden="true" className="size-4" />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center px-5 py-16">
        <Badge variant="coral" className="w-fit">
          Workspace
        </Badge>
        <h1 className="mt-4 font-display text-3xl font-semibold tracking-tight text-navy sm:text-4xl">
          Signed in{user?.name ? `, ${user.name.split(" ")[0]}` : ""}.
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-navy/60">
          The conversation thread, confidence panel and threshold controls arrive in the next build
          step. Your account is ready — this page is protected and only renders while a session
          exists.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-bone/80 bg-surface p-4">
            <MessageSquare aria-hidden="true" className="size-4 text-coral-deep" />
            <p className="mt-2 text-sm font-medium text-navy">Chat workspace</p>
            <p className="mt-1 text-xs text-navy/55">Threads, streaming answers, citations.</p>
          </div>
          <div className="rounded-2xl border border-bone/80 bg-surface p-4">
            <SlidersHorizontal aria-hidden="true" className="size-4 text-coral-deep" />
            <p className="mt-2 text-sm font-medium text-navy">Gate controls</p>
            <p className="mt-1 text-xs text-navy/55">θ thresholds, signals, decision trace.</p>
          </div>
        </div>
      </main>
    </div>
  );
}

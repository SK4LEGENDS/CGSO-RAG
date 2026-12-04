"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";

export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-cream px-6 text-center text-navy">
      <p className="font-mono text-sm tracking-[0.2em] text-coral-deep">UNEXPECTED ERROR</p>
      <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight">This page stopped working</h1>
      <p className="mt-4 max-w-md text-[15px] leading-relaxed text-navy/70">
        Something went wrong while showing it. Your conversations are saved in this browser, so trying again is safe.
      </p>
      {error.digest ? <p className="mt-2 font-mono text-xs text-ink-muted">Reference {error.digest}</p> : null}
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Button onClick={reset}>
          <RotateCcw aria-hidden="true" className="size-4" />
          Try again
        </Button>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Back to the home page
        </Link>
      </div>
    </main>
  );
}

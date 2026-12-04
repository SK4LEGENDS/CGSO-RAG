import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { buttonVariants } from "@/components/ui/button";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main data-theme="light" className="flex min-h-dvh flex-col items-center justify-center bg-cream px-6 text-center text-navy">
      <Logo />
      <p className="mt-10 font-mono text-sm tracking-[0.2em] text-coral-deep">404 · C = 0.00</p>
      <h1 className="mt-3 font-display text-4xl font-semibold tracking-tight sm:text-5xl">Nothing to retrieve here</h1>
      <p className="mt-4 max-w-md text-[15px] leading-relaxed text-navy/70">
        The page you asked for does not exist, or it moved. The gate would call this a regenerate: try a
        different route.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/chat" className={buttonVariants()}>
          Open the workspace
        </Link>
        <Link href="/" className={buttonVariants({ variant: "outline" })}>
          Back to the home page
        </Link>
      </div>
    </main>
  );
}

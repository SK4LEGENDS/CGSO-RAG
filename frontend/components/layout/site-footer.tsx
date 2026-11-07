import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Logo } from "@/components/layout/logo";
import { Badge } from "@/components/ui/badge";

function GithubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 .5C5.73.5.5 5.73.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.68-1.28-1.68-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.23-1.28-5.23-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.8 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.43-2.69 5.41-5.25 5.69.41.36.78 1.06.78 2.14 0 1.55-.01 2.8-.01 3.18 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.73 18.27.5 12 .5Z" />
    </svg>
  );
}

function LinkedinMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.63-1.85 3.36-1.85 3.6 0 4.27 2.37 4.27 5.45v6.29ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45Z" />
    </svg>
  );
}

interface FooterLink {
  label: string;
  href?: string;
  external?: boolean;
}

const COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: "Product",
    links: [
      { label: "How it works", href: "/#how-it-works" },
      { label: "Features", href: "/#features" },
      { label: "Benchmarks", href: "/#benchmarks" },
      { label: "Changelog" },
    ],
  },
  {
    title: "Research",
    links: [
      { label: "Paper" },
      { label: "Architecture", href: "/#how-it-works" },
      { label: "Evaluation" },
      { label: "Reproducibility" },
    ],
  },
  {
    title: "Legal & contact",
    links: [
      { label: "Privacy", href: "/legal/privacy" },
      { label: "Terms", href: "/legal/terms" },
      { label: "Contact", href: "mailto:hello@cgso-rag.dev" },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="relative mt-24 overflow-hidden bg-navy text-cream">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.35] paper-grid"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-24 top-0 size-[22rem] rounded-full bg-coral/10 blur-[110px]"
      />

      <div className="relative mx-auto max-w-7xl px-5 pb-8 pt-16 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-[1.5fr_repeat(3,1fr)]">
          <div className="max-w-sm">
            <Logo tone="inverse" href="/" />
            <p className="mt-5 text-sm leading-relaxed text-cream/65">
              A confidence-gated retrieval system for small language models. It measures its own
              certainty before it retrieves, then picks the recovery path that actually fits the
              failure.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="border-cream/20 text-cream/70">
                VIT · Main Project
              </Badge>
              <Badge variant="outline" className="border-cream/20 text-cream/70">
                2026
              </Badge>
            </div>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-cream/45">
                {column.title}
              </h2>
              <ul className="mt-4 space-y-2.5">
                {column.links.map((link) => (
                  <li key={link.label}>
                    {link.href ? (
                      link.external ? (
                        <a
                          href={link.href}
                          target="_blank"
                          rel="noreferrer"
                          className="group inline-flex items-center gap-1 text-sm text-cream/70 transition-colors hover:text-cream"
                        >
                          {link.label}
                          <ArrowUpRight
                            aria-hidden="true"
                            className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100"
                          />
                        </a>
                      ) : (
                        <Link
                          href={link.href}
                          className="text-sm text-cream/70 transition-colors hover:text-cream"
                        >
                          {link.label}
                        </Link>
                      )
                    ) : (
                      <span className="inline-flex items-center gap-2 text-sm text-cream/35">
                        {link.label}
                        <span className="rounded-full border border-cream/15 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-cream/35">
                          soon
                        </span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-5 border-t border-cream/12 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-cream/50">
            <span>© 2026 CGSO-RAG</span>
            <span aria-hidden="true" className="text-cream/25">
              /
            </span>
            <span className="font-mono text-[11px] text-cream/45">v2.0.0-alpha</span>
            <span aria-hidden="true" className="text-cream/25">
              /
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-[#5fd0a0]" />
              Demo mode
            </span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="https://github.com"
              target="_blank"
              rel="noreferrer"
              aria-label="CGSO-RAG on GitHub"
              className="flex size-9 items-center justify-center rounded-full border border-cream/15 text-cream/70 transition-colors hover:border-cream/30 hover:text-cream"
            >
              <GithubMark className="size-4" />
            </a>
            <a
              href="https://www.linkedin.com"
              target="_blank"
              rel="noreferrer"
              aria-label="CGSO-RAG on LinkedIn"
              className="flex size-9 items-center justify-center rounded-full border border-cream/15 text-cream/70 transition-colors hover:border-cream/30 hover:text-cream"
            >
              <LinkedinMark className="size-4" />
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}

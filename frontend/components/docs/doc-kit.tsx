import type { ReactNode } from "react";
import { ArrowDown, ArrowRight } from "lucide-react";
import { cn } from "@/lib/cn";

/*
 * Building blocks shared by the detail pages (How it works, Features, Benchmarks).
 * Server components: no client JavaScript beyond what the page itself needs.
 */

export function DocHero({
  eyebrow,
  title,
  intro,
  facts,
}: {
  eyebrow: string;
  title: ReactNode;
  intro: ReactNode;
  facts?: { value: string; label: string }[];
}) {
  return (
    <header className="relative overflow-hidden border-b border-bone/70">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 paper-grid opacity-60 [mask-image:radial-gradient(70%_70%_at_30%_0%,black,transparent)]"
      />
      <div className="relative mx-auto max-w-7xl px-5 pb-12 pt-12 sm:px-8 sm:pt-16 lg:pb-16">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-coral-deep">{eyebrow}</p>
        <h1 className="mt-3 max-w-4xl font-display text-[2.4rem] font-semibold leading-[1.05] tracking-tight text-navy sm:text-5xl lg:text-[3.6rem]">
          {title}
        </h1>
        <div className="mt-5 max-w-3xl text-base leading-relaxed text-navy/70 sm:text-[17px]">{intro}</div>
        {facts ? (
          <dl className="mt-9 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-bone bg-bone sm:grid-cols-4">
            {facts.map((fact) => (
              <div key={fact.label} className="bg-surface px-5 py-4">
                <dt className="sr-only">{fact.label}</dt>
                <dd>
                  <span className="block font-display text-2xl font-semibold text-navy">{fact.value}</span>
                  <span className="mt-0.5 block text-xs text-ink-muted">{fact.label}</span>
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
    </header>
  );
}

export function DocSection({
  id,
  eyebrow,
  title,
  intro,
  children,
  tone = "default",
}: {
  id: string;
  eyebrow?: string;
  title: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
  tone?: "default" | "tinted";
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn("border-b border-bone/70 py-16 sm:py-20", tone === "tinted" && "bg-cream-deep/45")}
    >
      <div className="mx-auto max-w-7xl px-5 sm:px-8">
        {eyebrow ? (
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-coral-deep">{eyebrow}</p>
        ) : null}
        <h2 id={`${id}-title`} className="mt-3 max-w-3xl text-3xl font-semibold leading-[1.1] tracking-tight text-navy sm:text-[2.3rem]">
          {title}
        </h2>
        {intro ? <div className="mt-4 max-w-3xl text-[15px] leading-relaxed text-navy/70 sm:text-base">{intro}</div> : null}
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}

export interface ChainStep {
  title: string;
  body: ReactNode;
  tag?: string;
  tone?: "default" | "warn" | "accent";
}

/** A left-to-right chain of steps (top-to-bottom on phones), for small flowcharts. */
export function Chain({ steps, label }: { steps: ChainStep[]; label: string }) {
  return (
    <ol aria-label={label} className="flex flex-col items-stretch gap-2 lg:flex-row lg:items-stretch lg:gap-0">
      {steps.map((step, index) => (
        <li key={step.title} className="flex flex-col items-center lg:flex-1 lg:flex-row">
          <div
            className={cn(
              "flex h-full w-full flex-col rounded-2xl border p-4",
              step.tone === "warn"
                ? "border-coral/40 bg-coral-soft/50"
                : step.tone === "accent"
                  ? "border-navy bg-navy text-cream"
                  : "border-bone/90 bg-surface",
            )}
          >
            {step.tag ? (
              <span
                className={cn(
                  "mb-2 w-fit rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                  step.tone === "accent" ? "bg-cream/15 text-cream" : "bg-navy/[0.07] text-navy/70",
                )}
              >
                {step.tag}
              </span>
            ) : null}
            <h3 className={cn("text-[15px] font-semibold tracking-tight", step.tone === "accent" ? "text-cream" : "text-navy")}>
              {step.title}
            </h3>
            <div className={cn("mt-1.5 text-[13px] leading-relaxed", step.tone === "accent" ? "text-cream/75" : "text-navy/65")}>
              {step.body}
            </div>
          </div>
          {index < steps.length - 1 ? (
            <>
              <ArrowDown aria-hidden="true" className="my-1 size-4 shrink-0 text-coral lg:hidden" />
              <ArrowRight aria-hidden="true" className="mx-1.5 hidden size-4 shrink-0 text-coral lg:block" />
            </>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** A simple, scrollable data table. */
export function InfoTable({
  caption,
  columns,
  rows,
  className,
}: {
  caption: string;
  columns: string[];
  rows: ReactNode[][];
  className?: string;
}) {
  return (
    <div className={cn("overflow-x-auto rounded-2xl border border-bone/90 bg-surface", className)}>
      <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-bone bg-cream/50 text-[11px] uppercase tracking-wide text-ink-muted">
            {columns.map((column) => (
              <th key={column} scope="col" className="px-4 py-3 font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-bone/60 align-top last:border-b-0">
              {row.map((cell, cellIndex) =>
                cellIndex === 0 ? (
                  <th key={cellIndex} scope="row" className="px-4 py-3 font-medium text-navy">
                    {cell}
                  </th>
                ) : (
                  <td key={cellIndex} className="px-4 py-3 text-navy/75">
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-navy/[0.06] px-1.5 py-0.5 font-mono text-[0.85em] text-navy">{children}</code>;
}

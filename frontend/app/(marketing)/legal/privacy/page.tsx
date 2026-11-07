import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy",
};

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-5 py-20 sm:px-8">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-coral-deep">Legal</p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-navy">Privacy notice</h1>
      <p className="mt-4 text-sm leading-relaxed text-ink-muted">
        Placeholder copy for the 2.0 prototype. Replace before public launch.
      </p>

      <div className="mt-10 space-y-8 text-sm leading-relaxed text-navy/75">
        <section>
          <h2 className="text-lg font-semibold text-navy">What this demo stores</h2>
          <p className="mt-2">
            Accounts, conversations and thresholds are stored in your browser&apos;s local storage.
            They never leave this device while the demo authentication adapter is active.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-navy">What the production build will store</h2>
          <p className="mt-2">
            Account records, session tokens and conversation history in the project database. Query
            text may be sent to a language model provider to generate answers.
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold text-navy">Contact</h2>
          <p className="mt-2">
            <a className="text-coral-deep underline underline-offset-4" href="mailto:hello@cgso-rag.dev">
              hello@cgso-rag.dev
            </a>
          </p>
        </section>
      </div>
    </article>
  );
}

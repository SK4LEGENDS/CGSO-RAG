import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpenCheck,
  Bot,
  Braces,
  Check,
  FileLock2,
  Gauge,
  LayoutDashboard,
  type LucideIcon,
} from "lucide-react";
import { DocHero, DocSection } from "@/components/docs/doc-kit";

export const metadata: Metadata = {
  title: "Features",
  description:
    "Everything implemented in CGSO-RAG: the confidence-gated pipeline, the RSI-Jev decision gate, Pluto V1.0, safe document ingestion, the research workspace and the engineering behind it.",
};

interface Feature {
  title: string;
  body: string;
}

interface Group {
  id: string;
  label: string;
  icon: LucideIcon;
  title: string;
  intro: string;
  features: Feature[];
}

const GROUPS: Group[] = [
  {
    id: "pipeline",
    label: "Answering",
    icon: BookOpenCheck,
    title: "A pipeline that retrieves only when it helps.",
    intro: "The path from question to answer: classified, retrieved, drafted, scored and gated, every step bounded and traced.",
    features: [
      { title: "Query classification", body: "Every question is labelled simple, factoid, multi-hop or open-ended; each class has its own thresholds." },
      { title: "Rare-entity detection", body: "Names the index has barely seen force retrieval, because a small model cannot know them." },
      { title: "Hybrid retrieval", body: "BM25 and dense vector search fused by reciprocal rank fusion, with duplicate neighbouring chunks removed." },
      { title: "Per-chat document scope", body: "Tick the documents a chat should search; retrieval is filtered to them inside the database." },
      { title: "Streamed, cited answers", body: "Tokens arrive as they are written, and every sentence carries a [n] citation to its passage." },
      { title: "Honest refusals", body: "When the passages lack the answer, the Reader says so and the pipeline stops, instead of guessing." },
      { title: "NCM summaries, verified", body: "Overview questions are summarised coarse to fine by NCM, shown only if RSI-Jev confirms them against the passages." },
      { title: "Hard budgets", body: "At most 2 retrievals, 1 regeneration and 6 model calls per question, with a 30-second deadline and a hard timeout." },
      { title: "Full trace", body: "Every stage, signal, threshold and decision is recorded and shown with the answer." },
    ],
  },
  {
    id: "confidence",
    label: "Confidence",
    icon: Gauge,
    title: "Confidence that is measured, and acted on.",
    intro: "A score built from signals outside the model, and a gate that picks the recovery that fits the failure.",
    features: [
      { title: "Composite confidence C", body: "Token confidence, self-consistency or grounding, and the retrieval gap combined into one score from 0 to 1." },
      { title: "Measured token confidence", body: "Read from the probabilities llama.cpp reports for each chosen token, not from the model's own claims." },
      { title: "Lazy self-consistency", body: "Extra samples are skipped when token confidence and the retrieval gap are already high, saving model calls." },
      { title: "Grounding check", body: "The share of an answer's words found in the passages; when it is low, RSI-Jev checks the whole answer." },
      { title: "RSI-Jev decision gate", body: "A typed-decision model returns a probability for each allowed action; the gate takes the best one." },
      { title: "Rule fallback", body: "If RSI-Jev is down or slow, fixed threshold rules decide, and the trace says which one did." },
      { title: "Four recovery actions", body: "Accept, re-retrieve, verify claims, or regenerate from a rewritten query." },
      { title: "Claim-level verification", body: "Each sentence is checked against the passages; unsupported ones are removed, supported ones kept." },
      { title: "Never rewrite from nothing", body: "If no sentence can be confirmed, the answer is shown marked unverified rather than invented again." },
      { title: "Self-tuning thresholds", body: "Your thumbs up or down moves the thresholds for that question class; verification adds weaker labels." },
    ],
  },
  {
    id: "documents",
    label: "Documents & security",
    icon: FileLock2,
    title: "Upload anything, and nothing sneaks in.",
    intro: "Documents are parsed into typed blocks and checked before they can be retrieved.",
    features: [
      { title: "Ten file types", body: "PDF, Word, PowerPoint, HTML, plain text, Markdown, CSV, Excel, PNG and JPG, up to 50 MB each." },
      { title: "Prompt-injection quarantine", body: "Known injection phrasings are caught and quarantined before indexing." },
      { title: "Hidden-text detection", body: "Tiny fonts and near-white text in PDFs, a classic way to hide instructions, are flagged." },
      { title: "Outlier detection", body: "Blocks far from the rest of their own document are quarantined as likely planted text." },
      { title: "Metadata stripping", body: "Document metadata is removed and the removal logged." },
      { title: "Security log", body: "Every quarantined block and stripped field, with its reason, viewable on the Documents page." },
      { title: "Contextual chunking", body: "Sentences are indexed with their heading and neighbours; tables, code and figures stay whole." },
      { title: "Instant indexing", body: "A new file is searchable on the next question; re-uploading a name replaces only its chunks." },
      { title: "Library management", body: "Drag-and-drop uploads with progress, search, filters and bulk delete with confirmation." },
    ],
  },
  {
    id: "model",
    label: "Pluto V1.0",
    icon: Bot,
    title: "Our own model, running on a laptop.",
    intro: "Pluto V1.0 is the project's Reader, fine-tuned for one job: answer from the passages, cite them, or refuse.",
    features: [
      { title: "Fine-tuned from Qwen3.5-2B", body: "16-bit LoRA training on SQuAD 2.0, HotpotQA, Dolly-15k and our own corpus." },
      { title: "Cited by design", body: "Trained to put a citation after every sentence and to refuse when the answer is not there." },
      { title: "Short and long answers", body: "Round 2 added cited multi-sentence summaries alongside crisp factual answers." },
      { title: "Local and fast", body: "A 4-bit GGUF served by llama.cpp on the integrated GPU, with a median of about 0.27 s per answer." },
      { title: "Measured confidence", body: "llama.cpp exposes token probabilities, so the confidence score is measured on Pluto itself." },
      { title: "Swappable", body: "Profiles for Mistral-7B and Qwen2.5-1.5B on CPU, and a deterministic mock for tests." },
    ],
  },
  {
    id: "workspace",
    label: "Workspace",
    icon: LayoutDashboard,
    title: "A workspace that shows its working.",
    intro: "The web app makes the confidence gate visible on every answer, instead of hiding it.",
    features: [
      { title: "Evidence panel", body: "A confidence gauge, a bar showing where C fell against the bands, every signal, the live trace and the sources." },
      { title: "Clickable citations", body: "Hover a [n] chip to preview the passage; click to read it in full." },
      { title: "Gate path on each answer", body: "Shows what happened, such as Drafted › Re-retrieved › Accepted." },
      { title: "Threshold controls", body: "Move θ_high, θ_mid and θ_low and see the next answer change; saved per account." },
      { title: "Answer feedback", body: "Thumbs up or down, sent to the threshold optimiser." },
      { title: "Smart scrolling", body: "Your question pins to the top, the answer follows as it grows, and scrolling up stops it." },
      { title: "Conversations", body: "Search, rename, pin, delete, a link for each chat, and unsent drafts kept per chat." },
      { title: "Command palette", body: "Ctrl+K to search chats and run commands, plus keyboard shortcuts for everything." },
      { title: "Export", body: "Any conversation as Markdown or a print-ready PDF, with decisions, signals and sources." },
      { title: "Dark mode", body: "Light, dark or follow the system, without a flash on load." },
      { title: "API status", body: "Banners for an offline backend, a loading model or a failed one." },
      { title: "Accessible", body: "Keyboard-first dialogs with focus trapping, screen-reader announcements and reduced-motion support." },
    ],
  },
  {
    id: "engineering",
    label: "Engineering",
    icon: Braces,
    title: "Built to be measured and reproduced.",
    intro: "One pipeline package serves the API, the experiments and the tests, so the trace the paper reports is the one users see.",
    features: [
      { title: "Typed boundaries", body: "The pipeline depends on LLM and router interfaces, so swapping a model is a configuration change." },
      { title: "Operating profiles", body: "One YAML file per setup: offline mock, CPU models, and Pluto V1.0 on llama.cpp." },
      { title: "One embedded database", body: "LanceDB holds chunks, vectors, the query log, feedback, thresholds and the security log." },
      { title: "REST + streaming API", body: "Eight endpoints, with server-sent events for live stages and tokens." },
      { title: "Experiment scripts", body: "Runs, ablations, result tables, figure generation and weight fitting from the command line." },
      { title: "Tested", body: "184 backend tests offline, plus 47 headless-browser checks of the web app." },
      { title: "Fully offline mode", body: "Deterministic mock models run the whole pipeline with no GPU, download or API key." },
      { title: "Fault tolerance", body: "Model servers start on demand; a failed router retries after 30 seconds instead of staying down." },
    ],
  },
];

export default function FeaturesPage() {
  const total = GROUPS.reduce((sum, group) => sum + group.features.length, 0);
  return (
    <>
      <DocHero
        eyebrow="Features"
        title={
          <>
            Everything we built, <span className="text-gradient-warm">in one place.</span>
          </>
        }
        intro={
          <p>
            {total} features across the answering pipeline, the confidence gate, safe document handling, our own model
            and the workspace. Each one is implemented and running, not planned.
          </p>
        }
        facts={GROUPS.slice(0, 4).map((group) => ({ value: String(group.features.length), label: group.label }))}
      />

      {GROUPS.map((group, index) => {
        const Icon = group.icon;
        return (
          <DocSection
            key={group.id}
            id={group.id}
            eyebrow={group.label}
            title={
              <span className="flex items-center gap-3">
                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-coral/12 text-coral-deep">
                  <Icon aria-hidden="true" className="size-5" />
                </span>
                {group.title}
              </span>
            }
            intro={<p>{group.intro}</p>}
            tone={index % 2 === 1 ? "tinted" : "default"}
          >
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.features.map((feature) => (
                <li key={feature.title} className="flex gap-3 rounded-2xl border border-bone/90 bg-surface p-4">
                  <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accept" />
                  <div>
                    <h3 className="text-[15px] font-semibold tracking-tight text-navy">{feature.title}</h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-navy/65">{feature.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          </DocSection>
        );
      })}

      <section className="py-16">
        <div className="mx-auto flex max-w-7xl flex-wrap gap-3 px-5 sm:px-8">
          <Link href="/how-it-works" className="inline-flex items-center gap-2 rounded-full bg-navy px-5 py-2.5 text-sm font-medium text-cream hover:bg-navy-soft">
            See how it works <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
          <Link href="/benchmarks" className="inline-flex items-center gap-2 rounded-full border border-navy/20 px-5 py-2.5 text-sm font-medium text-navy hover:bg-navy/[0.05]">
            See the benchmarks <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
      </section>
    </>
  );
}

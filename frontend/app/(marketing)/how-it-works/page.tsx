import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Chain, Code, DocHero, DocSection, InfoTable } from "@/components/docs/doc-kit";
import { PipelineFlowchart } from "@/components/docs/pipeline-flowchart";
import { StackWall } from "@/components/docs/stack-wall";

export const metadata: Metadata = {
  title: "How it works",
  description:
    "The CGSO-RAG pipeline end to end: classification, hybrid retrieval, Pluto V1.0, the confidence score, the RSI-Jev decision gate, NCM summaries, ingestion, training and the full tech stack.",
};

const STAGES = [
  {
    n: "1",
    title: "Classify",
    file: "core/qcc.py",
    what: "Labels the question simple, factoid, multi-hop or open-ended from its wording, and flags rare entities: words the index has barely seen.",
    why: "Each class has its own thresholds, and a rare entity forces retrieval, because a small model cannot answer about something it has never seen.",
  },
  {
    n: "2",
    title: "Retrieve",
    file: "core/retrieval.py",
    what: "Runs BM25 keyword search and dense vector search over the chunks table, then fuses the two rankings with reciprocal rank fusion (k = 60, α = 0.2 towards dense). Returns the top 5 passages.",
    why: "When a chat is scoped to some documents, the search is prefiltered to them inside LanceDB, so a small selection still returns a full top 5. Overlapping neighbouring chunks are removed so one passage is not shown twice.",
  },
  {
    n: "2b",
    title: "Summaries with NCM",
    file: "core/ncm.py",
    what: "Questions that ask for a summary or overview go first to NCM, a coarse-to-fine summariser (XSum checkpoint) running in its own process.",
    why: "NCM was trained on news and can invent facts, so its summary is shown only if at least 80% of its content words appear in the passages and RSI-Jev scores it supported at 0.80 or more. Otherwise Pluto V1.0 writes the summary.",
  },
  {
    n: "3",
    title: "Draft",
    file: "core/generation.py",
    what: "Pluto V1.0 reads the question and three passages and writes a cited answer, streamed token by token, through llama.cpp on the laptop's integrated GPU.",
    why: "llama.cpp returns the probability of every token the model chose, so token confidence is measured on the model that wrote the answer. If the passages lack the answer, the Reader says so and the pipeline stops there.",
  },
  {
    n: "4",
    title: "Score",
    file: "core/confidence.py",
    what: "Computes C, a 0-to-1 confidence, from signals measured outside the model: token confidence, self-consistency or grounding, and the retrieval gap.",
    why: "The model is never asked how sure it is. A small model sounds equally sure when it is wrong, so its own claim is worthless as a signal.",
  },
  {
    n: "5",
    title: "Gate",
    file: "core/gate.py · core/rsi_jev.py",
    what: "The class's three thresholds decide which actions are allowed at this C. RSI-Jev, a typed-decision model, then returns a probability for each action and the gate takes the most likely allowed one.",
    why: "If RSI-Jev is down, slow (2 s timeout) or returns nothing usable, a fixed rule decides instead, and the trace records which one did (gate source: model or rules).",
  },
  {
    n: "6",
    title: "Act",
    file: "core/pipeline.py",
    what: "Accept returns the draft. Re-retrieve fetches more passages and drafts again. Verify checks each sentence with RSI-Jev and keeps only supported ones. Regenerate rewrites the query and starts over.",
    why: "If no sentence can be confirmed, the draft is shown marked unverified instead of rewritten from nothing. Every loop is capped by the budget: 2 retrievals, 1 regeneration, 6 model calls, 30 s.",
  },
  {
    n: "7",
    title: "Learn",
    file: "core/tso.py",
    what: "Your thumbs up or down updates the thresholds for that question class, with a learning rate of 0.02.",
    why: "A correct answer lowers the bar to accept; a wrong answer that was accepted raises it 1.5 times as fast. Verification outcomes add a weaker automatic label (weight 0.5).",
  },
];

const STACK: { group: string; items: { name: string; detail: string }[] }[] = [
  {
    group: "Models",
    items: [
      { name: "Pluto V1.0", detail: "The Reader: Qwen3.5-2B fine-tuned with 16-bit LoRA, served as a 4-bit GGUF (Q4_K_M)" },
      { name: "RSI-Jev", detail: "Open-weight typed-decision model for the gate and claim checks (0.8B text checkpoint, CPU)" },
      { name: "NCM", detail: "Next-Concept Model, coarse-to-fine summariser (XSum checkpoint), separate process" },
      { name: "llama.cpp", detail: "llama-server with the Vulkan backend on the integrated GPU, all layers offloaded" },
      { name: "Other profiles", detail: "Mistral-7B-Instruct and Qwen2.5-1.5B on CPU through transformers; a deterministic mock for tests" },
    ],
  },
  {
    group: "Backend",
    items: [
      { name: "Python + FastAPI 0.115", detail: "Thin HTTP layer over one pipeline package; Uvicorn server" },
      { name: "Server-sent events", detail: "sse-starlette 3.0 streams every stage and token to the browser" },
      { name: "Pydantic 2.11", detail: "Typed config, request and response models (camelCase on the wire)" },
      { name: "httpx · tenacity · diskcache", detail: "Model-server clients, retries and the router cache" },
      { name: "NumPy 2.3", detail: "BM25, fusion, similarity and the confidence maths" },
      { name: "transformers 5 · torch 2.15", detail: "Runs RSI-Jev in process (and the CPU model profiles)" },
    ],
  },
  {
    group: "Retrieval & storage",
    items: [
      { name: "LanceDB 0.41 + PyArrow", detail: "One embedded database: chunks and vectors, query log, feedback, thresholds, security log" },
      { name: "BM25 + dense + RRF", detail: "Hybrid search, written in the project; BM25 rebuilt in memory after each upload" },
      { name: "Hashing embedder", detail: "384-dimensional, no model download; swappable for a learned embedder" },
    ],
  },
  {
    group: "Document ingestion",
    items: [
      { name: "PyMuPDF", detail: "PDF text with font size and colour (used to catch hidden text) and figures" },
      { name: "python-docx · python-pptx · openpyxl", detail: "Word, PowerPoint and Excel" },
      { name: "Pillow + standard library", detail: "Images; HTML, Markdown, TXT and CSV parsers" },
    ],
  },
  {
    group: "Training",
    items: [
      { name: "Unsloth", detail: "16-bit LoRA fine-tuning and GGUF export" },
      { name: "Kaggle T4 GPUs", detail: "All training runs; the laptop only builds data and serves the model" },
      { name: "SQuAD 2.0 · HotpotQA · Dolly-15k", detail: "Public question-answering data, plus questions on the project's own corpus" },
      { name: "Qwen3.5-9B (teacher)", detail: "Writes complete, cited answers for the round-3 training targets" },
    ],
  },
  {
    group: "Web app",
    items: [
      { name: "Next.js 15.5 · React 19.3", detail: "App Router, TypeScript 5.9 in strict mode" },
      { name: "Tailwind CSS 4.3", detail: "Design tokens for the light and dark themes" },
      { name: "framer-motion 14", detail: "Entrance animations, respecting reduced motion" },
      { name: "react-markdown + remark-gfm", detail: "Answers as safe Markdown with clickable citations" },
      { name: "react-hook-form + zod", detail: "Sign-in and sign-up forms with shared validation" },
      { name: "@bible-strong/avatar-react", detail: "Strobi, the sign-in avatar" },
      { name: "lucide-react", detail: "Icons" },
    ],
  },
  {
    group: "Quality",
    items: [
      { name: "pytest + pytest-asyncio", detail: "184 backend tests, all offline with mock models" },
      { name: "ruff", detail: "Python linting" },
      { name: "Headless Chrome smoke tests", detail: "47 checks over the DevTools Protocol: sign-in, chat, theme, palette" },
      { name: "Prettier · tsc --noEmit", detail: "Formatting and type checks for the web app" },
    ],
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <DocHero
        eyebrow="How it works"
        title={
          <>
            How CGSO-RAG decides <span className="text-gradient-warm">when to trust an answer.</span>
          </>
        }
        intro={
          <p>
            CGSO-RAG answers questions from your documents with Pluto V1.0, its own fine-tuned model. Each answer gets a
            confidence score measured outside the model, and a decision gate turns that score into one of four actions:
            accept, fetch more evidence, verify the claims, or start over. Everything runs locally, with no hosted API.
          </p>
        }
        facts={[
          { value: "6 stages", label: "classify → retrieve → draft → score → gate → act" },
          { value: "4 actions", label: "accept · re-retrieve · verify · regenerate" },
          { value: "3 models", label: "Pluto V1.0 · RSI-Jev · NCM" },
          { value: "0 cloud calls", label: "every model runs on the laptop" },
        ]}
      />

      <DocSection
        id="flow"
        eyebrow="The whole path"
        title="One question, from start to finish."
        intro={
          <p>
            Solid arrows are the normal path; dashed arrows are the recovery loops, each capped by the per-question
            budget. Every box writes a line into the trace you see in the workspace's evidence panel.
          </p>
        }
      >
        <PipelineFlowchart />
      </DocSection>

      <DocSection id="stages" eyebrow="Stage by stage" title="What each stage does, and why." tone="tinted">
        <ol className="grid gap-4 md:grid-cols-2">
          {STAGES.map((stage) => (
            <li key={stage.title} className="rounded-2xl border border-bone/90 bg-surface p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2.5">
                  <span className="flex size-7 items-center justify-center rounded-lg bg-navy font-mono text-xs text-cream">{stage.n}</span>
                  <h3 className="text-lg font-semibold tracking-tight text-navy">{stage.title}</h3>
                </span>
                <span className="font-mono text-[11px] text-ink-muted">{stage.file}</span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-navy/80">{stage.what}</p>
              <p className="mt-2 text-sm leading-relaxed text-navy/60">{stage.why}</p>
            </li>
          ))}
        </ol>
      </DocSection>

      <DocSection
        id="confidence"
        eyebrow="The confidence score"
        title="C is measured, never asked for."
        intro={
          <p>
            Each signal is a computation on the model's output or on the retrieval. With several drafts,{" "}
            <Code>C = 0.40·TC + 0.35·SCS + 0.25·RSG</Code>. With one draft, self-consistency cannot be measured, so
            grounding takes its place: <Code>C = 0.40·TC + 0.35·GRD + 0.25·RSG</Code>.
          </p>
        }
      >
        <InfoTable
          caption="The confidence signals"
          columns={["Signal", "What it measures", "How it is computed", "Weight"]}
          rows={[
            ["TC · token confidence", "How sure the model was of the words it chose", "Geometric mean of the chosen tokens' probabilities, from llama.cpp", "0.40"],
            ["SCS · self-consistency", "Whether independent drafts agree", "Mean pairwise similarity of 3 sampled answers; skipped when TC ≥ 0.86 and RSG ≥ 0.84", "0.35"],
            ["GRD · grounding", "How much of the answer comes from the passages", "Share of content words (4+ letters, no stopwords) found in the passages; below 0.5, RSI-Jev is asked whether the whole answer is supported", "0.35 when SCS is not measured"],
            ["RSG · retrieval gap", "How clearly the best passage won", "Gap between the top dense match and the next different passage", "0.25"],
          ]}
        />
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <InfoTable
            caption="Default thresholds by question class"
            columns={["Class", "θ_high", "θ_mid", "θ_low"]}
            rows={[
              ["simple", "0.70", "0.42", "0.22"],
              ["factoid", "0.80", "0.55", "0.35"],
              ["multi-hop", "0.86", "0.62", "0.40"],
              ["open-ended", "0.78", "0.52", "0.32"],
            ]}
            className="[&_table]:min-w-0"
          />
          <div className="rounded-2xl border border-bone/90 bg-surface p-5 text-sm leading-relaxed text-navy/75">
            <h3 className="text-base font-semibold text-navy">What the thresholds allow</h3>
            <ul className="mt-3 space-y-2">
              <li>
                <b className="text-navy">Regenerate</b> is always allowed: the escape hatch.
              </li>
              <li>
                <b className="text-navy">Verify</b> is allowed when C ≥ θ_low.
              </li>
              <li>
                <b className="text-navy">Re-retrieve</b> is allowed when C ≥ θ_mid.
              </li>
              <li>
                <b className="text-navy">Accept</b> is allowed when C ≥ θ_high.
              </li>
            </ul>
            <p className="mt-3 text-navy/60">
              RSI-Jev picks among the allowed actions. Without it, the highest allowed action wins. Claim checks use
              RSI-Jev too, with a yes/no question per sentence and a pass mark of 0.50.
            </p>
          </div>
        </div>
      </DocSection>

      <DocSection
        id="ingest"
        eyebrow="Adding documents"
        title="Every file is checked before it becomes searchable."
        intro={
          <p>
            Upload from the workspace or the Documents page. A file is searchable on the very next question, with no
            restart. Re-uploading a file with the same name replaces its chunks and nothing else.
          </p>
        }
        tone="tinted"
      >
        <Chain
          label="How a document is indexed"
          steps={[
            { tag: "route", title: "By file type", body: "PDF, DOCX, PPTX, HTML, TXT, MD, CSV, XLSX, PNG, JPG · up to 50 MB" },
            { tag: "parse", title: "Typed blocks", body: "Heading, paragraph, table, code, figure, caption. PDFs keep font size and colour." },
            {
              tag: "sanitise",
              title: "Five checks",
              body: "Tiny fonts, near-white text, prompt-injection phrasing, metadata (stripped), outliers from the document's own centroid.",
              tone: "warn",
            },
            { tag: "chunk", title: "Contextual chunks", body: "Sentences stored with their heading and neighbours; tables, code and figures kept whole." },
            { tag: "embed", title: "Vectors", body: "384-dimensional hashing embeddings, no model download." },
            { tag: "store", title: "LanceDB", body: "Written to the chunks table; BM25 rebuilt in memory.", tone: "accent" },
          ]}
        />
        <p className="mt-5 max-w-3xl text-sm leading-relaxed text-navy/65">
          Anything the sanitiser flags is quarantined to the security log with the reason. It never reaches the index,
          so a document cannot smuggle instructions to the model.
        </p>
      </DocSection>

      <DocSection
        id="pluto"
        eyebrow="Pluto V1.0"
        title="Our own Reader, trained for cited answers."
        intro={
          <p>
            Pluto V1.0 reads a question and three passages and either answers with a citation after every sentence, or
            says the passages do not contain the answer. It is fine-tuned from Qwen3.5-2B, and on a laptop's integrated GPU its median time to
            write an answer is about a quarter of a second (the whole pipeline around it takes longer).
          </p>
        }
      >
        <Chain
          label="How Pluto V1.0 was built"
          steps={[
            { tag: "data", title: "Question + 3 passages", body: "SQuAD 2.0, HotpotQA, Dolly-15k and questions on our own corpus, with unanswerable cases to teach refusal." },
            { tag: "round 1", title: "Short cited answers", body: "16-bit LoRA on Qwen3.5-2B with Unsloth, on a Kaggle T4." },
            { tag: "round 2", title: "Longer answers", body: "Continued on Dolly-15k and a replay of round 1: cited multi-sentence summaries." },
            { tag: "round 3", title: "Explained answers", body: "Targets rewritten by a Qwen3.5-9B teacher and filtered for grounding. In progress." },
            { tag: "export", title: "GGUF Q4_K_M", body: "About 1.3–1.5 GB, evaluated on 600 held-out questions." },
            { tag: "serve", title: "llama.cpp + Vulkan", body: "llama-server on the integrated GPU, started by the backend.", tone: "accent" },
          ]}
        />
        <p className="mt-5 text-sm text-navy/65">
          Measured results for each round are on the{" "}
          <Link href="/benchmarks#reader" className="font-medium text-coral-deep underline underline-offset-4">
            Benchmarks page
          </Link>
          .
        </p>
      </DocSection>

      <DocSection id="storage" eyebrow="Storage & API" title="One database, eight endpoints." tone="tinted">
        <div className="grid gap-6 lg:grid-cols-2">
          <InfoTable
            caption="LanceDB tables"
            columns={["Table", "Holds"]}
            rows={[
              ["chunks", "Corpus and uploaded passages, vectors, source, page, heading, neighbours"],
              ["query_log", "One row per question: class, action, C, signals, cost, full trace"],
              ["feedback", "Every correctness label and where it came from"],
              ["thresholds", "The per-class thresholds the optimiser maintains"],
              ["security_log", "Each quarantined block and metadata strip, with the reason"],
            ]}
            className="[&_table]:min-w-0"
          />
          <InfoTable
            caption="HTTP endpoints"
            columns={["Endpoint", "Does"]}
            rows={[
              [<Code key="q">POST /query</Code>, "Answer a question"],
              [<Code key="s">GET /query/stream</Code>, "The same, streamed as server-sent events"],
              [<Code key="i">POST /ingest</Code>, "Upload and index a document"],
              [<Code key="so">GET /sources</Code>, "List indexed documents (DELETE removes an upload)"],
              [<Code key="sl">GET /security/log</Code>, "Quarantined blocks"],
              [<Code key="f">POST /feedback</Code>, "Label an answer right or wrong"],
              [<Code key="t">GET /thresholds</Code>, "Current per-class thresholds"],
              [<Code key="h">GET /health</Code>, "Models, index size, router status"],
            ]}
            className="[&_table]:min-w-0"
          />
        </div>
        <p className="mt-5 max-w-3xl text-sm leading-relaxed text-navy/65">
          The stream carries the same stage names the trace uses: classify, retrieve, ncm, draft, token, score, gate,
          verify and regenerate. Conversations, drafts and thresholds you set stay in your browser.
        </p>
      </DocSection>

      <DocSection id="stack" eyebrow="Tech stack" title="Everything it is built with.">
        <StackWall />
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {STACK.map((group) => (
            <section key={group.group} aria-label={group.group} className="rounded-2xl border border-bone/90 bg-surface p-5">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-coral-deep">{group.group}</h3>
              <ul className="mt-3 space-y-3">
                {group.items.map((item) => (
                  <li key={item.name}>
                    <p className="text-sm font-semibold text-navy">{item.name}</p>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-navy/60">{item.detail}</p>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DocSection>

      <DocSection id="credits" eyebrow="Credits" title="Built on open work." tone="tinted">
        <InfoTable
          caption="Third-party models"
          columns={["Component", "Used for", "Licence"]}
          rows={[
            ["Qwen3.5-2B (Qwen team)", "Base model of Pluto V1.0", "Apache-2.0"],
            ["Qwen3.5-9B (Qwen team)", "Teacher for round-3 training targets", "Apache-2.0"],
            ["RSI-Jev", "Decision gate and claim checks", "Code MIT · weights Apache-2.0"],
            ["NCM, Next-Concept Modeling (Kumbong et al., 2026)", "Overview summaries", "MIT"],
            ["llama.cpp", "Serving Pluto V1.0", "MIT"],
          ]}
        />
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/features" className="inline-flex items-center gap-2 rounded-full bg-navy px-5 py-2.5 text-sm font-medium text-cream hover:bg-navy-soft">
            See every feature <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
          <Link href="/benchmarks" className="inline-flex items-center gap-2 rounded-full border border-navy/20 px-5 py-2.5 text-sm font-medium text-navy hover:bg-navy/[0.05]">
            See the benchmarks <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
      </DocSection>
    </>
  );
}

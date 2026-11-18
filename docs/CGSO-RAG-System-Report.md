# CGSO-RAG: A Confidence-Gated Retrieval-Augmented System on Local Models

**Status:** technical report on the system as built, with pilot measurements. It is not an
evaluation paper: the comparison against baselines and the public benchmark runs are not done
(see Section 9).

---

## 1. Summary

CGSO-RAG answers questions from a document collection and decides, for each answer, whether to
trust it. Every answer carries a confidence score C built from three signals measured outside
the generator, and a decision gate turns C into one of four actions: accept, re-retrieve,
verify, or regenerate. The system runs entirely on local models, with no hosted API and no GPU.

Three components were chosen for reasons that differ from the usual RAG stack:

- **RSI-Jev** (open-weight, typed-decision model) is the gate's routing model. It replaces a
  paid, closed decisions endpoint whose account had no credits.
- **NCM** (Next-Concept Model, hierarchical summariser) is used as an offline evaluation arm,
  not in the serving path. Its released checkpoint does not expose the entropy signal the
  original design needed.
- **Mistral-7B** and, for speed, **Qwen2.5-1.5B-Instruct** generate answers on CPU through
  transformers, with token log-probabilities read from the model itself.

Storage is a single embedded LanceDB database that holds the corpus and its vectors, the query
log, feedback labels, the adaptive thresholds, and the security log.

---

## 2. Motivation and design goals

Standard retrieval-augmented pipelines retrieve for every question and answer once. Two costs
follow. Easy questions pay for retrieval they do not need, and a fluent wrong answer is returned
with no signal that it is wrong. CGSO-RAG addresses both: it retrieves only when the answer is
not yet trusted, and it reports how trusted each answer is.

The design goals, in order of priority, were:

1. **Measured, not asserted, confidence.** Each signal must come from a computation on the
   model's output or on the retrieval, not from a prompt asking the model how sure it is.
2. **Bounded cost.** Every request has explicit limits on retrieval rounds, regenerations,
   model calls and wall-clock time.
3. **Local and reproducible.** No request leaves the machine, and the same question on the same
   index gives the same passages.
4. **Traceable.** Every answer has a trace: the classification, the passages, each signal, the
   gate decision and the threshold that fired.

---

## 3. Architecture

A request passes through six stages:

| Stage | Module | Role |
| --- | --- | --- |
| Classify | `core/qcc.py` (rules), optionally Mistral/Qwen zero-shot | Query class: simple, factoid, multi-hop, open-ended, plus a rare-entity flag that forces retrieval |
| Retrieve | `core/retrieval.py` | Hybrid search: dense cosine and BM25, fused by reciprocal rank fusion with weight `hybrid_alpha` |
| Draft | `core/generation.py` | One answer from the passages; tokens streamed to the client |
| Score | `core/confidence.py` | Token confidence, grounding, retrieval gap, and self-consistency when measurable |
| Gate | `core/gate.py`, `core/rsi_jev.py` | RSI-Jev chooses one of the actions allowed at this confidence |
| Act | `core/pipeline.py` | Accept, re-retrieve, verify claim by claim, or regenerate the query |

The loop is explicit and bounded by a `Budget` object. The pipeline is one Python package used
by the API, the experiment scripts and the tests, so the trace the paper reports is the trace the
user sees.

---

## 4. The decision gate and RSI-Jev

### 4.1 Why a typed-decision model

A gate has to choose among a small, fixed set of actions under explicit constraints. A
general-purpose model asked in free text to pick one tends to be inconsistent and gives no
usable probabilities. RSI-Jev answers *typed* questions: a state plus a question of a declared
type (`choice`, `noul` for a yes/no probability, `score`), and it returns probabilities for every
option in one forward pass.

### 4.2 How the gate uses it

The thresholds first define which actions are *allowed* for the current confidence:

- regenerate is always allowed (the escape hatch),
- verify is allowed when C ≥ θ_low,
- re-retrieve is allowed when C ≥ θ_mid,
- accept is allowed when C ≥ θ_high.

The gate sends RSI-Jev a `choice` question over the four actions, with the allowed set and the
criteria for each action. The router returns probabilities; the gate picks the highest-probability
action among those allowed. If RSI-Jev is unavailable, times out, or returns nothing usable, the
gate falls back to the rule `C ≥ θ_high → accept; ≥ θ_mid → re-retrieve; ≥ θ_low → verify;
otherwise regenerate`. The response records which decided (`gate_source: model` or `rules`).

Claim checking uses the same model with a `noul` question per claim: "is this claim supported by
the evidence in the state?". The reply is a probability compared with `claim_threshold`.

### 4.3 Transports and failure behaviour

RSI-Jev is reached in one of two ways: over HTTP (`rsi-jev serve`), or in-process through the
`rsijev.Decider` class with the local checkpoint. The in-process transport is the one in use. Two
failures were found and fixed during the build:

- **Import race.** The warm-up thread and a health check loaded `transformers` at the same
  time, and one import saw a partly initialised module. All lazy imports now go through one
  lock.
- **Permanent failure.** A failed load was remembered for the life of the process, so one
  transient error disabled the gate until restart. The router now retries after 30 seconds.

A claim whose check could not be answered is recorded as *unchecked*, not *unsupported*. This
matters: treating a silent router as "unsupported" rewrote good answers from nothing.

### 4.4 Why RSI-Jev replaced the original router

The original design used a paid, closed decisions model. Its account had no credits, so the live
path could never run. RSI-Jev is open-weight (code MIT, weights Apache-2.0) and speaks the same
typed-decision interface, so the gate's semantics were kept while the dependency became local and
free. The 0.8B text checkpoint was used because the 4B checkpoint is sized for a GPU.

---

## 5. The confidence score

C combines signals that are either measured on the output or on the retrieval:

- **Token confidence** (`ets`): the geometric mean of the probabilities the model assigned to the
  tokens it chose. Greedy decoding gives the model's own certainty, with no fitted constants.
- **Grounding:** the share of the answer's content words (length ≥ 4, stopwords removed) that
  appear in the retrieved passages.
- **Retrieval gap** (`rsg`): how clearly the top dense match beat the next *different* passage.
  Overlapping neighbouring chunks are excluded from the comparison.
- **Self-consistency** (`scs`): mean pairwise similarity across independently sampled answers.
  It needs at least two drafts.

With several drafts, C = 0.40·token confidence + 0.35·self-consistency + 0.25·gap. With a single
draft, self-consistency cannot be measured and is not counted: C = 0.40·token confidence +
0.35·grounding + 0.25·gap. An earlier version counted a neutral 0.5 for the missing term, which
pulled every single-draft answer down by about 0.18. That was removed.

When grounding is low (below 0.5), RSI-Jev is asked whether the whole answer is supported by the
passages. A supported answer raises the grounding value; the check is cheap (about half a second)
and is not used on the common path.

Self-consistency is skipped when token confidence and the gap both clear the lazy thresholds
(0.86 and 0.84), since the expensive extra samples are then unlikely to change the decision.

### 5.1 What the signals showed

Two findings from the pilot runs shaped the design and should be read by anyone calibrating it:

- **The original entropy-trend score was unstable.** It fitted a slope to the token entropies and
  divided by the mean. Greedy answers have a mean entropy near zero, so tiny slopes became huge
  relative slopes, and a logistic curve saturated at 0 or 1. On real answers it gave values
  between 0.03 and 1.0 for similar outputs. A steadily rising uncertainty over a 96-token answer
  scored 0.00. Replacing it with the geometric mean probability removed the saturation.
- **Grounding separates the answers we inspected.** An answer quoting recommendations present in
  the document scored 0.91; a general overview scored 0.58. Grounding measures word overlap, not
  truth: a confident wrong answer that reuses document vocabulary still scores high.

The thresholds (θ_high, θ_mid, θ_low) are not yet set from data. Their per-class defaults are
0.70/0.42/0.22 for simple queries, 0.80/0.55/0.35 for factoid, 0.86/0.62/0.40 for multi-hop and
0.78/0.52/0.32 for open-ended. A thresholds optimiser (Section 7) adjusts them from feedback, but
the UI's sliders currently override the learned values for every request; this is a known gap.

---

## 6. Generation

### 6.1 Models

- **Mistral-7B-Instruct-v0.3** (Apache-2.0 weights from the Mistral release), loaded in bfloat16 on
  CPU. Measured: about 22 s to load and about 1.8 tokens per second. A full query of three to
  seven model calls took 2–3 minutes.
- **Qwen2.5-1.5B-Instruct** (Apache-2.0), loaded in bfloat16 on CPU. Measured about 13 tokens per
  second. This is the model behind the current fast profile.

Both run through one class, `LocalChatLLM`. It reads token log-probabilities from the generation
scores, so the token-confidence signal is measured on the model that wrote the answer. Other
providers (Ollama, an OpenAI-compatible endpoint) return no log-probabilities and are marked
`estimated` in the trace.

### 6.2 Streaming

The draft is produced by a worker thread, and a `TextIteratorStreamer` hands tokens to the
coroutine that streams them to the client. The first words appear after about one second. If the
verifier later rewrites the answer, the final text replaces the streamed text. The pipeline keeps
the same score on the full draft.

### 6.3 Verification without rewriting from nothing

When the gate chooses verify, each sentence (with bullets, markdown and citation markers removed)
is checked against the passages. Three outcomes follow:

- sentences the sources support stay;
- unsupported sentences are removed, keeping the list structure;
- if no sentence could be confirmed, the draft is shown as *unverified* rather than rewritten,
  because a rewrite from zero supported claims can only invent text.

---

## 7. Adaptive thresholds

The threshold optimiser (`core/tso.py`) keeps one threshold triple per query class. Feedback
(a thumbs-up or -down on an answer) updates the triple for that class with learning rate 0.02:
a correct answer lowers the accept threshold, and a wrong answer that was accepted raises it
by 1.5 times the step. Bounds keep the values in a sensible range (θ_high between 0.55 and 0.95).
Verification also feeds a weaker automatic label, weighted 0.5. Labels can only come from users
or from gold answers in experiment mode; the paper should state which is used for each result.

---

## 8. Storage

### 8.1 One embedded database

All persistent state is one LanceDB database on local disk, with no server process. Tables:

| Table | Holds | Written by |
| --- | --- | --- |
| `chunks` | Corpus and uploaded passages: text, raw sentence, embedding vector, source, origin (`corpus` or `upload`), page, block type, parent heading, neighbours, image path | Seed-corpus build, `POST /ingest` |
| `query_log` | One row per request: question, class, action, confidence, signals, cost, the full trace as JSON | Every request |
| `feedback` | Each correctness label with its source (`user`, `verify`, `experiment`) | `POST /feedback`, verification |
| `thresholds` | The per-class threshold triples the optimiser maintains | Optimiser |
| `security_log` | Each quarantined block and each metadata strip, with the reason | Ingest sanitiser |

A query-log row is updated in place when feedback arrives. Re-ingesting a document replaces that
document's chunks and nothing else.

### 8.2 Ingest

A file goes through a router by extension, a parser that produces typed blocks (heading,
paragraph, table, code, figure, caption), a sanitiser, a chunker, the embedder, and then the
table. Parsers cover PDF, DOCX, PPTX, HTML, TXT, Markdown, CSV, XLSX, PNG and JPG. PDFs keep font
size and colour so the sanitiser can detect hidden text.

The sanitiser runs five checks before anything is indexed: tiny fonts, near-white text, a set of
prompt-injection phrasings, removal of document metadata, and an outlier test against the
document's own centroid. Flagged blocks are quarantined and logged; they never reach the index.

The chunker keeps headings as context rather than standalone chunks. Paragraphs are split into
sentences, and each chunk is stored with its heading and neighbouring sentences, so the index can
match a single sentence while the reader sees enough context to answer. Tables, code blocks and
figures stay whole. Overlapping chunks are removed at query time, so one passage is not shown
twice.

### 8.3 Retrieval over the table

Dense search runs inside LanceDB with a prefiltered `chunk_id IN (...)` clause when the user has
scoped the question to some documents, so a small selection still returns a full top-k. BM25 is
rebuilt in memory from the same table at startup and after each upload. Fusion weight
`hybrid_alpha` is 0.2 in the default and fast profiles: with the hashing embedder, keyword matching
is the more reliable signal, and at 0.5 a recommendations section that matched the query word
exactly was never retrieved.

---

## 9. The offline NCM arm

NCM is a hierarchical, coarse-to-fine summariser released with its own checkpoints. It was
evaluated as a separate arm and is not part of the serving path:

- It runs in its own virtual environment, with its own torch build, and the API never imports
  torch for it.
- A feasibility spike measured about 2.9 s per sample on CPU for XSum with a 512-token prefix.
- `scripts/ncm_eval.py` runs the checkpoint over a JSONL file of document–summary pairs and reports
  ROUGE. It was written but not yet run over a benchmark sample.

An earlier plan used NCM's internal entropy as a pre-retrieval oracle. This was not built: the
released generator returns no logits or entropy, so the signal would have needed a patch to
third-party code and calibration on data we do not yet have, and it would have put torch into
the serving process. NCM results are to be reported separately from RAG results, never pooled.

---

## 10. Operating profiles

One configuration file per profile sets the models and budgets:

- `default.yaml`: the fully offline profile with deterministic mock models, used by the tests.
- `mistral-cpu.yaml`: Mistral generation with a 300-second deadline, one retry, and the Mistral
  classifier enabled.
- `fast-cpu.yaml`: Qwen2.5-1.5B generation, one draft, no self-consistency samples, no retries, no
  LLM classifier, a 60-second deadline. This is the profile in use. Measured time to first token
  about 1 s; a full answer 11–16 s on the test machine.

Budgets bound every request: retrievals, regenerations, model calls and a wall-clock deadline. A
hard timeout wraps the pipeline so a stalled model cannot hold a request open.

---

## 11. Integration

The pieces communicate through typed boundaries:

- The pipeline depends on protocols (`LLM`, `RouterClient`), not on vendors. Swapping the
  generator or the router is a configuration change.
- The API streams stage events as server-sent events. Stage names (`classify`, `retrieve`,
  `draft`, `token`, `score`, `gate`, `verify`, `regenerate`) are the same in the trace, the log
  and the interface.
- The web interface (Next.js) keeps conversations and per-chat document scope in the browser. The
  scope is sent with each question as a list of source names, and the API restricts retrieval to
  those documents.

---

## 12. Limitations

1. **No calibration data.** We have not measured how well C predicts correctness, so no
   calibration error, Brier score or AUROC is reported. The thresholds are not set from data.
2. **Grounding is lexical.** It cannot tell a true statement from a false one that uses the
   document's words.
3. **The retrieval embedder is a hashing model.** It matches words, not meaning, so paraphrased
   questions retrieve poorly. A learned embedder was not integrated.
4. **Latency on CPU.** A full answer takes 11–16 s on the fast profile; the 3–5 s target was not
   reached with a 1.5B model plus the gate.
5. **Small evaluation.** The project's evaluation file has ten questions, and the seed corpus
   describes the system itself. Results on it are illustrations, not benchmarks.
6. **Not run:** the public benchmarks (TriviaQA, HotpotQA, NQ, FEVER) and the baselines (standard
   RAG, FLARE, DRAGIN, Self-RAG, AB-RAG).

---

## 13. Reproducing the pilot

```bash
cd backend
pip install -r requirements.txt            # plus torch from the CPU index
python -m scripts.download_model           # Mistral, RSI-Jev, NCM weights
python -m scripts.build_index              # seed corpus into the chunks table
CGSO_CONFIG=configs/fast-cpu.yaml python -m uvicorn cgso_rag.api.app:app --port 8000
python -m pytest -q                        # 122 tests
```

Hardware for the pilot: 32 GB RAM, no GPU, Windows 11.

---

## 14. Next steps

- Measure calibration on a labelled set: a public subset, or automatically generated questions
  whose gold answers are the source sentences, scored by token F1.
- Run the NCM arm over an XSum sample and report it separately.
- Replace the hashing embedder with a learned one and repeat the retrieval comparison.
- Remove the threshold slider override so the optimiser's values take effect.

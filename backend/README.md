# Pluto 2.0 — backend

One Python service that orchestrates the pipeline. FastAPI is a thin wrapper; the
pipeline is a plain package so the API and the experiments run the exact same code.

```
Question → QCC → retrieve (BM25 + dense, RRF) → draft → CCE (ETS/SCS/RSG) → CDG (RSI-Jev + thresholds) → act
                                                                                     ↓
                                                                            SQLite + JSONL trace → TSO
```

## Quickstart

```bash
python -m venv .venv
.venv\Scripts\activate            # Windows;  source .venv/bin/activate elsewhere
pip install -r requirements.txt
pip install torch --index-url https://download.pytorch.org/whl/cpu   # CPU build, see below
python -m scripts.build_index     # writes the LanceDB documents table to data/lancedb
uvicorn cgso_rag.api.app:app --reload --port 8000
```

Docs at `http://127.0.0.1:8000/docs`.

The default configuration runs fully offline: a deterministic extractive generator
(`mock`) and a deterministic routing model (`mock-router`). No GPU, no model download
and no API key are required to exercise the whole pipeline.

## Adding documents

Upload a document through the API. It is parsed, sanitized, chunked, embedded and searchable on the
next query, with no restart:

```bash
curl -F "file=@handbook.pdf" http://127.0.0.1:8000/ingest
curl http://127.0.0.1:8000/sources          # what is indexed
curl http://127.0.0.1:8000/security/log     # what was quarantined and why
```

Supported: PDF, DOCX, PPTX, HTML, TXT, MD, CSV, XLSX, PNG, JPG. Re-uploading the same file name
replaces its chunks. `POST /ingest` answers when the document is indexed; `POST /ingest/jobs`
returns a job id at once, and `GET /ingest/jobs/{id}` (or `/events`, server-sent) reports the stage
and page progress. The web app uses the job routes, because a scan takes seconds per page.

### How documents are read

Binary formats go through the document engine (`cgso_rag/ingest/engine.py`); text formats (MD,
TXT, HTML, CSV) are parsed directly.

- **Docling** reads PDF, DOCX, PPTX, XLSX and images: a layout model (reading order across
  columns, headings, captions, formulas, code), TableFormer for table cells, and a bounding box
  and page on every block.
- **RapidOCR (PP-OCRv6 medium)** reads every bitmap region: scanned pages, phone photos, and the
  text inside figures. Pictures embedded in Word and PowerPoint files go through the same image
  pipeline, so a pasted screenshot of a table is searchable. Each block records whether its text
  came from the text layer or from OCR, with the OCR confidence.
- **Visibility check** (`cgso_rag/ingest/visibility.py`): each PDF page is rendered with and
  without its text layer. Words that change no pixels (white text, text under an image or a
  filled shape, clipped or transparent text) and text under `sanitize.tiny_font_pt` are removed
  from the PDF before conversion and quarantined with the reason. White text on a dark banner
  changes pixels and is kept. A scanner's invisible OCR layer is replaced by our own OCR of the
  page and logged once as `replaced_by_ocr`. Word files get the same treatment for hidden,
  tiny and white runs.
- **Quality gate**: a document with no readable text is refused with the reason (for example
  "OCR found no text on any of its 3 pages") instead of being indexed as empty placeholders. The
  report lists how each page was read, and warns about pages whose OCR confidence is below
  `ingest.ocr_min_confidence`.

Weights (~0.9 GB) go to `models/docling`: `python -m scripts.download_model --only docling`.
Without that folder Docling downloads them to its own cache on first use. Measured on this
laptop (CPU): about 1.3 s per digital page and 9 to 15 s per scanned page. Figures are not
captioned yet; their caption and the text printed inside them are indexed.

The seed corpus in `data/corpus/corpus.jsonl` is loaded by `python -m scripts.build_index`. It is
replaced by that script only. Uploads are never touched by it.

Layer 1 (ingest) in order: file router -> visibility check (PDF, DOCX) -> document engine or text
parser (typed blocks) -> sanitizer (hidden text, injection phrasings, metadata stripped, semantic
outliers quarantined to `security_log`) ->
contextual proposition chunking (headings are context, paragraphs split into sentences wrapped with
heading and neighbours, tables/code/figures atomic) -> embedding -> LanceDB `chunks`.

Upload from the web app too: the **Documents** page (folder icon in the chat sidebar) has the same
upload, plus the indexed sources and the security log.

## Per-chat documents

Each chat has a document scope. In the web app the **Documents** control above the composer
shows it: upload a file there (it goes into the shared library and is selected for this chat),
tick documents from earlier uploads, or leave none ticked to search everything. The scope is sent
as `sources=` on `/query/stream` and `sources` on `/query`; retrieval only sees chunks of those
documents. `DELETE /sources/{name}` removes an uploaded document from the library (seed corpus
documents cannot be removed this way).

## Query classification

The rule classifier (QCC) labels every query from its wording, and rare entities force retrieval.
With `generation.provider: mistral` and `qcc.llm_classifier: true`, Mistral labels the query as well
(one short generation, at most 8 tokens). Its label replaces the rule label; the rule label is kept
in the trace when they differ. An unparseable reply falls back to the rule label.

## NCM and the pre-retrieval oracle

NCM is not in the serving path. Its released checkpoint is a summariser, and its generator returns no
logits or entropy, so the "NCM coarse entropy before retrieval" step described in the plan cannot be
computed from it without patching the vendored code. Adding that would also put torch into the API
process, which this README rules out. NCM stays an offline evaluation arm (`scripts/ncm_eval.py`).

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /query` | Answer a question; returns answer, action, C, signals, cost, `traceId` |
| `GET /query/stream` | Same, as SSE (`stage` events, then `result`) |
| `POST /ingest` | Upload a document (Layer 1) |
| `GET /sources` | Indexed sources and chunk counts |
| `GET /security/log` | Quarantined blocks and stripped metadata |
| `POST /feedback` | `{traceId, correct}` — feeds the threshold optimizer |
| `GET /thresholds` | Current per-class thresholds |
| `GET /health` | Provider names, index size, router reachability |

```bash
curl -X POST localhost:8000/query -H "Content-Type: application/json" \
  -d "{\"question\":\"How is the confidence score computed?\"}"
```

## What is real, what is pluggable

Real and tested: BM25, RRF fusion, dense cosine retrieval, entropy-trend and
self-consistency maths, lazy SCS, threshold gate, RSI-Jev fallback, cost budget,
LanceDB persistence (corpus + vectors, traces, feedback, thresholds), per-class threshold updates, SSE.

Pluggable behind one interface each:

| Component | Default | Production option |
| --- | --- | --- |
| `LLM` | `MockLLM` (extractive, simulated log-probs) | `MistralLLM` (Mistral-7B-Instruct-v0.3 on CPU, measured log-probs, `CGSO_LLM_PROVIDER=mistral`), `OllamaLLM`, `OpenAILLM` |
| `RouterClient` | `MockRouter` (deterministic probabilities) | `RSIJevHTTPRouter` (`CGSO_ROUTER_PROVIDER=http`, Jev-compatible server) or `RSIJevInProcessRouter` (`rsijev.Decider`, open weights) |
| Embeddings | `HashingEmbedder` (no torch) | swap the class; the `documents` table stores the vector width |

`entropy_source` is recorded on every generation: only providers that return real
token log-probabilities produce a *measured* ETS. Ollama and mock report `estimated`.

## Experiments

```bash
python -m scripts.run_experiment --dataset data/eval/sample.jsonl --out data/results/run.jsonl
python -m scripts.run_ablations --dataset data/eval/sample.jsonl --out data/results/ablations.jsonl
python -m scripts.make_tables data/results/ablations.jsonl --group variant
python -m scripts.fit_weights          # needs labelled requests
```

Experiment mode labels TSO with gold answers; the live demo labels it with explicit
feedback. The paper reports the former — say so in the text.

## Tests

```bash
pytest -q     # 69 tests
ruff check .
```

## Storage (LanceDB)

Everything the system writes lives in one LanceDB database at `data/lancedb/`:

| table | contents |
| --- | --- |
| `documents` | corpus text and dense embedding vectors (cosine search) |
| `requests` | one row per pipeline run, with the full trace as JSON |
| `feedback` | every correctness label and its source |
| `thresholds` | per-class thresholds the optimizer maintains |

BM25 is rebuilt in memory from the `documents` table at startup. The SQLite database and the
JSONL trace files from earlier versions are no longer read or written.

## Mistral-7B on CPU

```bash
python -m scripts.download_model --only mistral     # ~14 GB into models/mistral
CGSO_CONFIG=configs/mistral-cpu.yaml python -m uvicorn cgso_rag.api.app:app --port 8000
```

`configs/mistral-cpu.yaml` raises the request deadline to 300 s and caps answers at 128 tokens,
because one query takes roughly two to three minutes on a 32 GB CPU. Token log-probabilities come
from the model itself, so ETS is measured. The confidence thresholds were tuned on the mock model
and need recalibrating for Mistral before the gate's decisions mean anything.

## Configuration

`configs/default.yaml` holds thresholds, weights, budgets and provider settings.
Environment overrides: `CGSO_LLM_PROVIDER`, `CGSO_ROUTER_PROVIDER`, `CGSO_ROUTER_BASE_URL`,
`CGSO_ROUTER_MODEL`, `CGSO_ROUTER_CHECKPOINT`, `CGSO_SQLITE_PATH`, `CGSO_TRACE_DIR`, `CGSO_CONFIG`.

## NCM (offline evaluation arm)

`scripts/ncm_eval.py` runs the NCM-XSum checkpoint over a JSONL file of `{document, summary}` rows and
reports ROUGE, in the separate `.venv-ncm` environment. NCM is not used by the API.

The released NCM checkpoints are a standalone coarse-to-fine generator, not a drop-in for the
RAG stage. They run here on CPU — measured **2.88 s/sample** for XSum with a 512-token prefix —
but they are not in the serving path and the API never imports `torch`.

```bash
python -m venv .venv-ncm
.venv-ncm\Scripts\python -m pip install --index-url https://download.pytorch.org/whl/cpu torch
.venv-ncm\Scripts\python -m pip install numpy omegaconf hydra-core "transformers>=4.51" "huggingface_hub[cli]" regex rouge_score
git clone https://github.com/HazyResearch/ncm vendor/ncm
.venv-ncm\Scripts\hf download hazyresearch/ncm-checkpoints --include "xsum/*" --local-dir data/ncm/artifacts
.venv-ncm\Scripts\python scripts\ncm_spike.py
```

The repo's own `evaluate.py` requires CUDA; `scripts/ncm_spike.py` loads the same checkpoints
directly on CPU.

## RSI-Jev (routing)

The gate's routing model is [RSI-Jev](https://github.com/Shanghua-Gao/RSI-Jev) — an
open-weight, typed-decision model (code MIT, weights Apache-2.0) that speaks Jev's
API: a state plus typed questions (`noul`, `choice`, `score`), one forward pass,
probabilities for every option.

```bash
pip install "rsi-jev @ git+https://github.com/Shanghua-Gao/RSI-Jev"
rsi-jev serve v7.0-vl-4b --port 8000
# then in .env:
# CGSO_ROUTER_PROVIDER=http
# CGSO_ROUTER_BASE_URL=http://127.0.0.1:8000
```

The gate sends a `choice` question over the four actions; claim checks send a `noul`
question and compare `noul` against `router.claim_threshold`.

Two transports, no API key either way:

| provider | use |
| --- | --- |
| `http` | talks to `rsi-jev serve` on `POST /v1/systemone` (recommended; GPU host) |
| `inprocess` | `rsijev.Decider` in this process — works on CPU, but a 4B forward pass is slow |
| `mock` | deterministic default for tests, CI and the offline demo |

If the server is absent or slow, the adapter falls back to the rule gate within one
connect timeout, trips a 30-second breaker, and `/health` reports the reason in
`routerError`. A dead router costs ~0.5 s on the first request, not per gate pass.

## Deliberately excluded

Dropped from the original stack list because they add weight without adding
research value here: vLLM (Transformers/HF serving is enough for experiments),
bitsandbytes + CUDA (no GPU in the dev environment; the LLM interface is ready for
them), RAGAS (faithfulness is not computed yet), HuggingFace `datasets` (the
experiment runner reads JSONL), W&B/MLflow, Docker, PostgreSQL, and scikit-learn
(three weights are fitted with ~20 lines of numpy in `scripts/fit_weights.py`).

NCM is included, but as a separate offline arm — see above.

Optional extras that stay out of `requirements.txt`: `matplotlib` for figures, and
`faiss-cpu` / `sentence-transformers` if the corpus outgrows the numpy index.

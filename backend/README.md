# CGSO-RAG 2.0 — backend

One Python service that orchestrates the pipeline. FastAPI is a thin wrapper; the
pipeline is a plain package so the API and the experiments run the exact same code.

```
Question → QCC → retrieve (BM25 + dense, RRF) → draft → CCE (ETS/SCS/RSG) → CDG (Jev + thresholds) → act
                                                                                     ↓
                                                                            SQLite + JSONL trace → TSO
```

## Quickstart

```bash
python -m venv .venv
.venv\Scripts\activate            # Windows;  source .venv/bin/activate elsewhere
pip install -r requirements.txt
python -m scripts.build_index     # writes data/indexes
uvicorn cgso_rag.api.app:app --reload --port 8000
```

Docs at `http://127.0.0.1:8000/docs`.

The default configuration runs fully offline: a deterministic extractive generator
(`mock`) and a deterministic routing model (`mock-jev`). No GPU, no API key and no
model download are required to exercise the whole pipeline.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /query` | Answer a question; returns answer, action, C, signals, cost, `traceId` |
| `GET /query/stream` | Same, as SSE (`stage` events, then `result`) |
| `POST /feedback` | `{traceId, correct}` — feeds the threshold optimizer |
| `GET /thresholds` | Current per-class thresholds |
| `GET /health` | Provider names, index size, Jev reachability |

```bash
curl -X POST localhost:8000/query -H "Content-Type: application/json" \
  -d "{\"question\":\"How is the confidence score computed?\"}"
```

## What is real, what is pluggable

Real and tested: BM25, RRF fusion, dense cosine retrieval, entropy-trend and
self-consistency maths, lazy SCS, threshold gate, Jev fallback, cost budget,
SQLite/JSONL persistence, per-class threshold updates, SSE.

Pluggable behind one interface each:

| Component | Default | Production option |
| --- | --- | --- |
| `LLM` | `MockLLM` (extractive, simulated log-probs) | `OllamaLLM` (`CGSO_LLM_PROVIDER=ollama`), `OpenAILLM` for any OpenAI-compatible endpoint with log-probs |
| `JevClient` | `MockJev` (deterministic probabilities) | `HttpJev` (`CGSO_JEV_PROVIDER=http`), disk-cached with a 2 s timeout and rule fallback |
| Embeddings | `HashingEmbedder` (no torch) | swap the class; the index format is unchanged |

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
pytest -q     # 51 tests
ruff check .
```

## Configuration

`configs/default.yaml` holds thresholds, weights, budgets and provider settings.
Environment overrides: `CGSO_LLM_PROVIDER`, `CGSO_JEV_PROVIDER`, `CGSO_JEV_BASE_URL`,
`CGSO_JEV_MODEL`, `CGSO_SQLITE_PATH`, `CGSO_TRACE_DIR`, `CGSO_CONFIG`.

## NCM (offline evaluation arm)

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

## Secrets

Copy `.env.example` to `.env` (git-ignored) and set `JEV_API_KEY` for the live routing model.
The config loads it at import time; keys are never sent to the browser.

Jev is a **decisions** model, not a chat model. It is served from
`POST https://openrouter.ai/api/alpha/decisions` with typed questions (`choice` for the gate,
`noul` for claim support); `/chat/completions` rejects it with a 400. The adapter sends those
payloads directly. If the account has no credits the endpoint returns 402, the adapter trips a
60-second circuit breaker, and the gate falls back to thresholds — `/health` shows the reason in
`jevError`.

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

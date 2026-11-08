# CGSO-RAG 2.0 — backend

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
python -m scripts.build_index     # writes data/indexes
uvicorn cgso_rag.api.app:app --reload --port 8000
```

Docs at `http://127.0.0.1:8000/docs`.

The default configuration runs fully offline: a deterministic extractive generator
(`mock`) and a deterministic routing model (`mock-router`). No GPU, no model download
and no API key are required to exercise the whole pipeline.

## Endpoints

| Endpoint | Purpose |
| --- | --- |
| `POST /query` | Answer a question; returns answer, action, C, signals, cost, `traceId` |
| `GET /query/stream` | Same, as SSE (`stage` events, then `result`) |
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
SQLite/JSONL persistence, per-class threshold updates, SSE.

Pluggable behind one interface each:

| Component | Default | Production option |
| --- | --- | --- |
| `LLM` | `MockLLM` (extractive, simulated log-probs) | `OllamaLLM` (`CGSO_LLM_PROVIDER=ollama`), `OpenAILLM` for any OpenAI-compatible endpoint with log-probs |
| `RouterClient` | `MockRouter` (deterministic probabilities) | `RSIJevHTTPRouter` (`CGSO_ROUTER_PROVIDER=http`, Jev-compatible server) or `RSIJevInProcessRouter` (`rsijev.Decider`, open weights) |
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
Environment overrides: `CGSO_LLM_PROVIDER`, `CGSO_ROUTER_PROVIDER`, `CGSO_ROUTER_BASE_URL`,
`CGSO_ROUTER_MODEL`, `CGSO_ROUTER_CHECKPOINT`, `CGSO_SQLITE_PATH`, `CGSO_TRACE_DIR`, `CGSO_CONFIG`.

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

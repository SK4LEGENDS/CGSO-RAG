# Plan — Jev (live) and NCM (offline, CPU)

**Status:** NCM CPU spike passed; Jev adapter implemented against the real endpoint — live calls blocked by zero account credits
**Target:** `backend/` plus a small UI change
**Verified sources:** arXiv:2610.14162, arXiv:2609.37647, `HazyResearch/ncm` README, `hazyresearch/ncm-checkpoints` (file API), OpenRouter `typesafe/jev-1.13`

### Decisions locked (2026-11-08)

| Decision | Choice |
| --- | --- |
| NCM | **Real checkpoints only** — no scaffold, no substitution |
| Hardware | **CPU only** |
| Jev | **Key available, generous budget** |

Real NCM weights cannot serve live traffic on CPU, so the work splits cleanly:

- **Jev is delivered end-to-end now.** It is an HTTP call; it runs here and now, and it is the part that changes the gate the demo actually uses.
- **NCM is delivered as an offline, reproducible evaluation arm** with a hard CPU feasibility gate. The API never imports `torch`.

---

## 0. The correction that shapes everything

Your spec places NCM at "M2 — Stage 1 (Coarse)" inside the RAG pipeline, ahead of Mistral.

The actual NCM (arXiv:2610.14162) is a **standalone text generator**: a multiscale residual VQ tokenizer encodes text into a hierarchy of discrete codes and a transformer predicts that hierarchy level-by-level in parallel. The released checkpoints are per-task generators — **XSum, WMT14 De–En, Sudoku, LM1B, TinyStories, OpenWebText**. There is no RAG checkpoint, no instruction-following checkpoint, and no arbitrary-context conditioning hook.

It cannot be dropped in front of Mistral, and it cannot answer open-domain questions. So "enable NCM in the pipeline" is not a configuration change; it is a research question. With the scaffold option off the table, NCM becomes an **offline comparison over its own task domain**, and the pipeline keeps its current generator.

The paper sentence must be: *"NCM is evaluated offline on its supported summarisation task, over retrieved evidence, with a CPU throughput measurement"* — not *"NCM is used as the RAG generator"*.

---

## 1. What each artifact actually provides

### NCM

| Fact | Consequence |
| --- | --- |
| Coarse-to-fine discrete levels, one forward pass per level | Genuine, but only inside NCM's own decoder |
| Checkpoints: XSum, WMT14, Sudoku, LM1B, TinyStories, OWT | XSum is the only task shaped like our pipeline |
| Measured sizes: XSum ≈ 654 MB, LM1B-small ≈ 690 MB | Fits RAM/disk; CPU throughput is the open question |
| MIT licence; install is `git clone` + `pip install -r requirements.txt` (not `pip install git+…`) | Vendored in an isolated venv |
| Python ≥ 3.10, CUDA PyTorch recommended | CPU wheels supported but slow; no GPU here |

### Jev

| Fact | Consequence |
| --- | --- |
| Does not generate text: state + typed questions → option choice, rubric position, or probability | Exactly our gate and claim-check usage |
| `jev-1.13.0`; OpenRouter ID `typesafe/jev-1.13` | Config + cache-key value |
| Probabilities are calibrated | Supports selective-prediction reporting |
| Binary probabilities need tuned thresholds (paper: F1 0.50 → 0.75 on UNFAIR-ToS) | Claim threshold must be calibrated, not guessed |
| Repeats actions that had no effect in sequential tasks | Gate needs a no-progress guard, not only a budget |

---

## 2. Where each one lands

**Jev — in the request path** (`core/gate.py`, `core/jev.py`):

```
draft → CCE → gate.decide ──► JevClient (HTTP, 2 s, cached)
                              ├── allowed actions from thresholds
                              ├── argmax within allowance
                              └── fallback to rule gate + trace note
```

**NCM — never in the request path** (`scripts/ncm_eval.py` + `core/ncm.py`, imported only there):

```
data/eval/xsum.jsonl ─► retrieved evidence ─► NCM-XSum (CPU) ─► summary
                                                        └──► JSONL: ROUGE, C, wall clock
```

The API's `/health` reports `ncm: { mode: "none", loaded: false }` so the absence is explicit rather than ambiguous.

---

## 3. NCM offline arm

### Spike result — feasible (measured 2026-11-08)

The CUDA lock-in in the repo is in `evaluate.py` / `scripts/eval_shard.py` (`.cuda()`, `map_location="cuda"`, `device="cuda"`), not in the model: `common.py` already guards FlexAttention behind a feature flag that the XSum config leaves off (`use_flex_attention: false`). A CPU loader using the model classes directly works.

| Measurement | Value |
| --- | --- |
| Environment | `torch 2.15.0+cpu`, `transformers 5.22.2`, Python 3.12, no CUDA |
| VQ-VAE tokenizer | 60.6 M params, loads in 6.5 s |
| NextConcept generator | 88.0 M params, loads in 1.0 s |
| Checkpoint sizes | generator 338 MB, tokenizer 286 MB |
| **Generation** | **2.88 s/sample** at 512-token prefix |
| Output | coherent summary-shaped text |

That lands in the **≤ 20 s/sample** tier, so the arm targets **50 samples** (~3 min of generation) and can report ROUGE with meaningful intervals.

The reproducible script is `backend/scripts/ncm_spike.py`; the isolated environment is `backend/.venv-ncm` (git-ignored), with artifacts under `backend/data/ncm/artifacts/`.

### Isolation

- New venv `backend/.venv-ncm` with **CPU** torch:
  `pip install torch --index-url https://download.pytorch.org/whl/cpu`, then clone `HazyResearch/ncm` and install its `requirements.txt` (adjusting any CUDA pins).
- Artifacts in `data/ncm/artifacts/<task>/`, git-ignored; fetch with
  `hf download hazyresearch/ncm-checkpoints --include "xsum/*" --local-dir data/ncm/artifacts`.
- `core/ncm.py` exposes `load(task, device="cpu")`, `generate(input_text)`, `level_entropies()`. No FastAPI import, no `torch` in the serving venv.

### The experiment

XSum is the only checkpoint whose input is a document and output prose — the closest honest analogue to "summary of retrieved evidence":

1. 25–50 items from an XSum test split (public dataset file), each with gold summary.
2. Concatenate the top-k retrieved passages for the item as the input document.
3. Generate with NCM-XSum; record wall clock, tokens, level entropies, and the same CCE signals.
4. Score ROUGE-1/2/L against the gold summary; write JSONL for `make_tables.py`.

### CPU feasibility gate (go / no-go before spending a day on the arm)

| Measured generation time | Action |
| --- | --- |
| ≤ 20 s/sample | 25–50 samples, report ROUGE with bootstrap intervals — **measured 2.88 s, taking 50** |
| 20–90 s/sample | 10–15 samples, label it a feasibility study |
| > 90 s/sample | Stop, publish the throughput measurement, keep the adapter for a future GPU run |

### Explicitly out of scope

NCM in the live demo, NCM as the RAG generator, NCM fine-tuning, WMT/Sudoku arms (same adapter, no additional insight for this system).

---

## 4. Jev integration design

The adapter already exists (`HttpJev`: disk cache, 2 s timeout, retries, rule fallback). What changes:

### 4.1 The API is not chat-completions (confirmed against the live service)

The first probe settled this: `POST /chat/completions` with `typesafe/jev-1.13` returns
`400 — "typesafe/jev-1.13 is a decisions model and cannot be used with the chat/completions endpoint. Use the /api/alpha/decisions endpoint instead."`

The real endpoint is `POST https://openrouter.ai/api/alpha/decisions` (note: not under `/v1`), with typed questions and a free-form state:

```jsonc
{
  "model": "typesafe/jev-1.13",
  "questions": {
    "action": {
      "type": "choice",                       // choice | noul | score | box
      "instructions": "Choose the next action for the decision gate.",
      "criteria": { "accept": "...", "re-retrieve": "...", "verify": "...", "regenerate": "..." }
    }
  },
  "state": { "question": "...", "confidence": 0.64, "signals": {...}, "thresholds": {...} }
}
```

Response: `{"answers": {"action": {"type": "choice", "choice": "verify", "confidence": 0.7, "probabilities": {...}}}, "usage": {...}}`

Claim checks use a `noul` question instead of a chat prompt:

```jsonc
{ "questions": { "claim_support": { "type": "noul", "instructions": "Is the claim fully supported by the evidence?" } },
  "state": { "claim": "...", "evidence": [{ "id": "...", "title": "...", "text": "..." }] } }
// answer: {"type": "noul", "noul": 0.82, "confidence": 0.9}
```

The adapter now builds exactly these payloads (`core/jev.py`), parses `probabilities` (falling back to `choice` + `confidence` when absent), and uses `noul` against `jev.claim_threshold`.

### 4.2 Current blocker: the account has no credits

Every call returns **402 Payment Required** — `"Insufficient credits. This account never purchased credits."` The key is valid (verified via `/api/v1/key`, free tier, usage 0), but paid models cannot run on a zero balance.

The degradation path is already verified end-to-end: with `CGSO_JEV_PROVIDER=http`, `/query` returns a valid answer with `gateSource: "rules"`, and `/health` reports the 402 in `jevError`. A 60-second circuit breaker stops repeated attempts.

**Adding credits at https://openrouter.ai/settings/credits is the only thing between here and live Jev.** After that, `scripts/jev_probe.py` and the calibration sweep run unchanged.


### 4.2 Gate semantics (unchanged)

Thresholds bound the allowed actions; Jev ranks inside that set. New trace fields: `constrained` (Jev's top choice was vetoed), `cached`, `latencyMs`.

### 4.3 New safeguards

- **No-progress guard:** if the gate selects the same action twice for a near-identical state in one request, force the rule gate and record it. Directly motivated by the paper's repeated-action finding.
- **Budget:** `max_jev_calls_per_request: 6` (1 gate + ≤5 claims), tracked in `Cost.jevCalls`, separate from the LLM budget.
- **Cache key:** model id + template version + canonical state; template edits invalidate cleanly.
- **Failure:** timeout/error → rule gate, `fallback: true`, logged; never a 5xx.

### 4.4 Calibration

`scripts/calibrate_jev.py`:
1. Build a claim dev set from the corpus (true claims from passages, false claims by entity/number swap).
2. Score every claim with Jev, sweep the support threshold, pick max F1.
3. Write `jev.claim_threshold` to config and emit a report: threshold sweep, ECE, coverage–accuracy curve.

This turns the paper's warning ("binary probabilities need tuned thresholds") into a measured result instead of a default.

---

## 5. Schema and API changes

Only Jev and cost fields are added to the live response:

```jsonc
"gate": {
  "source": "jev",
  "probabilities": { "accept": 0.11, "re-retrieve": 0.52, "verify": 0.29, "regenerate": 0.08 },
  "constrained": true,
  "cached": true,
  "latencyMs": 118
},
"cost": { "jevCalls": 2, "...": "existing fields" },
"model": "qwen3:8b"
```

- `Cost` gains `jevCalls`.
- `/health` gains `ncm: { mode, loaded }` and `jev: { model, reachable, claimThreshold }`.
- No new endpoints. SSE stages unchanged.
- UI: a small Jev block in the confidence panel (probabilities, model id, cached/latency) and a "rules" badge when the fallback fired.

---

## 6. Configuration

```yaml
jev:
  provider: http              # http | mock
  base_url: https://openrouter.ai/api/v1
  model: typesafe/jev-1.13
  timeout_s: 2.0
  claim_threshold: 0.50       # replaced by scripts/calibrate_jev.py
  max_calls_per_request: 6
  no_progress_guard: true
  cache_dir: data/jev_cache

ncm:
  provider: none              # none | xsum   (offline scripts only)
  artifacts_dir: data/ncm/artifacts
  device: cpu
  levels: null                # from the checkpoint config.yaml
```

Env: `JEV_API_KEY` (or `OPENROUTER_API_KEY`). Add `.env` loading via `python-dotenv` so the key never needs to be exported per shell. `backend/.env` is git-ignored.

---

## 7. Phases

| # | Phase | Work | Done when |
| --- | --- | --- | --- |
| 0 | Jev probe (0.5 d) | Live call with the key; confirm payload shape, latency, cost; pin the model id | **DONE — decisions endpoint + typed questions confirmed; account is at 0 credits (402)** |
| 1 | Jev production (1 d) | Real payloads, `noul` claim path, cache versioning, circuit breaker, health error, tests with a mock transport | **Adapter done (9 tests)**; no-progress guard + `jevCalls` telemetry still open |
| 2 | Calibration (0.5 d) | Claim dev set, threshold sweep, ECE, coverage–accuracy | **Blocked on credits**; script can be written now, run later |
| 3 | NCM spike (0.5–1 d) | Separate venv, CPU torch, clone repo, download XSum + LM1B-small, time generation, measure RAM | **DONE — 2.88 s/sample, 88 M params, CPU** |
| 4 | NCM arm (1–2 d, conditional) | `core/ncm.py`, `scripts/ncm_eval.py`, XSum over retrieved evidence, ROUGE, JSONL | One table row with 50 samples and a throughput figure |
| 5 | Evaluation + docs (1 d) | Ablations `jev_mock` / `jev_real` / `rule_gate`; NCM table; README updates | `run_ablations` covers all three; docs describe the CPU limit |
| 6 | UI (0.5 d) | Jev probabilities block, fallback badge | Browser smoke test updated |

Total ≈ 4–5 days, with Phase 4 conditional on Phase 3.

---

## 8. Evaluation plan

**Jev**
- Gate agreement: real Jev vs rule gate per query class.
- Action distribution and accuracy-by-action on the labelled set.
- Selective prediction: accuracy at coverage levels using Jev's calibrated probabilities.
- Latency and cost per answer; cache hit rate.
- Ablations: `jev_mock`, `jev_real`, `rule_gate`.

**NCM (separate table, never pooled with RAG QA)**
- ROUGE-1/2/L vs gold summaries.
- Seconds per sample on CPU, peak RAM.
- Level entropy trajectory (the coarse-to-fine signal NCM exposes).

**Honesty constraints**
- NCM is offline and CPU-measured; say so.
- TSO labels are gold in experiments, feedback in the demo.
- No claim that NCM improves RAG answer quality.

---

## 9. Risks

| Risk | Mitigation |
| --- | --- |
| CPU inference too slow | §3 gate; publish the measurement; keep the adapter for GPU later |
| NCM repo pins CUDA torch on Windows | Separate venv, CPU wheels, override pins; WSL2 as fallback |
| Windows has no `hf` CLI | `pip install huggingface_hub[cli]`, or download via the Hub API |
| Jev payload differs from the paper description | Phase 0 probe; adapter-only change |
| Jev latency in the request path | 2 s cap, disk cache, fallback |
| Jev cost | Cap per request, log `jevCalls`, cache identical states |
| Secret handling | `.env` only, git-ignored, never in the client bundle |
| Reviewers reading "NCM" as the generator | Explicit wording in §0 and the README |

---

## 10. What I need to start

1. **Credits on the OpenRouter account** — https://openrouter.ai/settings/credits. The key is valid but the balance is zero, so every Jev call 402s. This is the only blocker for live routing and calibration.
2. NCM sample budget is settled at **50 XSum samples** (measured 2.88 s/sample, ~3 min).
3. Optional: confirm the XSum interpretation — "NCM summarises retrieved evidence", not "NCM answers questions".

Until credits land, the unblocked work is the NCM arm (`core/ncm.py`, `scripts/ncm_eval.py`) and the Jev telemetry (`jevCalls`, no-progress guard), both of which need no live calls.


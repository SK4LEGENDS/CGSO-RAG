# Plan — RSI-Jev (routing) and NCM (offline)

**Status:** RSI-Jev integrated and tested; NCM CPU arm pending
**Replaces:** the previous Jev plan — the paid/closed client and every reference to it are removed

### Decisions locked

| Decision | Choice |
| --- | --- |
| Routing model | **RSI-Jev**, open weights (Apache-2.0), Jev-compatible API |
| NCM | **Real checkpoints only**, offline |
| Hardware | **CPU only** |

---

## 0. What changed

`typesafe/jev-1.13` is a closed, paid decisions model, and the OpenRouter account had
zero credits, so the live path could never run. [RSI-Jev](https://github.com/Shanghua-Gao/RSI-Jev)
is an open-weight alternative that **speaks the same typed-decision API**, so the gate
keeps its semantics while the dependency becomes local and free.

Verified against the project:

| Fact | Value |
| --- | --- |
| Code | MIT — github.com/Shanghua-Gao/RSI-Jev |
| Weights | Apache-2.0 — HF `shgao/rsi-jev-*` |
| API | `POST /v1/systemone`, same `answers` shapes as Jev |
| Question types | `noul` (probability), `choice` (option + probabilities), `score` (rubric index) |
| Releases | v7.0-VL 4B (Decision Index 0.3: 60.63), 3B, 27B; text-only 2B/0.8B |
| Serving | `rsi-jev serve v7.0-vl-4b --port 8000`; alias `jev-latest` |
| Python | `from rsijev import Decider; d.decide(state, questions)` |

Note the license split: **code is MIT, weights are Apache-2.0**. Both are permissive;
the paper should state each correctly rather than calling the project "Apache 2.0".

---

## 1. What was removed

- `backend/cgso_rag/core/jev.py` — the OpenRouter Alpha.Decisions client.
- `backend/scripts/jev_probe.py` — the live probe.
- `backend/tests/test_jev_http.py` — replaced by `tests/test_rsi_jev.py`.
- `JevConfig`, `CGSO_JEV_*` env vars, `jev:` config block, `JEV_API_KEY` in `.env`.
- `MockJev` / `HttpJev` / `JevUnavailable`; `gate_source` no longer says `"jev"`.

`grep -ri jev` now only matches RSI-Jev names, the `jev-latest` alias and the
Jev-compatibility wording.

---

## 2. Integration

```
draft → CCE → gate.decide ──► RouterClient
                              ├── MockRouter          (deterministic default)
                              ├── RSIJevHTTPRouter    (rsi-jev serve, /v1/systemone)
                              └── RSIJevInProcessRouter (rsijev.Decider, optional)
                              └── fallback: rule gate + trace note
```

- **Gate question:** `choice` with the four actions and one-line criteria.
- **Claim question:** `noul`, thresholded by `router.claim_threshold` (default 0.5, to be calibrated).
- **Caching:** every response cached on disk by model + endpoint + template + state.
- **Timeouts:** 2 s request cap, 0.5 s connect; retries only for stalled reads, never for an absent server.
- **Breaker:** a transport failure blocks the router for 30 s, so one dead server costs ~0.5 s once per request window, not once per gate pass.
- **Health:** `GET /health` reports `router`, `routerModel`, `routerReachable`, `routerError`.

Verified live with a deliberately absent server: `/query` returned `gateSource: "rules"` in **557 ms** and `/health` reported `ConnectTimeout`.

### Configuration

```yaml
router:
  provider: mock            # mock | http | inprocess
  base_url: http://127.0.0.1:8000
  model: jev-latest         # alias accepted by `rsi-jev serve`
  checkpoint: v7.0-vl-4b    # in-process transport
  effort: auto
  device: cpu
  timeout_s: 2.0
  claim_threshold: 0.5
  cache_dir: data/router_cache
```

### The CPU constraint

RSI-Jev's 4B checkpoint is a GPU model (median 42 ms on an H200 at `high`). On this
machine there is no GPU, so:

- the **default stays `mock`** — deterministic, instant, and honest about being a stand-in;
- `provider: inprocess` is available for experiments with the 2B/0.8B text releases, but a
  CPU forward pass will be seconds, not milliseconds;
- the demo path is `provider: http` pointed at a GPU host running `rsi-jev serve`.

The gate semantics are identical in all three cases, which is the point of the abstraction.

---

## 3. NCM (offline arm) — unchanged

NCM has no RAG checkpoint; it is a standalone coarse-to-fine generator. It runs offline
on CPU, measured at **2.88 s/sample** (88 M-parameter generator, 338 MB + 286 MB checkpoints).

- `backend/scripts/ncm_spike.py` reproduces the measurement.
- Isolated `.venv-ncm`, vendored `vendor/ncm`, artifacts in `data/ncm/` (all git-ignored).
- The arm: retrieved evidence → NCM-XSum summary → ROUGE against gold, 50 samples (~3 min).
- The API never imports `torch`.

---

## 4. Next steps

| # | Work | Status |
| --- | --- | --- |
| 1 | Swap the client, delete the paid path, config + schema + docs | **done** (61 tests, ruff clean) |
| 2 | `scripts/calibrate_router.py` — claim dev set, threshold sweep, ECE | next |
| 3 | NCM arm — `core/ncm.py`, `scripts/ncm_eval.py`, 50 XSum samples | next |
| 4 | Ablations: `router_mock` / `router_real` / `rule_gate` | after 1–3 |
| 5 | UI: show router probabilities and the fallback badge | optional |

Calibration can run entirely against `mock` for the harness, then be re-run against
`http` once a served model is available.

---

## 5. Evaluation plan

- Gate agreement: RSI-Jev vs the rule gate per query class.
- Selective prediction from calibrated probabilities (accuracy at coverage).
- Claim threshold sweep with ECE, written back to config.
- Cost: router latency, cache hit rate, fallback rate.
- Ablations: `router_mock`, `router_real`, `rule_gate`.
- NCM reported separately on its own task, never pooled with RAG QA.

---

## 6. Risks

| Risk | Mitigation |
| --- | --- |
| No GPU to serve RSI-Jev | mock default; `http` against a GPU host; in-process only for experiments |
| CPU latency for in-process 4B | use 2B/0.8B text checkpoints or keep it offline |
| Router unavailable in the demo | 30 s breaker + rule fallback, surfaced in `/health` |
| Threshold tuned on mock ≠ tuned on real | recalibrate against the served model; record the release name |
| License misstatement | code MIT, weights Apache-2.0 — state both |

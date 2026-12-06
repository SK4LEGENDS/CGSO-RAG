# Experimental log: CGSO-RAG / Pluto 2.0

All numbers below were measured. Sources: backend/data/bench/metrics.json and retrieval.json (benchmark run 2026-12-05, scripts/benchmark.py), backend/training/README.md (Reader rounds), backend/data/results/ncm_xsum_200.log (NCM).

## 1. Hardware and software
- Laptop: AMD Ryzen AI Max+ 392 (12 cores / 24 threads), 32 GB RAM, AMD Radeon 8060S integrated GPU, no discrete GPU, Windows 11.
- Pluto V1.0 served by llama.cpp (Vulkan backend, GGUF Q4_K_M). RSI-Jev runs in-process on the CPU. Storage: LanceDB. API: FastAPI + SSE. UI: Next.js 15 / React 19.
- llama.cpp throughput for Pluto V1.0 (Q4_K_M): Vulkan iGPU 3,910 prompt tokens/s and 127 generated tokens/s; CPU only 438 and 41.
- 167 automated tests pass.
- Decoding is greedy; self-consistency samples use temperature 0.7.

## 2. Benchmark setup
- 610 questions: 300 sampled from SQuAD 2.0 dev (answerable and unanswerable), 300 from HotpotQA validation (distractor setting), 10 questions on the project's own corpus. Sampling seed 5.
- One shared index of 4,205 passages: every paragraph of the sampled SQuAD articles, the ten distractor paragraphs of each HotpotQA question, and the seed corpus.
- Four systems, same index, same Reader (Pluto V1.0 round 2), same hardware:
  - **Reader only**: Pluto V1.0 with no retrieval (closed book).
  - **Always retrieve**: standard RAG, top-5 for every question, answer once, no gate.
  - **CGSO-RAG (rules)**: full pipeline with the rule gate (RSI-Jev switched off).
  - **CGSO-RAG**: full pipeline with the RSI-Jev gate.
- Metrics: EM and token F1 with official SQuAD/HotpotQA normalisation; refusal rates; citation precision (cited passages that are gold supporting passages); AUROC, ECE (10 bins), Brier score of C on first drafts; accuracy at coverage; retrievals, model calls, tokens, latency.
- No confidence intervals or significance tests were computed. Single run per system.

## 3. Answer quality (percent)

| Metric | Reader only | Always retrieve | CGSO-RAG (rules) | CGSO-RAG |
|---|---|---|---|---|
| SQuAD 2.0 exact match | 25.3 | 67.7 | 70.7 | 70.3 |
| SQuAD 2.0 token F1 | 29.0 | 70.6 | 73.6 | 73.2 |
| HotpotQA exact match | 3.0 | 36.0 | 36.0 | 36.0 |
| HotpotQA token F1 | 9.9 | 44.6 | 44.5 | 44.5 |
| Own-corpus accuracy (10 questions) | 0.0 | 70.0 | 60.0 | 60.0 |
| Citation precision | n/a | 73.1 | 74.5 | 74.4 |
| Unanswerable questions refused (higher better) | 51.0 | 69.8 | 75.8 | 75.2 |
| Answerable questions wrongly refused (lower better) | 16.1 | 7.2 | 11.5 | 11.5 |

## 4. Cost per question (means unless stated)

| Metric | Reader only | Always retrieve | CGSO-RAG (rules) | CGSO-RAG |
|---|---|---|---|---|
| Retrievals | 0.00 | 1.00 | 1.45 | 1.11 |
| Questions with no extra retrieval (%) | 100 | 100 | 54.9 | 89.2 |
| Model calls | 1.00 | 1.00 | 3.86 | 2.83 |
| Tokens generated | 28.8 | 8.6 | 38.2 | 28.8 |
| Time to first token, median (s) | 0.15 | 0.56 | 0.48 | 0.52 |
| End-to-end latency, median (s) | 0.41 | 0.66 | 1.41 | 1.86 |
| End-to-end latency, p95 (s) | 0.97 | 0.90 | 3.49 | 5.33 |
| Questions that hit the budget (%) | 0.0 | 0.0 | 40.0 | 6.4 |

Observation: at equal accuracy the RSI-Jev gate needs 24% fewer retrievals (1.11 vs 1.45) and 27% fewer model calls (2.83 vs 3.86) than the rule gate and hits the budget far less often (6.4% vs 40%), but is slower at the median (1.86 s vs 1.41 s) because each RSI-Jev decision takes ~0.8 s on the CPU.

## 5. Calibration of C (CGSO-RAG first drafts that were not refusals, n = 474)
- Base accuracy of these drafts: 49.4%.
- AUROC of C for right vs wrong: 0.699. ECE (10 bins): 0.057. Brier: 0.223.
- Accuracy when keeping the 50% most confident drafts: 64.6%; keeping 80%: 57.0%.
- Share of drafts that cleared theta_high (accepted): 1.5%; their accuracy 71.4%.

Reliability bins (C range: count, mean C, accuracy):
| Bin | Count | Mean C | Accuracy |
|---|---|---|---|
| 0.0–0.1 | 0 | – | – |
| 0.1–0.2 | 1 | 0.144 | 0.000 |
| 0.2–0.3 | 23 | 0.261 | 0.044 |
| 0.3–0.4 | 135 | 0.358 | 0.326 |
| 0.4–0.5 | 75 | 0.446 | 0.480 |
| 0.5–0.6 | 63 | 0.553 | 0.619 |
| 0.6–0.7 | 77 | 0.651 | 0.584 |
| 0.7–0.8 | 95 | 0.744 | 0.695 |
| 0.8–0.9 | 5 | 0.818 | 0.600 |
| 0.9–1.0 | 0 | – | – |

## 6. Per-signal analysis (first drafts)

| | TC (token conf.) | SCS (self-consistency) | GRD (grounding) | RSG (retrieval gap) |
|---|---|---|---|---|
| n | 474 | 395 | 474 | 474 |
| Mean when right | 0.913 | 0.436 | 0.927 | 0.073 |
| Mean when wrong | 0.839 | 0.272 | 0.898 | 0.065 |
| AUROC of the signal alone | 0.709 | 0.643 | 0.521 | 0.548 |
| AUROC of C without this signal | 0.666 | 0.712 | 0.688 | 0.697 |

Observations: token confidence carries most of C's discrimination (removing it drops AUROC from 0.699 to 0.666). Removing SCS raises AUROC to 0.712, so the hand-set weights are not optimal and should be refitted. Grounding and RSG are near chance on their own. RSG values are small (hashing embedder).

## 7. Gate behaviour (first gate decision per CGSO-RAG answer; 77.7% of questions reached the gate, refusals do not)

| | Accept | Re-retrieve | Verify | Regenerate |
|---|---|---|---|---|
| Share of questions (%) | 0.0 | 0.0 | 66.7 | 11.0 |
| Count | 0 | 0 | 407 | 67 |
| First-draft accuracy (%) | – | – | 55.0 | 14.9 |
| Final accuracy after action (%) | – | – | 55.0 | 26.9 |
| Wrong drafts fixed (%) | – | – | 0.0 | 22.8 |
| Right drafts broken (%) | – | – | 0.0 | 50.0 |
| Decided by RSI-Jev (%) | – | – | 100 | 100 |
| RSI-Jev agrees with rule gate (%) | – | – | 46.9 | 100 |
| Gate time, median (ms) | – | – | 805 | 793 |

Observations: with thresholds set before Pluto V1.0 existed, the gate never accepted and never re-retrieved. Verify left accuracy unchanged because answers are short: 0.45 checkable claims per verified answer; 84.9% of checked claims were judged supported; 4.8% of answers were shown as "unverified" (427 answers went to verify). Regeneration raised accuracy in its band from 14.9% to 26.9%.

## 8. Per query class (CGSO-RAG run; learned thresholds after replaying all gold labels through TSO)

| | Simple | Factoid | Multi-hop | Open-ended |
|---|---|---|---|---|
| Questions | 1 | 403 | 26 | 180 |
| Final accuracy (%) | 100 | 59.8 | 69.2 | 47.8 |
| Mean C of first draft | 0.144 | 0.526 | 0.497 | 0.523 |
| Retrievals per question | 1.00 | 1.09 | 1.35 | 1.11 |
| Learned theta_high | 0.72 | 0.89 | 0.66 | 0.95 |
| Learned theta_mid | 0.43 | 0.64 | 0.52 | 0.62 |
| Learned theta_low | 0.225 | 0.395 | 0.35 | 0.37 |

## 9. Threshold learning (offline replay)
Gold labels fed to TSO in random order (324-label stream); rule gate scored on 150 held-out first drafts; retrievals simulated.

| Stage | Accepted accuracy | Accepted share | Retrievals / question |
|---|---|---|---|
| Before feedback | 100% | 1.3% | 1.57 |
| After 50 labels | 100% | 1.3% | 1.59 |
| After 200 labels | – (none accepted) | 0.0% | 1.56 |
| After 324 labels | – (none accepted) | 0.0% | 1.60 |

Observation: with mostly wrong-or-borderline drafts, TSO raised theta_high for factoid and open-ended classes, so accepted share fell to zero. Threshold learning did not help in this setting.

## 10. Retrieval (451 answerable questions with gold passages; hit = any gold passage in top k)

| | BM25 only | Dense only | Hybrid alpha=0.2 | Hybrid alpha=0.5 |
|---|---|---|---|---|
| Recall@1 (%) | 78.7 | 39.7 | 68.5 | 54.5 |
| Recall@5 (%) | 93.3 | 56.1 | 93.6 | 89.4 |
| MRR@5 | 0.848 | 0.458 | 0.787 | 0.684 |
| Median time (ms) | 365 | 341 | 337 | 323 |

Observation: lexical search carries retrieval because the dense embedder is a hashing model without learned semantics.

## 11. Pluto V1.0 Reader alone (600 held-out questions: 300 SQuAD 2.0 dev, 300 HotpotQA validation; question + 3 passages in)

| Metric | Round 1 | Round 2 |
|---|---|---|
| HotpotQA answer match | 0.69 | 0.66 |
| HotpotQA citation precision | 0.97 | 0.98 |
| SQuAD answer match (answerable) | 0.69 | 0.67 |
| SQuAD answerable, not refused | 0.96 | 0.90 |
| SQuAD unanswerable, correctly refused | 0.78 | 0.79 |
| Median latency per answer (s, Vulkan iGPU) | 0.26 | 0.27 |

Round 2 Kaggle validation split (200): answer match 0.71, long-answer word F1 0.51, refusal accuracy 0.955, citation match 0.875.
Trade-off: round 2 writes cited multi-sentence summaries at the cost of slightly more cautious short answers.
Training: round 1, 17,669 examples, ~3 h on one T4; round 2, 6,860 examples, 41 min, continued from the round-1 adapter. Round 3 not yet measured.

## 12. NCM (reported separately, never pooled with RAG results)
- 200 XSum test articles, 512-token document prefix: ROUGE-1 0.341, ROUGE-2 0.124, ROUGE-L 0.275.
- Speed: a CPU feasibility test measured 2.88 s per sample; the 200-sample evaluation logged 23.5 s per sample (cause not yet identified; do not quote a single speed figure).
- Share of NCM summaries accepted by RSI-Jev on the own corpus: not measured.

## 13. Not measured (do not report numbers)
- Security benchmark for the sanitiser (planted-instruction recall/precision).
- Hand-labelled verification precision/recall.
- FLARE, DRAGIN, Self-RAG, AB-RAG re-implementations.
- Confidence intervals; multiple seeds.
- Reader round 3.

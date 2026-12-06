# Idea: Confidence-gated RAG on a laptop (CGSO-RAG, implemented as the Pluto 2.0 system)

## Naming (use exactly)
- **CGSO-RAG**: the method (Confidence-Gated, Self-Optimising RAG).
- **Pluto 2.0**: the system that implements it (backend + web interface).
- **Pluto V1.0**: the Reader (answer) model. Always describe it as *fine-tuned from Qwen3.5-2B*; never "built from scratch".
- **RSI-Jev**: third-party open-weight typed-decision model used as the gate/router (code MIT, weights Apache-2.0). Not ours.
- **NCM**: Next-Concept Modeling, Kumbong et al. 2026 (MIT), a coarse-to-fine parallel text generator. Not ours.

## Problem
Standard retrieval-augmented generation retrieves for every question and returns every answer with the same apparent certainty. A fluent wrong answer looks like a fluent right one. On local hardware every model call costs seconds and small models are more often wrong, so both problems are worse.

## Core idea
Score every draft answer with a confidence C computed from signals measured outside the prompt (not by asking the model how sure it is), and let a separate open-weight decision model choose one of four recovery actions, within per-query-class thresholds that adapt from feedback. Run everything on one laptop: no hosted API, no discrete GPU.

## Method (components)
1. **QCC – query complexity classifier.** Rule-based classes: simple, factoid, multi-hop, open-ended. A rare-entity rule (token of length >= 4 absent from the corpus vocabulary) forces retrieval.
2. **Hybrid retrieval.** BM25 and a dense ranking fused by weighted reciprocal rank fusion (k = 60, alpha = 0.2), top-5 passages. The dense embedder is a 384-dim signed hashing embedding of unigrams with no pretrained weights (a known weakness). Overlapping neighbouring chunks are de-duplicated.
3. **Draft.** Pluto V1.0 writes a cited answer ("... [1].") from three numbered passages, or the fixed refusal "The provided passages do not contain the answer."
4. **CCE – confidence estimator.** Signals:
   - TC, token confidence = exp(mean token log-probability) of the draft (geometric mean probability), measured on the model that wrote the answer.
   - SCS, self-consistency = mean pairwise cosine similarity of 3 sampled drafts (temperature 0.7).
   - RSG, retrieval gap = margin between the top dense hit and the next non-overlapping passage.
   - GRD, lexical grounding = share of the answer's content words (length >= 4, stopwords removed) that appear in the passages.
   - Multi-draft: C = 0.40 TC + 0.35 SCS + 0.25 RSG. Single draft: SCS is not measured and is replaced by GRD with the same weight (an earlier version used a neutral 0.5, which lowered every single-draft score by about 0.18).
   - SCS is skipped (prior 0.78) when TC >= 0.86 and RSG >= 0.84.
   - Negative finding kept in the paper: the first token signal was an entropy-trend slope divided by mean entropy; on greedy answers mean entropy is near zero, so it saturated at 0 or 1 (similar answers scored 0.03 vs 1.0). Replaced by the geometric mean probability.
5. **CDG – confidence decision gate.** Per class, thresholds theta_high > theta_mid > theta_low define the allowed set: regenerate always; verify if C >= theta_low; re-retrieve if C >= theta_mid; accept if C >= theta_high. RSI-Jev gets a typed `choice` question over the four actions and returns a probability distribution; the gate picks the most probable allowed action. If RSI-Jev is unavailable, a rule gate (highest allowed band) decides and the trace records it.
6. **Verify.** Each statement sentence is checked by an RSI-Jev `noul` (yes/no probability) question, supported if >= 0.5. Unsupported sentences are removed; claims the router could not answer are kept as "unchecked"; if no claim is supported the draft is shown as "unverified" rather than rewritten from nothing.
7. **TSO – threshold self-optimiser.** Per-class update after each correctness label, learning rate 0.02: correct lowers theta_high by eta, theta_mid by eta/2, theta_low by eta/4; wrong raises them, theta_high by 1.5 eta if the wrong answer had been accepted. theta_high clamped to [0.55, 0.95]. Initial thresholds (high/mid/low): simple 0.70/0.42/0.22, factoid 0.80/0.55/0.35, multi-hop 0.86/0.62/0.40, open-ended 0.78/0.52/0.32.
8. **Budgets.** Per request: at most 2 retrievals, 1 regeneration, 6 model calls, 30 s deadline.
9. **Verified NCM summaries (hybrid Reader + NCM).** For overview requests ("what is this document about?", detected by pattern), NCM's released XSum checkpoint (one-sentence summary, <= 48 tokens, first 512 tokens of input, no question input) drafts the summary. Because it was trained on BBC news it can invent facts, so it is shown only if >= 80% of its content words occur in the passages AND RSI-Jev scores it supported with probability >= 0.8; otherwise Pluto V1.0 writes the summary. NCM runs in a separate process/environment.
10. **Ingestion and security.** Parsers for PDF, DOCX, PPTX, HTML, TXT, MD, CSV, XLSX, images, producing typed blocks. Five sanitiser checks before indexing: tiny fonts (< 6 pt), near-white text, prompt-injection phrase patterns, metadata removal, embedding-outlier test against the document centroid. Flagged blocks are quarantined and logged. Contextual proposition chunking: each sentence stored with its heading and neighbours; tables, code, figures atomic.
11. **Storage.** One embedded LanceDB database: chunks, query_log, feedback, thresholds, security_log tables.
12. **Interface.** FastAPI with server-sent events streams each stage (classify, retrieve, draft, token, score, gate, verify, regenerate, ncm); a Next.js web app shows the answer, C, each signal, the gate decision and the full trace.

## Pluto V1.0 (the Reader model)
- Fine-tuned from Qwen3.5-2B (Apache-2.0) with 16-bit LoRA using Unsloth on one free Kaggle T4 GPU; merged and exported to GGUF Q4_K_M (~1.3 GB); served by llama.cpp through Vulkan on an AMD Radeon 8060S integrated GPU.
- Round 1: SQuAD 2.0 + HotpotQA + own-corpus examples, short extractive cited spans plus refusals; 17,669 examples, 1 epoch, ~3 h.
- Round 2: continued from round 1 on Dolly-15k (closed QA, information extraction, summarisation) plus a replay of round-1 data; 6,860 examples, 41 min. Teaches cited multi-sentence summaries.
- Round 3 (in progress, NOT measured): teacher answers from Qwen3.5-9B filtered by rules; do not report results for it.

## Claimed contributions
1. A bounded, traceable confidence-gated RAG loop with four actions and a verification rule that never rewrites an answer from zero supported claims.
2. A label-free confidence score measured on the generating model, with a per-signal analysis.
3. Pluto V1.0: a 2B cited-answer Reader fine-tuned on free cloud GPUs and served at ~0.3 s per answer on an integrated GPU.
4. A hybrid in which a non-QA generator's (NCM) output is shown only after typed-decision verification.
5. An empirical study on 610 questions against closed-book, always-retrieve and rule-gate baselines: accuracy, calibration, gate outcomes, cost, retrieval, threshold learning.

## Honesty constraints for the writer
- Report only numbers in experimental_log.md. Do not invent baselines: FLARE, DRAGIN, Self-RAG and AB-RAG were NOT run; mention them only in related work.
- The gate never accepted an answer in the main run; say so plainly and explain (thresholds set before Pluto V1.0 existed).
- Do not claim significance; no confidence intervals were computed.
- Credit Qwen3.5-2B, RSI-Jev, NCM, SQuAD 2.0, HotpotQA and Dolly-15k with licences.
- Target venue: IEEE conference paper, VIT SET Conference.

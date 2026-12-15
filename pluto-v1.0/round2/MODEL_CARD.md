# Pluto V1.0 — round 2

| | |
|---|---|
| Base model | Qwen3.5-2B (`unsloth/Qwen3.5-2B`) |
| Continues from | round 1 LoRA adapter |
| Method | 16-bit LoRA, Unsloth |
| Training examples | 6,860 |
| Training time | 41 min on one Kaggle T4 |
| Final training loss | 0.658 |
| Trained | 2026-12-04 |
| Release | `pluto-v1.0-round2` |

**Data.** Dolly-15k closed QA, information extraction and summarisation, mixed with a replay of round-1 data.

**Answer style.** Short answers, plus cited multi-sentence summaries.

**Task.** Input: a question and three numbered passages. Output: an answer that cites the passages
(`... [1].`), or exactly `The provided passages do not contain the answer.`

## Validation (200 questions, Kaggle)

| Metric | Value |
|---|---|
| Answer match | 0.71 |
| Long-answer word F1 | 0.51 |
| Refusal accuracy | 0.955 |
| Citation match | 0.875 |

Held-out (same 600 questions): HotpotQA answer match 0.66, SQuAD 0.67, SQuAD unanswerable refused 0.79, median 0.27 s. This is the reader used in the paper's 2026-12-05 benchmark.

## Files

| File | Where |
|---|---|
| `pluto-v1.0-Q4_K_M.gguf` (1.32 GB) | attached to the GitHub release `pluto-v1.0-round2` |
| `pluto-v1.0-lora.zip` | this folder: the LoRA adapter, to merge into Qwen3.5-2B yourself |
| `report.json` | this folder: the training report written by the notebook |
| `SHA256SUMS` | this folder: checksums of both files |

Install: put the GGUF in `backend/models/pluto-v1.0/` and set `llamacpp_model_path` in
`backend/configs/pluto-v1.yaml` to it. Check the download with `sha256sum -c SHA256SUMS`
(or `Get-FileHash` in PowerShell).

## Licence and credit

- Fine-tuned from **Qwen3.5-2B** (Qwen Team, Apache-2.0) with LoRA (Unsloth). Not trained from scratch.
- Training data keeps its own licences: SQuAD 2.0 and HotpotQA (CC BY-SA 4.0), Dolly-15k (CC BY-SA 3.0),
  DROP (CC BY-SA 4.0), BoolQ (CC BY-SA 3.0), MuSiQue and Qasper (CC BY 4.0), Glaive RAG-v1 and
  Neural Bridge RAG-12000 (Apache-2.0). Teacher files contain passages from these sets.

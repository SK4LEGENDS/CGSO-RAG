# Pluto V1.0 — round 1

| | |
|---|---|
| Base model | Qwen3.5-2B (`unsloth/Qwen3.5-2B`) |
| Continues from | none (fresh LoRA on Qwen3.5-2B) |
| Method | 16-bit LoRA, Unsloth |
| Training examples | 17,669 |
| Training time | ≈ 2 h 57 min on one Kaggle T4 |
| Final training loss | 0.106 |
| Trained | 2026-11-18 |
| Release | `pluto-v1.0-round1` |

**Data.** SQuAD 2.0 and HotpotQA (short answer spans with citations, SQuAD unanswerable questions as refusals) and questions about the project corpus.

**Answer style.** Short extractive answers with a citation: `five [3].`

**Task.** Input: a question and three numbered passages. Output: an answer that cites the passages
(`... [1].`), or exactly `The provided passages do not contain the answer.`

## Validation (200 questions, Kaggle)

| Metric | Value |
|---|---|
| Answer match | 0.72 |
| Refusal accuracy | 0.95 |
| Citation match | 0.935 |

Held-out (300 SQuAD 2.0 dev + 300 HotpotQA validation): answer match 0.69 on both, SQuAD unanswerable refused 0.78, median 0.26 s per answer on the iGPU.

## Files

| File | Where |
|---|---|
| `pluto-v1.0-Q4_K_M.gguf` (1.32 GB) | attached to the GitHub release `pluto-v1.0-round1` |
| `pluto-v1.0-lora.zip` | this folder: the LoRA adapter, to merge into Qwen3.5-2B yourself |
| `report.json` | this folder: the training report written by the notebook |
| `SHA256SUMS` | this folder: checksums of both files |

Install: put the GGUF in `backend/models/pluto-v1.0-round1/` and set `llamacpp_model_path` in
`backend/configs/pluto-v1.yaml` to it. Check the download with `sha256sum -c SHA256SUMS`
(or `Get-FileHash` in PowerShell).

## Licence and credit

- Fine-tuned from **Qwen3.5-2B** (Qwen Team, Apache-2.0) with LoRA (Unsloth). Not trained from scratch.
- Training data keeps its own licences: SQuAD 2.0 and HotpotQA (CC BY-SA 4.0), Dolly-15k (CC BY-SA 3.0),
  DROP (CC BY-SA 4.0), BoolQ (CC BY-SA 3.0), MuSiQue and Qasper (CC BY 4.0), Glaive RAG-v1 and
  Neural Bridge RAG-12000 (Apache-2.0). Teacher files contain passages from these sets.

Before 2026-12-04 this model was called CGSO-Reader-2B; `report.json` still uses that name.

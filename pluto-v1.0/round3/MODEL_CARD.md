# Pluto V1.0 — round 3

| | |
|---|---|
| Base model | Qwen3.5-2B (`unsloth/Qwen3.5-2B`) |
| Continues from | round 2 LoRA adapter |
| Method | 16-bit LoRA, Unsloth |
| Training examples | 6,123 |
| Training time | 46 min on one Kaggle T4 |
| Final training loss | 0.397 |
| Trained | 2026-12-13 |
| Release | `pluto-v1.0-round3` |

**Data.** Answers written by a Qwen3.5-9B teacher from the same three passages the reader sees, over SQuAD 2.0, HotpotQA, Dolly-15k, DROP, BoolQ, MuSiQue, Qasper, Glaive RAG-v1 and Neural Bridge RAG-12000. A filter kept 6,163 of 13,520 teacher answers (every sentence cited, gold passage cited, gold answer present, grounded in the passages).

**Answer style.** Complete, explained answers with a citation after every sentence (about 68 words).

**Task.** Input: a question and three numbered passages. Output: an answer that cites the passages
(`... [1].`), or exactly `The provided passages do not contain the answer.`

## Validation (200 questions, Kaggle)

| Metric | Value |
|---|---|
| Long-answer word F1 | 0.68 |
| Gold answer contained | 0.90 |
| Refusal accuracy | 0.995 |
| Citation match | 0.80 |

`answer_match` in report.json is 0.0 because round 3 writes no short answers; use the long-answer metrics. Includes `teacher.jsonl` (kept answers) and `teacher.rejected.jsonl` (rejected answers with the reason).

## Files

| File | Where |
|---|---|
| `pluto-v1.0-Q4_K_M.gguf` (1.32 GB) | attached to the GitHub release `pluto-v1.0-round3` |
| `pluto-v1.0-lora.zip` | this folder: the LoRA adapter, to merge into Qwen3.5-2B yourself |
| `report.json` | this folder: the training report written by the notebook |
| `SHA256SUMS` | this folder: checksums of both files |

Install: put the GGUF in `backend/models/pluto-v1.0-round3/` and set `llamacpp_model_path` in
`backend/configs/pluto-v1.yaml` to it. Check the download with `sha256sum -c SHA256SUMS`
(or `Get-FileHash` in PowerShell).

## Licence and credit

- Fine-tuned from **Qwen3.5-2B** (Qwen Team, Apache-2.0) with LoRA (Unsloth). Not trained from scratch.
- Training data keeps its own licences: SQuAD 2.0 and HotpotQA (CC BY-SA 4.0), Dolly-15k (CC BY-SA 3.0),
  DROP (CC BY-SA 4.0), BoolQ (CC BY-SA 3.0), MuSiQue and Qasper (CC BY 4.0), Glaive RAG-v1 and
  Neural Bridge RAG-12000 (Apache-2.0). Teacher files contain passages from these sets.

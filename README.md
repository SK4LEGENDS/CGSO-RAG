# CGSO-RAG model versions

This branch holds the versions of **Pluto V1.0**, the reader of
[CGSO-RAG · Pluto 2.0](https://github.com/SK4LEGENDS/CGSO-RAG), apart from the code on `main`.
Each training round has its own folder with a model card, the training report, the LoRA adapter
and checksums. The quantised GGUF files (1.32 GB each) are too large for git and are attached to
the GitHub release of the same name.

| Version | Trained | Examples | Answers | Release (GGUF) |
|---|---|---|---|---|
| [Round 1](pluto-v1.0/round1/MODEL_CARD.md) | 2026-11-18 | 17,669 | Short extractive answers with a citation: `five [3].` | `pluto-v1.0-round1` |
| [Round 2](pluto-v1.0/round2/MODEL_CARD.md) | 2026-12-04 | 6,860 | Short answers, plus cited multi-sentence summaries. | `pluto-v1.0-round2` |
| [Round 3](pluto-v1.0/round3/MODEL_CARD.md) | 2026-12-13 | 6,123 | Complete, explained answers with a citation after every sentence (about 68 words). | `pluto-v1.0-round3` |

**Current:** round 3. The app's profile `backend/configs/pluto-v1.yaml` on `main` points at
`models/pluto-v1.0-round3/`.

## Adding a new version

1. Train on Kaggle as described in `backend/training/README.md` on `main`, and download `final/`.
2. On this branch, make `pluto-v1.0/roundN/` with `report.json`, `pluto-v1.0-lora.zip`, a
   `MODEL_CARD.md` (copy the last one) and `SHA256SUMS`, then add a row above. Commit and push.
3. Create a GitHub release with tag `pluto-v1.0-roundN`, target `models`, and attach
   `pluto-v1.0-Q4_K_M.gguf`.
4. On `main`, point `llamacpp_model_path` in `backend/configs/pluto-v1.yaml` at the new folder.

Files larger than 100 MB cannot be pushed to GitHub; keep GGUFs and merged weights in releases.

## Licence and credit

- Fine-tuned from **Qwen3.5-2B** (Qwen Team, Apache-2.0) with LoRA (Unsloth). Not trained from scratch.
- Training data keeps its own licences: SQuAD 2.0 and HotpotQA (CC BY-SA 4.0), Dolly-15k (CC BY-SA 3.0),
  DROP (CC BY-SA 4.0), BoolQ (CC BY-SA 3.0), MuSiQue and Qasper (CC BY 4.0), Glaive RAG-v1 and
  Neural Bridge RAG-12000 (Apache-2.0). Teacher files contain passages from these sets.

# CGSO-RAG · Pluto 2.0

**Confidence-Guided Self-Optimizing Retrieval-Augmented Generation**, running entirely on a laptop:
no hosted API, no discrete GPU.

Standard RAG retrieves for every question and returns every answer with the same apparent
certainty, so a fluent wrong answer looks like a fluent right one. CGSO-RAG scores every draft
answer with a confidence value **C** measured outside the model. A decision gate then turns C
into one of four actions: **accept, re-retrieve, verify or regenerate**. The answer, its score,
each signal and the decision are all shown to the user.

Pluto 2.0 is the web app that runs it. Its answers are written by **Pluto V1.0**, our reader,
fine-tuned from Qwen3.5-2B.

## How a question is answered

```
question ─► QCC ─► hybrid retrieval ─► Pluto V1.0 draft ─► CCE: score C ─► CDG gate (RSI-Jev) ─► answer + C + trace
            class   BM25 + dense +       cited answer      token conf.,     accept / re-retrieve /
                    heading match, RRF   or refusal        self-consistency, verify / regenerate
                                                           retrieval gap        │
                                                                                ▼
                                              claim check: tables in code, the rest by RSI-Jev
                                              TSO: per-class thresholds learn from feedback
```

| Stage | What it does |
|---|---|
| **QCC** | Rules label the question simple, factoid, multi-hop or open-ended. Each class has its own thresholds. |
| **Retrieval** | BM25, a hashing-vector ranking and a heading match, fused by weighted RRF (α = 0.2). Top 5 passages from the chat's documents. |
| **Pluto V1.0** | Writes an answer with a `[n]` citation after every sentence, or the fixed refusal. Served by llama.cpp on the integrated GPU (Vulkan). |
| **CCE** | C = 0.40·token confidence + 0.35·self-consistency (3 samples) + 0.25·retrieval gap. |
| **CDG** | RSI-Jev, an open-weight typed-decision model, picks the most likely action among those the thresholds allow. A rule gate takes over if RSI-Jev is unavailable. |
| **Verify** | Checks each sentence. Table values and highest/lowest claims are checked exactly in code; the rest go to RSI-Jev. If the direct answer is not confirmed, the other sampled answers are tried. An answer is never rewritten from nothing. |
| **TSO** | Moves the per-class thresholds from correctness feedback. |
| **Budgets** | Per question: 2 retrievals, 1 regeneration, 6 model calls, 30 s. |

Uploaded documents (PDF, DOCX, PPTX, XLSX, CSV, HTML, TXT, MD, images) are parsed with Docling
and RapidOCR. Hidden text, tiny text and prompt-injection phrasing are quarantined before anything
is indexed. Everything is stored in one embedded LanceDB database.

## Repository layout

| Path | Contents |
|---|---|
| `backend/` | FastAPI service and the pipeline package `cgso_rag` (see [backend/README.md](backend/README.md)) |
| `backend/configs/pluto-v1.yaml` | The profile the app runs: Pluto V1.0 + RSI-Jev |
| `backend/training/` | How Pluto V1.0 is trained on Kaggle (see [training/README.md](backend/training/README.md)) |
| `backend/scripts/` | Index build, benchmark, model download, training-data builders |
| `frontend/` | Next.js 15 web app: chat, confidence panel, trace, benchmarks page |
| `docs/` | System report, IEEE paper (`docs/paper/final/`), presentation |
| `test-documents/` | Two sets of test files in 8 formats with expected answers |
| `start.bat`, `stop.bat` | Start and stop the API and the web app on Windows |

Model weights are not on this branch: see [Models](#models).

## Setup

Requirements: Windows 11 (the scripts are Windows-first; the code itself is portable),
Python 3.12, Node.js 20 or newer, and about 6 GB of disk for the models.

```powershell
cd backend
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
copy .env.example .env            # then set CGSO_CONFIG=configs/pluto-v1.yaml
.venv\Scripts\python -m scripts.download_model --only rsi-jev
.venv\Scripts\python -m scripts.download_model --only docling
.venv\Scripts\python -m scripts.build_index

cd ..\frontend
npm install
```

Then:

1. Put the Pluto V1.0 GGUF in `backend/models/pluto-v1.0-round3/` (see [Models](#models)).
2. Unzip the official llama.cpp Windows Vulkan build (`llama-bXXXX-bin-win-vulkan-x64.zip` from
   the llama.cpp releases) into `backend/tools/llama.cpp/vulkan/`. The API starts and stops
   `llama-server` itself.
3. Run `start.bat` and open http://localhost:3000. The API docs are at
   http://127.0.0.1:8000/docs.

Without models, the default profile (no `CGSO_CONFIG`) runs the whole pipeline with
deterministic mock components, which is enough to explore the code and run the tests.

## Models

Model versions are kept apart from the code, on the
[`models`](https://github.com/SK4LEGENDS/CGSO-RAG/tree/models) branch. Each Pluto V1.0 round
has its own folder with a model card, the training report, the LoRA adapter and checksums. The
GGUF files (1.32 GB each) are too large for git; they are attached to the GitHub release of each
round.

| Version | Trained on | Answers | Installed as |
|---|---|---|---|
| Pluto V1.0 round 1 | SQuAD 2.0, HotpotQA, own corpus | short cited spans | `models/pluto-v1.0-round1/` |
| Pluto V1.0 round 2 | + Dolly-15k summaries | short answers and summaries | `models/pluto-v1.0/` |
| **Pluto V1.0 round 3** (current) | Qwen3.5-9B teacher answers over 10 datasets | complete, explained answers (~68 words) | `models/pluto-v1.0-round3/` |

The other models are downloaded from Hugging Face by `scripts/download_model.py`:
RSI-Jev (`shgao/rsi-jev-v1.0-qwen3.5-0.8b`), the Docling layout models and, optionally,
the NCM XSum checkpoint.

## Tests

```powershell
cd backend
.venv\Scripts\python -m pytest -q          # 295 tests
cd ..\frontend
npx tsc --noEmit
```

The test documents and their expected answers are in [test-documents/](test-documents/), and the
manual checklist is in [TEST-TRIAL.md](TEST-TRIAL.md).

## Results

The full evaluation is in the paper, [docs/paper/final/cgso-rag-paper.pdf](docs/paper/final/cgso-rag-paper.pdf):
610 questions (SQuAD 2.0, HotpotQA, own corpus), four systems (closed book, always-retrieve,
rule gate, RSI-Jev gate), with accuracy, calibration of C, gate behaviour, cost and retrieval. It
reports the negative results too. Notably, with thresholds set before the reader existed, the
gate rarely accepts a first draft.

On its validation split, Pluto V1.0 round 3 reaches a long-answer word F1 of 0.68 (round 2: 0.51)
and a refusal accuracy of 0.995 (round 2: 0.955).

## Credits

- **Pluto V1.0** is fine-tuned from **Qwen3.5-2B** (Qwen Team, Apache-2.0) with LoRA using
  Unsloth on free Kaggle GPUs. It is not trained from scratch.
- **RSI-Jev** (Apache-2.0) is the gate's decision model; **NCM** (MIT, Kumbong et al. 2026) is the
  optional summariser.
- Training data: SQuAD 2.0, HotpotQA, Dolly-15k, DROP, BoolQ, MuSiQue, Qasper, Glaive RAG-v1 and
  Neural Bridge RAG-12000, each under its own licence (listed in
  [backend/training/README.md](backend/training/README.md)).
- llama.cpp, Docling, RapidOCR, LanceDB, FastAPI and Next.js.

Built for the SET Conference, Vellore Institute of Technology.

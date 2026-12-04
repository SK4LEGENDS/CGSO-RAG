# Training CGSO-Reader-2B (text-only)

CGSO-Reader-2B is **fine-tuned from Qwen3.5-2B** (Apache-2.0) with 16-bit LoRA. It reads a question
plus three retrieved passages and returns a short cited answer (`three [1].`), or
`The provided passages do not contain the answer.` Image input is a later phase.

Everything heavy runs on a free Kaggle GPU. This machine only builds the own-corpus examples and
the upload zip, then runs the finished GGUF file.

## 1. On this machine: build own-corpus examples and pack

Write own-corpus questions as `{"id", "question", "answers"}` JSONL. Copy each answer **word for word**
from the documents (paraphrased answers are skipped). Use `"answers": []` for questions the corpus
cannot answer: these teach refusal.

```bash
python -m scripts.build_sft_data --own data/eval/sample.jsonl --out data/sft/own
python training/pack_for_kaggle.py
```

Upload `dist/cgso-kaggle.zip` to Kaggle as a new private Dataset named `cgso-code`.

## 2. On Kaggle: notebook settings

New notebook → Accelerator **GPU T4 x1** (one is enough for 2B) → Internet **on** → Add data → `cgso-code`.

## 3. On Kaggle: cells

```python
# Cell 1: install (Unsloth brings transformers v5, which Qwen3.5 needs)
!pip install -q unsloth
!cp -r /kaggle/input/cgso-code/* /kaggle/working/ && cd /kaggle/working && ls
```

```python
# Cell 2: public QA sets (downloaded on Kaggle, never on your machine)
%cd /kaggle/working
!wget -q https://rajpurkar.github.io/SQuAD-explorer/dataset/train-v2.0.json
!wget -q http://curtis.ml.cmu.edu/datasets/hotpot/hotpot_train_v1.1.json
!python -m scripts.build_sft_data --squad train-v2.0.json --hotpot hotpot_train_v1.1.json \
    --limit 8000 --out data/sft/public
!cat data/sft/own/train.jsonl data/sft/public/train.jsonl > data/sft/train.jsonl
!cat data/sft/own/val.jsonl data/sft/public/val.jsonl > data/sft/val.jsonl
!wc -l data/sft/train.jsonl data/sft/val.jsonl
```

```python
# Cell 3: smoke test (30 steps). Stop here if this fails.
!python training/train_reader.py --smoke
```

Check the printed "first training example": it must end with the assistant answer and must not
contain an unexpected thinking block. Then:

```python
# Cell 4: full run (~19k examples, one epoch; a few hours on a T4)
!python training/train_reader.py --epochs 1 --gguf q4_k_m,q5_k_m
```

Outputs in `/kaggle/working/cgso-reader/`:

| File | What it is |
|---|---|
| `cgso-reader-2b-Q4_K_M.gguf` | The model to serve (target ~1.3–1.5 GB) |
| `cgso-reader-2b-Q5_K_M.gguf` | Slightly larger, slightly more accurate |
| `cgso-reader-2b-lora/` | The LoRA adapter (small; keep it, it's the trained part) |
| `report.json` | Loss, answer match, refusal accuracy, citation match on the val split |

Download the GGUF files and `report.json` from the notebook's Output tab into `backend/models/cgso-reader/`.

## Round 2: longer answers

Round 1 taught only short quoted spans, so "What is this document about?" got a three-word reply.
Round 2 continues from the round-1 adapter on Dolly-15k (closed QA, extraction, summaries; answers of
one to several sentences, each sentence cited) mixed with a replay of round-1 data, so short fact
answers stay crisp. Pack again (`python training/pack_for_kaggle.py`; the zip now carries the adapter)
and upload it as a **new version** of the `cgso-code` dataset. Cells 1–2 stay the same; then:

```python
# Cell 3: data (round 2)
%cd /kaggle/working
!wget -q -O train-v2.0.json https://rajpurkar.github.io/SQuAD-explorer/dataset/train-v2.0.json
!wget -q -O dolly.jsonl https://huggingface.co/datasets/databricks/databricks-dolly-15k/resolve/main/databricks-dolly-15k.jsonl
import json
from datasets import load_dataset
rows = load_dataset("hotpotqa/hotpot_qa", "distractor", split="train[:20000]")
json.dump([{"_id": r["id"], "question": r["question"], "answer": r["answer"],
            "context": list(zip(r["context"]["title"], r["context"]["sentences"])),
            "supporting_facts": list(zip(r["supporting_facts"]["title"], r["supporting_facts"]["sent_id"]))}
           for r in rows], open("hotpot.json", "w"))
!python -m scripts.build_sft_data --squad train-v2.0.json --hotpot hotpot.json --dolly dolly.jsonl --limit 1500 --out data/sft/public
!cat data/sft/own/train.jsonl data/sft/public/train.jsonl > data/sft/train.jsonl
!cat data/sft/own/val.jsonl data/sft/public/val.jsonl > data/sft/val.jsonl
!wc -l data/sft/train.jsonl data/sft/val.jsonl
```

```python
# Cell 4: smoke test, ~6 min. Must print "continued from ... LoRA tensors loaded".
!python training/train_reader.py --smoke --init-adapter models/cgso-reader/cgso-reader-2b-lora --lr 1e-4
```

```python
# Cell 5: full run, ~1.5 h + ~15 min export
!python training/train_reader.py --init-adapter models/cgso-reader/cgso-reader-2b-lora --lr 1e-4 --out /kaggle/working/cgso-reader-r2
```

```python
# Cell 6: keep only the three files (they land in the version's Output → final/)
import shutil, pathlib
src = pathlib.Path("/kaggle/working/cgso-reader-r2")
gguf = src / "cgso-reader-2b-Q4_K_M.gguf"
if not gguf.exists():
    raise SystemExit(f"No model at {gguf}: training (cell 5) did not finish.")
out = pathlib.Path("/kaggle/working/final"); out.mkdir(exist_ok=True)
for f in [gguf, src / "report.json", *src.glob("*.zip")]:
    shutil.copy2(f, out / f.name)
shutil.rmtree(src)
```

Run it as **Save Version → Save & Run All (Commit)**, not cell by cell: an idle interactive
session is reset after training and `/kaggle/working` is wiped with it. A committed version keeps
its output. Download `final/cgso-reader-2b-Q4_K_M.gguf`, `report.json` and `cgso-reader-2b-lora.zip`
into `models/cgso-reader/` (keep the previous round in `models/cgso-reader-r1/`).
`report.json` adds `long_word_f1` (word overlap with the reference on long answers) next to
`answer_match` (short answers only).

Round-2 results (2026-12-04, 6,860 examples, 41 min on a T4, continued from round 1). Kaggle val
(200): answer match 0.71, long-answer word F1 0.51, refusal accuracy 0.955, citation match 0.875.
Held-out, same 600 questions as round 1, one Vulkan server at a time:

| | Round 1 | Round 2 |
|---|---|---|
| HotpotQA answer match | 0.69 | 0.66 |
| HotpotQA citation precision | 0.97 | 0.98 |
| SQuAD answer match (answerable) | 0.69 | 0.67 |
| SQuAD answerable, not refused | 0.96 | 0.90 |
| SQuAD unanswerable, refused | 0.78 | 0.79 |
| Median latency | 0.26 s | 0.27 s |

Round 2 now writes cited multi-sentence summaries ("What is this document about?", "main points"),
at the cost of slightly more cautious short answers. The summaries lean on the first passage.
Never run two `llama-server`s on the iGPU at once: the output degrades to `GGGG…`.

## 4. On this machine: run it

Unzip the official llama.cpp Windows build (github.com/ggml-org/llama.cpp releases,
`llama-bXXXX-bin-win-vulkan-x64.zip`, or `-cpu-x64` without a GPU) into `tools/llama.cpp/vulkan/`.
Then start the API with the Reader profile; it starts and stops `llama-server` itself:

```bash
CGSO_CONFIG=configs/cgso-reader.yaml python -m uvicorn cgso_rag.api.app:app --port 8000
```

Measured on a Ryzen AI Max+ 392 (b12503, Q4_K_M): Vulkan on the Radeon 8060S reads 3,910 tokens/s
and writes 127 tokens/s; the CPU reads 438 and writes 41. One answer takes about 0.3 s on Vulkan.
Held-out results (300 SQuAD 2.0 dev + 300 HotpotQA validation questions): answer match 0.69–0.70,
citation precision 0.96–0.97, refusal accuracy 0.78 on SQuAD's adversarial unanswerable questions.

## Credit (required in the paper and model card)

- Base model: Qwen3.5-2B, Qwen Team, Apache-2.0.
- Training data: SQuAD 2.0 (CC BY-SA 4.0), HotpotQA (CC BY-SA 4.0), and the project corpus.
- Gate: RSI-Jev (Apache-2.0). Compressor: NCM (MIT, Kumbong 2025).

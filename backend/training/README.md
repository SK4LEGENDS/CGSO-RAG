# Training Pluto V1.0 (text-only)

Pluto V1.0, the project's Reader, is **fine-tuned from Qwen3.5-2B** (Apache-2.0) with 16-bit LoRA. It reads a question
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

Outputs in `/kaggle/working/pluto-v1.0/`:

| File | What it is |
|---|---|
| `pluto-v1.0-Q4_K_M.gguf` | The model to serve (target ~1.3–1.5 GB) |
| `pluto-v1.0-Q5_K_M.gguf` | Slightly larger, slightly more accurate |
| `pluto-v1.0-lora/` | The LoRA adapter (small; keep it, it's the trained part) |
| `report.json` | Loss, answer match, refusal accuracy, citation match on the val split |

Download the GGUF files and `report.json` from the notebook's Output tab into `backend/models/pluto-v1.0/`.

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
!python training/train_reader.py --smoke --init-adapter models/pluto-v1.0/pluto-v1.0-lora --lr 1e-4
```

```python
# Cell 5: full run, ~1.5 h + ~15 min export
!python training/train_reader.py --init-adapter models/pluto-v1.0/pluto-v1.0-lora --lr 1e-4 --out /kaggle/working/pluto-v1.0-r2
```

```python
# Cell 6: keep only the three files (they land in the version's Output → final/)
import shutil, pathlib
src = pathlib.Path("/kaggle/working/pluto-v1.0-r2")
gguf = src / "pluto-v1.0-Q4_K_M.gguf"
if not gguf.exists():
    raise SystemExit(f"No model at {gguf}: training (cell 5) did not finish.")
out = pathlib.Path("/kaggle/working/final"); out.mkdir(exist_ok=True)
for f in [gguf, src / "report.json", *src.glob("*.zip")]:
    shutil.copy2(f, out / f.name)
shutil.rmtree(src)
```

Run it as **Save Version → Save & Run All (Commit)**, not cell by cell: an idle interactive
session is reset after training and `/kaggle/working` is wiped with it. A committed version keeps
its output. Download `final/pluto-v1.0-Q4_K_M.gguf`, `report.json` and `pluto-v1.0-lora.zip`
into `models/pluto-v1.0/` (keep the previous round in `models/pluto-v1.0-round1/`).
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

## Round 3: complete, explained answers

Rounds 1–2 taught the Reader to copy the shortest matching span ("React, Flask, and YOLO [2]."),
and prompting does not change that. Round 3 rewrites the training targets: a larger open model,
**Qwen3.5-9B** (Apache-2.0, Q4_K_M GGUF on llama.cpp), answers each question from the same three
passages the Reader sees, as complete, explained answers with a citation after every sentence
(`sft.TEACHER_SYSTEM`). `sft.check_teacher_answer` keeps an answer only if it is a full sentence,
cites only real passages including the gold one, cites every sentence, still contains the gold short
answer (SQuAD/HotpotQA), never talks about "the passages", and at least 75% of its content words
occur in them. Refusals stay as they are. The Reader continues from the round-2 adapter.

**Repairs before the filter (2026-12-13).** The first round-3 run (2026-12-11) kept 3,840 of 10,880
answers; 80% of the rejections were style, not facts: 3,076 "uncited sentence" and 2,534 "mentions
the passages". `sft.repair_teacher_answer` now moves a citation written after the full stop, removes
lead-ins such as "According to the passages,", and cites an uncited sentence only when one passage
holds at least 60% of its content words, is the best match of all three and is already cited in the
answer. The meta-talk check no longer rejects ordinary phrases ("according to the 2011 census").
DROP, BoolQ, MuSiQue and HotpotQA are asked 3x their quota (others 1.6x), as they kept the fewest.
Rejected answers are saved to `teacher.rejected.jsonl` with the reason.

**Round-3 results (2026-12-13).** With the repairs the teacher kept 6,163 of 13,520 answers (was
3,840 of 10,880); every source reached or came close to its quota (HotpotQA 802, SQuAD 1,002,
BoolQ 600). Remaining rejections: "mentions the passages" 2,955 (mostly refusals written as
explanations), "uncited sentence" 2,270 (an uncited opening summary), "not grounded" 918, "gold
answer missing" 863. Training: 6,123 examples, continued from round 2, 46 min on a T4, final loss
0.40. Kaggle val (200):

| | Round 2 | Round 3 |
|---|---|---|
| Long-answer word F1 | 0.51 | **0.68** |
| Gold answer in the answer | — | 0.90 |
| Refusal accuracy | 0.955 | **0.995** |
| Citation match | **0.875** | 0.80 |
| Mean answer length | 1-2 sentences | 68 words |

Installed in `models/pluto-v1.0-round3/` (round 2 stays in `models/pluto-v1.0/`), and
`configs/pluto-v1.yaml` points at it. Weak spots seen in testing: comparing numbers across table
rows when the table was flattened to one line (fixed in ingest, see the system report), and an
occasional self-correcting answer on counting questions.

**Reasoning, not only extraction.** Trained on SQuAD-style spans, the Reader refused anything it
had to work out ("What language is this code in?", "List all types of branching statements"). The
teacher may now combine passages, count, compare and state what the passages clearly imply (never
outside facts), and round 3 adds six sets that need it (`cgso_rag/training/reasoning_sets.py`,
downloaded by `scripts/fetch_reasoning_sets.py`):

| Set | Licence | Teaches |
|---|---|---|
| DROP (`ucinlp/drop`) | CC BY-SA 4.0 | counting, adding, sorting, comparing |
| BoolQ (`google/boolq`) | CC BY-SA 3.0 | yes/no answers the passage implies |
| MuSiQue (`dgslibisey/MuSiQue`) | CC BY 4.0 | 2-3 hop questions |
| Qasper (AllenAI release v0.3) | CC BY 4.0 | questions on a whole paper; on-topic unanswerables as refusals |
| Glaive RAG-v1 (`glaiveai/RAG-v1`, Grounded mode only) | Apache-2.0 | written, cited answers over several documents |
| RAG Dataset 12000 (`neural-bridge/rag-dataset-12000`) | Apache-2.0 | free-form answers from a page |

For DROP, BoolQ and MuSiQue the grounding bar is 60% (a count or a "therefore" adds words), small
numbers may be written as words ("three" for "3"), and every DROP span must appear. Free-form golds
(Glaive, Neural Bridge, Qasper free-form) get no exact-string check. SQuAD refusals are capped at
12% of SQuAD examples (was 25%): refusing became the Reader's habit.

Notebook settings: **Accelerator = GPU T4 x2** (one teacher server per GPU), Internet on, only the
`pluto-round3` dataset attached (it replaced `cgso-code`). Run it as **Save Version → Save & Run All (Commit)**, never as an
interactive session: on 2026-12-11 an interactive session reset between cells 6 and 7 and
`/kaggle/working` (code, data and 3,840 teacher answers) was lost. A commit runs on Kaggle's side
with the browser closed and keeps `/kaggle/working` as the version's Output.

```python
# Cell 1: install
import os; os.environ["CUDA_VISIBLE_DEVICES"] = "0"   # training uses GPU 0; the teacher sets its own
!pip install -q unsloth httpx
!nvidia-smi --query-gpu=index,name,memory.total --format=csv
```

```python
# Cell 2: project files
import glob, os, shutil
hits = sorted(glob.glob("/kaggle/input/**/build_sft_data.py", recursive=True))
print(hits)
src = os.path.dirname(os.path.dirname(hits[-1]))
if not os.path.exists("/kaggle/working/scripts/build_sft_data.py"):   # the copy takes a few minutes
    shutil.copytree(src, "/kaggle/working", dirs_exist_ok=True)
%cd /kaggle/working
!du -sh /kaggle/working
assert os.path.exists("scripts/fetch_reasoning_sets.py"), "old cgso-code version: upload the new zip as a new version"
assert os.path.exists("models/pluto-v1.0/pluto-v1.0-lora/adapter_model.safetensors")
print("code OK")
```

```python
# Cell 3: public data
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
# Round 3 reasoning sets (DROP, BoolQ, MuSiQue, Qasper, Glaive RAG, Neural Bridge RAG): about 5-10 min
!python -m scripts.fetch_reasoning_sets --out raw
!ls -la raw
```

```python
# Cell 4: llama.cpp server with CUDA for the T4 (about 15-30 min)
# Kaggle's CUDA 13 image has no libcuda.so where CMake looks (CUDA::cuda_driver not found),
# so find the driver library and pass it in.
import os, shutil, subprocess
!nvidia-smi -L
if not os.path.exists("/tmp/llama.cpp"):
    !git clone -q --depth 1 https://github.com/ggml-org/llama.cpp /tmp/llama.cpp
found = subprocess.run("find / -xdev \\( -path /proc -o -path /sys -o -path /kaggle/input \\) -prune -o "
                       "-name 'libcuda.so*' -print 2>/dev/null; find /usr/local/nvidia /usr/lib64-nvidia "
                       "-name 'libcuda.so*' 2>/dev/null", shell=True, capture_output=True, text=True).stdout.split()
found = sorted(set(found), key=lambda p: ("stubs" in p, len(p)))
print("libcuda candidates:", found)
assert found, "no libcuda.so anywhere: is the accelerator set to GPU T4 x2?"
libcuda = found[0]
os.environ["LIBRARY_PATH"] = os.path.dirname(libcuda) + ":" + os.environ.get("LIBRARY_PATH", "")
shutil.rmtree("/tmp/llama.cpp/build", ignore_errors=True)
!cmake -S /tmp/llama.cpp -B /tmp/llama.cpp/build -DGGML_CUDA=ON -DCMAKE_CUDA_ARCHITECTURES=75 -DGGML_NATIVE=OFF -DCUDA_cuda_driver_LIBRARY={libcuda} -DLLAMA_CURL=OFF -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DCMAKE_BUILD_TYPE=Release > /tmp/cmake.log 2>&1 || tail -30 /tmp/cmake.log
!cmake --build /tmp/llama.cpp/build --target llama-server -j 2 > /tmp/build.log 2>&1
if not os.path.exists("/tmp/llama.cpp/build/bin/llama-server"):
    !grep -n -iE "error|undefined|cannot find" /tmp/build.log | head -30
    raise SystemExit("llama-server build failed: send the lines above")
!/tmp/llama.cpp/build/bin/llama-server --version
print("llama-server OK")
```

```python
# Cell 5: teacher answers (about 3-4 h on two T4s)
import os, shutil, subprocess, time, httpx
from huggingface_hub import hf_hub_download
teacher = hf_hub_download("unsloth/Qwen3.5-9B-GGUF", "Qwen3.5-9B-Q4_K_M.gguf", local_dir="/tmp/teacher")
servers = []
for gpu, port in ((0, 8100), (1, 8101)):
    env = {**os.environ, "CUDA_VISIBLE_DEVICES": str(gpu)}
    servers.append(subprocess.Popen(
        ["/tmp/llama.cpp/build/bin/llama-server", "-m", teacher, "--port", str(port), "-ngl", "99",
         "-c", "16384", "-np", "8", "--jinja"],
        env=env, stdout=open(f"/tmp/teacher-{port}.log", "w"), stderr=subprocess.STDOUT))
for port in (8100, 8101):
    for _ in range(180):
        try:
            if httpx.get(f"http://127.0.0.1:{port}/health", timeout=2).status_code == 200:
                break
        except httpx.HTTPError:
            pass
        time.sleep(5)
    else:
        raise SystemExit(f"teacher on port {port} did not start: see /tmp/teacher-{port}.log")
!python -m scripts.teacher_answers --squad train-v2.0.json --hotpot hotpot.json --dolly dolly.jsonl --reasoning raw --squad-n 1000 --hotpot-n 800 --dolly-n 800 --server http://127.0.0.1:8100 --server http://127.0.0.1:8101 --out data/sft/teacher.jsonl
for s in servers:
    s.terminate()
# Keep the teacher answers in Output even if a later cell fails.
os.makedirs("/kaggle/working/final", exist_ok=True)
for name in ("teacher.jsonl", "teacher.rejected.jsonl"):
    shutil.copy2(f"data/sft/{name}", f"/kaggle/working/final/{name}")
!wc -l /kaggle/working/final/teacher*.jsonl
```

```python
# Cell 6: training data (teacher answers + refusals)
!python -m scripts.build_sft_data --squad train-v2.0.json --hotpot hotpot.json --dolly dolly.jsonl --reasoning raw --teacher data/sft/teacher.jsonl --require-teacher --max-refusal-share 0.12 --out data/sft/public
!cat data/sft/public/stats.json
!cp data/sft/public/train.jsonl data/sft/train.jsonl
!cp data/sft/public/val.jsonl data/sft/val.jsonl
n = sum(1 for line in open("data/sft/teacher.jsonl"))
assert n > 3000, f"only {n} teacher answers kept - check cell 5's verdicts"
print(n, "teacher answers")
```

```python
# Cell 7: training, continued from round 2 (about 2-3 h + 15 min export)
!python training/train_reader.py --init-adapter models/pluto-v1.0/pluto-v1.0-lora --lr 1e-4 --out /kaggle/working/pluto-v1.0-r3 2>&1 | grep -v "it/s\]" | tail -80
```

```python
# Cell 8: keep the files to download (Output -> final/)
import shutil, pathlib
src = pathlib.Path("/kaggle/working/pluto-v1.0-r3")
gguf = src / "pluto-v1.0-Q4_K_M.gguf"
if not gguf.exists():
    raise SystemExit(f"No model at {gguf}: training (cell 7) did not finish.")
out = pathlib.Path("/kaggle/working/final"); out.mkdir(exist_ok=True)
for f in [gguf, src / "report.json", *src.glob("*.zip")]:
    shutil.copy2(f, out / f.name)
shutil.rmtree(src)
for p in ["train-v2.0.json", "dolly.jsonl", "hotpot.json"]:
    pathlib.Path(p).unlink(missing_ok=True)
shutil.rmtree("raw", ignore_errors=True)
!ls -la /kaggle/working/final
```

Download `final/`: the GGUF, `report.json`, `pluto-v1.0-lora.zip`, `teacher.jsonl` (the
teacher answers, for the paper) and `teacher.rejected.jsonl`. `report.json` adds `gold_answer_match` (full answers that still
contain the dataset's short answer) and `mean_answer_words`.

## 4. On this machine: run it

Unzip the official llama.cpp Windows build (github.com/ggml-org/llama.cpp releases,
`llama-bXXXX-bin-win-vulkan-x64.zip`, or `-cpu-x64` without a GPU) into `tools/llama.cpp/vulkan/`.
Then start the API with the Reader profile; it starts and stops `llama-server` itself:

```bash
CGSO_CONFIG=configs/pluto-v1.yaml python -m uvicorn cgso_rag.api.app:app --port 8000
```

Measured on a Ryzen AI Max+ 392 (b12503, Q4_K_M): Vulkan on the Radeon 8060S reads 3,910 tokens/s
and writes 127 tokens/s; the CPU reads 438 and writes 41. One answer takes about 0.3 s on Vulkan.
Held-out results (300 SQuAD 2.0 dev + 300 HotpotQA validation questions): answer match 0.69–0.70,
citation precision 0.96–0.97, refusal accuracy 0.78 on SQuAD's adversarial unanswerable questions.

## Credit (required in the paper and model card)

- Pluto V1.0 is fine-tuned from Qwen3.5-2B (never "built from scratch"). Before 2026-12-04 it was
  called CGSO-Reader-2B; older commits and `report.json` files use that name.
- Base model: Qwen3.5-2B, Qwen Team, Apache-2.0.
- Training data: SQuAD 2.0 (CC BY-SA 4.0), HotpotQA (CC BY-SA 4.0), and the project corpus.
- Gate: RSI-Jev (Apache-2.0). Summaries: NCM (MIT, Kumbong et al. 2026).
- Round 3 teacher answers: Qwen3.5-9B, Qwen Team, Apache-2.0 (GGUF by Unsloth). Dolly-15k (CC BY-SA 3.0).
- Round 3 reasoning sets: DROP (CC BY-SA 4.0), BoolQ (CC BY-SA 3.0), MuSiQue (CC BY 4.0), Qasper
  (CC BY 4.0), Glaive RAG-v1 (Apache-2.0), neural-bridge rag-dataset-12000 (Apache-2.0).

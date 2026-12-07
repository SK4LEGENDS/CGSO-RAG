"""Download the round-3 reasoning sets into one folder (run on Kaggle, Internet on).

Writes <out>/drop.jsonl, boolq.jsonl, musique.jsonl, glaive_rag.jsonl, neural_rag.jsonl and
qasper-train-v0.3.json, the files `cgso_rag.training.reasoning_sets.load_reasoning_sets` reads.
A set that fails to download is reported and skipped; the others still work.

Usage (from backend/):
    python -m scripts.fetch_reasoning_sets --out raw
"""

from __future__ import annotations

import argparse
import io
import json
import random
import tarfile
import urllib.request
from pathlib import Path

# (file, Hugging Face repo, config, split). Licences: see cgso_rag/training/reasoning_sets.py.
HF_SETS = (
    ("drop.jsonl", "ucinlp/drop", None, "train"),
    ("boolq.jsonl", "google/boolq", None, "train"),
    ("glaive_rag.jsonl", "glaiveai/RAG-v1", None, "train"),
    ("neural_rag.jsonl", "neural-bridge/rag-dataset-12000", None, "train"),
)
MUSIQUE_URL = "https://huggingface.co/datasets/dgslibisey/MuSiQue/resolve/main/musique_ans_v1.0_train.jsonl"
QASPER_URL = "https://qasper-dataset.s3.us-west-2.amazonaws.com/qasper-train-dev-v0.3.tgz"


def write_rows(path: Path, rows: list[dict], limit: int, seed: int) -> None:
    random.Random(seed).shuffle(rows)
    with path.open("w", encoding="utf-8") as handle:
        for row in rows[:limit]:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"{path.name}: {min(limit, len(rows))} rows", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path("raw"))
    parser.add_argument("--max-rows", type=int, default=20000, help="rows kept per set")
    parser.add_argument("--seed", type=int, default=17)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    from datasets import load_dataset

    for name, repo, config, split in HF_SETS:
        try:
            rows = [dict(row) for row in load_dataset(repo, config, split=split)]
            write_rows(args.out / name, rows, args.max_rows, args.seed)
        except Exception as error:  # noqa: BLE001 - one missing set must not stop the others
            print(f"{name}: skipped ({type(error).__name__}: {error})", flush=True)

    try:
        with urllib.request.urlopen(MUSIQUE_URL, timeout=300) as response:
            rows = [json.loads(line) for line in response.read().decode("utf-8").splitlines() if line.strip()]
        write_rows(args.out / "musique.jsonl", rows, args.max_rows, args.seed)
    except Exception as error:  # noqa: BLE001
        print(f"musique.jsonl: skipped ({type(error).__name__}: {error})", flush=True)

    try:
        with urllib.request.urlopen(QASPER_URL, timeout=300) as response:
            archive = tarfile.open(fileobj=io.BytesIO(response.read()), mode="r:gz")
        member = next(m for m in archive.getmembers() if m.name.endswith("qasper-train-v0.3.json"))
        (args.out / "qasper-train-v0.3.json").write_bytes(archive.extractfile(member).read())
        print("qasper-train-v0.3.json: ok", flush=True)
    except Exception as error:  # noqa: BLE001
        print(f"qasper: skipped ({type(error).__name__}: {error})", flush=True)


if __name__ == "__main__":
    main()

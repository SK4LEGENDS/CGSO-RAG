"""NCM offline arm: XSum summaries from the released NCM checkpoint, scored with ROUGE.

This runs in the separate `.venv-ncm` environment (torch, the vendored NCM code and
rouge_score). It is never imported by the API. Its results are reported on their own
task and never pooled with the RAG QA numbers.

Input: a JSONL file with one {"document": "...", "summary": "..."} per line (the
XSum test split, or any subset of it). The first `--limit` rows are used.

Usage (from backend/):
    .venv-ncm\\Scripts\\python scripts\\ncm_eval.py --data data\\eval\\xsum_test.jsonl --limit 50
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


def load_rows(path: Path, limit: int) -> list[dict]:
    rows: list[dict] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        rows.append({"document": row["document"], "summary": row["summary"]})
        if len(rows) >= limit:
            break
    if not rows:
        raise SystemExit(f"no rows in {path}")
    return rows


def load_official(directory: Path, limit: int, summariser) -> list[dict]:  # noqa: ANN001
    """The official test files hold plain lists of token ids and strings (no pickled objects)."""
    import pickle

    passages = pickle.loads((directory / "passages.pickle").read_bytes())[:limit]
    references = pickle.loads((directory / "reference_summaries.pickle").read_bytes())[:limit]
    prefix, pad = summariser.prefix_len, summariser.pad
    decode = summariser.source_tokenizer.decode
    return [
        {"document": decode([t for t in ids[:prefix] if t != pad]), "summary": ref}
        for ids, ref in zip(passages, references, strict=True)
    ]


def main() -> None:
    from rouge_score import rouge_scorer

    from cgso_rag.ncm_runtime import DEFAULT_CHECKPOINT, NCMSummariser

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--official", type=Path, help="folder with passages.pickle and reference_summaries.pickle")
    source.add_argument("--data", type=Path, help="JSONL with document and summary fields")
    parser.add_argument("--checkpoint", type=Path, default=DEFAULT_CHECKPOINT)
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--out", type=Path, default=ROOT / "data" / "results" / "ncm_xsum.jsonl")
    args = parser.parse_args()
    if not (args.checkpoint / "generator.pt").exists():
        raise SystemExit(f"NCM checkpoint missing in {args.checkpoint}")

    summariser = NCMSummariser(args.checkpoint)
    rows = load_official(args.official, args.limit, summariser) if args.official else load_rows(args.data, args.limit)
    scorer = rouge_scorer.RougeScorer(["rouge1", "rouge2", "rougeL"], use_stemmer=True)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    totals = {"rouge1": 0.0, "rouge2": 0.0, "rougeL": 0.0}
    started = time.perf_counter()
    with args.out.open("w", encoding="utf-8") as handle:
        for index, row in enumerate(rows, start=1):
            prediction = summariser.summarise(row["document"]).text
            scores = scorer.score(row["summary"], prediction)
            record = {
                "index": index,
                "prediction": prediction,
                "reference": row["summary"],
                **{name: round(scores[name].fmeasure, 4) for name in totals},
            }
            for name in totals:
                totals[name] += scores[name].fmeasure
            handle.write(json.dumps(record) + "\n")
            print(f"[{index}/{len(rows)}] rougeL={record['rougeL']:.3f}")

    n = len(rows)
    print(f"\nNCM XSum ({n} samples, {(time.perf_counter() - started) / n:.2f}s/sample)")
    for name, total in totals.items():
        print(f"  {name:<8} {total / n:.4f}")
    print(f"  written to {args.out}")


if __name__ == "__main__":
    main()

"""Experiment runner — the same pipeline the API serves, over a JSONL dataset.

Usage:
    python -m scripts.run_experiment --dataset data/eval/sample.jsonl --out data/results/run.jsonl

Dataset rows: {"id": "...", "question": "...", "answers": ["..."]}
The script writes one JSONL record per question and updates TSO with the gold
label, which is the protocol the paper reports.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.bootstrap import build_components  # noqa: E402
from cgso_rag.config import load_config  # noqa: E402
from cgso_rag.evaluation import best_scores  # noqa: E402
from cgso_rag.observability import configure_logging  # noqa: E402


def load_dataset(path: Path) -> list[dict]:
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def answers_for(row: dict) -> list[str]:
    answers = row.get("answers") or row.get("gold") or []
    if isinstance(answers, str):
        return [answers]
    return [str(answer) for answer in answers]


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", default="data/eval/sample.jsonl")
    parser.add_argument("--out", default="data/results/run.jsonl")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--config", default=None)
    parser.add_argument("--force-retrieval", action="store_true")
    args = parser.parse_args()

    config = load_config(args.config)
    configure_logging(config.observability, log_file=None, level=os.getenv("CGSO_LOG_LEVEL", "WARNING"))
    components = build_components(config)

    rows = load_dataset(config.resolve(args.dataset) if not Path(args.dataset).is_absolute() else Path(args.dataset))
    if args.limit:
        rows = rows[: args.limit]

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    totals = {"em": 0.0, "f1": 0.0, "confidence": 0.0, "retrievals": 0.0, "latency": 0.0, "abstained": 0}
    started = time.perf_counter()

    with out_path.open("w", encoding="utf-8") as handle:
        for index, row in enumerate(rows, start=1):
            question = row["question"]
            golds = answers_for(row)

            result = await components.pipeline.run(
                question,
                force_retrieval=args.force_retrieval,
            )
            em, f1_score = best_scores(result.answer, golds)

            record = {
                "id": row.get("id", str(index)),
                "question": question,
                "answers": golds,
                "answer": result.answer,
                "em": em,
                "f1": f1_score,
                "action": result.action,
                "confidence": result.confidence,
                "signals": result.signals.model_dump(),
                "query_class": result.query_class,
                "retrievals": result.cost.retrievals,
                "llm_calls": result.cost.llm_calls,
                "latency_ms": result.cost.latency_ms,
                "abstained": result.abstained,
                "scs_skipped": result.scs_skipped,
                "trace_id": result.trace_id,
            }
            handle.write(json.dumps(record) + "\n")

            totals["em"] += em
            totals["f1"] += f1_score
            totals["confidence"] += result.confidence
            totals["retrievals"] += result.cost.retrievals
            totals["latency"] += result.cost.latency_ms
            totals["abstained"] += int(result.abstained)

            if golds:
                components.tso.update(
                    result.query_class,
                    result.confidence,
                    correct=em >= 1.0,
                    weight=1.0,
                )

            components.store.record_request(result)
            print(
                f"[{index}/{len(rows)}] em={em:.2f} f1={f1_score:.2f} "
                f"action={result.action:<12} C={result.confidence:.2f} {result.cost.latency_ms}ms"
            )

    n = max(1, len(rows))
    print("\nsummary")
    print(f"  questions      {len(rows)}")
    print(f"  exact match    {totals['em'] / n:.3f}")
    print(f"  token F1       {totals['f1'] / n:.3f}")
    print(f"  mean C         {totals['confidence'] / n:.3f}")
    print(f"  retrievals/q   {totals['retrievals'] / n:.2f}")
    print(f"  abstain rate   {totals['abstained'] / n:.3f}")
    print(f"  mean latency   {totals['latency'] / n:.0f} ms")
    print(f"  wall clock     {time.perf_counter() - started:.1f}s")
    print(f"  results        {out_path}")
    if config.generation.provider == "mock":
        print(
            "\nnote: the mock provider writes long extractive answers, so EM/F1 are\n"
            "illustrative. Point generation.provider at a real model for paper numbers."
        )


if __name__ == "__main__":
    asyncio.run(main())

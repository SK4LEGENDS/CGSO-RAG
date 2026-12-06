"""Ablation runner.

Variants are configuration changes, not forks: every run uses the same pipeline
code with one behaviour disabled.

Usage:
    python -m scripts.run_ablations --dataset data/eval/sample.jsonl --out data/results/ablations.jsonl
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.bootstrap import build_components  # noqa: E402
from cgso_rag.config import Thresholds, load_config  # noqa: E402
from cgso_rag.core.types import ClaimCheck, Source  # noqa: E402
from cgso_rag.evaluation import best_scores  # noqa: E402
from cgso_rag.observability import configure_logging  # noqa: E402
from scripts.run_experiment import answers_for, load_dataset  # noqa: E402


class NullRouter:
    """Simulates an unreachable routing model so the gate falls back to rules."""

    name = "null"

    async def propose(self, state: dict) -> None:
        return None

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        return ClaimCheck(claim=claim, supported=False, score=0.0)

    async def health(self) -> bool:
        return False


VARIANTS = ("full", "always_retrieve", "always_scs", "never_scs", "rules_only", "accept_all")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", default="data/eval/sample.jsonl")
    parser.add_argument("--out", default="data/results/ablations.jsonl")
    parser.add_argument("--limit", type=int, default=0)
    args = parser.parse_args()

    base = load_config()
    configure_logging(base.observability, log_file=None, level=os.getenv("CGSO_LOG_LEVEL", "WARNING"))
    rows = load_dataset(base.resolve(args.dataset))
    if args.limit:
        rows = rows[: args.limit]

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    with out_path.open("w", encoding="utf-8") as handle:
        for variant in VARIANTS:
            config = base.model_copy(deep=True)
            force_retrieval = False

            if variant == "always_scs":
                config.confidence.lazy_ets_threshold = 2.0
                config.confidence.lazy_rsg_threshold = 2.0
            elif variant == "never_scs":
                config.confidence.lazy_ets_threshold = -1.0
                config.confidence.lazy_rsg_threshold = -1.0
            elif variant == "always_retrieve":
                force_retrieval = True

            components = build_components(config)
            if variant == "rules_only":
                components.pipeline.router = NullRouter()  # type: ignore[assignment]

            override = None
            if variant == "accept_all":
                override = Thresholds(high=0.02, mid=0.01, low=0.005)

            scores = {"em": 0.0, "f1": 0.0, "confidence": 0.0, "retrievals": 0.0, "latency": 0.0}
            for row in rows:
                result = await components.pipeline.run(
                    row["question"],
                    force_retrieval=force_retrieval,
                    threshold_override=override,
                )
                em, f1_score = best_scores(result.answer, answers_for(row))
                scores["em"] += em
                scores["f1"] += f1_score
                scores["confidence"] += result.confidence
                scores["retrievals"] += result.cost.retrievals
                scores["latency"] += result.cost.latency_ms
                handle.write(
                    json.dumps(
                        {
                            "variant": variant,
                            "question": row["question"],
                            "answer": result.answer,
                            "em": em,
                            "f1": f1_score,
                            "action": result.action,
                            "confidence": result.confidence,
                            "retrievals": result.cost.retrievals,
                            "latency_ms": result.cost.latency_ms,
                        }
                    )
                    + "\n"
                )

            n = max(1, len(rows))
            print(
                f"{variant:<16} em={scores['em'] / n:.3f} f1={scores['f1'] / n:.3f} "
                f"C={scores['confidence'] / n:.3f} retrievals={scores['retrievals'] / n:.2f} "
                f"latency={scores['latency'] / n:.0f}ms"
            )

    print(f"\nwritten to {out_path}")


if __name__ == "__main__":
    asyncio.run(main())

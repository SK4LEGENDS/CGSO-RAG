"""Turn result JSONL files into a paper table.

Usage:
    python -m scripts.make_tables data/results/run.jsonl --out data/results/table.md
    python -m scripts.make_tables data/results/ablations.jsonl --group variant
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

COLUMNS = [
    ("runs", "N"),
    ("em", "EM"),
    ("f1", "F1"),
    ("confidence", "mean C"),
    ("retrievals", "retrievals/q"),
    ("llm_calls", "LLM calls/q"),
    ("latency", "latency (ms)"),
    ("abstain", "abstain"),
]


def aggregate(records: list[dict]) -> dict[str, float]:
    count = max(1, len(records))
    return {
        "runs": float(len(records)),
        "em": sum(float(r.get("em", 0)) for r in records) / count,
        "f1": sum(float(r.get("f1", 0)) for r in records) / count,
        "confidence": sum(float(r.get("confidence", 0)) for r in records) / count,
        "retrievals": sum(float(r.get("retrievals", 0)) for r in records) / count,
        "llm_calls": sum(float(r.get("llm_calls", 0)) for r in records) / count,
        "latency": sum(float(r.get("latency_ms", 0)) for r in records) / count,
        "abstain": sum(1.0 for r in records if r.get("abstained")) / count,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", nargs="+")
    parser.add_argument("--group", default="variant")
    parser.add_argument("--out", default=None)
    args = parser.parse_args()

    groups: dict[str, list[dict]] = defaultdict(list)
    for raw_path in args.inputs:
        path = Path(raw_path)
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            record = json.loads(line)
            groups[str(record.get(args.group) or path.stem)].append(record)

    header = ["configuration"] + [label for _, label in COLUMNS]
    rows = []
    for name in sorted(groups):
        stats = aggregate(groups[name])
        rows.append(
            [name]
            + [
                f"{stats[key]:.0f}" if key == "runs" else f"{stats[key]:.3f}" if key in {"em", "f1", "confidence", "abstain"} else f"{stats[key]:.2f}"
                for key, _ in COLUMNS
            ]
        )

    widths = [max(len(str(cell)) for cell in column) for column in zip(header, *rows, strict=False)]
    separator = "| " + " | ".join("-" * width for width in widths) + " |"

    lines = [
        "| " + " | ".join(str(cell).ljust(width) for cell, width in zip(header, widths, strict=False)) + " |",
        separator,
    ]
    for row in rows:
        lines.append("| " + " | ".join(str(cell).ljust(width) for cell, width in zip(row, widths, strict=False)) + " |")

    table = "\n".join(lines)
    print(table)

    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(table + "\n", encoding="utf-8")
        csv_path = out.with_suffix(".csv")
        csv_path.write_text(
            ",".join(header) + "\n" + "\n".join(",".join(row) for row in rows) + "\n",
            encoding="utf-8",
        )
        print(f"\nwritten to {out} and {csv_path}")


if __name__ == "__main__":
    main()

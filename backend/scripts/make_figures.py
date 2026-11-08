"""Figures for the paper.

matplotlib is optional — the service and the table script have no plotting
dependency. Install it with `pip install -r requirements-optional.txt` to emit PDFs.

Usage:
    python -m scripts.make_figures data/results/run.jsonl
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


def load(paths: list[str]) -> list[dict]:
    records = []
    for raw in paths:
        for line in Path(raw).read_text(encoding="utf-8").splitlines():
            if line.strip():
                records.append(json.loads(line))
    return records


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", nargs="+")
    parser.add_argument("--out-dir", default="data/figures")
    args = parser.parse_args()

    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        print("matplotlib is not installed. Install the optional extras:")
        print("  pip install -r requirements-optional.txt")
        sys.exit(0)

    records = load(args.inputs)
    if not records:
        print("no records found")
        return

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    actions = Counter(record.get("action", "unknown") for record in records)
    figure, axis = plt.subplots(figsize=(3.5, 2.4))
    axis.bar(actions.keys(), actions.values(), color="#3D5AFE")
    axis.set_ylabel("answers")
    axis.set_title("Gate actions")
    figure.tight_layout()
    figure.savefig(out_dir / "action_distribution.pdf")
    plt.close(figure)

    confidences = [float(record.get("confidence", 0)) for record in records]
    figure, axis = plt.subplots(figsize=(3.5, 2.4))
    axis.hist(confidences, bins=10, color="#FF6B5B")
    axis.set_xlabel("C")
    axis.set_ylabel("answers")
    axis.set_title("Confidence distribution")
    figure.tight_layout()
    figure.savefig(out_dir / "confidence_histogram.pdf")
    plt.close(figure)

    print(f"wrote 2 figures to {out_dir}")


if __name__ == "__main__":
    main()

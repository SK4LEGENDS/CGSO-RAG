"""Fit the CCE weights w1..w3 from labelled requests.

The label comes from feedback (live demo) or gold answers (experiment mode). The
model is L2-regularised logistic regression implemented with numpy, because the
paper needs the weights reproducible and the backend should not depend on
scikit-learn just for three coefficients.

Usage:
    python -m scripts.fit_weights
    python -m scripts.fit_weights --write       # persist to data/weights.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.config import load_config  # noqa: E402
from cgso_rag.core.store import Store  # noqa: E402
from cgso_rag.observability import configure_logging  # noqa: E402

FEATURES = ("ets", "scs", "rsg")
MIN_SAMPLES = 8


def fit_logistic(features: np.ndarray, labels: np.ndarray, *, epochs: int = 400, lr: float = 0.5, l2: float = 0.01) -> np.ndarray:
    n, d = features.shape
    weights = np.zeros(d, dtype=np.float64)

    for _ in range(epochs):
        logits = features @ weights
        predictions = 1.0 / (1.0 + np.exp(-logits))
        gradient = features.T @ (predictions - labels) / n + l2 * weights
        weights -= lr * gradient

    return weights


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="write data/weights.json")
    args = parser.parse_args()

    config = load_config()
    configure_logging(config.observability, log_file=None, level=os.getenv("CGSO_LOG_LEVEL", "WARNING"))
    store = Store(config.storage)
    store.init()

    rows = store.labelled_rows()
    if not rows:
        print("No labelled requests found.")
        print("Collect feedback first: POST /feedback {trace_id, correct},")
        print("or run an experiment with gold answers (scripts.run_experiment).")
        return

    if len(rows) < MIN_SAMPLES:
        print(f"Only {len(rows)} labelled request(s); fitting is unreliable below {MIN_SAMPLES}.")

    features = np.array([[row["signals"][name] for name in FEATURES] for row in rows], dtype=np.float64)
    labels = np.array([1.0 if row["correct"] else 0.0 for row in rows], dtype=np.float64)

    raw = fit_logistic(features, labels)
    positive = np.clip(raw, 0.0, None)
    if positive.sum() == 0:
        print("Labels were too imbalanced to fit; keeping the configured weights.")
        return

    weights = {name: float(value / positive.sum()) for name, value in zip(FEATURES, positive, strict=False)}

    print(f"fitted on {len(rows)} labelled requests")
    print(f"raw coefficients: {dict(zip(FEATURES, np.round(raw, 4), strict=False))}")
    print("normalised weights:")
    for name, value in weights.items():
        print(f"  {name}: {value:.4f}")
    print("\nconfidence.weights YAML:")
    print(json.dumps({"weights": weights}, indent=2))

    if args.write:
        out = config.resolve("data/weights.json")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps({"weights": weights, "samples": len(rows)}, indent=2), encoding="utf-8")
        print(f"written to {out}")


if __name__ == "__main__":
    main()

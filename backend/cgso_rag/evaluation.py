"""QA metrics used by the experiment scripts.

SQuAD-style normalisation, exact match and token F1 — the same definitions the
baselines use, so the comparison in the paper is like-for-like.
"""

from __future__ import annotations

import re
import string
from collections import Counter

ARTICLES = re.compile(r"\b(a|an|the)\b", re.IGNORECASE)
PUNCTUATION = set(string.punctuation)


def normalize(text: str) -> str:
    lowered = text.lower()
    without_punctuation = "".join(char for char in lowered if char not in PUNCTUATION)
    without_articles = ARTICLES.sub(" ", without_punctuation)
    return " ".join(without_articles.split())


def exact_match(prediction: str, ground_truth: str) -> float:
    return 1.0 if normalize(prediction) == normalize(ground_truth) else 0.0


def f1(prediction: str, ground_truth: str) -> float:
    pred_tokens = normalize(prediction).split()
    gold_tokens = normalize(ground_truth).split()
    if not pred_tokens or not gold_tokens:
        return 0.0

    common = Counter(pred_tokens) & Counter(gold_tokens)
    overlap = sum(common.values())
    if overlap == 0:
        return 0.0

    precision = overlap / len(pred_tokens)
    recall = overlap / len(gold_tokens)
    return 2 * precision * recall / (precision + recall)


def best_scores(prediction: str, ground_truths: list[str]) -> tuple[float, float]:
    """Max EM and F1 over the reference answers for one question."""
    if not ground_truths:
        return 0.0, 0.0
    em = max(exact_match(prediction, truth) for truth in ground_truths)
    f1_score = max(f1(prediction, truth) for truth in ground_truths)
    return em, f1_score

"""CCE — composite confidence estimator.

Three signals, all measured outside the model:

* ETS — entropy trend: did uncertainty fall as the answer was generated?
* SCS — self-consistency: do independently sampled answers agree?
* RSG — retrieval similarity gap: did the top passage clearly beat the runner-up?

C = w1*ETS + w2*SCS + w3*RSG. SCS needs two extra generations, so it is evaluated
lazily: when ETS and RSG are both already high the samples are skipped and a prior
is used. That skip is the main source of the cost saving and is recorded in the
trace.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from cgso_rag.core.embeddings import HashingEmbedder, tokenize
from cgso_rag.core.types import Signals


def entropy_trend_score(logprobs: list[float]) -> float:
    """Map the token-level log-probability trajectory to a 0..1 signal.

    A falling entropy curve (the model settling on an answer) scores high; a rising
    curve (the model getting less sure as it writes) scores low. Absolute entropy
    is included as a secondary term so a confidently wrong, flat answer cannot
    score as high as a confidently right one.
    """
    if len(logprobs) < 2:
        return 0.5

    entropies = [-value for value in logprobs]
    n = len(entropies)
    mean_x = (n - 1) / 2
    mean_y = sum(entropies) / n
    numerator = sum((index - mean_x) * (value - mean_y) for index, value in enumerate(entropies))
    denominator = sum((index - mean_x) ** 2 for index in range(n))
    slope = numerator / denominator if denominator else 0.0

    mean_entropy = max(1e-6, mean_y)
    relative_slope = slope * n / mean_entropy

    score = 1.0 / (1.0 + math.exp(6.0 * relative_slope + 4.0 * (mean_entropy - 0.30)))
    return float(min(1.0, max(0.0, score)))


def self_consistency_score(embedder: HashingEmbedder, answers: list[str]) -> float:
    """Mean pairwise cosine similarity, rescaled to 0..1."""
    texts = [answer.strip() for answer in answers if answer.strip()]
    if len(texts) < 2:
        return 0.5

    pairs = 0
    total = 0.0
    for left in range(len(texts)):
        for right in range(left + 1, len(texts)):
            total += embedder.similarity(texts[left], texts[right])
            pairs += 1

    similarity = total / max(1, pairs)
    return float(min(1.0, max(0.0, (similarity - 0.55) / 0.40)))


def retrieval_gap_score(dense_scores: list[float]) -> float:
    if not dense_scores:
        return 0.0
    if len(dense_scores) == 1:
        return 1.0
    top, second = dense_scores[0], dense_scores[1]
    gap = max(0.0, top - second)
    return float(min(1.0, gap / max(0.18, abs(top))))


def combine(signals: Signals, weights: dict[str, float]) -> float:
    total = (
        weights["ets"] * signals.ets
        + weights["scs"] * signals.scs
        + weights["rsg"] * signals.rsg
    )
    return round(min(1.0, max(0.0, total)), 4)


@dataclass(slots=True)
class ConfidenceEstimate:
    signals: Signals
    confidence: float
    scs_skipped: bool
    notes: list[str] = field(default_factory=list)
    scs_measured: bool = True


def estimate(
    *,
    logprobs: list[float],
    answers: list[str],
    dense_scores: list[float],
    embedder: HashingEmbedder,
    weights: dict[str, float],
    lazy_ets_threshold: float,
    lazy_rsg_threshold: float,
    scs_prior: float,
    answer: str = "",
    passages: list[str] | None = None,
    single_draft_weights: dict[str, float] | None = None,
) -> ConfidenceEstimate:
    ets = token_confidence(logprobs)
    rsg = retrieval_gap_score(dense_scores)
    grounding = grounding_score(answer or (answers[0] if answers else ""), passages or [])

    notes: list[str] = []
    measured = True
    if ets >= lazy_ets_threshold and rsg >= lazy_rsg_threshold:
        scs = scs_prior
        skipped = True
        notes.append(
            f"self-consistency skipped (token confidence {ets:.2f} and RSG {rsg:.2f} both clear the lazy gate)"
        )
    elif len([item for item in answers if item.strip()]) < 2:
        # One draft cannot agree with itself, so self-consistency is not measured at all.
        scs = 0.5
        skipped = False
        measured = False
        notes.append("self-consistency not measured (single draft); C uses token confidence, grounding and RSG")
    else:
        scs = self_consistency_score(embedder, answers)
        skipped = False

    signals = Signals(
        ets=round(ets, 4),
        scs=round(scs, 4),
        rsg=round(rsg, 4),
        grounding=grounding,
    )
    if measured:
        confidence = combine(signals, weights)
    else:
        confidence = single_draft_confidence(
            signals,
            single_draft_weights or {"ets": 0.40, "grounding": 0.35, "rsg": 0.25},
        )
    return ConfidenceEstimate(
        signals=signals,
        confidence=confidence,
        scs_skipped=skipped,
        notes=notes,
        scs_measured=measured,
    )


# ---------------------------------------------------------------- label-free signals

GROUNDING_STOPWORDS = {
    "about", "above", "after", "again", "against", "also", "because", "been", "before", "being",
    "between", "could", "does", "doing", "during", "each", "from", "have", "into", "more", "most",
    "other", "over", "should", "some", "such", "than", "that", "their", "them", "then", "there",
    "these", "they", "this", "those", "through", "under", "very", "were", "what", "when", "where",
    "which", "while", "with", "would", "your", "will", "used", "uses", "using", "document",
}


def token_confidence(logprobs: list[float]) -> float:
    """Geometric mean of the token probabilities the model actually chose, in 0..1.

    No fitted constants: a greedy answer the model was sure of scores near 1, and one it
    guessed at scores low. Replaces the entropy-trend curve, which swung between 0 and 1 on
    similar answers.
    """
    if not logprobs:
        return 0.5
    return float(min(1.0, max(0.0, math.exp(sum(logprobs) / len(logprobs)))))


def grounding_score(answer: str, passages: list[str]) -> float:
    """Share of the answer's content words that also appear in the retrieved passages.

    An answer that repeats the document scores near 1; one that brings in terms the document
    never uses scores low. Stopwords and very short words are ignored. With no content words
    there is nothing to check, so the score is neutral.
    """
    content = [
        token
        for token in tokenize(answer)
        if len(token) >= 4 and token not in GROUNDING_STOPWORDS
    ]
    if not content:
        return 0.5
    available: set[str] = set()
    for passage in passages:
        available.update(tokenize(passage))
    covered = sum(1 for token in content if token in available)
    return round(covered / len(content), 4)


def groundedness_label(grounding: float) -> str:
    """The plain-language statement shown to the reader instead of a bare number."""
    if grounding >= 0.6:
        return "grounded in the document"
    if grounding >= 0.3:
        return "partly grounded"
    return "not found in the document"


def single_draft_confidence(signals: Signals, weights: dict[str, float]) -> float:
    """C for one draft: token confidence, grounding and retrieval gap, weights renormalised."""
    total = weights["ets"] + weights["grounding"] + weights["rsg"]
    value = (
        weights["ets"] * signals.ets
        + weights["grounding"] * signals.grounding
        + weights["rsg"] * signals.rsg
    ) / total
    return round(min(1.0, max(0.0, value)), 4)

import pytest

from cgso_rag.core.confidence import (
    combine,
    entropy_trend_score,
    estimate,
    retrieval_gap_score,
    self_consistency_score,
)
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.core.types import Signals


def test_declining_entropy_scores_above_rising_entropy() -> None:
    improving = [-0.7, -0.6, -0.45, -0.3, -0.2]  # log-probability rising, entropy falling
    worsening = [-0.2, -0.3, -0.45, -0.6, -0.7]
    assert entropy_trend_score(improving) > entropy_trend_score(worsening)
    assert entropy_trend_score(improving) > 0.5


def test_entropy_needs_two_tokens() -> None:
    assert entropy_trend_score([-0.5]) == 0.5
    assert entropy_trend_score([]) == 0.5


def test_identical_samples_are_fully_consistent() -> None:
    embedder = HashingEmbedder(128)
    text = "The decision gate maps confidence onto four actions."
    assert self_consistency_score(embedder, [text, text, text]) == pytest.approx(1.0, abs=0.02)


def test_unrelated_samples_are_inconsistent() -> None:
    embedder = HashingEmbedder(128)
    score = self_consistency_score(
        embedder,
        ["Photosynthesis converts light into chemical energy.", "SQLite uses a write ahead log."],
    )
    assert score < 0.3


def test_retrieval_gap_edges() -> None:
    assert retrieval_gap_score([]) == 0.0
    assert retrieval_gap_score([0.8]) == 1.0
    assert retrieval_gap_score([0.9, 0.85]) < 0.4


def test_weights_are_normalised_sum_to_one() -> None:
    weights = {"ets": 2.0, "scs": 1.0, "rsg": 1.0}
    total = sum(weights.values())
    normalised = {key: value / total for key, value in weights.items()}
    confidence = combine(Signals(ets=1.0, scs=1.0, rsg=1.0), normalised)
    assert confidence == pytest.approx(1.0)


def test_lazy_estimation_skips_self_consistency() -> None:
    embedder = HashingEmbedder(128)
    logprobs = [-0.05, -0.04, -0.06, -0.05, -0.03]  # the model was sure of every token
    result = estimate(
        logprobs=logprobs,
        answers=["only one sample"],
        dense_scores=[0.95, 0.10],
        embedder=embedder,
        weights={"ets": 0.4, "scs": 0.35, "rsg": 0.25},
        lazy_ets_threshold=0.86,
        lazy_rsg_threshold=0.84,
        scs_prior=0.78,
    )
    assert result.scs_skipped is True
    assert result.signals.scs == pytest.approx(0.78)


def test_sampling_runs_when_signals_are_not_confident() -> None:
    embedder = HashingEmbedder(128)
    result = estimate(
        logprobs=[-0.3, -0.35, -0.4, -0.45],
        answers=[
            "The gate uses acceptance thresholds derived from confidence.",
            "Thresholds are tuned per query class by the optimizer.",
            "The optimizer moves thresholds after each labelled answer.",
        ],
        dense_scores=[0.55, 0.53],
        embedder=embedder,
        weights={"ets": 0.4, "scs": 0.35, "rsg": 0.25},
        lazy_ets_threshold=0.86,
        lazy_rsg_threshold=0.84,
        scs_prior=0.78,
    )
    assert result.scs_skipped is False

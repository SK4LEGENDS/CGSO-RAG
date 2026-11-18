"""Label-free confidence: token confidence, grounding, and the groundedness statement."""

from __future__ import annotations

import math

import pytest

from cgso_rag.core.confidence import (
    groundedness_label,
    grounding_score,
    single_draft_confidence,
    token_confidence,
)
from cgso_rag.core.types import ClaimCheck, Signals


def test_token_confidence_is_the_geometric_mean_probability() -> None:
    assert token_confidence([math.log(0.9)] * 5) == pytest.approx(0.9)
    assert token_confidence([]) == 0.5


def test_token_confidence_does_not_swing_on_rising_uncertainty() -> None:
    # The entropy-trend formula gave 0.00 for a steadily rising answer; this is still a probability.
    rising = [-(0.01 + 0.004 * i) for i in range(96)]
    assert 0.8 < token_confidence(rising) < 0.85  # about 0.82: high, and steady, not 0.00


def test_grounding_is_high_when_the_answer_repeats_the_passages() -> None:
    passages = ["Image validation, appropriate error handling and consistent preprocessing are recommended."]
    answer = "The recommendations are image validation and appropriate error handling."
    assert grounding_score(answer, passages) >= 0.8


def test_grounding_is_low_for_terms_the_document_never_uses() -> None:
    passages = ["The gate chooses an action from thresholds."]
    answer = "Quantum telescopes orbit mountains reliably."
    assert grounding_score(answer, passages) <= 0.2


def test_grounding_is_neutral_without_content_words() -> None:
    assert grounding_score("Yes, it is.", ["anything"]) == 0.5


def test_groundedness_statement_replaces_the_bare_number() -> None:
    assert groundedness_label(0.9) == "grounded in the document"
    assert groundedness_label(0.4) == "partly grounded"
    assert groundedness_label(0.1) == "not found in the document"


def test_single_draft_confidence_uses_its_own_weights() -> None:
    value = single_draft_confidence(
        Signals(ets=1.0, scs=0.5, rsg=0.0, grounding=0.0),
        {"ets": 0.40, "grounding": 0.35, "rsg": 0.25},
    )
    assert value == pytest.approx(0.40)


async def test_weak_grounding_asks_rsij_and_can_raise_it(components) -> None:  # noqa: ANN001
    class SupportingRouter:
        name = "supporting"

        async def propose(self, state):  # noqa: ANN001
            return {"verify": 1.0}

        async def verify_claim(self, claim, evidence):  # noqa: ANN001
            return ClaimCheck(claim=claim, supported=True, score=0.9, checked=True)

        async def health(self):  # noqa: ANN201
            return True

    components.pipeline.router = SupportingRouter()
    components.config.confidence.grounding_check = 1.01  # always ask, for this test
    result = await components.pipeline.run("How does the decision gate choose an action?")
    assert any("RSI-Jev finds the answer supported" in note for note in result.notes)
    assert result.groundedness in {"grounded in the document", "partly grounded", "not found in the document"}

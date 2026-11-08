import pytest

from cgso_rag.config import Thresholds
from cgso_rag.core.gate import allowed_actions, decide, rule_action
from cgso_rag.core.types import ClaimCheck, Source

THRESHOLDS = Thresholds(high=0.80, mid=0.55, low=0.35)


class AcceptingRouter:
    name = "stub"

    async def propose(self, state: dict) -> dict[str, float]:
        return {"accept": 0.62, "re-retrieve": 0.15, "verify": 0.15, "regenerate": 0.08}

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        return ClaimCheck(claim=claim, supported=True, score=1.0)

    async def health(self) -> bool:
        return True


class DeadRouter(AcceptingRouter):
    async def propose(self, state: dict) -> None:
        return None


class ExplodingRouter(AcceptingRouter):
    async def propose(self, state: dict) -> dict[str, float]:
        raise RuntimeError("boom")


@pytest.mark.parametrize(
    ("confidence", "expected"),
    [(0.90, "accept"), (0.70, "re-retrieve"), (0.45, "verify"), (0.10, "regenerate")],
)
def test_rule_bands(confidence: float, expected: str) -> None:
    action, fired = rule_action(confidence, THRESHOLDS)
    assert action == expected
    assert fired <= confidence or expected == "regenerate"


def test_allowed_actions_are_bounded_by_thresholds() -> None:
    assert allowed_actions(0.10, THRESHOLDS) == {"regenerate"}
    assert "verify" in allowed_actions(0.40, THRESHOLDS)
    assert "re-retrieve" in allowed_actions(0.60, THRESHOLDS)
    assert "accept" not in allowed_actions(0.79, THRESHOLDS)


async def test_router_cannot_accept_below_the_high_threshold() -> None:
    proposal = await decide(
        question="test",
        confidence=0.60,
        thresholds=THRESHOLDS,
        query_class="factoid",
        router=AcceptingRouter(),
    )
    assert proposal.action != "accept"
    assert proposal.source == "model"


async def test_router_can_accept_above_the_high_threshold() -> None:
    proposal = await decide(
        question="test",
        confidence=0.95,
        thresholds=THRESHOLDS,
        query_class="factoid",
        router=AcceptingRouter(),
    )
    assert proposal.action == "accept"


async def test_missing_router_falls_back_to_rules() -> None:
    proposal = await decide(
        question="test",
        confidence=0.90,
        thresholds=THRESHOLDS,
        query_class="factoid",
        router=DeadRouter(),
    )
    assert proposal.source == "rules"
    assert proposal.fallback is True
    assert proposal.action == "accept"


async def test_erroring_router_falls_back_without_raising() -> None:
    proposal = await decide(
        question="test",
        confidence=0.10,
        thresholds=THRESHOLDS,
        query_class="factoid",
        router=ExplodingRouter(),
    )
    assert proposal.fallback is True
    assert proposal.action == "regenerate"

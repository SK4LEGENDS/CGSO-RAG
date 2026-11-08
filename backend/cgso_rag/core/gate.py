"""CDG — the decision gate.

The thresholds bound what the routing model is allowed to choose. RSI-Jev ranks
the allowed actions; if it times out or returns junk, the rule-based gate takes
over and the response records that it did.
"""

from __future__ import annotations

import logging
from typing import Any

from cgso_rag.config import Thresholds
from cgso_rag.core.rsi_jev import RouterClient
from cgso_rag.core.types import Action, GateProposal, QueryClass

logger = logging.getLogger(__name__)


def rule_action(confidence: float, thresholds: Thresholds) -> tuple[Action, float]:
    if confidence >= thresholds.high:
        return "accept", thresholds.high
    if confidence >= thresholds.mid:
        return "re-retrieve", thresholds.mid
    if confidence >= thresholds.low:
        return "verify", thresholds.low
    return "regenerate", thresholds.low


def allowed_actions(confidence: float, thresholds: Thresholds) -> set[Action]:
    allowed: set[Action] = {"regenerate"}
    if confidence >= thresholds.low:
        allowed.add("verify")
    if confidence >= thresholds.mid:
        allowed.add("re-retrieve")
    if confidence >= thresholds.high:
        allowed.add("accept")
    return allowed


async def decide(
    *,
    question: str,
    confidence: float,
    thresholds: Thresholds,
    query_class: QueryClass,
    router: RouterClient,
    extra: dict[str, Any] | None = None,
) -> GateProposal:
    fallback_action, fired = rule_action(confidence, thresholds)
    state = {
        "question": question,
        "confidence": confidence,
        "query_class": query_class,
        "thresholds": thresholds.model_dump(),
        "allowed_actions": sorted(allowed_actions(confidence, thresholds)),
        **(extra or {}),
    }

    try:
        probabilities = await router.propose(state)
    except Exception as error:  # noqa: BLE001 - the gate must never fail the request
        logger.warning("rsi-jev proposal failed: %s", error)
        probabilities = None

    if not probabilities:
        return GateProposal(
            action=fallback_action,
            source="rules",
            probabilities={},
            fired_threshold=fired,
            reason=f"rule gate at C={confidence:.3f} (RSI-Jev unavailable)",
            fallback=True,
        )

    allowed = allowed_actions(confidence, thresholds)
    ranked = sorted(
        ((action, score) for action, score in probabilities.items() if action in allowed),
        key=lambda item: item[1],
        reverse=True,
    )
    if not ranked:
        return GateProposal(
            action=fallback_action,
            source="rules",
            probabilities=probabilities,
            fired_threshold=fired,
            reason="RSI-Jev ranked no allowed action; rule gate used",
            fallback=True,
        )

    action, probability = ranked[0]
    return GateProposal(
        action=action,  # type: ignore[arg-type]
        source="model",
        probabilities=probabilities,
        fired_threshold=fired,
        reason=(
            f"RSI-Jev chose {action} (p={probability:.2f}) within the "
            f"{'accept' if confidence >= thresholds.high else 'lower'} band at C={confidence:.3f}"
        ),
        fallback=False,
    )

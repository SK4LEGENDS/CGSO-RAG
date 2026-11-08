"""TSO — threshold self-optimizer.

Thresholds move per query class. The direction is simple: when answers for a class
keep being correct the high threshold drops (accept sooner, spend less); when they
keep being wrong it rises (demand more evidence). The update is bounded and
applied after the response is sent, so it never sits on the request path.

Labels come from one of two places, and the paper must say which: gold labels in
experiment mode, or explicit feedback in the live demo.
"""

from __future__ import annotations

import logging

from cgso_rag.config import Thresholds
from cgso_rag.core.store import Store

logger = logging.getLogger(__name__)

LEARNING_RATE = 0.02
MIN_HIGH, MAX_HIGH = 0.55, 0.95
MIN_MID, MAX_MID = 0.25, 0.85
MIN_LOW, MAX_LOW = 0.05, 0.55


class ThresholdOptimizer:
    def __init__(self, store: Store, defaults: dict[str, Thresholds], learning_rate: float = LEARNING_RATE):
        self.store = store
        self.learning_rate = learning_rate
        self.thresholds = store.load_thresholds(defaults)

    def for_class(self, query_class: str) -> Thresholds:
        return self.thresholds.get(query_class, self.thresholds["factoid"])

    def snapshot(self) -> dict[str, dict[str, float]]:
        return {name: value.model_dump() for name, value in self.thresholds.items()}

    def update(
        self,
        query_class: str,
        confidence: float,
        correct: bool,
        *,
        weight: float = 1.0,
    ) -> Thresholds:
        current = self.for_class(query_class)
        step = self.learning_rate * max(0.0, min(1.0, weight))

        if correct:
            high = current.high - step
            mid = current.mid - step * 0.5
            low = current.low - step * 0.25
        else:
            # A wrong answer that was accepted is the expensive failure: punish it harder.
            multiplier = 1.5 if confidence >= current.high else 1.0
            high = current.high + step * multiplier
            mid = current.mid + step * 0.5
            low = current.low + step * 0.25

        high = min(MAX_HIGH, max(MIN_HIGH, high))
        mid = min(min(MAX_MID, high - 0.05), max(MIN_MID, mid))
        low = min(min(MAX_LOW, mid - 0.05), max(MIN_LOW, low))

        updated = Thresholds(high=round(high, 4), mid=round(mid, 4), low=round(low, 4))
        self.thresholds[query_class] = updated
        self.store.save_thresholds(query_class, updated)
        logger.info(
            "TSO updated %s: high=%.3f mid=%.3f low=%.3f (correct=%s, C=%.3f)",
            query_class,
            updated.high,
            updated.mid,
            updated.low,
            correct,
            confidence,
        )
        return updated

    def record_outcome(self, trace_id: str, correct: bool, source: str = "user") -> Thresholds | None:
        row = self.store.get_request(trace_id)
        if row is None:
            logger.warning("feedback for unknown trace_id=%s", trace_id)
            return None

        recorded = self.store.record_feedback(trace_id, correct, source=source)
        if not recorded:
            return None

        return self.update(
            query_class=str(row["query_class"]),
            confidence=float(row["confidence"]),
            correct=correct,
        )

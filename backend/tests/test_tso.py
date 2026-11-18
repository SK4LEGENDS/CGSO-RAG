import pytest

from cgso_rag.core.store import Store
from cgso_rag.core.tso import ThresholdOptimizer


def test_correct_answer_lowers_the_accept_bar(config) -> None:
    store = Store(config.storage)
    store.init()
    optimizer = ThresholdOptimizer(store, config.thresholds)
    before = optimizer.for_class("factoid")
    after = optimizer.update("factoid", 0.90, correct=True)
    assert after.high < before.high


def test_wrong_answer_raises_the_accept_bar(config) -> None:
    store = Store(config.storage)
    store.init()
    optimizer = ThresholdOptimizer(store, config.thresholds)
    before = optimizer.for_class("factoid")
    after = optimizer.update("factoid", 0.90, correct=False)
    assert after.high > before.high


def test_thresholds_stay_ordered_and_bounded(config) -> None:
    store = Store(config.storage)
    store.init()
    optimizer = ThresholdOptimizer(store, config.thresholds)
    for _ in range(200):
        optimizer.update("multi-hop", 0.95, correct=True)
    lowered = optimizer.for_class("multi-hop")
    assert lowered.low < lowered.mid < lowered.high
    assert lowered.high >= 0.55

    for _ in range(200):
        optimizer.update("multi-hop", 0.10, correct=False)
    raised = optimizer.for_class("multi-hop")
    assert raised.low < raised.mid < raised.high
    assert raised.high <= 0.95


def test_updates_persist_to_lancedb(config) -> None:
    store = Store(config.storage)
    store.init()
    optimizer = ThresholdOptimizer(store, config.thresholds)
    updated = optimizer.update("open-ended", 0.80, correct=False)

    reloaded = ThresholdOptimizer(Store(config.storage), config.thresholds)
    assert reloaded.for_class("open-ended").high == pytest.approx(updated.high)


def test_feedback_for_unknown_trace_is_ignored(config) -> None:
    store = Store(config.storage)
    store.init()
    optimizer = ThresholdOptimizer(store, config.thresholds)
    assert optimizer.record_outcome("does-not-exist", correct=True) is None


async def test_feedback_for_known_request_updates_thresholds(components) -> None:
    result = await components.pipeline.run("What is the decision gate?")
    components.store.record_request(result)

    before = components.tso.for_class(result.query_class).high
    updated = components.tso.record_outcome(result.trace_id, correct=False)
    assert updated is not None
    assert updated.high >= before
    assert components.store.get_request(result.trace_id)["correct"] == 0

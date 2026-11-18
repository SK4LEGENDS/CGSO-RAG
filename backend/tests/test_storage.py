"""LanceDB storage: traces, feedback, thresholds and the vector table."""

from __future__ import annotations

import pytest

from cgso_rag.config import Thresholds
from cgso_rag.core.store import Store
from cgso_rag.core.types import Cost, PipelineResult, Signals


def _result(trace_id: str, query_class: str = "factoid", confidence: float = 0.7) -> PipelineResult:
    return PipelineResult(
        trace_id=trace_id,
        question="What is the composite confidence estimator?",
        answer="C is a weighted sum.",
        action="accept",
        confidence=confidence,
        signals=Signals(ets=0.6, scs=0.7, rsg=0.5),
        thresholds={"high": 0.8, "mid": 0.55, "low": 0.35},
        fired_threshold=0.8,
        query_class=query_class,
        query_class_reason="test",
        rare_entities=[],
        sources=[],
        trace=[],
        cost=Cost(retrievals=1, llm_calls=2, tokens=40, latency_ms=12),
    )


@pytest.fixture()
def store(config) -> Store:
    store = Store(config.storage)
    store.init()
    return store


def test_record_and_fetch_request(store: Store) -> None:
    store.record_request(_result("trace-0001"))
    row = store.get_request("trace-0001")
    assert row is not None
    assert row["query_class"] == "factoid"
    assert row["correct"] is None
    assert "trace_json" not in row  # the payload stays out of the optimizer's view


def test_record_request_replaces_the_same_trace(store: Store) -> None:
    store.record_request(_result("trace-0002", confidence=0.4))
    store.record_request(_result("trace-0002", confidence=0.9))
    assert store.get_request("trace-0002")["confidence"] == pytest.approx(0.9)
    assert store.label_stats() == {"-1": 1}


def test_feedback_labels_the_request(store: Store) -> None:
    store.record_request(_result("trace-0003"))
    assert store.record_feedback("trace-0003", True, source="user") is True
    assert store.get_request("trace-0003")["correct"] == 1
    labelled = store.labelled_rows()
    assert [row["trace_id"] for row in labelled] == ["trace-0003"]
    assert labelled[0]["correct"] is True


def test_feedback_for_unknown_trace_is_refused(store: Store) -> None:
    assert store.record_feedback("missing-trace", True) is False


def test_quotes_in_trace_ids_do_not_break_filters(store: Store) -> None:
    store.record_request(_result("it's-a-trace"))
    assert store.get_request("it's-a-trace") is not None


def test_thresholds_round_trip(store: Store) -> None:
    store.save_thresholds("factoid", Thresholds(high=0.71, mid=0.5, low=0.3))
    store.save_thresholds("factoid", Thresholds(high=0.69, mid=0.49, low=0.29))
    loaded = store.load_thresholds({"factoid": Thresholds(high=0.8, mid=0.55, low=0.35)})
    assert loaded["factoid"].high == pytest.approx(0.69)


def test_vector_table_ranks_by_cosine(config) -> None:
    from cgso_rag.core.embeddings import HashingEmbedder
    from cgso_rag.indexing import build_index, load_or_build_index

    store = Store(config.storage)
    store.init()
    built = build_index(config, store)
    reloaded = load_or_build_index(config, store)

    query = "how is the confidence score computed"
    first = built.search(query, top_k=3)
    second = reloaded.search(query, top_k=3)
    assert [s.id for s in first.sources] == [s.id for s in second.sources]
    assert len(first.dense_scores) == 2
    assert isinstance(built.embedder, HashingEmbedder)


def test_dense_scores_are_similarities(config) -> None:
    from cgso_rag.indexing import build_index

    store = Store(config.storage)
    store.init()
    retriever = build_index(config, store)
    result = retriever.search("confidence score", top_k=3)
    assert all(-1.0 <= score <= 1.0 for score in result.dense_scores)
    assert result.dense_scores[0] >= result.dense_scores[1]

import numpy as np

from cgso_rag.core.retrieval import (
    BM25Index,
    DenseIndex,
    Hit,
    HybridRetriever,
    reciprocal_rank_fusion,
)
from cgso_rag.core.types import Document


def test_bm25_ranks_relevant_document_first() -> None:
    documents = [
        Document(id="a", title="Confidence", doc="x.md", text="confidence score signals entropy"),
        Document(id="b", title="Photosynthesis", doc="y.md", text="chloroplast light water oxygen"),
        Document(id="c", title="Gate", doc="z.md", text="decision gate thresholds accept"),
    ]
    index = BM25Index(documents)
    hits = index.search("confidence entropy", top_k=3)
    assert hits[0].doc_id == "a"


def test_reciprocal_rank_fusion_rewards_agreement() -> None:
    left = [Hit("a", 0.9), Hit("b", 0.8)]
    right = [Hit("b", 0.95), Hit("c", 0.7)]
    fused = reciprocal_rank_fusion([left, right], k=60)
    # "b" appears high in both lists, so it must win.
    assert fused[0].doc_id == "b"


def test_dense_index_returns_cosine_order() -> None:
    matrix = np.array([[1.0, 0.0], [0.0, 1.0], [0.7, 0.7]], dtype=np.float32)
    index = DenseIndex(["x", "y", "z"], matrix)
    hits = index.search(np.array([1.0, 0.0], dtype=np.float32), top_k=2)
    assert hits[0].doc_id == "x"


def test_retrieval_gap_is_large_for_clear_winner() -> None:
    assert HybridRetriever.retrieval_gap([0.90, 0.20]) > 0.75
    assert HybridRetriever.retrieval_gap([0.50, 0.495]) < 0.1


def test_hybrid_search_finds_confidence_document(config) -> None:
    from cgso_rag.bootstrap import build_components

    components = build_components(config)
    result = components.retriever.search("how is the confidence score computed", top_k=4)
    assert result.documents
    assert any("confidence" in document.title.lower() for document in result.documents)
    # RSG consumes the top-2 dense scores, not one score per fused document.
    assert len(result.dense_scores) == 2
    assert 0.0 <= result.rsg <= 1.0

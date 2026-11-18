"""Per-chat document scope: retrieval limited to selected documents."""

from __future__ import annotations

from fastapi.testclient import TestClient

from cgso_rag.api.app import create_app
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.core.retrieval import HybridRetriever
from cgso_rag.core.types import Document

EMBEDDER = HashingEmbedder(384)


def _retriever() -> HybridRetriever:
    documents = [
        Document(id="a1", title="Leave", doc="hr.pdf", text="Staff accrue leave days each month."),
        Document(id="a2", title="Leave", doc="hr.pdf", text="Unused leave carries over for three months."),
        Document(id="b1", title="Parking", doc="parking.txt", text="Parking permits renew each January for staff."),
    ]
    return HybridRetriever(documents, EMBEDDER)


def test_unscoped_search_can_see_every_document() -> None:
    result = _retriever().search("staff leave and parking permits", top_k=5)
    assert {s.doc for s in result.sources} == {"hr.pdf", "parking.txt"}


def test_scoped_search_returns_only_selected_documents() -> None:
    result = _retriever().search("staff leave and parking permits", top_k=5, sources=["parking.txt"])
    assert result.sources and all(s.doc == "parking.txt" for s in result.sources)


def test_empty_scope_returns_nothing() -> None:
    result = _retriever().search("leave", top_k=5, sources=["missing.pdf"])
    assert result.sources == [] and result.documents == []


def test_dense_only_scope_mask() -> None:
    import numpy as np

    from cgso_rag.core.retrieval import DenseIndex

    index = DenseIndex(["x", "y", "z"], np.eye(3, dtype=np.float32))
    hits = index.search(np.array([1.0, 0.0, 0.0], dtype=np.float32), top_k=3, allowed={"y", "z"})
    assert [h.doc_id for h in hits] == ["y", "z"]


def test_api_query_respects_sources_and_delete_removes_upload(config, tmp_path) -> None:  # noqa: ANN001
    config.ingest.image_dir = str(tmp_path / "images")
    config.ingest.upload_dir = str(tmp_path / "uploads")
    config.sanitize.min_outlier_blocks = 99
    with TestClient(create_app(config)) as client:
        client.post("/ingest", files={"file": ("scope-a.txt", b"The atlas project archive closes in May.", "text/plain")})
        client.post("/ingest", files={"file": ("scope-b.txt", b"The kiln project archive closes in June.", "text/plain")})

        scoped = client.get(
            "/query/stream",
            params={"question": "When does the archive close?", "sources": ["scope-b.txt"]},
        )
        assert scoped.status_code == 200
        # Errors travel inside the SSE stream, so a 200 alone proves nothing.
        assert "event: result" in scoped.text and "event: error" not in scoped.text

        removed = client.delete("/sources/scope-b.txt").json()
        assert removed["removedChunks"] >= 1
        names = [s["source"] for s in client.get("/sources").json()["sources"]]
        assert "scope-b.txt" not in names and "scope-a.txt" in names
        assert client.delete("/sources/scope-b.txt").status_code == 404

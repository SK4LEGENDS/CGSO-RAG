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


# ---------------------------------------------------------------- question words and overviews


def test_search_terms_drop_question_words_but_never_empty_the_query() -> None:
    from cgso_rag.core.retrieval import search_terms

    assert search_terms("What is Apache Spark?") == "apache spark"
    assert search_terms("Explain what this is") == "explain what this is"  # nothing else left


def _scala_notes() -> HybridRetriever:
    documents = [
        Document(id="s1", title="Module 3: Scala", doc="m3.pdf", text="Module 3 covers Scala data structures."),
        Document(id="s2", title="What is scala", doc="m3.pdf", text="What is scala: a statically typed language."),
        Document(id="s3", title="What is scala", doc="m3.pdf", text="What is scala: it mixes OOP and functions."),
        Document(id="s4", title="Spark", doc="m3.pdf", text="Apache Spark is a distributed engine written in Scala."),
        Document(id="s5", title="Control structures", doc="m3.pdf", text="If, for and while control the flow."),
        Document(id="o1", title="Leave", doc="hr.pdf", text="Staff accrue leave days each month."),
    ]
    return HybridRetriever(documents, EMBEDDER)


def test_a_what_is_heading_no_longer_wins_every_what_is_question() -> None:
    result = _scala_notes().search("what is Apache Spark?", top_k=3, sources=["m3.pdf"])
    assert result.sources[0].id == "s4"


def test_a_section_headed_by_the_topic_beats_passages_that_mention_it() -> None:
    result = _scala_notes().search("what is scala?", top_k=3, sources=["m3.pdf"])
    assert result.sources[0].id in {"s2", "s3"}


def test_overview_takes_each_section_opening_in_reading_order() -> None:
    result = _scala_notes().overview(["m3.pdf"], top_k=4)
    assert [s.id for s in result.sources] == ["s1", "s2", "s4", "s5"]  # s3 repeats a heading
    assert result.rsg == 1.0


def test_overview_of_a_file_without_headings_spreads_through_it() -> None:
    documents = [
        Document(id=f"t{i}", title="notes.txt", doc="notes.txt", text=f"Paragraph {i} about topic {i}.")
        for i in range(10)
    ]
    result = HybridRetriever(documents, EMBEDDER).overview(["notes.txt"], top_k=4)
    ids = [s.id for s in result.sources]
    assert len(ids) == 4 and ids[0] == "t0" and ids[-1] in {"t6", "t7", "t8", "t9"}


def test_overview_shares_passages_across_selected_documents() -> None:
    result = _scala_notes().overview(["m3.pdf", "hr.pdf"], top_k=3)
    assert [s.id for s in result.sources] == ["s1", "o1", "s2"]


def test_scoped_chat_always_reads_the_document(config, tmp_path) -> None:  # noqa: ANN001
    config.ingest.image_dir = str(tmp_path / "images")
    config.ingest.upload_dir = str(tmp_path / "uploads")
    config.sanitize.min_outlier_blocks = 99
    with TestClient(create_app(config)) as client:
        client.post("/ingest", files={"file": ("kiln.txt", b"The kiln project archive closes in June.", "text/plain")})
        # A short question with no cues is "simple", which normally skips retrieval.
        result = client.post("/query", json={"question": "kiln archive", "sources": ["kiln.txt"]}).json()
        assert result["queryClass"] == "simple"
        assert result["sources"] and all(s["doc"] == "kiln.txt" for s in result["sources"])

        summary = client.post(
            "/query", json={"question": "What is this document about?", "sources": ["kiln.txt"]}
        ).json()
        assert summary["sources"] and summary["sources"][0]["score"] == 1.0


def test_hyphenated_headings_match_the_spaced_words() -> None:
    documents = [
        Document(id="h1", title="Syllabus", doc="py.pdf", text="Topics: data structures, file handling, statements."),
        Document(
            id="h2",
            title="Selectional (conditional-branching/Decision Control Flow)",
            doc="py.pdf",
            text="Selection structure: if, if-else, elif and nested if.",
        ),
    ]
    retriever = HybridRetriever(documents, EMBEDDER, alpha=0.2)  # the live setting
    result = retriever.search("list all types of conditional branching statements", top_k=2)
    assert result.sources[0].id == "h2"

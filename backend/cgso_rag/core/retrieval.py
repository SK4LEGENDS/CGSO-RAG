"""Hybrid retrieval: Okapi BM25 + dense cosine, fused with reciprocal rank fusion.

Both indexes are built once by `scripts/build_index.py` and loaded into RAM at
startup. FAISS is not required for the corpus sizes this project evaluates; the
dense search is a single matrix product. If the corpus grows, `DenseIndex` is the
only class that needs a FAISS backend.
"""

from __future__ import annotations

import json
import math
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from cgso_rag.core.embeddings import HashingEmbedder, tokenize
from cgso_rag.core.types import Document, Source


@dataclass(slots=True)
class Hit:
    doc_id: str
    score: float


@dataclass(slots=True)
class RetrievalResult:
    documents: list[Document]
    sources: list[Source]
    dense_scores: list[float]
    bm25_scores: list[float]
    rsg: float
    forced: bool = False


class BM25Index:
    """Okapi BM25 over an in-memory document collection."""

    def __init__(self, documents: list[Document], k1: float = 1.5, b: float = 0.75) -> None:
        self.k1 = k1
        self.b = b
        self.doc_ids = [doc.id for doc in documents]
        self.term_frequencies: list[Counter[str]] = []
        self.lengths: list[int] = []
        document_frequency: Counter[str] = Counter()

        for document in documents:
            tokens = tokenize(f"{document.title} {document.text}")
            counts = Counter(tokens)
            self.term_frequencies.append(counts)
            self.lengths.append(len(tokens))
            document_frequency.update(counts.keys())

        self.n_documents = max(1, len(documents))
        self.avg_length = max(1e-9, sum(self.lengths) / self.n_documents)
        self.idf = {
            term: math.log(1 + (self.n_documents - freq + 0.5) / (freq + 0.5))
            for term, freq in document_frequency.items()
        }
        self.vocabulary = set(self.idf)

    def search(self, query: str, top_k: int = 10) -> list[Hit]:
        terms = set(tokenize(query))
        if not terms:
            return []

        scored: list[Hit] = []
        for index, counts in enumerate(self.term_frequencies):
            score = 0.0
            length = self.lengths[index]
            for term in terms:
                frequency = counts.get(term)
                if not frequency:
                    continue
                idf = self.idf.get(term, 0.0)
                denominator = frequency + self.k1 * (
                    1 - self.b + self.b * length / self.avg_length
                )
                score += idf * (frequency * (self.k1 + 1)) / denominator
            if score > 0:
                scored.append(Hit(self.doc_ids[index], score))

        scored.sort(key=lambda hit: hit.score, reverse=True)
        return scored[:top_k]


class DenseIndex:
    """Cosine similarity over a precomputed embedding matrix."""

    def __init__(self, ids: list[str], matrix: np.ndarray) -> None:
        if matrix.ndim != 2:
            raise ValueError("matrix must be 2-D")
        if len(ids) != matrix.shape[0]:
            raise ValueError("ids and matrix rows must match")
        self.ids = ids
        self.matrix = matrix.astype(np.float32, copy=False)

    def search(self, vector: np.ndarray, top_k: int = 10) -> list[Hit]:
        if self.matrix.size == 0:
            return []
        scores = self.matrix @ vector.astype(np.float32)
        order = np.argsort(-scores)[:top_k]
        return [Hit(self.ids[int(index)], float(scores[int(index)])) for index in order]

    def score_all(self, vector: np.ndarray) -> np.ndarray:
        return self.matrix @ vector.astype(np.float32)


def reciprocal_rank_fusion(
    rankings: list[list[Hit]],
    k: int = 60,
    weights: list[float] | None = None,
) -> list[Hit]:
    """Fuse ranked lists by summing weight / (k + rank)."""
    if weights is None:
        weights = [1.0] * len(rankings)

    fused: dict[str, float] = {}
    for ranking, weight in zip(rankings, weights, strict=False):
        for rank, hit in enumerate(ranking, start=1):
            fused[hit.doc_id] = fused.get(hit.doc_id, 0.0) + weight / (k + rank)
    return sorted(
        (Hit(doc_id, score) for doc_id, score in fused.items()),
        key=lambda hit: hit.score,
        reverse=True,
    )


def _snippet(text: str, query: str, limit: int = 260) -> str:
    sentences = [sentence.strip() for sentence in text.replace("\n", " ").split(". ") if sentence.strip()]
    if not sentences:
        return text[:limit]

    terms = set(tokenize(query))
    best = max(
        sentences,
        key=lambda sentence: len(terms & set(tokenize(sentence))),
    )
    snippet = best if best.endswith(".") else f"{best}."
    return snippet if len(snippet) <= limit else f"{snippet[: limit - 1].rstrip()}…"


class HybridRetriever:
    """BM25 + dense retrieval with RRF fusion."""

    def __init__(
        self,
        documents: list[Document],
        embedder: HashingEmbedder,
        *,
        rrf_k: int = 60,
        k1: float = 1.5,
        b: float = 0.75,
    ) -> None:
        self.documents = documents
        self.by_id = {document.id: document for document in documents}
        self.embedder = embedder
        self.rrf_k = rrf_k
        self.bm25 = BM25Index(documents, k1=k1, b=b)
        self.dense = DenseIndex(
            [document.id for document in documents],
            embedder.embed_many([f"{document.title} {document.text}" for document in documents]),
        )

    @property
    def vocabulary(self) -> set[str]:
        return self.bm25.vocabulary

    def search(self, query: str, top_k: int = 5, *, forced: bool = False) -> RetrievalResult:
        if not self.documents:
            return RetrievalResult([], [], [], [], 0.0, forced)

        depth = max(top_k * 3, 20)
        dense_hits = self.dense.search(self.embedder.embed(query), top_k=depth)
        bm25_hits = self.bm25.search(query, top_k=depth)

        # BM25 is weighted slightly higher: with a small corpus the lexical signal is
        # sharper than a hashing embedder, and the paper reports the weight.
        fused = reciprocal_rank_fusion(
            [dense_hits, bm25_hits], k=self.rrf_k, weights=[1.0, 1.5]
        )[:top_k]

        dense_lookup = {hit.doc_id: hit.score for hit in dense_hits}
        bm25_lookup = {hit.doc_id: hit.score for hit in bm25_hits}
        max_bm25 = max((hit.score for hit in bm25_hits), default=1.0) or 1.0

        documents: list[Document] = []
        sources: list[Source] = []

        for hit in fused:
            document = self.by_id.get(hit.doc_id)
            if document is None:
                continue

            dense_score = float(dense_lookup.get(hit.doc_id, 0.0))
            bm25_score = float(bm25_lookup.get(hit.doc_id, 0.0))
            # Blended relevance keeps the displayed score meaningful when a document
            # was found by only one of the two retrievers.
            relevance = 0.55 * max(0.0, dense_score) + 0.45 * min(1.0, bm25_score / max_bm25)

            documents.append(document)
            sources.append(
                Source(
                    id=document.id,
                    title=document.title,
                    doc=document.doc,
                    snippet=_snippet(document.text, query),
                    score=round(min(1.0, relevance), 3),
                )
            )

        # RSG is a property of the dense ranking, not of the fused order.
        top_dense = [hit.score for hit in dense_hits[:2]]

        return RetrievalResult(
            documents=documents,
            sources=sources,
            dense_scores=top_dense,
            bm25_scores=[float(bm25_lookup.get(document.id, 0.0)) for document in documents],
            rsg=self.retrieval_gap(top_dense),
            forced=forced,
        )

    @staticmethod
    def retrieval_gap(dense_scores: list[float]) -> float:
        """RSG signal: how clearly the top hit beat the runner-up."""
        if not dense_scores:
            return 0.0
        if len(dense_scores) == 1:
            return 1.0
        top, second = dense_scores[0], dense_scores[1]
        gap = max(0.0, top - second)
        return float(min(1.0, gap / max(0.18, abs(top))))

    # ------------------------------------------------------------------ storage

    def save(self, directory: Path) -> None:
        directory.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(
            directory / "dense.npz",
            ids=np.array([document.id for document in self.documents]),
            matrix=self.dense.matrix,
        )
        (directory / "corpus.json").write_text(
            json.dumps([document.model_dump() for document in self.documents]),
            encoding="utf-8",
        )
        (directory / "meta.json").write_text(
            json.dumps(
                {
                    "embedder": self.embedder.name,
                    "dim": self.embedder.dim,
                    "documents": len(self.documents),
                    "rrf_k": self.rrf_k,
                },
                indent=2,
            ),
            encoding="utf-8",
        )

    @classmethod
    def load(cls, directory: Path, embedder: HashingEmbedder, *, rrf_k: int = 60) -> HybridRetriever:
        corpus_path = directory / "corpus.json"
        dense_path = directory / "dense.npz"
        if not corpus_path.exists() or not dense_path.exists():
            raise FileNotFoundError(
                f"index missing in {directory} — run `python -m scripts.build_index` first"
            )

        documents = [Document.model_validate(item) for item in json.loads(corpus_path.read_text("utf-8"))]
        payload = np.load(dense_path)
        ids = [str(item) for item in payload["ids"]]
        matrix = payload["matrix"]

        retriever = cls.__new__(cls)
        retriever.documents = documents
        retriever.by_id = {document.id: document for document in documents}
        retriever.embedder = embedder
        retriever.rrf_k = rrf_k
        retriever.bm25 = BM25Index(documents)
        retriever.dense = DenseIndex(ids, matrix)
        return retriever

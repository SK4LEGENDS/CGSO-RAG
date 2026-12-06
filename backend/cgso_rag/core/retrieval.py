"""Hybrid retrieval: Okapi BM25 + dense cosine, fused with reciprocal rank fusion.

The dense side runs against the LanceDB `documents` table (cosine, brute force), so
the vectors are stored once, in the same database as the traces and thresholds. The
BM25 side is rebuilt in RAM from the same table at startup. `DenseIndex` keeps an
in-memory matrix for unit tests and small experiments.
"""

from __future__ import annotations

import logging
import math
from collections import Counter
from dataclasses import dataclass

import numpy as np

from cgso_rag.core.embeddings import HashingEmbedder, tokenize
from cgso_rag.core.types import Document, Source

logger = logging.getLogger(__name__)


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

    def search(self, query: str, top_k: int = 10, allowed: set[str] | None = None) -> list[Hit]:
        terms = set(tokenize(query))
        if not terms:
            return []

        scored: list[Hit] = []
        for index, counts in enumerate(self.term_frequencies):
            if allowed is not None and self.doc_ids[index] not in allowed:
                continue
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

    def search(self, vector: np.ndarray, top_k: int = 10, allowed: set[str] | None = None) -> list[Hit]:
        if self.matrix.size == 0:
            return []
        scores = self.matrix @ vector.astype(np.float32)
        if allowed is not None:
            mask = np.array([doc_id in allowed for doc_id in self.ids], dtype=bool)
            scores = np.where(mask, scores, -np.inf)
        order = [int(i) for i in np.argsort(-scores)[:top_k] if np.isfinite(scores[int(i)])]
        return [Hit(self.ids[index], float(scores[index])) for index in order]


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


def _snippet(text: str, query: str, limit: int = 700) -> str:
    """The passage the reader sees: the whole chunk, or its densest window when it is long.

    A single sentence gives the model too little to answer from, so the chunk is kept whole
    up to `limit` characters, starting at the sentence with the most query terms.
    """
    flat = " ".join(text.split())
    if len(flat) <= limit:
        return flat
    sentences = [sentence.strip() for sentence in flat.split(". ") if sentence.strip()]
    terms = set(tokenize(query))
    start = 0
    best_score = -1
    for index, sentence in enumerate(sentences):
        score = len(terms & set(tokenize(sentence)))
        if score > best_score:
            best_score, start = score, index
    window = ". ".join(sentences[start:])
    return window if len(window) <= limit else f"{window[: limit - 1].rstrip()}…"


def passages_overlap(left: Document, right: Document) -> bool:
    """True when two chunks would show the reader the same sentence."""
    a, b = left.raw or left.text, right.raw or right.text
    if a in b or b in a:
        return True
    return bool(left.core and right.core and (left.core in b or right.core in a))


class LanceDenseIndex:
    """Cosine search over the LanceDB `documents` table."""

    def __init__(self, table, id_column: str = "chunk_id") -> None:  # noqa: ANN001 - lancedb.table.Table
        self.table = table
        self.id_column = id_column

    def search(self, vector: np.ndarray, top_k: int = 10, allowed: set[str] | None = None) -> list[Hit]:
        query = self.table.search(vector.astype(np.float32).tolist(), vector_column_name="vector").metric("cosine")
        if allowed is not None:
            if not allowed:
                return []
            ids = ", ".join("'" + value.replace("'", "''") + "'" for value in sorted(allowed))
            query = query.where(f"{self.id_column} IN ({ids})", prefilter=True)
        rows = query.limit(top_k).to_list()
        # LanceDB reports cosine distance (1 - similarity); the pipeline wants similarity.
        return [Hit(str(row[self.id_column]), 1.0 - float(row["_distance"])) for row in rows]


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
        alpha: float = 0.5,
        dense: DenseIndex | LanceDenseIndex | None = None,
    ) -> None:
        self.documents = documents
        self.by_id = {document.id: document for document in documents}
        self.embedder = embedder
        self.rrf_k = rrf_k
        self.alpha = alpha
        self.bm25 = BM25Index(documents, k1=k1, b=b)
        if dense is None:
            dense = DenseIndex(
                [document.id for document in documents],
                embedder.embed_many([f"{document.title} {document.text}" for document in documents]),
            )
        self.dense = dense

    @property
    def vocabulary(self) -> set[str]:
        return self.bm25.vocabulary

    def search(
        self,
        query: str,
        top_k: int = 5,
        *,
        forced: bool = False,
        sources: list[str] | None = None,
    ) -> RetrievalResult:
        """Hybrid search. `sources` limits it to chunks of those documents (None = all)."""
        if not self.documents:
            logger.warning("retrieval skipped: the index is empty")
            return RetrievalResult([], [], [], [], 0.0, forced)
        allowed: set[str] | None = None
        if sources is not None:
            names = set(sources)
            allowed = {document.id for document in self.documents if document.doc in names}
            if not allowed:
                logger.warning(
                    "retrieval found nothing: none of the %d selected documents is indexed", len(names)
                )
                return RetrievalResult([], [], [], [], 0.0, forced)

        depth = max(top_k * 3, 20)
        dense_hits = self.dense.search(self.embedder.embed(query), top_k=depth, allowed=allowed)
        bm25_hits = self.bm25.search(query, top_k=depth, allowed=allowed)

        # alpha = 0.5 weighs the two rankings equally; 1.0 is dense only, 0.0 is BM25 only.
        # Look further than top_k so overlapping windows can be skipped without losing coverage.
        fused = reciprocal_rank_fusion(
            [dense_hits, bm25_hits], k=self.rrf_k, weights=[2 * self.alpha, 2 * (1 - self.alpha)]
        )[: top_k * 4]

        dense_lookup = {hit.doc_id: hit.score for hit in dense_hits}
        bm25_lookup = {hit.doc_id: hit.score for hit in bm25_hits}
        max_bm25 = max((hit.score for hit in bm25_hits), default=1.0) or 1.0

        documents: list[Document] = []
        sources: list[Source] = []

        kept: list[Document] = []
        for hit in fused:
            if len(documents) >= top_k:
                break
            document = self.by_id.get(hit.doc_id)
            if document is None:
                continue
            # Neighbouring chunks share sentences; a passage already covered by an earlier one is skipped.
            if any(passages_overlap(document, earlier) for earlier in kept):
                continue
            kept.append(document)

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
                    snippet=_snippet(document.raw or document.text, query),
                    score=round(min(1.0, relevance), 3),
                )
            )

        # RSG is a property of the dense ranking, not of the fused order.
        # The runner-up must be a different passage: a neighbouring chunk shares sentences with the
        # top hit and scores almost the same, which would pin the gap at zero.
        top_dense = [hit.score for hit in dense_hits[:1]]
        top_document = self.by_id.get(dense_hits[0].doc_id) if dense_hits else None
        for hit in dense_hits[1:]:
            other = self.by_id.get(hit.doc_id)
            if top_document is None or other is None or not passages_overlap(top_document, other):
                top_dense.append(hit.score)
                break

        rsg = self.retrieval_gap(top_dense)
        logger.debug(
            "retrieved %d passages (dense %d, BM25 %d hits, top_k %d) · RSG %.2f",
            len(sources),
            len(dense_hits),
            len(bm25_hits),
            top_k,
            rsg,
            extra={"scoped": allowed is not None},
        )
        return RetrievalResult(
            documents=documents,
            sources=sources,
            dense_scores=top_dense,
            bm25_scores=[float(bm25_lookup.get(document.id, 0.0)) for document in documents],
            rsg=rsg,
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

"""Retrieval index: the LanceDB `chunks` table is the single source of truth.

* `build_index`        — (re)load the seed corpus into `chunks` with origin "corpus"
* `load_or_build_index` — at API startup: reuse the table when it matches the embedder,
                          otherwise build the seed corpus (or start empty)
* `retriever_from_table` — BM25 is rebuilt in memory from the table; dense search runs
                          against the table itself, so uploads are visible immediately
                          after `refresh`.
"""

from __future__ import annotations

import json
import logging
from collections import OrderedDict
from pathlib import Path

import numpy as np

from cgso_rag.config import AppConfig
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.core.retrieval import DenseIndex, HybridRetriever, LanceDenseIndex
from cgso_rag.core.store import Store
from cgso_rag.core.types import Document
from cgso_rag.ingest.blocks import ContentBlock, ParsedDocument
from cgso_rag.ingest.pipeline import ingest_document

logger = logging.getLogger(__name__)

CHUNKS_TABLE = "chunks"
CORPUS_ORIGIN = "corpus"


def load_corpus_documents(path: Path) -> list[ParsedDocument]:
    """Seed corpus JSONL -> one ParsedDocument per `doc` value.

    Each line is a passage: its `title` becomes a heading and its `text` a paragraph.
    Lines that share a `doc` value are one document.
    """
    if not path.exists():
        raise FileNotFoundError(f"corpus not found: {path}")

    grouped: OrderedDict[str, list[ContentBlock]] = OrderedDict()
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            item = json.loads(line)
            for key in ("id", "title", "doc", "text"):
                if not isinstance(item.get(key), str) or not item[key].strip():
                    raise ValueError(f"field '{key}' must be a non-empty string")
        except (ValueError, TypeError, AttributeError) as error:
            raise ValueError(f"invalid corpus line {line_number}: {error}") from error
        blocks = grouped.setdefault(item["doc"], [])
        blocks.append(ContentBlock("heading", item["title"], level=2))
        blocks.append(ContentBlock("paragraph", item["text"]))

    if not grouped:
        raise ValueError(f"corpus is empty: {path}")
    return [ParsedDocument(source=name, blocks=blocks) for name, blocks in grouped.items()]


def build_index(config: AppConfig, store: Store | None = None) -> HybridRetriever:
    """Replace the seed corpus in the `chunks` table with the corpus file."""
    embedder = HashingEmbedder(config.retrieval.embedding_dim)
    store = store or Store(config.storage)
    store.init()
    corpus_path = config.resolve(config.retrieval.corpus_path)
    documents = load_corpus_documents(corpus_path)

    store.delete_origin(CORPUS_ORIGIN)
    for document in documents:
        ingest_document(
            document,
            kind="corpus",
            store=store,
            embedder=embedder,
            config=config,
            origin=CORPUS_ORIGIN,
        )
    logger.info("indexed %d corpus documents from %s", len(documents), corpus_path)
    return retriever_from_table(store, embedder, config)


def load_or_build_index(config: AppConfig, store: Store) -> HybridRetriever:
    embedder = HashingEmbedder(config.retrieval.embedding_dim)
    if store.chunk_count() > 0 and _table_width(store) == embedder.dim:
        return retriever_from_table(store, embedder, config)
    if store.chunk_count() > 0:
        logger.warning("chunks table has a different vector width; rebuilding the corpus")
    corpus_path = config.resolve(config.retrieval.corpus_path)
    if corpus_path.exists():
        return build_index(config, store)
    return empty_retriever(embedder, config)


def _table_width(store: Store) -> int:
    return int(store.db.open_table(CHUNKS_TABLE).schema.field("vector").type.list_size)


def passage_text(row: dict) -> str:
    """The text the reader sees for one chunk: its heading, then the sentences around it.

    A chunk is a single sentence for search precision; the reader gets the sentence with
    its neighbours so an answer has enough to stand on.
    """
    import json as _json

    context = _json.loads(row.get("proposition_context") or "{}")
    parts = [context.get("prev"), row.get("raw") or "", context.get("next")]
    body = " ".join(part for part in parts if part)
    heading = row.get("parent_heading") or ""
    return f"{heading}: {body}" if heading and body else (body or heading)


def retriever_from_table(store: Store, embedder: HashingEmbedder, config: AppConfig) -> HybridRetriever:
    if store.chunk_count() == 0:
        return empty_retriever(embedder, config)
    table = store.db.open_table(CHUNKS_TABLE)
    rows = table.search().select(
        ["chunk_id", "text", "raw", "proposition_context", "parent_heading", "source"]
    ).to_list()
    documents = [
        Document(
            id=row["chunk_id"],
            title=row["parent_heading"] or row["source"],
            doc=row["source"],
            text=row["text"],
            raw=passage_text(row),
            core=row.get("raw") or "",
        )
        for row in rows
    ]
    return HybridRetriever(
        documents,
        embedder,
        rrf_k=config.retrieval.rrf_k,
        alpha=config.retrieval.hybrid_alpha,
        dense=LanceDenseIndex(table),
    )


def empty_retriever(embedder: HashingEmbedder, config: AppConfig) -> HybridRetriever:
    """A retriever with no documents: the pipeline runs and answers without evidence."""
    return HybridRetriever(
        [],
        embedder,
        rrf_k=config.retrieval.rrf_k,
        alpha=config.retrieval.hybrid_alpha,
        dense=DenseIndex([], np.zeros((0, embedder.dim), dtype=np.float32)),
    )

"""Index construction shared by the API startup and `scripts/build_index.py`."""

from __future__ import annotations

import json
import logging
from pathlib import Path

from cgso_rag.config import AppConfig
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.core.retrieval import HybridRetriever
from cgso_rag.core.types import Document

logger = logging.getLogger(__name__)


def load_corpus(path: Path) -> list[Document]:
    if not path.exists():
        raise FileNotFoundError(f"corpus not found: {path}")

    documents: list[Document] = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            documents.append(Document.model_validate(json.loads(line)))
        except Exception as error:  # noqa: BLE001
            raise ValueError(f"invalid corpus line {line_number}: {error}") from error

    if not documents:
        raise ValueError(f"corpus is empty: {path}")
    return documents


def build_index(config: AppConfig) -> HybridRetriever:
    embedder = HashingEmbedder(config.retrieval.embedding_dim)
    corpus_path = config.resolve(config.retrieval.corpus_path)
    documents = load_corpus(corpus_path)
    retriever = HybridRetriever(documents, embedder, rrf_k=config.retrieval.rrf_k)
    retriever.save(config.resolve(config.retrieval.index_dir))
    logger.info("indexed %d documents from %s", len(documents), corpus_path)
    return retriever


def load_or_build_index(config: AppConfig) -> HybridRetriever:
    embedder = HashingEmbedder(config.retrieval.embedding_dim)
    index_dir = config.resolve(config.retrieval.index_dir)
    meta = index_dir / "meta.json"

    if meta.exists():
        try:
            payload = json.loads(meta.read_text(encoding="utf-8"))
            if payload.get("dim") == embedder.dim and payload.get("embedder") == embedder.name:
                return HybridRetriever.load(index_dir, embedder, rrf_k=config.retrieval.rrf_k)
            logger.warning("index was built by a different embedder; rebuilding")
        except Exception:  # noqa: BLE001 - rebuild on any index damage
            logger.warning("index could not be loaded; rebuilding", exc_info=True)

    return build_index(config)

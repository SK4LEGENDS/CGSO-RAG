"""Layer 1 orchestration: one file in, sanitized and indexed chunks out.

`ingest_bytes` is what the API's POST /ingest and the seed-corpus build both call.
Re-ingesting a file replaces its previous chunks, so ingesting twice does not duplicate.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from cgso_rag.config import AppConfig
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.core.store import Store
from cgso_rag.ingest.blocks import ParsedDocument
from cgso_rag.ingest.chunking import chunk_document, to_row
from cgso_rag.ingest.parsers import parse_bytes, route
from cgso_rag.ingest.sanitize import sanitize


@dataclass
class IngestReport:
    source: str
    kind: str
    blocks: int
    chunks: int
    quarantined: dict[str, int] = field(default_factory=dict)  # flag type -> count
    metadata_stripped: bool = False

    def as_dict(self) -> dict:
        return {
            "source": self.source,
            "kind": self.kind,
            "blocks": self.blocks,
            "chunks": self.chunks,
            "quarantined": self.quarantined,
            "metadataStripped": self.metadata_stripped,
        }


def ingest_document(
    document: ParsedDocument,
    *,
    kind: str,
    store: Store,
    embedder: HashingEmbedder,
    config: AppConfig,
    origin: str = "upload",
) -> IngestReport:
    """Sanitize, chunk, embed and store one parsed document."""
    store.init()
    cleaned = sanitize(document, config.sanitize, embedder)
    store.log_security(cleaned.log_entries(document.source))

    chunks = chunk_document(ParsedDocument(source=document.source, blocks=cleaned.blocks))
    rows: list[dict] = []
    if chunks:
        vectors = embedder.embed_many([chunk.text for chunk in chunks])
        rows = [to_row(chunk, vectors[index].tolist(), origin) for index, chunk in enumerate(chunks)]
    store.replace_chunks(rows, dim=embedder.dim, origin=origin, source=document.source)

    quarantined: dict[str, int] = {}
    for _, flag in cleaned.quarantined:
        quarantined[flag] = quarantined.get(flag, 0) + 1
    return IngestReport(
        source=document.source,
        kind=kind,
        blocks=len(document.blocks),
        chunks=len(rows),
        quarantined=quarantined,
        metadata_stripped=bool(cleaned.stripped_metadata),
    )


def ingest_bytes(
    name: str,
    data: bytes,
    *,
    store: Store,
    embedder: HashingEmbedder,
    config: AppConfig,
    origin: str = "upload",
) -> IngestReport:
    kind = route(name).kind
    image_dir = config.resolve(config.ingest.image_dir)
    document = parse_bytes(Path(name).name, data, kind, image_dir=image_dir)
    if not document.blocks:
        raise ValueError(f"no text could be extracted from {name}")
    return ingest_document(
        document, kind=kind, store=store, embedder=embedder, config=config, origin=origin
    )

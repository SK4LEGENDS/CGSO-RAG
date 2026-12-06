"""Layer 1 orchestration: one file in, sanitized and indexed chunks out.

`ingest_bytes` is what the API's ingest routes call. Re-ingesting a file replaces its
previous chunks, so ingesting twice does not duplicate.

Quality gate: a document that yields no readable text is refused with the reason (never
indexed as empty placeholders), and pages read by OCR with low recogniser confidence are
reported as warnings so the user knows which pages to check.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from pathlib import Path

from cgso_rag.config import AppConfig
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.core.store import Store
from cgso_rag.ingest.blocks import PageReport, ParsedDocument
from cgso_rag.ingest.chunking import chunk_document, to_row
from cgso_rag.ingest.engine import Progress
from cgso_rag.ingest.parsers import parse_bytes, route
from cgso_rag.ingest.sanitize import REPLACED_FLAGS, sanitize

logger = logging.getLogger(__name__)


@dataclass
class IngestReport:
    source: str
    kind: str
    blocks: int
    chunks: int
    quarantined: dict[str, int] = field(default_factory=dict)  # flag type -> count
    metadata_stripped: bool = False
    pages: list[PageReport] = field(default_factory=list)
    replaced: dict[str, int] = field(default_factory=dict)  # e.g. scanner text layers re-read by OCR
    warnings: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "source": self.source,
            "kind": self.kind,
            "blocks": self.blocks,
            "chunks": self.chunks,
            "quarantined": self.quarantined,
            "metadataStripped": self.metadata_stripped,
            "pages": [page.as_dict() for page in self.pages],
            "ocrPages": sum(1 for page in self.pages if page.origin in ("ocr", "mixed")),
            "replaced": self.replaced,
            "warnings": self.warnings,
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
    started = time.perf_counter()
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
    replaced: dict[str, int] = {}
    for _, flag in cleaned.quarantined:
        bucket = replaced if flag in REPLACED_FLAGS else quarantined
        bucket[flag] = bucket.get(flag, 0) + 1
    if quarantined:
        # One line per document, not per block: a poisoned PDF can flag hundreds of blocks.
        logger.warning(
            "sanitizer quarantined %d block(s) in %s: %s",
            sum(quarantined.values()),
            document.source,
            ", ".join(f"{flag} {count}" for flag, count in sorted(quarantined.items())),
            extra={"document": document.source, "quarantined": quarantined},
        )
    logger.info(
        "ingested %s (%s): %d blocks -> %d chunks in %.2f s",
        document.source,
        kind,
        len(document.blocks),
        len(rows),
        time.perf_counter() - started,
        extra={"document": document.source, "origin": origin, "chunks": len(rows)},
    )
    return IngestReport(
        source=document.source,
        kind=kind,
        blocks=len(document.blocks),
        chunks=len(rows),
        quarantined=quarantined,
        metadata_stripped=bool(cleaned.stripped_metadata),
        pages=document.pages,
        replaced=replaced,
        warnings=quality_warnings(document, config.ingest.ocr_min_confidence),
    )


def ingest_bytes(
    name: str,
    data: bytes,
    *,
    store: Store,
    embedder: HashingEmbedder,
    config: AppConfig,
    origin: str = "upload",
    progress: Progress | None = None,
) -> IngestReport:
    kind = route(name).kind
    image_dir = config.resolve(config.ingest.image_dir)
    document = parse_bytes(Path(name).name, data, kind, image_dir=image_dir, config=config, progress=progress)
    try:
        require_content(document, kind)
    except ValueError:
        logger.warning("no text could be extracted from %s (%s)", name, kind)
        raise
    if progress:
        progress("indexing", 0, 1)
    report = ingest_document(
        document, kind=kind, store=store, embedder=embedder, config=config, origin=origin
    )
    if progress:
        progress("indexing", 1, 1)
    return report


def require_content(document: ParsedDocument, kind: str) -> None:
    """Refuse a document with nothing readable in it, saying why."""
    readable = [
        block
        for block in document.blocks
        if block.text.strip() and (block.type != "figure" or block.origin == "ocr")
    ]
    if readable or document.hidden:
        return
    if kind == "image" and document.blocks:
        return  # a picture without text is still indexed by its name
    if document.pages and all(page.origin == "empty" for page in document.pages):
        raise ValueError(
            f"no text could be read from {document.source}: OCR found no text on any of its "
            f"{len(document.pages)} page(s). The pages may be blank, or the scan too faint or small to read."
        )
    raise ValueError(f"no text could be extracted from {document.source}")


def quality_warnings(document: ParsedDocument, min_confidence: float) -> list[str]:
    """Pages a person should check: low OCR confidence, or no text at all."""
    warnings = [
        f"page {page.page}: OCR confidence {page.ocr_confidence:.2f} is below {min_confidence:.2f}; "
        "check this page's text against the original"
        for page in document.pages
        if page.ocr_confidence is not None and page.ocr_confidence < min_confidence
    ]
    empty = [page.page for page in document.pages if page.origin == "empty"]
    if empty and len(empty) < len(document.pages):
        warnings.append(f"no text found on page(s) {', '.join(map(str, empty))}")
    return warnings

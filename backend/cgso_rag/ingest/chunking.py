"""Contextual proposition chunking (CPC): one rule per block type.

  Heading    -> never standalone; becomes the parent context of the blocks after it
  Paragraph  -> split into propositions (sentences); each proposition is wrapped with
                its parent heading, its previous and next proposition, document and page
  Table      -> atomic; the caption and column headers are part of its text
  Code       -> atomic; the first comment line (the signature) is part of its text
  Figure     -> atomic; the caption found on the same page is part of its text

Every chunk's indexed `text` is the wrapper (heading + prev + proposition + next) so a
retrieved passage carries enough context to be read on its own. `raw` keeps the
proposition itself.

spaCy dependency parsing is not installed; sentence splitting is a regex. The rule
structure does not change when spaCy is added.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime

from cgso_rag.ingest.blocks import ContentBlock, ParsedDocument

SENTENCE_BREAK = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])")
CAPTION_START = re.compile(r"^(figure|fig\.|table)\s*\d*", re.IGNORECASE)
MIN_WORDS = 3


@dataclass
class Chunk:
    chunk_id: str
    text: str  # wrapped text: what is indexed and what the generator reads
    raw: str  # the proposition / block text itself
    source: str
    page: int | None
    block_type: str
    parent_heading: str
    prev: str | None
    next: str | None
    has_image: bool
    image_path: str | None


def split_propositions(text: str) -> list[str]:
    parts = [part.strip() for part in SENTENCE_BREAK.split(text.strip()) if part.strip()]
    merged: list[str] = []
    for part in parts:
        if merged and len(part.split()) < MIN_WORDS:
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)
    return merged


def _wrap(heading: str, prev: str | None, prop: str, nxt: str | None, source: str, page: int | None) -> str:
    parts = []
    if heading:
        parts.append(f"[{heading}]")
    if prev:
        parts.append(f"(before: {prev})")
    parts.append(prop)
    if nxt:
        parts.append(f"(after: {nxt})")
    location = source + (f", p.{page}" if page else "")
    parts.append(f"<{location}>")
    return " ".join(parts)


def _chunk_id(source: str, index: int, raw: str) -> str:
    return hashlib.sha1(f"{source}|{index}|{raw}".encode()).hexdigest()[:20]


def chunk_document(document: ParsedDocument) -> list[Chunk]:
    chunks: list[Chunk] = []
    heading = ""
    section: list[tuple[str, int | None]] = []  # propositions of the current paragraph run

    def flush_section() -> None:
        for index, (prop, page) in enumerate(section):
            prev = section[index - 1][0] if index > 0 else None
            nxt = section[index + 1][0] if index + 1 < len(section) else None
            chunks.append(
                Chunk(
                    chunk_id=_chunk_id(document.source, len(chunks), prop),
                    text=_wrap(heading, prev, prop, nxt, document.source, page),
                    raw=prop,
                    source=document.source,
                    page=page,
                    block_type="paragraph",
                    parent_heading=heading,
                    prev=prev,
                    next=nxt,
                    has_image=False,
                    image_path=None,
                )
            )
        section.clear()

    captions = _captions_by_page(document.blocks)
    figure_pages = {b.page for b in document.blocks if b.type == "figure"}

    for position, block in enumerate(document.blocks):
        if block.type == "heading":
            flush_section()
            heading = block.text
            continue
        if block.type == "paragraph":
            # A caption on a page with a figure is attached to that figure, not repeated as prose.
            if position in captions.get(block.page, set()) and block.page in figure_pages:
                continue
            for prop in split_propositions(block.text):
                section.append((prop, block.page))
            continue

        flush_section()
        if block.type == "table":
            _atomic(chunks, document.source, heading, "table", block.text, block.page)
        elif block.type == "code":
            _atomic(chunks, document.source, heading, "code", block.text, block.page)
        elif block.type == "figure":
            caption = " ".join(_figure_caption(document.blocks, block, captions))
            text = f"{block.text}. {caption}".strip(". ") if caption else block.text
            _atomic(chunks, document.source, heading, "figure", text, block.page,
                    has_image=True, image_path=block.image_path)
        elif block.type == "caption":
            _atomic(chunks, document.source, heading, "caption", block.text, block.page)

    flush_section()
    return chunks


def _atomic(
    chunks: list[Chunk],
    source: str,
    heading: str,
    block_type: str,
    text: str,
    page: int | None,
    *,
    has_image: bool = False,
    image_path: str | None = None,
) -> None:
    text = text.strip()
    if not text:
        return
    chunks.append(
        Chunk(
            chunk_id=_chunk_id(source, len(chunks), text),
            text=_wrap(heading, None, text, None, source, page),
            raw=text,
            source=source,
            page=page,
            block_type=block_type,
            parent_heading=heading,
            prev=None,
            next=None,
            has_image=has_image,
            image_path=image_path,
        )
    )


def _captions_by_page(blocks: list[ContentBlock]) -> dict[int | None, set[int]]:
    """Positions of caption-like paragraphs, grouped by page."""
    found: dict[int | None, set[int]] = {}
    for position, block in enumerate(blocks):
        if block.type == "paragraph" and CAPTION_START.match(block.text):
            found.setdefault(block.page, set()).add(position)
    return found


def _figure_caption(blocks: list[ContentBlock], figure: ContentBlock, captions: dict) -> list[str]:
    positions = captions.get(figure.page, set())
    return [blocks[position].text for position in sorted(positions)[:2]]


def to_row(chunk: Chunk, vector: list[float], origin: str, timestamp: str | None = None) -> dict:
    """The LanceDB row for one chunk."""
    return {
        "chunk_id": chunk.chunk_id,
        "text": chunk.text,
        "raw": chunk.raw,
        "vector": vector,
        "source": chunk.source,
        "origin": origin,
        "page": int(chunk.page or 0),
        "block_type": chunk.block_type,
        "parent_heading": chunk.parent_heading,
        "proposition_context": json.dumps({"prev": chunk.prev, "next": chunk.next}),
        "has_image": chunk.has_image,
        "image_path": chunk.image_path or "",
        "timestamp": timestamp or datetime.now(UTC).isoformat(),
    }

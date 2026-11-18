"""The typed block stream every parser produces."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

BlockType = Literal["heading", "paragraph", "table", "figure", "code", "caption"]


@dataclass
class ContentBlock:
    type: BlockType
    text: str
    page: int | None = None
    level: int | None = None  # heading level, 1..6
    font_size: float | None = None  # PDF only, points
    color: int | None = None  # PDF only, sRGB integer
    image_path: str | None = None  # figures extracted from PDFs
    meta: dict[str, str] = field(default_factory=dict)  # document metadata (author, title, ...)


@dataclass
class ParsedDocument:
    source: str  # file name or URL, shown in citations
    blocks: list[ContentBlock]
    metadata: dict[str, str] = field(default_factory=dict)

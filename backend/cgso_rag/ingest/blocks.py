"""The typed block stream every parser produces."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

BlockType = Literal["heading", "paragraph", "table", "figure", "code", "caption"]
TextOrigin = Literal["text", "ocr"]  # read from the file's own text, or recognised from pixels
PageOrigin = Literal["text", "ocr", "mixed", "empty"]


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
    bbox: tuple[float, float, float, float] | None = None  # x0, y0, x1, y1 in points, top-left origin
    origin: TextOrigin | None = None
    ocr_confidence: float | None = None  # mean recogniser confidence of the OCR text, 0..1


@dataclass
class PageReport:
    """How one page was read: from its text layer, by OCR, or both."""

    page: int
    origin: PageOrigin
    text_cells: int = 0
    ocr_cells: int = 0
    ocr_confidence: float | None = None

    def as_dict(self) -> dict:
        return {
            "page": self.page,
            "origin": self.origin,
            "textCells": self.text_cells,
            "ocrCells": self.ocr_cells,
            "ocrConfidence": None if self.ocr_confidence is None else round(self.ocr_confidence, 3),
        }


@dataclass
class ParsedDocument:
    source: str  # file name or URL, shown in citations
    blocks: list[ContentBlock]
    metadata: dict[str, str] = field(default_factory=dict)
    pages: list[PageReport] = field(default_factory=list)
    # Text removed before conversion because a reader could not see it (hidden-text checks),
    # as (block, flag type). The sanitizer quarantines and logs these with everything else.
    hidden: list[tuple[ContentBlock, str]] = field(default_factory=list)

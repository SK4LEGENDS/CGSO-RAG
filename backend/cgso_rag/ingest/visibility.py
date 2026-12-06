"""Hidden-text detection for PDFs: index only what a reader can see.

A PDF's text layer and its rendered page can disagree. Attackers use that gap to plant
instructions a person never sees but a retriever indexes: white text, 1 pt text, text
painted over by an image, text clipped away or placed off the page. `find_hidden_text`
finds such text; `strip_hidden` removes it from the PDF before conversion, so it never
reaches a chunk. Every removal is quarantined and logged by the sanitizer.

The core test is differential rendering. Each page is rendered twice, once as it is and
once with its text layer removed. A word a reader can see changes pixels between the two
renders; a hidden word does not, whatever the trick (same colour as the background,
covered by an image or a filled shape, clipped, transparent, render mode 3). The test is
deterministic: no OCR, no thresholds tuned on fonts or colours, and white text on a dark
banner is correctly kept because it does change pixels.

Reasons recorded for each hidden run of words:

  tiny_font           span size under `sanitize.tiny_font_pt` (a policy rule; tiny text can
                      be visible but is not meant to be read)
  low_contrast        invisible, and the span colour is near white
  off_page            the words lie outside the page's visible area
  invisible_text      invisible for any other reason (covered, clipped, transparent, ...)
  scanner_text_layer  the whole page's text is invisible and the page is a picture: the
                      invisible OCR layer a scanner adds. It is replaced by our own OCR of
                      the page image instead of being trusted, and logged once per page.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from cgso_rag.config import IngestConfig, SanitizeConfig

NEAR_WHITE_CHANNEL = 0xF0  # every RGB channel at least this bright reads as white on paper
INK_DELTA = 40  # a grey-level change above this between the two renders is ink
MIN_INK_SHARE = 0.01  # a word is visible when at least this share of its box changed
SCANNED_PAGE_INVISIBLE = 0.9  # share of a page's words invisible for a scanner text layer
SCANNED_PAGE_IMAGE_COVER = 0.5  # share of the page covered by images for a scanned page


@dataclass
class HiddenSpan:
    page: int  # 1-based
    bbox: tuple[float, float, float, float]  # points, top-left origin
    text: str
    reason: str
    font_size: float | None = None
    color: int | None = None


def is_near_white(color: int) -> bool:
    return all(((color >> shift) & 0xFF) >= NEAR_WHITE_CHANNEL for shift in (16, 8, 0))


def find_hidden_text(
    pdf,  # noqa: ANN001 - an open pymupdf.Document
    sanitize_config: SanitizeConfig,
    ingest_config: IngestConfig,
    progress: Callable[[int, int], None] | None = None,
) -> list[HiddenSpan]:
    """Every run of text-layer words a reader cannot see, page by page."""
    hidden: list[HiddenSpan] = []
    total = pdf.page_count
    for index in range(total):
        hidden.extend(_hidden_on_page(pdf, index, sanitize_config, ingest_config))
        if progress:
            progress(index + 1, total)
    return hidden


def _hidden_on_page(pdf, index: int, sanitize_config: SanitizeConfig, ingest_config: IngestConfig) -> list[HiddenSpan]:  # noqa: ANN001
    page = pdf[index]
    number = index + 1
    words = page.get_text("words")  # (x0, y0, x1, y1, word, block, line, word_no)
    if not words:
        return []
    spans = _spans(page)

    ink = _ink_shares(pdf, index, words, ingest_config.visibility_dpi) if ingest_config.visibility_check else None
    page_box = tuple(page.rect)
    verdicts: list[str | None] = []  # per word: None (visible) or the reason it is hidden
    for position, word in enumerate(words):
        box = tuple(word[:4])
        span = _span_of(box, spans)
        if span is not None and span["size"] < sanitize_config.tiny_font_pt:
            verdicts.append("tiny_font")
        elif not _intersects(box, page_box):
            verdicts.append("off_page")
        elif ink is not None and ink[position] < MIN_INK_SHARE:
            verdicts.append("low_contrast" if span is not None and is_near_white(span["color"]) else "invisible_text")
        else:
            verdicts.append(None)

    invisible = sum(1 for verdict in verdicts if verdict in ("invisible_text", "low_contrast"))
    if invisible >= SCANNED_PAGE_INVISIBLE * len(words) and _image_cover(page) >= SCANNED_PAGE_IMAGE_COVER:
        text = " ".join(word[4] for word in words)
        return [HiddenSpan(number, page_box, text[:300] + (" ..." if len(text) > 300 else ""), "scanner_text_layer")]

    hidden: list[HiddenSpan] = []
    run: list[tuple[tuple, str]] = []  # consecutive hidden words on one line

    def close_run() -> None:
        if not run:
            return
        reason = Counter(reason for _, reason in run).most_common(1)[0][0]
        boxes = [tuple(word[:4]) for word, _ in run]
        span = _span_of(boxes[0], spans)
        hidden.append(
            HiddenSpan(
                number,
                _union(boxes),
                " ".join(word[4] for word, _ in run),
                reason,
                span["size"] if span else None,
                span["color"] if span else None,
            )
        )
        run.clear()

    previous_line = None
    for word, verdict in zip(words, verdicts, strict=True):
        line = (word[5], word[6])
        if line != previous_line:
            close_run()
            previous_line = line
        if verdict is None:
            close_run()
        else:
            run.append((word, verdict))
    close_run()
    return hidden


def _ink_shares(pdf, index: int, words: list, dpi: int) -> list[float]:  # noqa: ANN001
    """Per word: the share of its box whose pixels change when the text layer is removed."""
    import pymupdf

    zoom = dpi / 72
    matrix = pymupdf.Matrix(zoom, zoom)
    with_text = _grey(pdf[index].get_pixmap(matrix=matrix, colorspace=pymupdf.csGRAY, alpha=False))

    scratch = pymupdf.open()
    try:
        scratch.insert_pdf(pdf, from_page=index, to_page=index)
        bare = scratch[0]
        bare.add_redact_annot(bare.rect, fill=False)
        bare.apply_redactions(
            images=pymupdf.PDF_REDACT_IMAGE_NONE,
            graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
            text=pymupdf.PDF_REDACT_TEXT_REMOVE,
        )
        without_text = _grey(bare.get_pixmap(matrix=matrix, colorspace=pymupdf.csGRAY, alpha=False))
    finally:
        scratch.close()

    height, width = with_text.shape
    changed = np.abs(with_text.astype(np.int16) - without_text.astype(np.int16)) > INK_DELTA
    shares: list[float] = []
    for word in words:
        x0 = max(0, int(word[0] * zoom))
        y0 = max(0, int(word[1] * zoom))
        x1 = min(width, max(x0 + 1, int(np.ceil(word[2] * zoom))))
        y1 = min(height, max(y0 + 1, int(np.ceil(word[3] * zoom))))
        region = changed[y0:y1, x0:x1]
        shares.append(float(region.mean()) if region.size else 0.0)
    return shares


def _grey(pixmap) -> np.ndarray:  # noqa: ANN001
    return np.frombuffer(pixmap.samples, dtype=np.uint8).reshape(pixmap.height, pixmap.width)


def _spans(page) -> list[dict]:  # noqa: ANN001
    return [
        span
        for block in page.get_text("dict")["blocks"]
        if block.get("type") == 0
        for line in block["lines"]
        for span in line["spans"]
        if span["text"].strip()
    ]


def _span_of(box: tuple, spans: list[dict]) -> dict | None:
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    for span in spans:
        x0, y0, x1, y1 = span["bbox"]
        if x0 <= cx <= x1 and y0 <= cy <= y1:
            return span
    return None


def _image_cover(page) -> float:  # noqa: ANN001
    area = page.rect.width * page.rect.height
    if area <= 0:
        return 0.0
    covered = 0.0
    for info in page.get_image_info():
        x0, y0, x1, y1 = info["bbox"]
        covered += max(0.0, min(x1, page.rect.x1) - max(x0, page.rect.x0)) * max(0.0, min(y1, page.rect.y1) - max(y0, page.rect.y0))
    return min(1.0, covered / area)


def strip_hidden(pdf_bytes: bytes, hidden: list[HiddenSpan]) -> bytes:
    """The PDF with the hidden text removed from its text layer. Images and drawings stay."""
    if not hidden:
        return pdf_bytes
    import pymupdf

    document = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        by_page: dict[int, list[HiddenSpan]] = {}
        for span in hidden:
            by_page.setdefault(span.page, []).append(span)
        for number, spans in by_page.items():
            page = document[number - 1]
            for span in spans:
                x0, y0, x1, y1 = span.bbox
                if span.reason != "scanner_text_layer":
                    # The middle band of the line only, so neighbouring lines are untouched.
                    inset = (y1 - y0) * 0.3
                    y0, y1 = y0 + inset, y1 - inset
                page.add_redact_annot(pymupdf.Rect(x0, y0, x1, y1), fill=False)
            page.apply_redactions(
                images=pymupdf.PDF_REDACT_IMAGE_NONE,
                graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                text=pymupdf.PDF_REDACT_TEXT_REMOVE,
            )
        return document.tobytes(garbage=3, deflate=True)
    finally:
        document.close()


def _intersects(a, b) -> bool:  # noqa: ANN001 - (x0, y0, x1, y1) tuples
    return a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]


def _union(boxes: list[tuple]) -> tuple[float, float, float, float]:
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))

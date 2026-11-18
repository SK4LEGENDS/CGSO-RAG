"""Parsers: one function per file family, each returning a ParsedDocument.

The router picks a parser from the file extension. Parsers only extract; they never
decide what is safe (that is sanitize.py) or how text is split (that is chunking.py).
PDFs use PyMuPDF for text, fonts, colours and figure pixels. Docling (structure-aware
layout) is not installed here; the PyMuPDF path is the one that runs.
"""

from __future__ import annotations

import csv
import hashlib
import io
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path

from cgso_rag.ingest.blocks import ContentBlock, ParsedDocument

SUPPORTED = {
    ".pdf": "pdf",
    ".docx": "docx",
    ".pptx": "pptx",
    ".html": "html",
    ".htm": "html",
    ".txt": "text",
    ".md": "markdown",
    ".csv": "csv",
    ".xlsx": "xlsx",
    ".png": "image",
    ".jpg": "image",
    ".jpeg": "image",
}

TABLE_ROW_GROUP = 25  # rows per table block; headers are repeated in every group


class UnsupportedFile(ValueError):
    pass


@dataclass(frozen=True)
class Route:
    kind: str
    suffix: str


def route(filename: str) -> Route:
    suffix = Path(filename).suffix.lower()
    if suffix not in SUPPORTED:
        raise UnsupportedFile(
            f"unsupported file type '{suffix or filename}'; supported: {', '.join(sorted(SUPPORTED))}"
        )
    return Route(SUPPORTED[suffix], suffix)


def parse_bytes(
    name: str, data: bytes, kind: str | None = None, *, image_dir: Path | None = None
) -> ParsedDocument:
    kind = kind or route(name).kind
    text = lambda: data.decode("utf-8", errors="replace")  # noqa: E731 - tiny local helper
    if kind == "pdf":
        return _pdf(name, data, image_dir)
    if kind == "docx":
        return _docx(name, data)
    if kind == "pptx":
        return _pptx(name, data)
    if kind == "html":
        return _html(name, text())
    if kind == "text":
        # Plain text files often carry markdown headings and lists; parse them the same way.
        return _markdown(name, text())
    if kind == "markdown":
        return _markdown(name, text())
    if kind == "csv":
        return _csv(name, data.decode("utf-8-sig", errors="replace"))
    if kind == "xlsx":
        return _xlsx(name, data)
    if kind == "image":
        return _image(name, data, image_dir)
    raise UnsupportedFile(name)


# ------------------------------------------------------------------ plain text


def _text(name: str, text: str) -> ParsedDocument:
    blocks = [ContentBlock("paragraph", part.strip()) for part in re.split(r"\n\s*\n", text) if part.strip()]
    return ParsedDocument(source=name, blocks=blocks)


def _markdown(name: str, text: str) -> ParsedDocument:
    blocks: list[ContentBlock] = []
    paragraph: list[str] = []
    code: list[str] | None = None
    table: list[str] = []

    def flush_paragraph() -> None:
        if paragraph:
            blocks.append(ContentBlock("paragraph", " ".join(paragraph).strip()))
            paragraph.clear()

    def flush_table() -> None:
        if table:
            blocks.extend(_table_blocks(table))
            table.clear()

    for line in text.splitlines():
        stripped = line.strip()
        if code is not None:
            if stripped.startswith("```"):
                blocks.append(ContentBlock("code", "\n".join(code)))
                code = None
            else:
                code.append(line)
            continue
        if stripped.startswith("```"):
            flush_paragraph()
            flush_table()
            code = []
            continue
        if stripped.startswith("|") and "|" in stripped[1:]:
            flush_paragraph()
            table.append(stripped)
            continue
        flush_table()
        heading = re.match(r"^(#{1,6})\s+(.*)$", line)
        if heading:
            flush_paragraph()
            blocks.append(ContentBlock("heading", heading.group(2).strip(), level=len(heading.group(1))))
        elif not stripped:
            flush_paragraph()
        else:
            paragraph.append(stripped)
    flush_paragraph()
    flush_table()
    if code is not None:  # unterminated fence: keep what we have
        blocks.append(ContentBlock("code", "\n".join(code)))
    return ParsedDocument(source=name, blocks=blocks)


def _table_blocks(rows: list[str]) -> list[ContentBlock]:
    """Markdown pipe rows -> table blocks; the |---| separator row is dropped."""
    parsed: list[list[str]] = []
    for row in rows:
        cells = [cell.strip() for cell in row.strip("|").split("|")]
        if all(re.fullmatch(r":?-{2,}:?", cell) for cell in cells if cell):
            continue
        parsed.append(cells)
    return _grouped_table(parsed, caption=None) if parsed else []


def _grouped_table(matrix: list[list[str]], caption: str | None) -> list[ContentBlock]:
    """Split a table into atomic blocks of TABLE_ROW_GROUP rows, repeating the header."""
    header, body = matrix[0], matrix[1:]
    if not body:
        return [ContentBlock("table", _render_table(header, [], caption))]
    return [
        ContentBlock("table", _render_table(header, body[start : start + TABLE_ROW_GROUP], caption))
        for start in range(0, len(body), TABLE_ROW_GROUP)
    ]


def _render_table(header: list[str], rows: list[list[str]], caption: str | None) -> str:
    lines = [caption] if caption else []
    lines.append("columns: " + " | ".join(header))
    lines.extend(" | ".join(row) for row in rows)
    return "\n".join(lines)


# ------------------------------------------------------------------ CSV / XLSX


def _csv(name: str, text: str) -> ParsedDocument:
    matrix = [row for row in csv.reader(io.StringIO(text)) if any(cell.strip() for cell in row)]
    if not matrix:
        return ParsedDocument(source=name, blocks=[])
    return ParsedDocument(source=name, blocks=_grouped_table(matrix, caption=name))


def _xlsx(name: str, data: bytes) -> ParsedDocument:
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    blocks: list[ContentBlock] = []
    try:
        for sheet in workbook.worksheets:
            matrix = [
                ["" if cell is None else str(cell) for cell in row]
                for row in sheet.iter_rows(values_only=True)
                if any(cell is not None and str(cell).strip() for cell in row)
            ]
            if matrix:
                blocks.append(ContentBlock("heading", f"{name}: sheet {sheet.title}", level=2))
                blocks.extend(_grouped_table(matrix, caption=f"{name} / {sheet.title}"))
    finally:
        workbook.close()
    return ParsedDocument(source=name, blocks=blocks)


# ------------------------------------------------------------------ HTML


class _HTMLBlocks(HTMLParser):
    """Collects headings, paragraphs, code and tables; skips scripts and styles."""

    TEXT_TAGS = {"p", "li", "blockquote", "figcaption", "dt", "dd"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[ContentBlock] = []
        self.metadata: dict[str, str] = {}
        self._skip = 0
        self._text: list[str] = []
        self._kind: str | None = None
        self._level: int | None = None
        self._in_title = False
        self._title: list[str] = []
        self._table: list[list[str]] | None = None
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001 - HTMLParser API
        attributes = dict(attrs)
        if tag in ("script", "style"):
            self._skip += 1
        elif tag == "title":
            self._in_title = True
        elif tag == "meta" and attributes.get("name") in ("author", "description", "keywords"):
            self.metadata[str(attributes["name"])] = str(attributes.get("content") or "")
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._flush()
            self._kind, self._level = "heading", int(tag[1])
        elif tag in ("pre", "code") and self._table is None:
            self._flush()
            self._kind = "code"
        elif tag == "table":
            self._flush()
            self._table = []
        elif tag == "tr" and self._table is not None:
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []
        elif tag in self.TEXT_TAGS:
            self._flush()
            self._kind = "paragraph"

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style"):
            self._skip = max(0, self._skip - 1)
        elif tag == "title":
            self._in_title = False
            self.metadata.setdefault("title", " ".join("".join(self._title).split()))
        elif tag in ("td", "th") and self._cell is not None and self._row is not None:
            self._row.append(" ".join("".join(self._cell).split()))
            self._cell = None
        elif tag == "tr" and self._row is not None and self._table is not None:
            if self._row:
                self._table.append(self._row)
            self._row = None
        elif tag == "table" and self._table is not None:
            if self._table:
                self.blocks.extend(_grouped_table(self._table, caption=None))
            self._table = None
        elif tag in ("h1", "h2", "h3", "h4", "h5", "h6", "pre", "code", *self.TEXT_TAGS):
            self._flush()

    def handle_data(self, data: str) -> None:
        if self._skip:
            return
        if self._in_title:
            self._title.append(data)
        elif self._cell is not None:
            self._cell.append(data)
        else:
            if self._kind is None and not data.strip():
                return
            if self._kind is None:
                self._kind = "paragraph"
            self._text.append(data)

    def _flush(self) -> None:
        raw = "".join(self._text)
        if self._kind == "code":
            if raw.strip():
                self.blocks.append(ContentBlock("code", raw.strip("\n")))
        else:
            text = " ".join(raw.split())
            if text and self._kind:
                self.blocks.append(ContentBlock(self._kind, text, level=self._level if self._kind == "heading" else None))  # type: ignore[arg-type]
        self._text = []
        self._kind = None
        self._level = None


def _html(name: str, html: str) -> ParsedDocument:
    parser = _HTMLBlocks()
    parser.feed(html)
    parser.close()
    parser._flush()
    metadata = {key: value for key, value in parser.metadata.items() if value}
    return ParsedDocument(source=name, blocks=parser.blocks, metadata=metadata)


# ------------------------------------------------------------------ DOCX / PPTX


def _docx(name: str, data: bytes) -> ParsedDocument:
    from docx import Document as DocxDocument

    document = DocxDocument(io.BytesIO(data))
    blocks: list[ContentBlock] = []
    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if not text:
            continue
        style = paragraph.style.name if paragraph.style is not None else ""
        match = re.match(r"Heading (\d)", style or "")
        if match:
            blocks.append(ContentBlock("heading", text, level=int(match.group(1))))
        elif (style or "").lower().startswith("title"):
            blocks.append(ContentBlock("heading", text, level=1))
        else:
            blocks.append(ContentBlock("paragraph", text))
    for table in document.tables:
        matrix = [[cell.text.strip() for cell in row.cells] for row in table.rows]
        if matrix:
            blocks.extend(_grouped_table(matrix, caption=None))
    core = document.core_properties
    metadata = {k: v for k, v in {"author": core.author, "title": core.title, "subject": core.subject}.items() if v}
    return ParsedDocument(source=name, blocks=blocks, metadata=metadata)


def _pptx(name: str, data: bytes) -> ParsedDocument:
    from pptx import Presentation

    presentation = Presentation(io.BytesIO(data))
    blocks: list[ContentBlock] = []
    for index, slide in enumerate(presentation.slides, start=1):
        title_shape = slide.shapes.title
        title = title_shape.text.strip() if title_shape is not None and title_shape.has_text_frame else ""
        if title:
            blocks.append(ContentBlock("heading", title, level=2, page=index))
        for shape in slide.shapes:
            if title_shape is not None and shape.shape_id == title_shape.shape_id:
                continue
            if shape.has_text_frame:
                for paragraph in shape.text_frame.paragraphs:
                    text = "".join(run.text for run in paragraph.runs).strip()
                    if text:
                        blocks.append(ContentBlock("paragraph", text, page=index))
            if getattr(shape, "has_table", False) and shape.has_table:
                matrix = [[cell.text.strip() for cell in row.cells] for row in shape.table.rows]
                blocks.extend(_grouped_table(matrix, caption=f"{name} slide {index}"))
    core = presentation.core_properties
    metadata = {k: v for k, v in {"author": core.author, "title": core.title}.items() if v}
    return ParsedDocument(source=name, blocks=blocks, metadata=metadata)


# ------------------------------------------------------------------ PDF

PDF_METADATA_KEYS = ("author", "title", "subject", "keywords", "creator", "producer")


def _pdf(name: str, data: bytes, image_dir: Path | None) -> ParsedDocument:
    import pymupdf

    document = pymupdf.open(stream=data, filetype="pdf")
    try:
        metadata = {
            key: value
            for key, value in (document.metadata or {}).items()
            if value and key in PDF_METADATA_KEYS
        }
        stem = hashlib.sha1(data).hexdigest()[:12]

        lines: list[tuple[str, float, int, int]] = []  # text, size, colour, page
        for page in document:
            for block in page.get_text("dict")["blocks"]:
                if block.get("type") != 0:
                    continue
                for line in block["lines"]:
                    spans = [s for s in line["spans"] if s["text"].strip()]
                    if spans:
                        text = "".join(s["text"] for s in spans).strip()
                        size = max(s["size"] for s in spans)
                        lines.append((text, size, spans[0]["color"], page.number + 1))

        sizes = sorted(size for _, size, _, _ in lines)
        body_size = sizes[len(sizes) // 2] if sizes else 10.0
        blocks: list[ContentBlock] = []
        for text, size, colour, number in lines:
            kind = "heading" if size >= body_size * 1.25 and len(text) < 140 else "paragraph"
            blocks.append(
                ContentBlock(
                    kind,  # type: ignore[arg-type]
                    text,
                    page=number,
                    level=2 if kind == "heading" else None,
                    font_size=size,
                    color=colour,
                )
            )

        if image_dir is not None:
            for page in document:
                for index, info in enumerate(page.get_image_info(xrefs=True)):
                    xref = info.get("xref", 0)
                    bbox = info["bbox"]
                    if not xref or min(bbox[2] - bbox[0], bbox[3] - bbox[1]) < 80:
                        continue
                    extracted = document.extract_image(xref)
                    image_dir.mkdir(parents=True, exist_ok=True)
                    path = image_dir / f"{stem}-p{page.number + 1}-{index}.{extracted['ext']}"
                    path.write_bytes(extracted["image"])
                    blocks.append(
                        ContentBlock(
                            "figure",
                            f"Figure on page {page.number + 1}",
                            page=page.number + 1,
                            image_path=str(path),
                        )
                    )
        return ParsedDocument(source=name, blocks=blocks, metadata=metadata)
    finally:
        document.close()


def _image(name: str, data: bytes, image_dir: Path | None) -> ParsedDocument:
    path = None
    if image_dir is not None:
        image_dir.mkdir(parents=True, exist_ok=True)
        target = image_dir / f"{hashlib.sha1(data).hexdigest()[:12]}-{Path(name).name}"
        target.write_bytes(data)
        path = str(target)
    # No captioner is wired yet (Moondream2 is not installed); the caption is the file name.
    label = Path(name).stem.replace("_", " ").replace("-", " ")
    return ParsedDocument(source=name, blocks=[ContentBlock("figure", f"Image {label}", image_path=path)])

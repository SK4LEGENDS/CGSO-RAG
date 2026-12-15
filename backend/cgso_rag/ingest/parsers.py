"""Parsers: the router, the light text-format parsers, and the hand-off to the document engine.

The router picks a reader from the file extension. Text formats (Markdown, plain text,
HTML, CSV) are parsed here. Binary formats (PDF, Word, PowerPoint, Excel, PNG, JPG) go to
the document engine (engine.py: Docling layout and table models, RapidOCR, hidden-text
checks). Readers only extract; they never decide what is safe (that is sanitize.py) or
how text is split (that is chunking.py).
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import TYPE_CHECKING

from cgso_rag.ingest.blocks import ContentBlock, ParsedDocument

if TYPE_CHECKING:
    from cgso_rag.config import AppConfig
    from cgso_rag.ingest.engine import Progress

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

ENGINE_KINDS = {"pdf", "docx", "pptx", "xlsx", "image"}  # read by the document engine
TABLE_ROW_GROUP = 12  # rows per table block; labelled rows are about 3x longer than "a | b" rows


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
    name: str,
    data: bytes,
    kind: str | None = None,
    *,
    image_dir: Path | None = None,
    config: AppConfig | None = None,
    progress: Progress | None = None,
) -> ParsedDocument:
    kind = kind or route(name).kind
    if kind in ENGINE_KINDS:
        from cgso_rag.config import load_config
        from cgso_rag.ingest.engine import DocumentEngine

        engine = DocumentEngine(config or load_config())
        return engine.read(name, data, kind, image_dir=image_dir, progress=progress)
    text = lambda: data.decode("utf-8", errors="replace")  # noqa: E731 - tiny local helper
    if kind == "html":
        return _html(name, text())
    if kind in ("text", "markdown"):
        # Plain text files often carry markdown headings and lists; parse them the same way.
        return _markdown(name, text())
    if kind == "csv":
        return _csv(name, data.decode("utf-8-sig", errors="replace"))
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
    return [ContentBlock("table", text) for text in render_table_groups(header, body, caption)]


def _render_table(header: list[str], rows: list[list[str]], caption: str | None) -> str:
    return render_table(header, rows, caption)


def render_table_groups(header: list[str], body: list[list[str]], caption: str | None) -> list[str]:
    """The table in blocks of TABLE_ROW_GROUP rows, header repeated in each.

    A split table says which rows each block holds ("(rows 13–18 of 18)"), so a check of
    "which is highest" knows when it is looking at only part of the table.
    """
    if len(body) <= TABLE_ROW_GROUP:
        return [render_table(header, body, caption)]
    return [
        render_table(
            header,
            body[start : start + TABLE_ROW_GROUP],
            caption,
            part=(start + 1, min(start + TABLE_ROW_GROUP, len(body)), len(body)),
        )
        for start in range(0, len(body), TABLE_ROW_GROUP)
    ]


TABLE_PART = "(rows {first}–{last} of {total})"


def render_table(
    header: list[str], rows: list[list[str]], caption: str | None, part: tuple[int, int, int] | None = None
) -> str:
    """One line per row, every value labelled with its column.

    "- Region: South; Product: AeroFan Mini; September units: 980." keeps each number next to
    its column name. The older "North | AeroFan Mini | 900 | 1150 | 640" form made the Reader
    count separators to find a column, and it picked the wrong row on "which is highest"
    questions; RSI-Jev could not check claims against it either. Each row is a "- " bullet:
    plain lines were read as separate passages and cited as [3], [4], ..., and one long line
    brought the wrong-row answers back. Empty cells are left out; a column without a name is
    called "column N".
    """
    names = [name.strip() or f"column {index + 1}" for index, name in enumerate(header)]
    lines = [caption] if caption else []
    if part is not None:
        lines.append(TABLE_PART.format(first=part[0], last=part[1], total=part[2]))
    if not rows:
        lines.append("columns: " + " | ".join(names))
    for row in rows:
        pairs = [
            f"{names[index] if index < len(names) else f'column {index + 1}'}: {value.strip()}"
            for index, value in enumerate(row)
            if value.strip()
        ]
        if pairs:
            line = "; ".join(pairs)
            lines.append("- " + (line if line.endswith((".", "!", "?")) else line + "."))
    return "\n".join(lines)


# ------------------------------------------------------------------ CSV


def _csv(name: str, text: str) -> ParsedDocument:
    matrix = [row for row in csv.reader(io.StringIO(text)) if any(cell.strip() for cell in row)]
    if not matrix:
        return ParsedDocument(source=name, blocks=[])
    return ParsedDocument(source=name, blocks=_grouped_table(matrix, caption=name))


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

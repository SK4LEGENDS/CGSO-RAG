"""Document engine: Docling layout analysis + table structure + RapidOCR for every binary format.

One path reads PDF, DOCX, PPTX, XLSX, PNG and JPG into the ContentBlock stream:

  PDF    1. hidden-text checks on the text layer (visibility.py), offending text stripped
         2. Docling standard pipeline in page batches: layout model (reading order across
            columns, headings, captions, formulas), TableFormer cell structure, and OCR of
            every bitmap region (scanned pages, photographed pages, pictures of text)
  Image  Docling's image pipeline: the same layout model and OCR on the picture
  DOCX   hidden runs (w:vanish, tiny or white text) stripped, then Docling's Word backend;
  PPTX,  every embedded picture is OCR'd through the image pipeline, so a pasted
  XLSX   screenshot of a table is searchable like the rest of the document

OCR is not a fallback: it runs wherever the page has pixels and no text, and every block
records where its text came from (`origin`: text layer or OCR) and, for OCR text, the
recogniser's confidence. `ParsedDocument.pages` reports how each page was read.

The models are loaded once per process (keyed by the settings that change them) and
reused; a lock serialises conversions because the layout and OCR models are not
thread-safe.
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import threading
from collections.abc import Callable
from pathlib import Path
from statistics import fmean

from cgso_rag.config import AppConfig
from cgso_rag.ingest.blocks import ContentBlock, PageReport, ParsedDocument
from cgso_rag.ingest.visibility import HiddenSpan, find_hidden_text, is_near_white, strip_hidden

logger = logging.getLogger(__name__)

Progress = Callable[[str, int, int], None]  # (stage, done, total)
MIN_FIGURE_PX = 80  # pictures smaller than this on either side are decoration
TABLE_ROW_GROUP = 25

BODY_TEXT_LABELS = {"text", "paragraph", "list_item", "footnote", "reference", "checkbox_selected", "checkbox_unselected", "formula"}


class DocumentReadError(ValueError):
    """The file could not be read (corrupt, encrypted, or no content at all)."""


class DocumentEngine:
    def __init__(self, config: AppConfig) -> None:
        self.config = config

    @property
    def _models(self) -> _Models:
        ingest = self.config.ingest
        key = (str(self._artifacts_path()), ingest.ocr_model_size, tuple(ingest.ocr_lang))
        with _MODELS_LOCK:
            models = _MODELS.get(key)
            if models is None:
                models = _MODELS[key] = _Models()
            return models

    @property
    def _lock(self) -> threading.Lock:
        return self._models.lock

    # ------------------------------------------------------------------ setup

    def _artifacts_path(self) -> Path | None:
        path = self.config.resolve(self.config.ingest.models_dir)
        return path if path.exists() else None

    def _pipeline_options(self):  # noqa: ANN202
        from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
        from docling.datamodel.pipeline_options import (
            PdfPipelineOptions,
            RapidOcrOptions,
            TableFormerMode,
        )

        ingest = self.config.ingest
        options = PdfPipelineOptions(
            do_ocr=True,
            do_table_structure=True,
            generate_picture_images=True,
            images_scale=2.0,
            artifacts_path=self._artifacts_path(),
            accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU, num_threads=_threads()),
        )
        options.table_structure_options.mode = TableFormerMode.ACCURATE
        options.ocr_options = RapidOcrOptions(model_size=ingest.ocr_model_size, lang=list(ingest.ocr_lang))
        return options

    def converter(self):  # noqa: ANN201
        models = self._models
        if models.converter is None:
            from docling.datamodel.base_models import InputFormat
            from docling.document_converter import (
                DocumentConverter,
                ImageFormatOption,
                PdfFormatOption,
            )

            options = self._pipeline_options()
            models.converter = DocumentConverter(
                allowed_formats=[InputFormat.PDF, InputFormat.IMAGE, InputFormat.DOCX, InputFormat.PPTX, InputFormat.XLSX],
                format_options={
                    InputFormat.PDF: PdfFormatOption(pipeline_options=options),
                    InputFormat.IMAGE: ImageFormatOption(pipeline_options=options),
                },
            )
        return models.converter

    def warm(self) -> None:
        """Load every model now (first use otherwise pays the load time)."""
        with self._lock:
            self.converter().initialize_pipeline(_input_format("pdf"))
            self.converter().initialize_pipeline(_input_format("image"))

    # ------------------------------------------------------------------ entry point

    def read(
        self,
        name: str,
        data: bytes,
        kind: str,
        *,
        image_dir: Path | None,
        progress: Progress | None = None,
    ) -> ParsedDocument:
        with self._lock:
            if kind == "pdf":
                return self._read_pdf(name, data, image_dir, progress)
            if kind == "image":
                return self._read_image(name, data, image_dir, progress)
            if kind in ("docx", "pptx", "xlsx"):
                return self._read_office(name, data, kind, image_dir, progress)
        raise ValueError(f"the document engine does not read '{kind}' files")

    # ------------------------------------------------------------------ PDF

    def _read_pdf(self, name: str, data: bytes, image_dir: Path | None, progress: Progress | None) -> ParsedDocument:
        import pymupdf

        try:
            pdf = pymupdf.open(stream=data, filetype="pdf")
        except Exception as error:  # noqa: BLE001 - pymupdf raises several types for a bad file
            raise DocumentReadError(f"{name} is not a readable PDF ({error})") from error
        try:
            if pdf.needs_pass:
                raise DocumentReadError(f"{name} is password-protected")
            total = pdf.page_count
            if total == 0:
                raise DocumentReadError(f"{name} has no pages")
            if total > self.config.ingest.max_pages:
                raise DocumentReadError(f"{name} has {total} pages; the limit is {self.config.ingest.max_pages}")
            metadata = {k: v for k, v in (pdf.metadata or {}).items() if v and k in ("author", "title", "subject", "keywords", "creator", "producer")}
            report = (lambda done, all_: progress("checking for hidden text", done, all_)) if progress else None
            hidden = find_hidden_text(pdf, self.config.sanitize, self.config.ingest, report)
        finally:
            pdf.close()

        clean = strip_hidden(data, hidden)
        blocks: list[ContentBlock] = []
        pages: list[PageReport] = []
        batch = self.config.ingest.pages_per_batch
        stem = hashlib.sha1(data).hexdigest()[:12]
        for start in range(1, total + 1, batch):
            end = min(total, start + batch - 1)
            if progress:
                progress("reading pages", start - 1, total)
            result = self._convert(name, clean, page_range=(start, end))
            batch_blocks, batch_pages = _from_docling(result, name, image_dir, stem)
            blocks.extend(batch_blocks)
            pages.extend(batch_pages)
        if progress:
            progress("reading pages", total, total)
        return ParsedDocument(source=name, blocks=blocks, metadata=metadata, pages=pages, hidden=[_hidden_block(h) for h in hidden])

    # ------------------------------------------------------------------ images

    def _read_image(self, name: str, data: bytes, image_dir: Path | None, progress: Progress | None) -> ParsedDocument:
        if progress:
            progress("reading image", 0, 1)
        result = self._convert(name, data)
        blocks, pages = _from_docling(result, name, None, hashlib.sha1(data).hexdigest()[:12])
        text = "\n".join(b.text for b in blocks if b.type != "figure" and b.text.strip())
        path = _save_bytes(image_dir, f"{hashlib.sha1(data).hexdigest()[:12]}-{Path(name).name}", data)
        label = "Image " + Path(name).stem.replace("_", " ").replace("-", " ")
        # The picture itself is kept as a figure; its recognised text is indexed as ordinary blocks.
        figure = ContentBlock("figure", label, page=1, image_path=path, origin="ocr" if text else None)
        if progress:
            progress("reading image", 1, 1)
        return ParsedDocument(source=name, blocks=[b for b in blocks if b.type != "figure"] + [figure], pages=pages)

    def _ocr_picture(self, image, label: str) -> tuple[str, float | None]:  # noqa: ANN001 - PIL image
        """Text printed inside an embedded picture, with its mean OCR confidence."""
        buffer = io.BytesIO()
        image.convert("RGB").save(buffer, "PNG")
        result = self._convert(f"{label}.png", buffer.getvalue())
        blocks, pages = _from_docling(result, label, None, "")
        text = "\n".join(b.text for b in blocks if b.type != "figure" and b.text.strip())
        confidences = [p.ocr_confidence for p in pages if p.ocr_confidence is not None]
        return text, (fmean(confidences) if confidences else None)

    # ------------------------------------------------------------------ Office

    def _read_office(self, name: str, data: bytes, kind: str, image_dir: Path | None, progress: Progress | None) -> ParsedDocument:
        hidden: list[ContentBlock] = []
        if kind == "docx":
            data, removed = strip_hidden_docx(data, self.config.sanitize.tiny_font_pt)
            hidden = [ContentBlock("paragraph", text, meta={"hidden_reason": reason}) for text, reason in removed]
        if progress:
            progress("reading document", 0, 1)
        result = self._convert(name, data)
        stem = hashlib.sha1(data).hexdigest()[:12]
        blocks, _ = _from_docling(result, name, image_dir, stem, ocr_picture=self._ocr_picture)
        metadata = _office_metadata(data, kind)
        if progress:
            progress("reading document", 1, 1)
        return ParsedDocument(
            source=name,
            blocks=blocks,
            metadata=metadata,
            hidden=[(block, block.meta.pop("hidden_reason")) for block in hidden],
        )

    # ------------------------------------------------------------------ Docling call

    def _convert(self, name: str, data: bytes, page_range: tuple[int, int] | None = None):  # noqa: ANN202
        from docling.datamodel.base_models import ConversionStatus, DocumentStream

        stream = DocumentStream(name=Path(name).name, stream=io.BytesIO(data))
        kwargs = {"raises_on_error": False}
        if page_range is not None:
            kwargs["page_range"] = page_range
        result = self.converter().convert(stream, **kwargs)
        if result.status not in (ConversionStatus.SUCCESS, ConversionStatus.PARTIAL_SUCCESS):
            detail = "; ".join(str(error.error_message) for error in result.errors) or result.status.value
            raise DocumentReadError(f"{name} could not be read: {detail}")
        return result


# ---------------------------------------------------------------------- Docling -> blocks


def _from_docling(result, name: str, image_dir: Path | None, stem: str, ocr_picture=None) -> tuple[list[ContentBlock], list[PageReport]]:  # noqa: ANN001, C901
    """Walk a DoclingDocument in reading order and emit ContentBlocks plus per-page reports."""
    from docling_core.types.doc import (
        PictureItem,
        SectionHeaderItem,
        TableItem,
        TextItem,
        TitleItem,
    )

    document = result.document
    cells = _page_cells(result)
    pages = _page_reports(cells, document)
    blocks: list[ContentBlock] = []
    consumed: set[str] = set()  # captions and text inside pictures, already folded into their owner
    picture_index = 0

    for item, _level in document.iterate_items():
        if item.self_ref in consumed:
            continue
        if isinstance(item, (TableItem, PictureItem)):
            for ref in item.captions:
                consumed.add(ref.cref)
            for child in _descendants(item, document):
                consumed.add(child.self_ref)

        page, bbox = _location(item, document)
        origin, confidence = _origin(bbox, cells.get(page, []))

        if isinstance(item, TableItem):
            matrix = _table_matrix(item, document)
            if matrix:
                caption = item.caption_text(document) or None
                for text in _grouped_table(matrix, caption):
                    blocks.append(ContentBlock("table", text, page=page, bbox=bbox, origin=origin, ocr_confidence=confidence))
            continue

        if isinstance(item, PictureItem):
            picture_index += 1
            image = item.get_image(document)
            if image is not None and min(image.size) < MIN_FIGURE_PX and not item.caption_text(document):
                continue
            inner = " ".join(child.text for child in _descendants(item, document) if isinstance(child, TextItem) and child.text.strip())
            inner_origin, inner_confidence = origin, confidence
            if not inner and image is not None and ocr_picture is not None:
                inner, inner_confidence = ocr_picture(image, f"{Path(name).stem}-picture-{picture_index}")
                inner_origin = "ocr" if inner else None
            caption = item.caption_text(document)
            where = f"page {page}" if page else Path(name).name
            parts = [f"Figure on {where}"]
            if caption:
                parts.append(caption)
            if inner:
                parts.append(f"Text in the figure: {inner}")
            path = None
            if image is not None and image_dir is not None:
                buffer = io.BytesIO()
                image.convert("RGB").save(buffer, "PNG")
                path = _save_bytes(image_dir, f"{stem}-p{page or 0}-{picture_index}.png", buffer.getvalue())
            blocks.append(
                ContentBlock(
                    "figure",
                    ". ".join(parts),
                    page=page,
                    image_path=path,
                    bbox=bbox,
                    origin=inner_origin if inner else None,
                    ocr_confidence=inner_confidence if inner else None,
                )
            )
            continue

        if not isinstance(item, TextItem):
            continue
        text = " ".join(item.text.split())
        if not text:
            continue
        label = item.label.value
        if isinstance(item, TitleItem):
            blocks.append(ContentBlock("heading", text, page=page, level=1, bbox=bbox, origin=origin, ocr_confidence=confidence))
        elif isinstance(item, SectionHeaderItem):
            level = min(6, max(2, int(getattr(item, "level", 1) or 1) + 1))
            blocks.append(ContentBlock("heading", text, page=page, level=level, bbox=bbox, origin=origin, ocr_confidence=confidence))
        elif label == "code":
            blocks.append(ContentBlock("code", item.text.strip("\n"), page=page, bbox=bbox, origin=origin, ocr_confidence=confidence))
        elif label == "caption":
            blocks.append(ContentBlock("caption", text, page=page, bbox=bbox, origin=origin, ocr_confidence=confidence))
        elif label in BODY_TEXT_LABELS:
            if label == "list_item":
                text = f"- {text}"
            blocks.append(ContentBlock("paragraph", text, page=page, bbox=bbox, origin=origin, ocr_confidence=confidence))
        # page headers and footers are furniture and are not walked
    return blocks, pages


def _descendants(item, document) -> list:  # noqa: ANN001
    found = []
    stack = list(item.children)
    while stack:
        ref = stack.pop()
        child = ref.resolve(document)
        found.append(child)
        stack.extend(getattr(child, "children", []))
    return found


def _location(item, document) -> tuple[int | None, tuple[float, float, float, float] | None]:  # noqa: ANN001
    if not getattr(item, "prov", None):
        return None, None
    prov = item.prov[0]
    page = prov.page_no
    size = document.pages.get(page).size if page in document.pages else None
    box = prov.bbox.to_top_left_origin(size.height) if size is not None else prov.bbox
    return page, (box.l, box.t, box.r, box.b)


def _page_cells(result) -> dict[int, list[tuple[tuple[float, float, float, float], bool, float]]]:  # noqa: ANN001
    """Per 1-based page: every text cell as (box, from_ocr, confidence)."""
    out: dict[int, list] = {}
    for page in getattr(result, "pages", None) or []:
        assembled = getattr(page, "assembled", None)
        if assembled is None:
            continue
        number = page.page_no  # Docling numbers pages from 1
        bucket = out.setdefault(number, [])
        for element in assembled.elements:
            cluster = getattr(element, "cluster", None)
            for cell in getattr(cluster, "cells", None) or []:
                rect = cell.rect.to_bounding_box().to_top_left_origin(page.size.height) if page.size else cell.rect.to_bounding_box()
                bucket.append(((rect.l, rect.t, rect.r, rect.b), bool(cell.from_ocr), float(cell.confidence)))
    return out


def _page_reports(cells: dict[int, list], document) -> list[PageReport]:  # noqa: ANN001
    reports = []
    for number in sorted(set(cells) | set(document.pages)):
        page_cells = cells.get(number, [])
        ocr = [conf for _, from_ocr, conf in page_cells if from_ocr]
        text = len(page_cells) - len(ocr)
        if not page_cells:
            origin = "empty"
        elif not ocr:
            origin = "text"
        elif not text:
            origin = "ocr"
        else:
            origin = "mixed"
        reports.append(PageReport(number, origin, text_cells=text, ocr_cells=len(ocr), ocr_confidence=fmean(ocr) if ocr else None))
    return reports


def _origin(bbox, page_cells) -> tuple[str | None, float | None]:  # noqa: ANN001
    if bbox is None or not page_cells:
        return ("text" if bbox is None else None), None
    inside = [(from_ocr, conf) for box, from_ocr, conf in page_cells if _centre_in(box, bbox)]
    if not inside:
        return "text", None
    ocr = [conf for from_ocr, conf in inside if from_ocr]
    if len(ocr) * 2 >= len(inside):
        return "ocr", fmean(ocr)
    return "text", None


def _centre_in(box, area, pad: float = 2.0) -> bool:  # noqa: ANN001
    cx, cy = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    return area[0] - pad <= cx <= area[2] + pad and area[1] - pad <= cy <= area[3] + pad


def _table_matrix(item, document) -> list[list[str]]:  # noqa: ANN001
    data = item.data
    if not data or not data.num_rows:
        return []
    grid = [["" for _ in range(data.num_cols)] for _ in range(data.num_rows)]
    for cell in data.table_cells:
        text = " ".join(cell.text.split())
        for row in range(cell.start_row_offset_idx, cell.end_row_offset_idx):
            for col in range(cell.start_col_offset_idx, cell.end_col_offset_idx):
                grid[row][col] = text
    return [row for row in grid if any(value for value in row)]


def _grouped_table(matrix: list[list[str]], caption: str | None) -> list[str]:
    header, body = matrix[0], matrix[1:]
    groups = [body[start : start + TABLE_ROW_GROUP] for start in range(0, len(body), TABLE_ROW_GROUP)] or [[]]
    out = []
    for rows in groups:
        lines = [caption] if caption else []
        lines.append("columns: " + " | ".join(header))
        lines.extend(" | ".join(row) for row in rows)
        out.append("\n".join(lines))
    return out


# ---------------------------------------------------------------------- DOCX hidden text


def strip_hidden_docx(data: bytes, tiny_font_pt: float) -> tuple[bytes, list[tuple[str, str]]]:
    """Remove runs a reader cannot see (hidden, tiny, white) and return them with the reason."""
    from docx import Document
    from docx.oxml.ns import qn
    from docx.text.run import Run

    try:
        document = Document(io.BytesIO(data))
    except Exception as error:  # noqa: BLE001 - python-docx raises several types for a bad file
        raise DocumentReadError(f"not a readable Word document ({error})") from error
    removed: list[tuple[str, str]] = []
    parts = [document.element.body] + [section.header._element for section in document.sections] + [section.footer._element for section in document.sections]
    for part in parts:
        for element in list(part.iter(qn("w:r"))):
            run = Run(element, None)
            text = run.text
            if not text.strip():
                continue
            font = run.font
            reason = None
            if font.hidden:
                reason = "hidden_text"
            elif font.size is not None and font.size.pt < tiny_font_pt:
                reason = "tiny_font"
            elif font.color is not None and font.color.type is not None and font.color.rgb is not None and is_near_white(int(str(font.color.rgb), 16)) and not _has_shading(element):
                reason = "low_contrast"
            if reason:
                removed.append((text.strip(), reason))
                element.getparent().remove(element)
    if not removed:
        return data, []
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue(), removed


def _has_shading(run_element) -> bool:  # noqa: ANN001
    """White text on a shaded run or paragraph is visible."""
    from docx.oxml.ns import qn

    for element in (run_element, run_element.getparent()):
        props = element.find(qn("w:rPr")) if element is run_element else element.find(qn("w:pPr"))
        if props is not None and (props.find(qn("w:shd")) is not None or props.find(qn("w:highlight")) is not None):
            return True
    return False


# ---------------------------------------------------------------------- helpers


def _hidden_block(span: HiddenSpan) -> tuple[ContentBlock, str]:
    return (
        ContentBlock("paragraph", span.text, page=span.page, font_size=span.font_size, color=span.color, bbox=span.bbox, origin="text"),
        span.reason,
    )


def _office_metadata(data: bytes, kind: str) -> dict[str, str]:
    try:
        if kind == "docx":
            from docx import Document

            core = Document(io.BytesIO(data)).core_properties
            return {k: v for k, v in {"author": core.author, "title": core.title, "subject": core.subject}.items() if v}
        if kind == "pptx":
            from pptx import Presentation

            core = Presentation(io.BytesIO(data)).core_properties
            return {k: v for k, v in {"author": core.author, "title": core.title}.items() if v}
    except Exception:  # noqa: BLE001 - metadata is only logged; a failure must not stop ingest
        logger.debug("could not read %s metadata", kind, exc_info=True)
    return {}


def _save_bytes(directory: Path | None, filename: str, data: bytes) -> str | None:
    if directory is None:
        return None
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / filename
    path.write_bytes(data)
    return str(path)


def _threads() -> int:
    return max(4, (os.cpu_count() or 8) // 2)


def _input_format(kind: str):  # noqa: ANN202
    from docling.datamodel.base_models import InputFormat

    return {"pdf": InputFormat.PDF, "image": InputFormat.IMAGE}[kind]


class _Models:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.converter = None


_MODELS: dict[tuple, _Models] = {}
_MODELS_LOCK = threading.Lock()

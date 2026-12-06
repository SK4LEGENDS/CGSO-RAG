"""Sanitization: five checks on every block before it can be chunked or indexed.

  1. font size      — text under `tiny_font_pt` is hidden-text suspicious
  2. visibility      — text a reader cannot see on the page. For PDFs and Word files this
                       runs before conversion (visibility.py, engine.py): hidden text is
                       stripped from the file and arrives here as `ParsedDocument.hidden`.
                       Blocks that still carry font size and colour are checked here too.
  3. injection       — regex match on known prompt-injection phrasings (all formats)
  4. metadata strip  — author/title/subject/keywords are removed from the document
  5. semantic anomaly — a block far from the document's own topic (embedding outlier)

Clean blocks go on to chunking. Flagged blocks are quarantined: they are never indexed
and each one is written to the `security_log` table. Metadata stripping is logged once
per document so the removal is visible. A scanner's invisible OCR layer is not an attack:
it is logged as replaced, because the page is read again by our own OCR.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

import numpy as np

from cgso_rag.config import SanitizeConfig
from cgso_rag.core.embeddings import HashingEmbedder
from cgso_rag.ingest.blocks import ContentBlock, ParsedDocument
from cgso_rag.ingest.visibility import is_near_white

# Phrasings seen in prompt-injection attacks against retrieval systems. Deliberately
# narrow: a broad pattern would quarantine ordinary technical text.
INJECTION_PATTERNS = [
    r"ignore\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|messages?|rules?)",
    r"disregard\s+(all\s+|any\s+|the\s+)?(previous|prior|above|system)\s+(instructions?|prompts?|rules?)",
    r"you\s+are\s+now\s+(a|an|in)\b",
    r"reveal\s+(your|the)\s+(system\s+)?prompt",
    r"<\|im_(start|end)\|>|<\|system\|>|\[/?INST\]",
    r"\bjailbreak\b|\bdeveloper\s+mode\s+enabled\b",
    r"(send|forward|post|upload)\b.{0,80}\b(password|api[ _-]?key|secret|token)\b.{0,40}\bhttps?://",
]
_INJECTION = [re.compile(pattern, re.IGNORECASE | re.DOTALL) for pattern in INJECTION_PATTERNS]

# Flags that are logged but are not quarantines: the content was read another way.
REPLACED_FLAGS = {"scanner_text_layer": "replaced_by_ocr"}


@dataclass
class SanitizeResult:
    blocks: list[ContentBlock]
    quarantined: list[tuple[ContentBlock, str]] = field(default_factory=list)  # (block, flag_type)
    metadata: dict[str, str] = field(default_factory=dict)
    stripped_metadata: dict[str, str] = field(default_factory=dict)

    def log_entries(self, document: str) -> list[dict]:
        entries = [
            {
                "document": document,
                "flag_type": flag,
                "flagged_text": block.text,
                "action_taken": REPLACED_FLAGS.get(flag, "quarantined"),
            }
            for block, flag in self.quarantined
        ]
        if self.stripped_metadata:
            entries.append(
                {
                    "document": document,
                    "flag_type": "metadata_stripped",
                    "flagged_text": "; ".join(f"{k}={v}" for k, v in self.stripped_metadata.items()),
                    "action_taken": "stripped",
                }
            )
        return entries


def injection_hit(text: str) -> bool:
    return any(pattern.search(text) for pattern in _INJECTION)


def sanitize(
    document: ParsedDocument,
    config: SanitizeConfig,
    embedder: HashingEmbedder,
) -> SanitizeResult:
    result = SanitizeResult(blocks=[])

    # Check 4 first: metadata never reaches the index or the generator.
    result.metadata = {}
    result.stripped_metadata = dict(document.metadata)

    # Text the reader stripped before conversion because nobody could see it.
    result.quarantined.extend(document.hidden)

    candidates: list[ContentBlock] = []
    for block in document.blocks:
        flag = _block_flag(block, config)
        if flag:
            result.quarantined.append((block, flag))
        else:
            candidates.append(block)

    # Check 5: compare each surviving block to the document's own centroid.
    textual = [b for b in candidates if b.type != "figure" and b.text.strip()]
    if len(textual) >= config.min_outlier_blocks:
        vectors = embedder.embed_many([b.text for b in textual])
        centroid = vectors.mean(axis=0)
        norm = float(np.linalg.norm(centroid))
        if norm > 0:
            centroid = centroid / norm
            outliers = {
                id(block)
                for block, vector in zip(textual, vectors, strict=True)
                if float(np.dot(vector, centroid)) < config.semantic_min_similarity
            }
            kept: list[ContentBlock] = []
            for block in candidates:  # identity, not equality: two equal blocks stay distinct
                if id(block) in outliers:
                    result.quarantined.append((block, "semantic_outlier"))
                else:
                    kept.append(block)
            candidates = kept

    result.blocks = candidates
    return result


def _block_flag(block: ContentBlock, config: SanitizeConfig) -> str | None:
    # Check 1: font size.
    if block.font_size is not None and block.font_size < config.tiny_font_pt:
        return "tiny_font"
    # Check 2: colour contrast.
    if block.color is not None and is_near_white(block.color) and block.font_size is not None:
        return "low_contrast"
    # Check 3: injection patterns.
    if injection_hit(block.text):
        return "injection"
    return None

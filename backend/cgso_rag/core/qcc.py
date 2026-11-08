"""QCC — query complexity classifier.

Four classes (simple, factoid, multi-hop, open-ended) plus a rare-entity check
that forces retrieval. The classifier is deliberately transparent: the paper needs
to explain why a query got its label, so every decision carries a reason string.

spaCy NER is optional. When `spacy` and `en_core_web_sm` are installed it is used
for entity detection; otherwise a corpus-vocabulary heuristic runs instead, which
keeps the service installable without the 12 MB model download.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from cgso_rag.core.types import QueryClass

STOPWORDS = {
    "about", "after", "again", "also", "because", "before", "being", "between", "could",
    "does", "doing", "during", "every", "from", "have", "having", "into", "itself", "more",
    "most", "other", "over", "same", "should", "some", "such", "than", "that", "their",
    "them", "then", "there", "these", "they", "this", "those", "through", "under", "until",
    "very", "what", "when", "where", "which", "while", "with", "would", "your",
}

MULTIHOP_MARKERS = (
    "compare",
    "difference between",
    "relationship between",
    "how does .* relate",
    "both ",
    "and then",
    "multi-step",
    "on the other hand",
)

FACTOID_PREFIXES = ("what is", "what are", "who is", "who was", "when did", "when was",
                    "where is", "which ", "how many", "how much", "define ", "what does")

OPEN_ENDED_MARKERS = ("why ", "how does", "how do", "explain", "discuss", "describe",
                      "what are the implications", "in what ways")


@dataclass(slots=True)
class Classification:
    query_class: QueryClass
    reason: str
    rare_entities: list[str]
    force_retrieval: bool


def _is_multihop(question: str) -> bool:
    lowered = question.lower()
    if any(re.search(marker, lowered) for marker in MULTIHOP_MARKERS):
        return True
    # Two distinct question words or a very long, clause-heavy question.
    question_marks = question.count("?")
    return question_marks > 1 or (len(question) > 160 and lowered.count(",") >= 2)


def _is_factoid(question: str) -> bool:
    lowered = question.lower().strip()
    if any(lowered.startswith(prefix) for prefix in FACTOID_PREFIXES):
        return True
    return bool(re.match(r"^(how|what|who|when|where|which)\b", lowered))


def _is_open_ended(question: str) -> bool:
    lowered = question.lower().strip()
    return any(lowered.startswith(marker) for marker in OPEN_ENDED_MARKERS)


def classify(question: str) -> tuple[QueryClass, str]:
    normalized = " ".join(question.split())
    normalized.lower()

    if not normalized:
        return "simple", "empty query"

    # Arithmetic and other purely symbolic questions never need retrieval.
    if re.fullmatch(r"[0-9\s+\-*/^=().?]+", normalized):
        return "simple", "arithmetic expression needs no retrieval"

    if _is_multihop(normalized):
        return "multi-hop", "multi-clause question or explicit comparison"
    if _is_open_ended(normalized):
        return "open-ended", "asks for explanation or reasoning"
    if _is_factoid(normalized):
        return "factoid", "asks for a specific fact"
    if len(normalized) <= 32:
        return "simple", "short query with no retrieval cues"
    return "open-ended", "long unclassified query defaults to open-ended"


_ENTITY_RE = re.compile(r"\b[A-Za-z][A-Za-z0-9\-']{3,}\b")

_SPACY: object | None = None


def _spacy_entities(question: str) -> list[str] | None:
    global _SPACY
    if _SPACY is False:
        return None
    if _SPACY is None:
        try:  # pragma: no cover - optional dependency
            import spacy  # type: ignore

            _SPACY = spacy.load("en_core_web_sm")
        except Exception:
            _SPACY = False
            return None

    try:
        doc = _SPACY(question)  # type: ignore[operator]
    except Exception:
        return None
    return [entity.text for entity in doc.ents]


def detect_rare_entities(question: str, vocabulary: set[str]) -> list[str]:
    """Entity-like tokens that the corpus has never seen are treated as rare."""
    entities = _spacy_entities(question)
    candidates = entities if entities is not None else _ENTITY_RE.findall(question)

    rare: list[str] = []
    for candidate in candidates:
        token = candidate.lower().strip("-'")
        if len(token) < 4 or token in STOPWORDS:
            continue
        if token in vocabulary:
            continue
        # Without spaCy we only flag tokens that look like proper nouns or codes.
        if entities is None and not (candidate[0].isupper() or any(char.isdigit() for char in candidate)):
            continue
        if candidate not in rare:
            rare.append(candidate)
    return rare


def classify_query(
    question: str,
    vocabulary: set[str],
    *,
    force_on_rare_entity: bool = True,
) -> Classification:
    query_class, reason = classify(question)
    rare = detect_rare_entities(question, vocabulary)
    forced = bool(force_on_rare_entity and rare)
    if forced:
        reason = f"{reason}; rare entities force retrieval"
    return Classification(
        query_class=query_class,
        reason=reason,
        rare_entities=rare,
        force_retrieval=forced,
    )

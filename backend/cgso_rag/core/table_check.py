"""Exact checks for claims about table rows, run before RSI-Jev.

RSI-Jev judges sentences against text. It cannot do arithmetic, so a correct "South recorded
the highest AeroFan Mini sales with 980 units" scored 0.14 against the table it came from:
the word "highest" is nowhere in the table, it follows only from comparing 980 with 640 and
450. This module reads the labelled table rows the ingest writes
("- Region: South; Product: AeroFan Mini; September units: 980.") and settles the claims
that plain lookups and comparisons can settle:

* a value claim ("South sold 1420 AeroFan Mini units in August") is supported when every
  number in it sits in a row the claim names, in the column it names (if it names one);
* a highest/lowest claim is supported when the named row really holds the largest (smallest)
  value of that column among the comparable rows, and rejected when it does not.

Anything else (no table, no number, a row it cannot pin down, "higher than" with the
reference value in another sentence) returns None and goes to RSI-Jev as before. The checker
never confirms a number the table does not contain.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from cgso_rag.core.types import ClaimCheck, Source

_ROW = re.compile(r"^\s*-\s+(.*\S)\s*$")
_PART = re.compile(r"^\(rows (\d+)\D+(\d+) of (\d+)\)$")  # written by ingest.parsers.render_table_groups
_ORIGIN = re.compile(r"\s*<[^<>]*>\s*$")  # the "<file, p.1>" tag chunking appends
_CITE = re.compile(r"\[\d+\]")
_NUMBER = re.compile(r"(?<![\w.])[-+]?\d[\d,]*(?:\.\d+)?(?![\w])")
_MAX_WORDS = ("highest", "most", "largest", "greatest", "maximum", "biggest", "top", "peak")
_MIN_WORDS = ("lowest", "least", "fewest", "smallest", "minimum")
_COMPARATIVE = re.compile(r"\b(?:higher|lower|more|less|fewer|greater|smaller|larger|bigger)\s+than\b")
_MAX_CELL_WORDS = 8  # longer cells are sentences (notes), not names to look for in a claim

SUPPORTED_SCORE = 0.95
REJECTED_SCORE = 0.05


@dataclass
class _Table:
    source: Source
    columns: list[str]
    rows: list[dict[str, str]]
    # False when only some blocks of a split table are among the passages: a highest or
    # lowest claim cannot be checked against part of the rows.
    complete: bool = True


def _number(text: str) -> float | None:
    cleaned = re.sub(r"[₹$€£%,\s]", "", text)
    cleaned = re.sub(r"^(?:rs\.?|inr)", "", cleaned, flags=re.IGNORECASE)
    try:
        return float(cleaned)
    except ValueError:
        return None


def parse_tables(sources: list[Source]) -> list[_Table]:
    """Labelled table rows ("- Label: value; Label: value.") from each passage.

    Blocks of one split table (same document, same columns, "(rows 13–18 of 18)") are joined
    into one table, complete only when every row is there.
    """
    tables: list[_Table] = []
    split: dict[tuple[str, tuple[str, ...]], tuple[_Table, int, set[int]]] = {}
    for source in sources:
        rows: list[dict[str, str]] = []
        columns: list[str] = []
        block: tuple[int, int, int] | None = None
        for line in source.snippet.splitlines():
            line = _ORIGIN.sub("", line).strip()
            if found := _PART.match(line):
                block = (int(found.group(1)), int(found.group(2)), int(found.group(3)))
                continue
            match = _ROW.match(line)
            if not match:
                continue
            body = match.group(1).rstrip(".")
            row: dict[str, str] = {}
            for part in body.split("; "):
                label, sep, value = part.partition(": ")
                if not sep or not label.strip():
                    row = {}
                    break
                row[label.strip()] = value.strip()
            if len(row) >= 2:
                rows.append(row)
                columns.extend(name for name in row if name not in columns)
        if not rows:
            continue
        if block is None:
            tables.append(_Table(source, columns, rows))
            continue
        key = (source.doc, tuple(columns))
        first, last, total = block
        if key not in split:
            table = _Table(source, columns, [], complete=False)
            tables.append(table)
            split[key] = (table, total, set())
        table, total, covered = split[key]
        if not covered & set(range(first, last + 1)):  # the same block retrieved twice counts once
            table.rows.extend(rows)
            covered.update(range(first, last + 1))
        table.complete = covered >= set(range(1, total + 1))
    return tables


def _mentions(phrase: str, claim: str) -> bool:
    words = phrase.lower().split()
    if not words or len(words) > _MAX_CELL_WORDS or _number(phrase) is not None:
        return False
    # "KoolBrew Kettles" names the row "KoolBrew Kettle".
    return re.search(r"(?<!\w)" + re.escape(" ".join(words)) + r"(?:e?s)?(?!\w)", claim) is not None


def _column_words(table: _Table, numeric: list[str]) -> dict[str, set[str]]:
    """Words that tell numeric columns apart ("september" in "September units")."""
    split = {name: set(re.findall(r"[a-z]+", name.lower())) for name in numeric}
    seen: dict[str, int] = {}
    for words in split.values():
        for word in words:
            seen[word] = seen.get(word, 0) + 1
    # "units" is in July, August and September units, so it names none of them.
    return {name: {word for word in words if seen[word] == 1 and len(word) > 2} for name, words in split.items()}


def _subject(candidates: list[dict[str, str]], text_columns: list[str], claim: str) -> dict[str, str] | None:
    """The row a highest/lowest claim is about: the one named first.

    "The South region had the lowest ... 1300, compared to 900 in the North" names three
    rows equally well; the subject comes first. Values every candidate shares (AeroFan Mini)
    do not tell them apart and are ignored.
    """
    if len(candidates) == 1:
        return candidates[0]
    first: list[tuple[int, int]] = []
    for index, row in enumerate(candidates):
        own = [
            claim.find(row[name].lower())
            for name in text_columns
            if _mentions(row.get(name, ""), claim) and any(other.get(name) != row[name] for other in candidates)
        ]
        if own:
            first.append((min(own), index))
    first.sort()
    if not first or (len(first) > 1 and first[0][0] == first[1][0]):
        return None
    return candidates[first[0][1]]


def _check(table: _Table, claim: str, numbers: list[float]) -> ClaimCheck | None:
    numeric = [name for name in table.columns if all(_number(row.get(name, "x")) is not None for row in table.rows)]
    text_columns = [name for name in table.columns if name not in numeric]
    if not numeric or not text_columns:
        return None

    # Rows the claim names, best match first (South + AeroFan Mini beats South alone).
    def named(row: dict[str, str]) -> int:
        return sum(1 for name in text_columns if _mentions(row.get(name, ""), claim))

    scores = [named(row) for row in table.rows]
    best = max(scores)
    if best == 0:
        return None
    candidates = [row for row, score in zip(table.rows, scores, strict=True) if score == best]

    words = _column_words(table, numeric)
    named_columns = [name for name in numeric if words[name] and any(re.search(rf"\b{w}\b", claim) for w in words[name])]
    columns = named_columns or numeric

    superlative = "max" if any(re.search(rf"\b{w}\b", claim) for w in _MAX_WORDS) else None
    if any(re.search(rf"\b{w}\b", claim) for w in _MIN_WORDS):
        superlative = None if superlative else "min"

    if superlative:
        if not table.complete:
            return None
        row = _subject(candidates, text_columns, claim)
        if row is None:
            return None
        if numbers:
            hits = [name for name in columns if any(abs(_number(row[name]) - n) < 1e-9 for n in numbers)]
            if len(hits) != 1:
                return None
            column = hits[0]
        elif len(named_columns) == 1:
            column = named_columns[0]
        else:
            return None
        # The answer column is the first name the claim gives ("The South region ..."); the
        # comparison group shares the row's other named values (Product: AeroFan Mini).
        mentioned = sorted(
            (claim.find(row[name].lower()), name) for name in text_columns if _mentions(row.get(name, ""), claim)
        )
        answer_column = mentioned[0][1]
        fixed = {name: row[name] for _, name in mentioned[1:]}
        group = [other for other in table.rows if all(other.get(k) == v for k, v in fixed.items())]
        if len(group) < 2:
            return None
        values = [_number(other[column]) for other in group]
        target = max(values) if superlative == "max" else min(values)
        holder = [other[answer_column] for other in group if _number(other[column]) == target]
        supported = _number(row[column]) == target and row[answer_column] in holder
        return ClaimCheck(
            claim=claim,
            supported=supported,
            evidence_id=table.source.id,
            score=SUPPORTED_SCORE if supported else REJECTED_SCORE,
        )

    if not numbers or _COMPARATIVE.search(claim):
        return None
    for value in numbers:
        if not any(abs(_number(row[name]) - value) < 1e-9 for row in candidates for name in columns):
            return None  # a number the named rows do not hold: leave the verdict to RSI-Jev
    return ClaimCheck(claim=claim, supported=True, evidence_id=table.source.id, score=SUPPORTED_SCORE)


def check_table_claim(claim: str, sources: list[Source]) -> ClaimCheck | None:
    """An exact verdict for a claim about table rows, or None to let RSI-Jev decide."""
    text = " ".join(_CITE.sub("", claim).lower().split())
    numbers = [n for n in (_number(m) for m in _NUMBER.findall(text)) if n is not None]
    for table in parse_tables(sources):
        verdict = _check(table, text, numbers)
        if verdict is not None:
            return verdict.model_copy(update={"claim": claim})
    return None

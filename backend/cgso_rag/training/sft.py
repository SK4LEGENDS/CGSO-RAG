"""Supervised fine-tuning examples for Pluto V1.0, the Reader.

Every example is rendered with the *serving* prompt (`LocalChatLLM.SYSTEM` and
`OpenAILLM._prompt`), so the fine-tuned model is trained on exactly the text it
sees at inference time. Targets are short, cited answers (`answer [n].`), longer
answers with a citation after each sentence (Dolly-15k: summaries, explanations,
extraction), or a fixed refusal when no passage holds the answer.

Converters turn public QA sets into one normalised record:

    {"id", "source", "question", "answers": [...], "passages": [{"title", "doc", "text"}],
     "cited": [passage indexes, 0-based, that hold the answer]}   # cited == [] -> unanswerable
    # optional "target": the finished assistant text (long answers with inline citations)

Round 3 replaces short targets with teacher answers (see `check_teacher_answer`):
complete, explained answers from the same passages, written by Qwen3.5-9B on Kaggle by
`scripts/teacher_answers.py` and filtered for citations, gold answer and grounding.

Supported raw formats: SQuAD v2 (JSON), HotpotQA distractor (JSON) and
databricks-dolly-15k (JSONL). Questions
over the project's own corpus are retrieved with the live HybridRetriever by
`scripts/build_sft_data.py`.
"""

from __future__ import annotations

import hashlib
import random
import re
from collections.abc import Iterable, Iterator

from cgso_rag.core.generation import REFUSAL, GenerationRequest, LocalChatLLM, OpenAILLM
from cgso_rag.core.types import Source

SNIPPET_CHARS = 700  # same limit as retrieval._snippet
PASSAGES_PER_EXAMPLE = 3


def window_around(text: str, start: int | None, limit: int = SNIPPET_CHARS) -> str:
    """Cut `text` to `limit` characters, keeping the answer span (at `start`) inside."""
    flat = " ".join(text.split()) if start is None else text
    if len(flat) <= limit:
        return " ".join(flat.split())
    if start is None or start < 0:
        return flat[: limit - 1].rstrip() + "…"
    left = max(0, min(start - limit // 3, len(flat) - limit))
    window = flat[left : left + limit]
    prefix = "…" if left > 0 else ""
    suffix = "…" if left + limit < len(flat) else ""
    return " ".join(f"{prefix}{window}{suffix}".split())


def target_text(answer: str | None, cited: list[int]) -> str:
    if not cited or not answer:
        return REFUSAL
    marks = "".join(f"[{index + 1}]" for index in sorted(set(cited)))
    return f"{answer.strip().rstrip('.')} {marks}."


def to_messages(record: dict) -> dict:
    """Render one normalised record as a chat example with the serving prompt."""
    sources = [
        Source(id=f"{record['id']}-{i}", title=p["title"], doc=p["doc"], snippet=p["text"], score=0.0)
        for i, p in enumerate(record["passages"])
    ]
    request = GenerationRequest(question=record["question"], passages=sources)
    answer = record["answers"][0] if record["answers"] else None
    target = record.get("target") if record["cited"] else None
    return {
        "messages": [
            {"role": "system", "content": LocalChatLLM.SYSTEM},
            {"role": "user", "content": OpenAILLM._prompt(request)},
            {"role": "assistant", "content": target or target_text(answer, record["cited"])},
        ],
        "meta": {
            "id": record["id"],
            "source": record["source"],
            "answerable": bool(record["cited"]),
            # Gold short answer, so evaluation can check a long answer still contains it.
            "gold": answer if record["source"] not in FREE_FORM_SOURCES and record["cited"] else None,
        },
    }


def _shuffle_with_gold(rng: random.Random, gold: list[dict], others: list[dict]) -> tuple[list[dict], list[int]]:
    passages = gold + others
    order = list(range(len(passages)))
    rng.shuffle(order)
    shuffled = [passages[i] for i in order]
    cited = [new for new, old in enumerate(order) if old < len(gold)]
    return shuffled, cited


def from_squad_v2(data: dict, seed: int = 0) -> Iterator[dict]:
    """SQuAD v2: one gold paragraph plus two other paragraphs of the same article.

    Unanswerable questions keep their own paragraph (which looks relevant but does
    not hold the answer), so the model learns to refuse instead of guessing.
    """
    rng = random.Random(seed)
    for article in data["data"]:
        title = article["title"].replace("_", " ")
        paragraphs = article["paragraphs"]
        for p_index, paragraph in enumerate(paragraphs):
            pool = [p for i, p in enumerate(paragraphs) if i != p_index]
            for qa in paragraph["qas"]:
                distractors = rng.sample(pool, k=min(PASSAGES_PER_EXAMPLE - 1, len(pool)))
                other = [{"title": title, "doc": "squad", "text": window_around(p["context"], None)} for p in distractors]
                impossible = qa.get("is_impossible", False) or not qa["answers"]
                start = None if impossible else qa["answers"][0]["answer_start"]
                gold = [{"title": title, "doc": "squad", "text": window_around(paragraph["context"], start)}]
                answers = [] if impossible else [a["text"] for a in qa["answers"]]
                if answers and answers[0] not in gold[0]["text"]:
                    continue  # the window lost the answer span; skip rather than train on it
                passages, cited = _shuffle_with_gold(rng, gold, other)
                yield {
                    "id": f"squad-{qa['id']}",
                    "source": "squad_v2",
                    "question": qa["question"],
                    "answers": answers,
                    "passages": passages,
                    "cited": [] if impossible else cited,
                }


def from_hotpotqa(rows: Iterable[dict], seed: int = 0) -> Iterator[dict]:
    """HotpotQA distractor: both supporting paragraphs plus one distractor (multi-hop, two citations)."""
    rng = random.Random(seed)
    for row in rows:
        support = {title for title, _ in row["supporting_facts"]}
        paragraphs = {title: " ".join(sentences) for title, sentences in row["context"]}
        gold_titles = [t for t in paragraphs if t in support]
        other_titles = [t for t in paragraphs if t not in support]
        if len(gold_titles) != 2 or not other_titles:
            continue
        gold = [{"title": t, "doc": "hotpotqa", "text": window_around(paragraphs[t], None)} for t in gold_titles]
        other = [{"title": t, "doc": "hotpotqa", "text": window_around(paragraphs[t], None)} for t in rng.sample(other_titles, k=1)]
        passages, cited = _shuffle_with_gold(rng, gold, other)
        yield {
            "id": f"hotpot-{row['_id']}",
            "source": "hotpotqa",
            "question": row["question"],
            "answers": [row["answer"]],
            "passages": passages,
            "cited": cited,
        }


DOLLY_CATEGORIES = ("closed_qa", "information_extraction", "summarization")
# Questions people ask about an uploaded file; some summarization rows use one of these.
GENERIC_SUMMARY_QUESTIONS = (
    "What is this document about?",
    "Summarize this document.",
    "Give me a short overview of the passages.",
    "What are the main points here?",
    "Summarize the passages in a few sentences.",
)
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(])")
_WORD = re.compile(r"[a-z0-9]+")
_STOP = frozenset(
    "a an the of and or to in on for is are was were be been by with as at from that this it its "
    "which who what when where how why their they he she his her them these those has have had".split()
)


# A period after an initial or a common abbreviation ("Magin K. S.", "Dr. Rao") ends no sentence.
_NO_BREAK = re.compile(r"(?:\b[A-Z]|\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|vs|etc|No|Fig|Vol|e\.g|i\.e))\.$")


def split_sentences(text: str) -> list[str]:
    sentences: list[str] = []
    for part in _SENTENCE_END.split(" ".join(text.split())):
        part = part.strip()
        if not part:
            continue
        if sentences and _NO_BREAK.search(sentences[-1]):
            sentences[-1] = f"{sentences[-1]} {part}"
        else:
            sentences.append(part)
    return sentences


def chunk_text(text: str, limit: int = SNIPPET_CHARS) -> list[str]:
    """Whole sentences packed into chunks of at most `limit` characters (a long sentence is cut)."""
    chunks: list[str] = []
    current = ""
    for sentence in split_sentences(text):
        if len(sentence) > limit:
            sentence = sentence[: limit - 1].rstrip() + "…"
        if current and len(current) + 1 + len(sentence) > limit:
            chunks.append(current)
            current = sentence
        else:
            current = f"{current} {sentence}".strip()
    if current:
        chunks.append(current)
    return chunks


def _content_words(text: str) -> set[str]:
    return {w for w in _WORD.findall(text.lower()) if w not in _STOP and len(w) > 1}


_LIST_MARKER = re.compile(r"^((?:[-*•]|\d{1,2}[.)])\s+)")
_MARKER_ONLY = re.compile(r"^(?:[-*•]|\d{1,2}[.)])$")


def _line_sentences(text: str) -> list[str]:
    """Sentences of one line; a bare list number ("2.") is glued to the sentence after it."""
    merged: list[str] = []
    for part in split_sentences(text):
        if merged and _MARKER_ONLY.match(merged[-1]):
            merged[-1] = f"{merged[-1]} {part}"
        else:
            merged.append(part)
    return [s for s in merged if not _MARKER_ONLY.match(s)]


def clean_answer(text: str) -> str:
    """Collapse spaces inside lines but keep the line breaks that make lists."""
    return "\n".join(" ".join(line.split()) for line in text.splitlines() if line.strip())


def cite_sentences(answer: str, passages: list[str], allowed: list[int]) -> str:
    """A citation after every sentence: the allowed passage that shares the most words with it.

    Line breaks and list markers ("- ", "* ", "1. ") are kept, so a list stays a list.
    """
    lines = []
    for line in clean_answer(answer).splitlines():
        marker_match = _LIST_MARKER.match(line)
        marker = marker_match.group(1) if marker_match else ""
        cited = []
        for sentence in _line_sentences(line[len(marker):]):
            words = _content_words(sentence)
            best = max(allowed, key=lambda i: (len(words & _content_words(passages[i])), -i))
            end = sentence[-1] if sentence[-1] in ".!?" else "."
            body = sentence[:-1].rstrip() if sentence[-1] in ".!?" else sentence
            cited.append(f"{body} [{best + 1}]{end}")
        if cited:
            lines.append(marker + " ".join(cited))
    return "\n".join(lines)


def _title_of(text: str) -> str:
    words = text.split()
    return " ".join(words[:6]).rstrip(",.;:") + ("…" if len(words) > 6 else "")


def _dolly_passage(text: str) -> dict:
    return {"title": _title_of(text), "doc": "dolly", "text": text}


def from_dolly(
    rows: Iterable[dict], seed: int = 0, *, refusal_share: float = 0.1, generic_share: float = 0.35
) -> Iterator[dict]:
    """databricks-dolly-15k rows that have a context: answers of one to several sentences.

    The context is split into at most three passages; a shorter context is padded with
    passages from other rows. Each answer sentence cites the passage it overlaps most.
    A share of closed-QA rows loses its own context and becomes a refusal; a share of
    summarization rows is asked a generic question ("What is this document about?") and
    sees only its own passages, like a single uploaded file.
    """
    rng = random.Random(seed)
    usable = [
        row
        for row in rows
        if row.get("category") in DOLLY_CATEGORIES
        and (row.get("context") or "").strip()
        and 2 <= len((row.get("response") or "").strip()) <= 1200
    ]
    pool = [chunk_text(row["context"])[0] for row in usable]

    def others(k: int, exclude: set[str], answer: str = "") -> list[dict]:
        # A refusal must not get a borrowed passage that happens to hold its answer.
        needle = answer.lower() if 0 < len(answer) <= 80 else ""
        picks = [
            c for c in rng.sample(pool, k=min(len(pool), k + 6))
            if c not in exclude and not (needle and needle in c.lower())
        ]
        return [_dolly_passage(c) for c in picks[:k]]

    for index, row in enumerate(usable):
        chunks = chunk_text(row["context"])
        if len(chunks) > PASSAGES_PER_EXAMPLE:
            continue  # the answer may sit in text the Reader would never see
        record_id = f"dolly-{index}"
        question = " ".join(row["instruction"].split())
        own = [_dolly_passage(c) for c in chunks]
        if row["category"] == "closed_qa" and rng.random() < refusal_share:
            yield {"id": record_id, "source": "dolly", "question": question, "answers": [],
                   "passages": others(PASSAGES_PER_EXAMPLE, set(chunks), row["response"].strip()),
                   "cited": []}
            continue
        if row["category"] == "summarization" and rng.random() < generic_share:
            question = rng.choice(GENERIC_SUMMARY_QUESTIONS)
            passages, cited = own, list(range(len(own)))
        else:
            fill = others(PASSAGES_PER_EXAMPLE - len(own), set(chunks))
            passages, cited = _shuffle_with_gold(rng, own, fill)
        response = clean_answer(row["response"])
        yield {
            "id": record_id,
            "source": "dolly",
            "question": question,
            "answers": [response],
            "passages": passages,
            "cited": cited,
            "target": cite_sentences(response, [p["text"] for p in passages], cited),
        }


# ------------------------------------------------------------------ teacher answers
#
# Round 3: a larger open model (Qwen3.5-9B, Apache-2.0) rewrites the targets of answerable
# records as complete, explained answers from the same passages. The Reader keeps its size
# and speed and learns the fuller style. Every teacher answer is filtered before use.

TEACHER_SYSTEM = (
    "You write model answers for a document assistant. Use only the passages; never add outside "
    "facts. Think about what the passages say together: combine information from different "
    "passages, count, compare or order things they list, and state conclusions they clearly "
    "support (for example that code shown in them is Python, or that a yes/no question is answered "
    "by what they describe). Answer the question directly in the first sentence, as a complete "
    "sentence, then add the supporting details, reasoning or explanation the passages give. A simple "
    "fact question gets one to three sentences; an explanation, overview or summary gets up to six "
    "sentences, and a list of several items may use '- ' bullets. Keep names, numbers and initials "
    "exactly as written. End every sentence or bullet with the passage numbers it comes from, like "
    "[1] or [2][3]. Do not mention the passages themselves and do not use headings."
)
# Sets whose answers are worked out (counts, yes/no, chained facts): the answer adds words the
# passages do not hold ("three", "therefore", the comparison), so grounding is checked more loosely.
REASONING_SOURCES = frozenset({"drop", "boolq", "musique"})
# Sets whose gold answer is a long free-form text, not a short span: no gold-string check.
FREE_FORM_SOURCES = frozenset({"dolly", "glaive_rag", "neural_rag", "qasper_free"})
_NUMBER_WORDS = dict(enumerate(
    "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
    "sixteen seventeen eighteen nineteen twenty".split()
))
TEACHER_MAX_WORDS = 160
_CITE = re.compile(r"\[(\d+)\]")
# Talk about the prompt itself ("the passages", "the provided text", "passage 2"). Ordinary
# phrases such as "according to the 2011 census" or "the text of the treaty" are content.
_META_TALK = re.compile(
    r"\b(?:the|these|both|all|each) (?:provided |given |above |retrieved )?passages?\b"
    r"|\b(?:provided|given|above|retrieved) (?:passages?|texts?|context|documents?|sources?|information)\b"
    r"|\bpassages? \[?\d"
    r"|\bthe context\b",
    re.IGNORECASE,
)
# Removable lead-ins and asides: "According to the passages, X" -> "X".
_META_LEAD = re.compile(
    r"^(?:(?:according to|based on|as (?:stated|described|mentioned|noted|shown) in|from|in) "
    r"(?:the |these )?(?:provided |given |above |retrieved )?"
    r"(?:passages?|texts?|context|documents?|sources?|information)(?: \[?\d+\]?)?"
    r"|the (?:provided |given )?(?:passages?|texts?|context) (?:states?|says?|shows?|explains?|indicates?|"
    r"mentions?|notes?|describes?|suggests?)(?: that)?)[,:]?\s+",
    re.IGNORECASE,
)
_META_ASIDE = re.compile(
    r",? (?:as|which is) (?:stated|described|mentioned|noted|shown|explained) in (?:the |these )?"
    r"(?:provided |given )?(?:passages?|texts?|context|documents?)(?: \[?\d+\]?)?(?=[,.;\[]|$)",
    re.IGNORECASE,
)
# A citation written after the full stop ("... station. [2]") belongs to that sentence.
_CITE_AFTER_STOP = re.compile(r"([.!?])((?:\s*\[\d+\])+)")
_THINK = re.compile(r"<think>.*?</think>", re.DOTALL)


def teacher_messages(record: dict) -> list[dict]:
    """The teacher sees the Reader's own user prompt, with its own instructions."""
    user = to_messages(record)["messages"][1]
    return [{"role": "system", "content": TEACHER_SYSTEM}, user]


def _stem(word: str) -> str:
    for suffix in ("ing", "ies", "ied", "es", "ed", "s", "e", "y"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[: -len(suffix)]
    return word


# Function words a fluent answer adds around the facts; they say nothing the passages must hold.
_GLUE = _STOP | frozenset(
    "you your would could should can will may might must also both each either neither more most "
    "other some such only very just about after before into over under between during through "
    "because while however although then than so not yes there here both all any many much known "
    "called named including include includes using used use uses make makes made well".split()
)


def grounded_share(text: str, passages: list[str]) -> float:
    """Share of the answer's content words (stemmed) that occur in the passages."""
    words = [_stem(w) for w in _WORD.findall(_CITE.sub(" ", text).lower()) if w not in _GLUE and len(w) > 2]
    if not words:
        return 0.0
    source = {_stem(w) for w in _WORD.findall(" ".join(passages).lower())}
    return sum(w in source for w in words) / len(words)


def _contains_gold(plain: str, expected: str) -> bool:
    """The gold span is in the answer; a small whole number may be written as a word ("3" or "three")."""
    expected = " ".join(expected.split())
    if expected in plain:
        return True
    if not (expected.isdigit() and int(expected) in _NUMBER_WORDS):
        return False
    return re.search(r"\b" + _NUMBER_WORDS[int(expected)] + r"\b", plain) is not None


def _strip_meta(sentence: str) -> str:
    """Remove a lead-in or aside about the passages; the facts stay as written."""
    stripped = _META_ASIDE.sub("", _META_LEAD.sub("", sentence, count=1))
    if stripped != sentence and stripped[:1].islower():
        stripped = stripped[0].upper() + stripped[1:]
    return stripped


def _end_with_citation(sentence: str, marks: str) -> str:
    """Put citation marks before the sentence's final stop: "X." + "[2]" -> "X [2]."."""
    end = sentence[-1] if sentence[-1] in ".!?" else "."
    body = sentence[:-1].rstrip() if sentence[-1] in ".!?" else sentence
    return f"{body} {marks}{end}"


def repair_teacher_answer(answer: str, passages: list[str]) -> str:
    """Fix style slips that would otherwise throw a correct answer away.

    * a citation written after the full stop moves before it;
    * lead-ins such as "According to the passages," are removed;
    * a sentence without a citation gets the passage that best covers its content words, only
      when that passage is already cited elsewhere in the answer, is the best match among all the
      passages, and holds at least 60% of the sentence's content words. Otherwise the sentence
      is left uncited and the filter rejects the answer.
    Nothing is added beyond citation marks, so the facts checks that follow are unchanged.
    """
    answer = _CITE_AFTER_STOP.sub(lambda m: " " + "".join(m.group(2).split()) + m.group(1), answer)
    cited = sorted({int(m) - 1 for m in _CITE.findall(answer) if 1 <= int(m) <= len(passages)})
    lines = []
    for line in answer.splitlines():
        marker_match = _LIST_MARKER.match(line)
        marker = marker_match.group(1) if marker_match else ""
        fixed = []
        for sentence in _line_sentences(line[len(marker):]):
            sentence = _strip_meta(sentence)
            if not _CITE.search(sentence) and cited:
                words = _content_words(_CITE.sub(" ", sentence))
                overlap = [len(words & _content_words(p)) for p in passages]
                best = max(range(len(passages)), key=lambda i: (overlap[i], -i))
                if best in cited and words and overlap[best] >= 0.6 * len(words):
                    sentence = _end_with_citation(sentence, f"[{best + 1}]")
            fixed.append(sentence)
        if fixed:
            lines.append(marker + " ".join(fixed))
    return "\n".join(lines)


def check_teacher_answer(
    text: str, record: dict, min_grounded: float | None = None
) -> tuple[str | None, str]:
    """(cleaned answer, "ok") when a teacher answer is safe to train on, else (None, reason).

    Style slips (a citation after the stop, a missing citation that one cited passage clearly
    covers, "According to the passages, ...") are repaired first; facts are never changed.
    """
    if min_grounded is None:
        min_grounded = 0.6 if record["source"] in REASONING_SOURCES else 0.75
    answer = clean_answer(_THINK.sub("", text)).strip()
    if not answer or REFUSAL.lower().rstrip(".") in answer.lower():
        return None, "empty or refused"
    answer = repair_teacher_answer(answer, [p["text"] for p in record["passages"]])
    words = len(_WORD.findall(_CITE.sub("", answer).lower().replace("'", "")))
    if words < 6 or words > TEACHER_MAX_WORDS:  # a full sentence, not a bare span
        return None, "length"
    if _META_TALK.search(answer) or answer.lstrip().startswith("#"):
        return None, "mentions the passages"
    n = len(record["passages"])
    marks = {int(m) for m in _CITE.findall(answer)}
    if not marks or any(m < 1 or m > n for m in marks):
        return None, "bad citations"
    if not marks & {i + 1 for i in record["cited"]}:
        return None, "misses the gold passage"
    for line in answer.splitlines():
        for sentence in _line_sentences(line):
            if not _CITE.search(sentence):
                return None, "uncited sentence"
    gold = record["answers"][0] if record["answers"] and record["source"] not in FREE_FORM_SOURCES else None
    if gold:
        plain = " ".join(_CITE.sub("", answer).lower().split())
        expected = gold.strip().rstrip(".").lower()
        if expected in ("yes", "no"):
            if not plain.startswith(expected):
                return None, "wrong yes/no"
        elif record.get("spans"):  # DROP lists several spans: every one must be in the answer
            if not all(_contains_gold(plain, span.strip().rstrip(".").lower()) for span in record["spans"]):
                return None, "gold answer missing"
        elif not _contains_gold(plain, expected):
            return None, "gold answer missing"
    if grounded_share(answer, [p["text"] for p in record["passages"]]) < min_grounded:
        return None, "not grounded"
    return answer, "ok"


def passages_key(record: dict) -> str:
    """Fingerprint of a record's passages in order: a teacher answer's [n] only fits these."""
    return text_key("\n".join(p["text"] for p in record["passages"]))


def apply_teacher(records: list[dict], teacher: dict[str, dict], *, require: bool = False) -> list[dict]:
    """Give answerable records their teacher target. With `require`, drop answerable records without one.

    `teacher` maps record id to a row of `teacher.jsonl` ({"id", "target", "passages_key"}).
    """
    out = []
    for record in records:
        row = teacher.get(record["id"]) if record["cited"] else None
        if row and row.get("passages_key") == passages_key(record):
            out.append({**record, "target": row["target"], "teacher": True})
        elif record["cited"] and require:
            continue
        else:
            out.append(record)
    return out


def apply_compression(record: dict, summaries: dict[str, str]) -> dict:
    """Swap in NCM summaries (keyed by passage text hash) where the answer survives them.

    A summary that drops the answer string would teach the model to refuse a question it
    could answer, so cited passages keep their full text unless the summary contains it.
    """
    if record.get("target"):
        return record  # long answers draw on the whole passage; keep the full text
    passages = []
    answer = (record["answers"][0] if record["answers"] else "").lower()
    for index, passage in enumerate(record["passages"]):
        summary = summaries.get(text_key(passage["text"]))
        keep_full = summary is None or (index in record["cited"] and answer and answer not in summary.lower())
        passages.append(passage if keep_full else {**passage, "text": summary})
    return {**record, "passages": passages}


def text_key(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:16]


def split_of(example_id: str, val_fraction: float = 0.05) -> str:
    """Deterministic train/val split by id hash, stable across reruns and sources."""
    bucket = int(hashlib.sha1(example_id.encode("utf-8")).hexdigest()[:8], 16) / 0xFFFFFFFF
    return "val" if bucket < val_fraction else "train"

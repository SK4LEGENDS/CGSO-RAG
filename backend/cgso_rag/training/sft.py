"""Supervised fine-tuning examples for the CGSO Reader.

Every example is rendered with the *serving* prompt (`LocalChatLLM.SYSTEM` and
`OpenAILLM._prompt`), so the fine-tuned model is trained on exactly the text it
sees at inference time. Targets are short, cited answers (`answer [n].`), longer
answers with a citation after each sentence (Dolly-15k: summaries, explanations,
extraction), or a fixed refusal when no passage holds the answer.

Converters turn public QA sets into one normalised record:

    {"id", "source", "question", "answers": [...], "passages": [{"title", "doc", "text"}],
     "cited": [passage indexes, 0-based, that hold the answer]}   # cited == [] -> unanswerable
    # optional "target": the finished assistant text (long answers with inline citations)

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


def split_sentences(text: str) -> list[str]:
    return [part.strip() for part in _SENTENCE_END.split(" ".join(text.split())) if part.strip()]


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

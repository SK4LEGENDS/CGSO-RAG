"""Supervised fine-tuning examples for the CGSO Reader.

Every example is rendered with the *serving* prompt (`LocalChatLLM.SYSTEM` and
`OpenAILLM._prompt`), so the fine-tuned model is trained on exactly the text it
sees at inference time. Targets are short, cited answers (`answer [n].`) or a
fixed refusal when no passage holds the answer.

Converters turn public QA sets into one normalised record:

    {"id", "source", "question", "answers": [...], "passages": [{"title", "doc", "text"}],
     "cited": [passage indexes, 0-based, that hold the answer]}   # cited == [] -> unanswerable

Supported raw formats: SQuAD v2 (JSON) and HotpotQA distractor (JSON). Questions
over the project's own corpus are retrieved with the live HybridRetriever by
`scripts/build_sft_data.py`.
"""

from __future__ import annotations

import hashlib
import random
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
    return {
        "messages": [
            {"role": "system", "content": LocalChatLLM.SYSTEM},
            {"role": "user", "content": OpenAILLM._prompt(request)},
            {"role": "assistant", "content": target_text(answer, record["cited"])},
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


def apply_compression(record: dict, summaries: dict[str, str]) -> dict:
    """Swap in NCM summaries (keyed by passage text hash) where the answer survives them.

    A summary that drops the answer string would teach the model to refuse a question it
    could answer, so cited passages keep their full text unless the summary contains it.
    """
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

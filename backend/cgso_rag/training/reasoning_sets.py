"""Round 3: public sets that need reasoning over the passages, not span copying.

Each converter turns raw rows into the normalised record of `sft.py`:

    {"id", "source", "question", "answers", "passages": [{"title", "doc", "text"}], "cited"}

and the teacher (Qwen3.5-9B) writes the target. What each set adds:

    drop          counting, adding, sorting, comparing facts in a paragraph   CC BY-SA 4.0
    boolq         yes/no answers the passage implies but does not state        CC BY-SA 3.0
    musique       2-3 hop questions chaining facts across paragraphs           CC BY 4.0
    qasper        questions about a technical paper; real unanswerables        CC BY 4.0
    glaive_rag    several documents, a written answer that cites them          Apache-2.0
    neural_rag    a web page, a free-form answer in the model's own words      Apache-2.0

Raw files are fetched on Kaggle by `scripts/fetch_reasoning_sets.py` into one folder,
one JSONL per set (Qasper is AllenAI's JSON release). `load_reasoning_sets` reads that folder.
"""

from __future__ import annotations

import json
import random
import re
from collections.abc import Iterable, Iterator
from pathlib import Path

from cgso_rag.training.sft import PASSAGES_PER_EXAMPLE, SNIPPET_CHARS, chunk_text, window_around

# How the teacher's answers are checked per set (looser grounding for reasoning sets, no
# gold-string check for free-form ones): see REASONING_SOURCES and FREE_FORM_SOURCES in sft.py.
SOURCES = ("drop", "boolq", "musique", "qasper", "glaive_rag", "neural_rag")


def _passages_of(text: str, title: str, doc: str) -> list[dict] | None:
    """A context as up to three passages, or None when it needs more (the answer may be cut off)."""
    chunks = chunk_text(text, SNIPPET_CHARS)
    if not chunks or len(chunks) > PASSAGES_PER_EXAMPLE:
        return None
    return [{"title": title, "doc": doc, "text": chunk} for chunk in chunks]


def _pad(rng: random.Random, own: list[dict], pool: list[dict]) -> tuple[list[dict], list[int]]:
    """Own passages plus distractors from other rows, shuffled; returns (passages, cited)."""
    need = PASSAGES_PER_EXAMPLE - len(own)
    fill = [p for p in rng.sample(pool, k=min(len(pool), need + 4)) if p["text"] not in {o["text"] for o in own}][:need]
    passages = own + fill
    order = list(range(len(passages)))
    rng.shuffle(order)
    return [passages[i] for i in order], [new for new, old in enumerate(order) if old < len(own)]


def _title(text: str) -> str:
    words = text.split()
    return " ".join(words[:6]).rstrip(",.;:") + ("…" if len(words) > 6 else "")


# ------------------------------------------------------------------ DROP


def from_drop(rows: Iterable[dict], seed: int = 0) -> Iterator[dict]:
    """DROP: counts, sums, differences, sorting. Gold answers are numbers, dates or spans."""
    rng = random.Random(seed)
    rows = list(rows)
    pool = [{"title": _title(r["passage"]), "doc": "drop", "text": chunk_text(r["passage"])[0]} for r in rows[:4000]]
    for row in rows:
        spans = [s for s in (row.get("answers_spans") or {}).get("spans", []) if s.strip()]
        own = _passages_of(row["passage"], _title(row["passage"]), "drop")
        if not spans or own is None:
            continue
        passages, cited = _pad(rng, own, pool)
        yield {"id": f"drop-{row['query_id']}", "source": "drop", "question": row["question"].strip(),
               "answers": [", ".join(spans)], "spans": spans, "passages": passages, "cited": cited}


# ------------------------------------------------------------------ BoolQ


def from_boolq(rows: Iterable[dict], seed: int = 0) -> Iterator[dict]:
    """BoolQ: yes/no questions answered by what a passage implies."""
    rng = random.Random(seed)
    rows = list(rows)
    pool = [{"title": _title(r["passage"]), "doc": "boolq", "text": chunk_text(r["passage"])[0]} for r in rows[:4000]]
    for index, row in enumerate(rows):
        question = row["question"].strip()
        question = question[0].upper() + question[1:] + ("" if question.endswith("?") else "?")
        own = _passages_of(row["passage"], _title(row["passage"]), "boolq")
        if own is None:
            continue
        passages, cited = _pad(rng, own, pool)
        yield {"id": f"boolq-{index}", "source": "boolq", "question": question,
               "answers": ["yes" if row["answer"] else "no"], "passages": passages, "cited": cited}


# ------------------------------------------------------------------ MuSiQue


def from_musique(rows: Iterable[dict], seed: int = 0) -> Iterator[dict]:
    """MuSiQue (answerable set): 2-3 supporting paragraphs, padded with one distractor."""
    rng = random.Random(seed)
    for row in rows:
        if not row.get("answerable", True):
            continue
        support = [p for p in row["paragraphs"] if p["is_supporting"]]
        others = [p for p in row["paragraphs"] if not p["is_supporting"]]
        if not 2 <= len(support) <= PASSAGES_PER_EXAMPLE:
            continue
        def passage(p: dict) -> dict:
            return {"title": p["title"], "doc": "musique", "text": window_around(p["paragraph_text"], None)}
        gold = [passage(p) for p in support]
        fill = [passage(p) for p in rng.sample(others, k=min(len(others), PASSAGES_PER_EXAMPLE - len(gold)))]
        passages = gold + fill
        order = list(range(len(passages)))
        rng.shuffle(order)
        yield {"id": f"musique-{row['id']}", "source": "musique", "question": row["question"],
               "answers": [row["answer"]], "passages": [passages[i] for i in order],
               "cited": [new for new, old in enumerate(order) if old < len(gold)]}


# ------------------------------------------------------------------ Qasper


def from_qasper(papers: dict, seed: int = 0) -> Iterator[dict]:
    """Qasper: questions about one NLP paper. Evidence paragraphs are the gold passages.

    Unanswerable questions get three paragraphs of the same paper, which is the realistic
    case for an uploaded document: on topic, but the answer is not there.
    """
    rng = random.Random(seed)
    for paper_id, paper in papers.items():
        title = paper.get("title") or paper_id
        paragraphs = [
            " ".join(p.split())
            for section in paper.get("full_text", [])
            for p in (section.get("paragraphs") or [])
            if p and len(p.split()) >= 25
        ]
        if len(paragraphs) < PASSAGES_PER_EXAMPLE:
            continue
        for qa in paper.get("qas", []):
            annotation = (qa.get("answers") or [{}])[0].get("answer") or {}
            question = qa["question"].strip()
            if annotation.get("unanswerable"):
                picks = rng.sample(paragraphs, k=PASSAGES_PER_EXAMPLE)
                yield {"id": f"qasper-{qa['question_id']}", "source": "qasper", "question": question,
                       "answers": [], "passages": [{"title": title, "doc": "qasper", "text": window_around(p, None)} for p in picks],
                       "cited": []}
                continue
            evidence = [" ".join(e.split()) for e in annotation.get("evidence") or [] if e in paragraphs or " ".join(e.split()) in paragraphs]
            evidence = list(dict.fromkeys(evidence))
            if not 1 <= len(evidence) <= PASSAGES_PER_EXAMPLE:
                continue  # figure/table evidence or too spread out for three passages
            if annotation.get("yes_no") is not None:
                answers, source = ["yes" if annotation["yes_no"] else "no"], "qasper"
            elif annotation.get("extractive_spans"):
                answers, source = [annotation["extractive_spans"][0]], "qasper"
            elif annotation.get("free_form_answer"):
                answers, source = [annotation["free_form_answer"]], "qasper_free"
            else:
                continue
            gold = [{"title": title, "doc": "qasper", "text": window_around(e, None)} for e in evidence]
            rest = [p for p in paragraphs if p not in evidence]
            fill = [{"title": title, "doc": "qasper", "text": window_around(p, None)}
                    for p in rng.sample(rest, k=min(len(rest), PASSAGES_PER_EXAMPLE - len(gold)))]
            passages = gold + fill
            order = list(range(len(passages)))
            rng.shuffle(order)
            yield {"id": f"qasper-{qa['question_id']}", "source": source, "question": question,
                   "answers": answers, "passages": [passages[i] for i in order],
                   "cited": [new for new, old in enumerate(order) if old < len(gold)]}


# ------------------------------------------------------------------ Glaive RAG-v1

_GLAIVE_DOC = re.compile(r"Document:(\d+)\s*\n+Title:\s*(.*?)\s*\n+Text:\s*(.*?)(?=\n+Document:\d+|\Z)", re.DOTALL)
_GLAIVE_CITED = re.compile(r"Cited Documents:\s*([\d,\s]+)")


def from_glaive_rag(rows: Iterable[dict], seed: int = 0) -> Iterator[dict]:
    """Glaive RAG-v1, "Grounded" answers only (the "Mixed" ones add outside knowledge)."""
    rng = random.Random(seed)
    for index, row in enumerate(rows):
        if row.get("answer_mode") != "Grounded":
            continue
        cited_match = _GLAIVE_CITED.search(row.get("answer") or "")
        if not cited_match:
            continue  # "Cited Documents: None": no grounded answer to learn from
        docs = {int(n): (t.strip(), " ".join(x.split())) for n, t, x in _GLAIVE_DOC.findall(row["documents"])}
        wanted = [int(n) for n in re.findall(r"\d+", cited_match.group(1))]
        if not wanted or any(n not in docs for n in wanted) or len(wanted) > PASSAGES_PER_EXAMPLE:
            continue
        gold = [{"title": docs[n][0], "doc": "glaive", "text": window_around(docs[n][1], None)} for n in wanted]
        rest = [n for n in docs if n not in wanted]
        fill = [{"title": docs[n][0], "doc": "glaive", "text": window_around(docs[n][1], None)}
                for n in rng.sample(rest, k=min(len(rest), PASSAGES_PER_EXAMPLE - len(gold)))]
        passages = gold + fill
        order = list(range(len(passages)))
        rng.shuffle(order)
        answer = re.sub(r"</?co(?::[\d,]+)?>", "", row["answer"].split("Answer:", 1)[-1]).strip()
        yield {"id": f"glaive-{index}", "source": "glaive_rag", "question": row["question"].strip(),
               "answers": [answer], "passages": [passages[i] for i in order],
               "cited": [new for new, old in enumerate(order) if old < len(gold)]}


# ------------------------------------------------------------------ Neural Bridge RAG 12k


def from_neural_rag(rows: Iterable[dict], seed: int = 0) -> Iterator[dict]:
    """neural-bridge/rag-dataset-12000: a page and a free-form answer; long pages are skipped."""
    rng = random.Random(seed)
    rows = list(rows)
    pool = [{"title": _title(r["context"]), "doc": "web", "text": chunk_text(r["context"])[0]}
            for r in rows[:3000] if (r.get("context") or "").strip()]
    for index, row in enumerate(rows):
        context, answer = (row.get("context") or "").strip(), (row.get("answer") or "").strip()
        own = _passages_of(context, _title(context), "web") if context and answer else None
        if own is None:
            continue
        passages, cited = _pad(rng, own, pool)
        yield {"id": f"neural-{index}", "source": "neural_rag", "question": row["question"].strip(),
               "answers": [answer], "passages": passages, "cited": cited}


# ------------------------------------------------------------------ loading


def _jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def load_reasoning_sets(folder: Path, seed: int = 0) -> dict[str, list[dict]]:
    """Records per source from the folder `fetch_reasoning_sets.py` wrote; missing files are skipped."""
    out: dict[str, list[dict]] = {}
    readers = {
        "drop.jsonl": from_drop,
        "boolq.jsonl": from_boolq,
        "musique.jsonl": from_musique,
        "glaive_rag.jsonl": from_glaive_rag,
        "neural_rag.jsonl": from_neural_rag,
    }
    for name, convert in readers.items():
        if (folder / name).exists():
            for record in convert(_jsonl(folder / name), seed):
                out.setdefault(record["source"], []).append(record)
    qasper = folder / "qasper-train-v0.3.json"
    if qasper.exists():
        for record in from_qasper(json.loads(qasper.read_text(encoding="utf-8")), seed):
            out.setdefault(record["source"], []).append(record)
    return out

"""Build the Pluto V1.0 (Reader) fine-tuning set (chat-format JSONL for Unsloth / TRL).

Sources (any subset):
  --squad   SQuAD v2 JSON (train-v2.0.json)        answerable + unanswerable, one citation
  --hotpot  HotpotQA distractor JSON               multi-hop, two citations
  --dolly   databricks-dolly-15k JSONL             longer answers (summaries, explanations), not capped by --limit
  --own     JSONL {"id","question","answers"}      the project corpus, passages from the live retriever
  --reasoning  folder from scripts/fetch_reasoning_sets.py   round 3: DROP, BoolQ, MuSiQue, Qasper, Glaive RAG,
            Neural Bridge RAG (needs teacher answers; Qasper's unanswerable questions become refusals)
  --summaries  JSONL {"key","summary"} from NCM    optional compressed passages (see sft.apply_compression)
  --teacher JSONL from scripts/teacher_answers.py   round 3: complete, explained answers replace short targets;
            with --require-teacher, answerable examples without a teacher answer are left out

Public sets are large: run this on Kaggle/Colab next to the training notebook, so the
raw downloads never need to live on this machine. Only `--own` needs the local index.

Usage (from backend/):
    python -m scripts.build_sft_data --own data/eval/sample.jsonl --out data/sft
    python -m scripts.build_sft_data --squad train-v2.0.json --hotpot hotpot_train_v1.1.json \
        --own data/sft/own_questions.jsonl --limit 8000 --out data/sft
"""

from __future__ import annotations

import argparse
import json
import random
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.training.sft import (  # noqa: E402
    PASSAGES_PER_EXAMPLE,
    apply_compression,
    apply_teacher,
    from_dolly,
    from_hotpotqa,
    from_squad_v2,
    split_of,
    to_messages,
)
from cgso_rag.training.reasoning_sets import load_reasoning_sets  # noqa: E402


def own_records(path: Path, top_k: int) -> list[dict]:
    """Questions over the project corpus, with passages from the serving retriever.

    A passage is cited when it contains a gold answer string verbatim. A question with
    `"answers": []` teaches refusal. A question whose answer is paraphrased in the corpus
    (no verbatim match) is skipped: training it as a refusal would teach the model to
    refuse questions it can answer. Write own-corpus answers as exact spans.
    """
    from cgso_rag.bootstrap import build_components
    from cgso_rag.config import load_config

    config = load_config()
    config.generation.provider = "mock"
    config.router.provider = "mock"
    retriever = build_components(config).retriever
    records = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        sources = retriever.search(row["question"], top_k=top_k).sources
        passages = [{"title": s.title, "doc": s.doc, "text": s.snippet} for s in sources]
        answers = [a for a in row.get("answers", []) if a]
        cited = [
            i for i, p in enumerate(passages) if any(a.lower() in p["text"].lower() for a in answers)
        ]
        if answers and not cited:
            print(f"skip {row['id']}: no retrieved passage contains the answer verbatim")
            continue
        records.append({
            "id": f"own-{row['id']}",
            "source": "own",
            "question": row["question"],
            "answers": answers,
            "passages": passages,
            "cited": cited,
        })
    return records


def cap(records: list[dict], limit: int | None, max_refusal_share: float, rng: random.Random) -> list[dict]:
    rng.shuffle(records)
    # Teacher-written answers first, so --limit keeps them.
    answerable = sorted((r for r in records if r["cited"]), key=lambda r: not r.get("teacher"))
    refusals = [r for r in records if not r["cited"]]
    if limit:
        answerable = answerable[:limit]
    allowed = int(len(answerable) * max_refusal_share / max(1e-9, 1 - max_refusal_share))
    return answerable + refusals[:allowed]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--squad", type=Path)
    parser.add_argument("--hotpot", type=Path)
    parser.add_argument("--dolly", type=Path)
    parser.add_argument("--own", type=Path)
    parser.add_argument("--reasoning", type=Path)
    parser.add_argument("--summaries", type=Path)
    parser.add_argument("--teacher", type=Path)
    parser.add_argument("--require-teacher", action="store_true")
    parser.add_argument("--limit", type=int, default=None, help="answerable examples per source")
    parser.add_argument("--max-refusal-share", type=float, default=0.25)
    parser.add_argument("--val-fraction", type=float, default=0.05)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--out", type=Path, default=Path("data/sft"))
    args = parser.parse_args()
    if not (args.squad or args.hotpot or args.dolly or args.own or args.reasoning):
        parser.error("give at least one of --squad, --hotpot, --dolly, --own, --reasoning")

    rng = random.Random(args.seed)
    teacher: dict[str, dict] = {}
    if args.teacher:
        for line in args.teacher.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                teacher[row["id"]] = row

    def prepare(records: list[dict]) -> list[dict]:
        return apply_teacher(records, teacher, require=args.require_teacher) if teacher else records

    records: list[dict] = []
    if args.squad:
        data = json.loads(args.squad.read_text(encoding="utf-8"))
        records += cap(prepare(list(from_squad_v2(data, args.seed))), args.limit, args.max_refusal_share, rng)
    if args.hotpot:
        rows = json.loads(args.hotpot.read_text(encoding="utf-8"))
        records += cap(prepare(list(from_hotpotqa(rows, args.seed))), args.limit, 0.0, rng)
    if args.dolly:
        rows = [json.loads(line) for line in args.dolly.read_text(encoding="utf-8").splitlines() if line.strip()]
        records += cap(prepare(list(from_dolly(rows, args.seed))), None, 0.15, rng)
    if args.reasoning:
        # Answerable records only count with a teacher answer (their gold answers are short spans,
        # numbers or free text, not finished answers); Qasper's unanswerables are on-topic refusals.
        for source, found in load_reasoning_sets(args.reasoning, args.seed).items():
            kept = apply_teacher(found, teacher, require=True)
            records += cap(kept, args.limit, args.max_refusal_share if source == "qasper" else 0.0, rng)
    if args.own:
        # Own-corpus refusals are real retrieval misses: keep all of them.
        records += prepare(own_records(args.own, PASSAGES_PER_EXAMPLE))
    if args.summaries:
        summaries = {}
        for line in args.summaries.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                summaries[row["key"]] = row["summary"]
        records = [apply_compression(r, summaries) for r in records]

    args.out.mkdir(parents=True, exist_ok=True)
    counts: Counter[str] = Counter()
    handles = {name: (args.out / f"{name}.jsonl").open("w", encoding="utf-8") for name in ("train", "val")}
    try:
        for record in records:
            split = split_of(record["id"], args.val_fraction)
            example = to_messages(record)
            handles[split].write(json.dumps(example, ensure_ascii=False) + "\n")
            kind = ("teacher" if record.get("teacher") else "answer") if record["cited"] else "refuse"
            counts[f"{split}/{record['source']}/{kind}"] += 1
    finally:
        for handle in handles.values():
            handle.close()

    (args.out / "stats.json").write_text(json.dumps(dict(sorted(counts.items())), indent=2), encoding="utf-8")
    for key, value in sorted(counts.items()):
        print(f"{key:40s} {value}")
    print(f"wrote {sum(counts.values())} examples to {args.out}")


if __name__ == "__main__":
    main()

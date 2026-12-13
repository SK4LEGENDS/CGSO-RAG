"""Round 3: a teacher model writes complete, explained answers for the Reader to learn from.

Builds the same records as `build_sft_data` (same converters and seed, so record ids match),
samples answerable ones per source, and asks an OpenAI-compatible server (llama-server with
Qwen3.5-9B on Kaggle) for an answer from the same passages. Every answer goes through
`sft.check_teacher_answer`; accepted ones are appended to --out as {"id", "source", "passages_key", "target"}.
Rejected answers go to <out>.rejected.jsonl with the reason, so a later filter change can
re-check them without asking the teacher again. The run resumes: ids already in --out are skipped.

Usage (from backend/, next to the training notebook):
    python -m scripts.teacher_answers --squad train-v2.0.json --hotpot hotpot.json --dolly dolly.jsonl \
        --server http://127.0.0.1:8100 --server http://127.0.0.1:8101 --out data/sft/teacher.jsonl
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import sys
import time
from collections import Counter
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.training.reasoning_sets import load_reasoning_sets  # noqa: E402
from cgso_rag.training.sft import (  # noqa: E402
    REASONING_SOURCES,
    check_teacher_answer,
    from_dolly,
    from_hotpotqa,
    from_squad_v2,
    passages_key,
    teacher_messages,
)


def load_records(args: argparse.Namespace) -> dict[str, list[dict]]:
    by_source: dict[str, list[dict]] = {}
    if args.squad:
        data = json.loads(args.squad.read_text(encoding="utf-8"))
        by_source["squad_v2"] = [r for r in from_squad_v2(data, args.seed) if r["cited"]]
    if args.hotpot:
        rows = json.loads(args.hotpot.read_text(encoding="utf-8"))
        by_source["hotpotqa"] = [r for r in from_hotpotqa(rows, args.seed) if r["cited"]]
    if args.dolly:
        rows = [json.loads(line) for line in args.dolly.read_text(encoding="utf-8").splitlines() if line.strip()]
        by_source["dolly"] = [r for r in from_dolly(rows, args.seed) if r["cited"]]
    if args.reasoning:
        # Round 3: sets that need reasoning (see cgso_rag/training/reasoning_sets.py).
        for source, records in load_reasoning_sets(args.reasoning, args.seed).items():
            by_source[source] = [r for r in records if r["cited"]]
    return by_source


async def ask(client: httpx.AsyncClient, server: str, record: dict, temperature: float) -> str:
    body = {
        "messages": teacher_messages(record),
        "temperature": temperature,
        "top_p": 0.9,
        "max_tokens": 400,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    response = await client.post(f"{server}/v1/chat/completions", json=body)
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"] or ""


async def run(args: argparse.Namespace) -> None:
    done = set()
    if args.out.exists():
        done = {json.loads(line)["id"] for line in args.out.read_text(encoding="utf-8").splitlines() if line.strip()}
    rng = random.Random(args.seed)
    todo: list[dict] = []
    for source, records in load_records(args).items():
        rng.shuffle(records)
        want = args.per_source.get(source, args.default_per_source)
        # Ask for more than needed: the filter rejects some answers, and more of the worked-out
        # ones (DROP, BoolQ, MuSiQue, HotpotQA). A source stops being asked once its quota is met.
        factor = args.oversample_reasoning if source in REASONING_SOURCES | {"hotpotqa"} else args.oversample
        todo += [r for r in records[: int(want * factor)] if r["id"] not in done]
    rng.shuffle(todo)
    print(f"{len(done)} already done, {len(todo)} to ask across {len(args.server)} server(s)", flush=True)

    reasons: Counter[str] = Counter()
    accepted: Counter[str] = Counter()
    samples: list[tuple[str, str]] = []
    queue: asyncio.Queue[dict] = asyncio.Queue()
    for record in todo:
        queue.put_nowait(record)
    started = time.perf_counter()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    out = args.out.open("a", encoding="utf-8")
    rejected_out = args.out.with_suffix(".rejected.jsonl").open("a", encoding="utf-8")
    quota = dict(args.per_source)
    have = Counter(json.loads(line)["source"] for line in args.out.read_text(encoding="utf-8").splitlines() if line.strip())

    async def worker(server: str) -> None:
        async with httpx.AsyncClient(timeout=args.timeout) as client:
            while not queue.empty():
                record = queue.get_nowait()
                if have[record["source"]] >= quota.get(record["source"], 0):
                    continue
                try:
                    text = await ask(client, server, record, args.temperature)
                except (httpx.HTTPError, KeyError, ValueError) as error:
                    reasons[f"server error: {type(error).__name__}"] += 1
                    continue
                answer, reason = check_teacher_answer(text, record)
                reasons[reason] += 1
                if answer is None:
                    row = {"id": record["id"], "source": record["source"], "reason": reason, "text": text}
                    rejected_out.write(json.dumps(row, ensure_ascii=False) + "\n")
                    continue
                have[record["source"]] += 1
                accepted[record["source"]] += 1
                row = {"id": record["id"], "source": record["source"], "passages_key": passages_key(record), "target": answer}
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
                out.flush()
                if len(samples) < 12:
                    samples.append((record["question"], answer))
                total = sum(reasons.values())
                if total % 100 == 0:
                    rate = total / (time.perf_counter() - started)
                    print(f"{total} asked · {sum(accepted.values())} kept · {rate:.1f}/s · {dict(have)}", flush=True)

    workers = [worker(server) for server in args.server for _ in range(args.parallel)]
    await asyncio.gather(*workers)
    out.close()
    rejected_out.close()

    print("\nverdicts:", json.dumps(dict(reasons.most_common()), indent=1))
    print("kept this run:", dict(accepted), "· total in file:", dict(have))
    for question, answer in samples:
        print(f"\nQ: {question}\nA: {answer}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--squad", type=Path)
    parser.add_argument("--hotpot", type=Path)
    parser.add_argument("--dolly", type=Path)
    parser.add_argument("--reasoning", type=Path, help="folder from scripts/fetch_reasoning_sets.py")
    parser.add_argument("--server", action="append", required=True, help="OpenAI-compatible base URL; repeat for more")
    parser.add_argument("--parallel", type=int, default=8, help="requests in flight per server")
    parser.add_argument("--squad-n", type=int, default=1400)
    parser.add_argument("--hotpot-n", type=int, default=1100)
    parser.add_argument("--dolly-n", type=int, default=1000)
    parser.add_argument(
        "--reasoning-n", default="drop=900,boolq=600,musique=700,qasper=300,qasper_free=200,glaive_rag=900,neural_rag=600",
        help="answers to keep per reasoning set, as name=count pairs",
    )
    parser.add_argument("--oversample", type=float, default=1.6)
    parser.add_argument("--oversample-reasoning", type=float, default=3.0, help="for DROP, BoolQ, MuSiQue and HotpotQA")
    parser.add_argument("--temperature", type=float, default=0.3)
    parser.add_argument("--timeout", type=float, default=180.0)
    parser.add_argument("--seed", type=int, default=17)
    parser.add_argument("--out", type=Path, default=Path("data/sft/teacher.jsonl"))
    args = parser.parse_args()
    args.per_source = {"squad_v2": args.squad_n, "hotpotqa": args.hotpot_n, "dolly": args.dolly_n}
    for pair in filter(None, args.reasoning_n.split(",")):
        name, count = pair.split("=")
        args.per_source[name.strip()] = int(count)
    args.default_per_source = 0
    asyncio.run(run(args))


if __name__ == "__main__":
    main()

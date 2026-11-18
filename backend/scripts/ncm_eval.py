"""NCM offline arm: XSum summaries from the released NCM checkpoint, scored with ROUGE.

This runs in the separate `.venv-ncm` environment (torch, the vendored NCM code and
rouge_score). It is never imported by the API. Its results are reported on their own
task and never pooled with the RAG QA numbers.

Input: a JSONL file with one {"document": "...", "summary": "..."} per line (the
XSum test split, or any subset of it). The first `--limit` rows are used.

Usage (from backend/):
    .venv-ncm\\Scripts\\python scripts\\ncm_eval.py --data data\\eval\\xsum_test.jsonl --limit 50
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")


def load_rows(path: Path, limit: int) -> list[dict]:
    rows: list[dict] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        rows.append({"document": row["document"], "summary": row["summary"]})
        if len(rows) >= limit:
            break
    if not rows:
        raise SystemExit(f"no rows in {path}")
    return rows


def load_generator(checkpoint_dir: Path, config_path: Path):  # noqa: ANN201
    import torch
    from omegaconf import OmegaConf
    from transformers import AutoTokenizer

    ncm_root = ROOT / "vendor" / "ncm"
    sys.path.insert(0, str(ncm_root))
    from models.next_concept import NextConceptTransformer  # type: ignore
    from tokenization.vqvae_tokenizer import VQVAETokenizer  # type: ignore

    config = OmegaConf.load(config_path)
    config.tokenizer.vqvae.checkpoint_path = str(checkpoint_dir / config.checkpoints.tokenizer)
    tokenizer = VQVAETokenizer.from_config(config.tokenizer)
    tokenizer.vqvae = tokenizer.vqvae.eval()

    generator = NextConceptTransformer(vqvae_local=tokenizer.vqvae, config=config.model)
    state = torch.load(checkpoint_dir / config.checkpoints.generator, map_location="cpu", weights_only=False)
    generator.load_state_dict(state["model"], strict=True)
    generator.eval()

    text_tokenizer = AutoTokenizer.from_pretrained(str(config.tokenizer.pre_tokenizer.model_id))
    return config, tokenizer, generator, text_tokenizer


def summarise(document: str, parts, prefix_len: int) -> str:  # noqa: ANN001
    import torch

    config, tokenizer, generator, text_tokenizer = parts
    ids = text_tokenizer(document)["input_ids"][:prefix_len]
    pad_id = tokenizer.pre_tokenizer.pad_token_id
    ids = (ids + [pad_id] * prefix_len)[:prefix_len]
    prefix = torch.tensor([ids], dtype=torch.long)
    with torch.no_grad():
        codes = generator.generate(
            None,
            prefix,
            temperature=1.0,
            top_k=1,
            top_p=0.0,
            cfg_scale=0.0,
            cfg_null_eos=tokenizer.pre_tokenizer.eos_token_id,
        )
        _, levels = tokenizer.vqvae.vq.idx_to_zhats(codes, return_zlevels=True)
        token_ids = tokenizer.vqvae.decoder(levels[-1]).argmax(-1).tolist()
    special = {tokenizer.pre_tokenizer.eos_token_id, tokenizer.pre_tokenizer.pad_token_id}
    return tokenizer.pre_tokenizer.decode(
        [token for token in token_ids[0] if token not in special], skip_special_tokens=True
    ).strip()


def main() -> None:
    from rouge_score import rouge_scorer

    from cgso_rag.config import load_config

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", required=True, type=Path)
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--out", type=Path, default=ROOT / "data" / "results" / "ncm_xsum.jsonl")
    args = parser.parse_args()

    config = load_config()
    checkpoint_dir = config.resolve(config.ncm.checkpoint_dir)
    config_path = config.resolve(config.ncm.config_path)
    if not (checkpoint_dir / "generator.pt").exists():
        raise SystemExit(f"NCM checkpoint missing in {checkpoint_dir}")

    rows = load_rows(args.data, args.limit)
    parts = load_generator(checkpoint_dir, config_path)
    scorer = rouge_scorer.RougeScorer(["rouge1", "rouge2", "rougeL"], use_stemmer=True)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    totals = {"rouge1": 0.0, "rouge2": 0.0, "rougeL": 0.0}
    started = time.perf_counter()
    with args.out.open("w", encoding="utf-8") as handle:
        for index, row in enumerate(rows, start=1):
            prediction = summarise(row["document"], parts, config.ncm.prefix_len)
            scores = scorer.score(row["summary"], prediction)
            record = {
                "index": index,
                "prediction": prediction,
                "reference": row["summary"],
                **{name: round(scores[name].fmeasure, 4) for name in totals},
            }
            for name in totals:
                totals[name] += scores[name].fmeasure
            handle.write(json.dumps(record) + "\n")
            print(f"[{index}/{len(rows)}] rougeL={record['rougeL']:.3f}")

    n = len(rows)
    print(f"\nNCM XSum ({n} samples, {(time.perf_counter() - started) / n:.2f}s/sample)")
    for name, total in totals.items():
        print(f"  {name:<8} {total / n:.4f}")
    print(f"  written to {args.out}")


if __name__ == "__main__":
    main()

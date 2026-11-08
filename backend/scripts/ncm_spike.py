"""CPU feasibility spike for NCM-XSum.

Loads the released checkpoint on CPU and times one generation. This is a
measurement, not the evaluated arm: it exists to decide whether NCM can run on
this machine at all before wiring `scripts/ncm_eval.py`.

Usage:
    .venv-ncm\\Scripts\\python scripts\\_ncm_spike.py
"""

from __future__ import annotations

import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NCM_ROOT = ROOT / "vendor" / "ncm"
sys.path.insert(0, str(NCM_ROOT))
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import torch  # noqa: E402
from models.next_concept import NextConceptTransformer  # noqa: E402
from omegaconf import OmegaConf  # noqa: E402
from tokenization.vqvae_tokenizer import VQVAETokenizer  # noqa: E402
from transformers import AutoTokenizer  # noqa: E402

CHECKPOINT_DIR = ROOT / "data" / "ncm" / "artifacts" / "xsum"
CONFIG_PATH = NCM_ROOT / "config" / "eval" / "xsum.yaml"

DOCUMENT = (
    "The committee met on Tuesday to review the new transport plan for the region. "
    "Officials said the proposal would cut journey times between the northern towns "
    "and the coast by almost a third, but local campaigners argued the budget did not "
    "cover the promised bus routes. A final vote is expected next month, after a "
    "public consultation that drew more than two thousand responses. The transport "
    "minister said the plan would be funded through a mix of central government grants "
    "and a modest increase in the local levy. Opposition councillors accused the "
    "administration of hiding cost overruns in the second phase of the project, a claim "
    "the finance director rejected as speculative."
)


def main() -> None:
    print(f"torch {torch.__version__} · cuda available: {torch.cuda.is_available()}")
    if not CONFIG_PATH.exists():
        raise SystemExit(f"missing config: {CONFIG_PATH}")
    if not (CHECKPOINT_DIR / "generator.pt").exists():
        raise SystemExit(f"missing checkpoint in {CHECKPOINT_DIR}")

    config = OmegaConf.load(CONFIG_PATH)
    config.tokenizer.vqvae.checkpoint_path = str(CHECKPOINT_DIR / config.checkpoints.tokenizer)

    started = time.perf_counter()
    tokenizer = VQVAETokenizer.from_config(config.tokenizer)
    tokenizer.vqvae = tokenizer.vqvae.eval()
    print(f"tokenizer loaded in {time.perf_counter() - started:.1f}s")

    started = time.perf_counter()
    generator = NextConceptTransformer(vqvae_local=tokenizer.vqvae, config=config.model)
    state = torch.load(
        CHECKPOINT_DIR / config.checkpoints.generator,
        map_location="cpu",
        weights_only=False,
    )
    generator.load_state_dict(state["model"], strict=True)
    generator.eval()
    print(f"generator loaded in {time.perf_counter() - started:.1f}s")

    prefix_len = int(config.model.prefix_len)
    text_tokenizer = AutoTokenizer.from_pretrained(str(config.tokenizer.pre_tokenizer.model_id))
    ids = text_tokenizer(DOCUMENT)["input_ids"][:prefix_len]
    pad_id = tokenizer.pre_tokenizer.pad_token_id
    ids = (ids + [pad_id] * prefix_len)[:prefix_len]
    prefix = torch.tensor([ids], dtype=torch.long)

    print(f"prefix tokens: {len(ids)} · generating…")
    started = time.perf_counter()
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
    elapsed = time.perf_counter() - started
    print(f"generation took {elapsed:.1f}s")

    with torch.no_grad():
        _, levels = tokenizer.vqvae.vq.idx_to_zhats(codes, return_zlevels=True)
        token_ids = tokenizer.vqvae.decoder(levels[-1]).argmax(-1).tolist()

    special = {tokenizer.pre_tokenizer.eos_token_id, tokenizer.pre_tokenizer.pad_token_id}
    text = tokenizer.pre_tokenizer.decode(
        [token for token in token_ids[0] if token not in special],
        skip_special_tokens=True,
    )
    print("\n--- summary ---")
    print(text[:400])

    print("\nRESULT", {"seconds_per_sample": round(elapsed, 2), "prefix_tokens": len(ids)})


if __name__ == "__main__":
    main()

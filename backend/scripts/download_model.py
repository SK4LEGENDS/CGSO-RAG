"""Download the local model weights the pipeline can run on.

    python -m scripts.download_model                 # all three
    python -m scripts.download_model --only mistral
    python -m scripts.download_model --only rsi-jev
    python -m scripts.download_model --only ncm
    python -m scripts.download_model --only docling

Targets (relative to backend/):
    models/mistral   mistralai/Mistral-7B-Instruct-v0.3   (generator, ~14 GB safetensors)
    models/rsi-jev   shgao/rsi-jev-v1.0-qwen3.5-0.8b      (router, text-only, CPU-sized)
    data/ncm/...     hazyresearch/ncm-checkpoints/xsum    (offline NCM arm)
    models/docling   Docling layout (Heron) + TableFormer + RapidOCR PP-OCRv6 medium
                     (document reading and OCR at ingest, ~0.9 GB)

Notes for this machine (CPU only, no CUDA):
* Mistral is loaded in bfloat16 on CPU. 4-bit loading (bitsandbytes) needs CUDA and is
  deliberately not used.
* The Mistral repo ships both sharded safetensors and a duplicate `consolidated.safetensors`;
  only the shards are downloaded.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

TARGETS = {
    "mistral": {
        "repo": "mistralai/Mistral-7B-Instruct-v0.3",
        "local_dir": ROOT / "models" / "mistral",
        "allow": ["*.json", "model-*.safetensors", "tokenizer.model*", "*.txt"],
        "ignore": ["consolidated.safetensors", "original/*"],
    },
    "rsi-jev": {
        "repo": "shgao/rsi-jev-v1.0-qwen3.5-0.8b",
        "local_dir": ROOT / "models" / "rsi-jev",
        "allow": None,
        "ignore": None,
    },
    "ncm": {
        "repo": "hazyresearch/ncm-checkpoints",
        "local_dir": ROOT / "data" / "ncm" / "artifacts",
        "allow": ["xsum/*"],
        "ignore": None,
    },
}


def download_docling() -> Path:
    """Layout, table-structure and OCR weights, in the folder `ingest.models_dir` points at."""
    from docling.utils.model_downloader import download_models

    local_dir = ROOT / "models" / "docling"
    print(f"[docling] layout + TableFormer + RapidOCR -> {local_dir}")
    download_models(
        local_dir,
        with_code_formula=False,
        with_picture_classifier=False,
        rapidocr_model_size="medium",
        progress=True,
    )
    return local_dir


def download(name: str) -> Path:
    from huggingface_hub import snapshot_download

    if name == "docling":
        return download_docling()
    target = TARGETS[name]
    print(f"[{name}] {target['repo']} -> {target['local_dir']}")
    snapshot_download(
        repo_id=target["repo"],
        local_dir=str(target["local_dir"]),
        allow_patterns=target["allow"],
        ignore_patterns=target["ignore"],
    )
    print(f"[{name}] done")
    return target["local_dir"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", choices=sorted([*TARGETS, "docling"]), default=None)
    args = parser.parse_args()

    names = [args.only] if args.only else [*TARGETS, "docling"]
    for name in names:
        try:
            download(name)
        except Exception as error:  # noqa: BLE001 - report and continue with the rest
            print(f"[{name}] FAILED: {type(error).__name__}: {error}", file=sys.stderr)


if __name__ == "__main__":
    main()

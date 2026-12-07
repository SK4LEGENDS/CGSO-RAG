"""Zip what the Kaggle notebook needs into one file to upload as a Kaggle Dataset.

The repo has no git remote, so Kaggle cannot clone it. This bundles the package code,
the data builder, the training script and the own-corpus SFT files, the teacher script and the latest LoRA adapter
(no base weights, no uploads, no secrets).

Usage (from backend/):
    python training/pack_for_kaggle.py            # -> dist/cgso-kaggle.zip
"""

from __future__ import annotations

import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
INCLUDE = [
    "cgso_rag/__init__.py",
    "cgso_rag/core/__init__.py",
    "cgso_rag/core/types.py",
    "cgso_rag/core/generation.py",
    "cgso_rag/core/local_server.py",
    "cgso_rag/training",
    "scripts/__init__.py",
    "scripts/build_sft_data.py",
    "scripts/teacher_answers.py",
    "scripts/fetch_reasoning_sets.py",
    "training/train_reader.py",
    "data/sft",
    # The latest adapter (round 2 now), so the next round continues from it (`--init-adapter`), ~44 MB.
    "models/pluto-v1.0/pluto-v1.0-lora/adapter_model.safetensors",
    "models/pluto-v1.0/pluto-v1.0-lora/adapter_config.json",
]
SKIP_PARTS = {"__pycache__", ".env"}


def main() -> None:
    target = ROOT / "dist" / "cgso-kaggle.zip"
    target.parent.mkdir(exist_ok=True)
    count = 0
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for entry in INCLUDE:
            path = ROOT / entry
            if not path.exists():
                print(f"missing, skipped: {entry}")
                continue
            files = [path] if path.is_file() else sorted(p for p in path.rglob("*") if p.is_file())
            for file in files:
                if SKIP_PARTS & set(file.parts):
                    continue
                archive.write(file, file.relative_to(ROOT).as_posix())
                count += 1
    print(f"wrote {target} ({count} files, {target.stat().st_size / 1e3:.0f} KB)")


if __name__ == "__main__":
    main()

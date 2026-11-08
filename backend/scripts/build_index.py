"""Build the BM25 + dense indexes from the corpus.

Usage:
    python -m scripts.build_index
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.config import load_config  # noqa: E402
from cgso_rag.indexing import build_index  # noqa: E402


def main() -> None:
    config = load_config()
    retriever = build_index(config)
    index_dir = config.resolve(config.retrieval.index_dir)
    print(f"indexed {len(retriever.documents)} documents")
    print(f"embedder  {retriever.embedder.name} (dim={retriever.embedder.dim})")
    print(f"vocabulary {len(retriever.vocabulary)} terms")
    print(f"written to {index_dir}")


if __name__ == "__main__":
    main()

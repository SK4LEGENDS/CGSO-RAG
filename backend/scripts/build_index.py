"""Rebuild the seed corpus in the LanceDB `chunks` table.

Uploaded documents (origin "upload") are left alone; only the seed corpus is replaced.
A `documents` table left over from the earlier layout is dropped.

Usage:
    python -m scripts.build_index
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from cgso_rag.config import load_config  # noqa: E402
from cgso_rag.core.store import Store  # noqa: E402
from cgso_rag.indexing import build_index  # noqa: E402
from cgso_rag.observability import configure_logging  # noqa: E402


def main() -> None:
    config = load_config()
    configure_logging(config.observability, log_file=None, level=os.getenv("CGSO_LOG_LEVEL", "INFO"))
    store = Store(config.storage)
    store.init()
    if "documents" in store.table_names():
        store.db.drop_table("documents")
        print("dropped the legacy `documents` table")

    retriever = build_index(config, store)
    print(f"seed corpus: {len(retriever.documents)} chunks from {len(store.sources())} sources")
    print(f"embedder  {retriever.embedder.name} (dim={retriever.embedder.dim})")
    print(f"vocabulary {len(retriever.vocabulary)} terms")
    print(f"written to {config.resolve(config.storage.lancedb_path)}")


if __name__ == "__main__":
    main()

"""Shared fixtures. Every test gets isolated storage and a freshly built index."""

from __future__ import annotations

from pathlib import Path

import pytest

from cgso_rag.bootstrap import Components, build_components
from cgso_rag.config import AppConfig, load_config

BACKEND_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture()
def config(tmp_path: Path) -> AppConfig:
    config = load_config()
    config.storage.sqlite_path = str(tmp_path / "state.sqlite3")
    config.storage.trace_dir = str(tmp_path / "logs")
    config.retrieval.index_dir = str(tmp_path / "indexes")
    config.retrieval.corpus_path = str(BACKEND_ROOT / "data" / "corpus" / "corpus.jsonl")
    config.router.cache_dir = str(tmp_path / "router_cache")
    return config


@pytest.fixture()
def components(config: AppConfig) -> Components:
    return build_components(config)

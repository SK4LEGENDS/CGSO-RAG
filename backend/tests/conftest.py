"""Shared fixtures. Every test gets isolated storage and a freshly built index."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

# Tests never write to data/logs; set before `cgso_rag.api.app` builds its module-level app.
os.environ["CGSO_LOG_FILE"] = "none"

from cgso_rag.bootstrap import Components, build_components
from cgso_rag.config import AppConfig, load_config

BACKEND_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture()
def config(tmp_path: Path) -> AppConfig:
    config = load_config()
    # Tests must never load the 7B model or the RSI-Jev weights, even when .env selects them.
    config.generation.provider = "mock"
    config.router.provider = "mock"
    config.ncm.live = False  # tests use a fake NCM client, never the real server
    config.budgets.deadline_ms = 15000
    config.storage.lancedb_path = str(tmp_path / "lancedb")
    config.retrieval.corpus_path = str(BACKEND_ROOT / "data" / "corpus" / "corpus.jsonl")
    config.router.cache_dir = str(tmp_path / "router_cache")
    return config


@pytest.fixture()
def components(config: AppConfig) -> Components:
    return build_components(config)

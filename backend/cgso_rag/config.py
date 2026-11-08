"""Configuration loading.

One YAML file is the source of truth; a handful of environment variables override
the parts that differ between a laptop demo and a GPU server.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, model_validator

try:  # optional: keeps keys out of shell history
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover - python-dotenv is in requirements
    load_dotenv = None  # type: ignore[assignment]

BACKEND_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG_PATH = BACKEND_ROOT / "configs" / "default.yaml"

if load_dotenv is not None:
    load_dotenv(BACKEND_ROOT / ".env", override=False)

QueryClass = Literal["simple", "factoid", "multi-hop", "open-ended"]


class Thresholds(BaseModel):
    model_config = ConfigDict(extra="forbid")

    high: float = Field(ge=0.0, le=1.0)
    mid: float = Field(ge=0.0, le=1.0)
    low: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _ordered(self) -> Thresholds:
        if not (self.low < self.mid < self.high):
            raise ValueError("thresholds must satisfy low < mid < high")
        return self


class QccConfig(BaseModel):
    rare_entity_force_retrieval: bool = True
    rare_entity_min_token_length: int = 4


class RetrievalConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    top_k: int = Field(default=5, ge=1, le=50)
    rrf_k: int = 60
    embedding_dim: int = 384
    index_dir: str = "data/indexes"
    corpus_path: str = "data/corpus/corpus.jsonl"


class ConfidenceConfig(BaseModel):
    weights: dict[str, float] = {"ets": 0.40, "scs": 0.35, "rsg": 0.25}
    lazy_ets_threshold: float = 0.86
    lazy_rsg_threshold: float = 0.84
    scs_samples: int = 3
    scs_prior: float = 0.78

    @model_validator(mode="after")
    def _weights(self) -> ConfidenceConfig:
        total = sum(self.weights.values())
        if total <= 0:
            raise ValueError("confidence weights must sum to a positive value")
        self.weights = {name: value / total for name, value in self.weights.items()}
        return self


class BudgetConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    max_retrievals: int = Field(default=3, ge=1, le=10)
    max_regenerations: int = Field(default=2, ge=0, le=5)
    max_llm_calls: int = Field(default=10, ge=1, le=50)
    deadline_ms: int = Field(default=15000, ge=1000, le=120000)


class GenerationConfig(BaseModel):
    provider: Literal["mock", "ollama", "openai"] = "mock"
    model: str = "qwen3:8b"
    temperature: float = 0.0
    max_tokens: int = 400
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_base_url: str = "https://openrouter.ai/api/v1"
    openai_api_key_env: str = "OPENROUTER_API_KEY"


class RouterConfig(BaseModel):
    """RSI-Jev: open-weight typed-decision model that speaks Jev's API."""

    provider: Literal["mock", "http", "inprocess"] = "mock"
    base_url: str = "http://127.0.0.1:8000"
    model: str = "jev-latest"          # alias accepted by `rsi-jev serve`
    checkpoint: str = "v7.0-vl-4b"     # checkpoint for the in-process transport
    effort: str = "auto"
    device: str = "cpu"
    timeout_s: float = 2.0
    health_timeout_s: float = 1.0
    claim_threshold: float = 0.5
    cache_dir: str = "data/router_cache"
    api_key_env: str = "RSIJEV_API_KEY"


class StorageConfig(BaseModel):
    sqlite_path: str = "data/state.sqlite3"
    trace_dir: str = "data/logs"


class ServerConfig(BaseModel):
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]


class AppConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    qcc: QccConfig = QccConfig()
    retrieval: RetrievalConfig = RetrievalConfig()
    thresholds: dict[str, Thresholds] = {
        "simple": Thresholds(high=0.70, mid=0.42, low=0.22),
        "factoid": Thresholds(high=0.80, mid=0.55, low=0.35),
        "multi-hop": Thresholds(high=0.86, mid=0.62, low=0.40),
        "open-ended": Thresholds(high=0.78, mid=0.52, low=0.32),
    }
    confidence: ConfidenceConfig = ConfidenceConfig()
    budgets: BudgetConfig = BudgetConfig()
    generation: GenerationConfig = GenerationConfig()
    router: RouterConfig = RouterConfig()
    storage: StorageConfig = StorageConfig()
    server: ServerConfig = ServerConfig()

    def resolve(self, raw: str) -> Path:
        path = Path(raw)
        return path if path.is_absolute() else (BACKEND_ROOT / path)


def _apply_env(config: AppConfig) -> AppConfig:
    if provider := os.getenv("CGSO_LLM_PROVIDER"):
        config.generation.provider = provider  # type: ignore[assignment]
    if provider := os.getenv("CGSO_ROUTER_PROVIDER"):
        config.router.provider = provider  # type: ignore[assignment]
    if base_url := os.getenv("CGSO_ROUTER_BASE_URL"):
        config.router.base_url = base_url
    if model := os.getenv("CGSO_ROUTER_MODEL"):
        config.router.model = model
    if checkpoint := os.getenv("CGSO_ROUTER_CHECKPOINT"):
        config.router.checkpoint = checkpoint
    if sqlite_path := os.getenv("CGSO_SQLITE_PATH"):
        config.storage.sqlite_path = sqlite_path
    if trace_dir := os.getenv("CGSO_TRACE_DIR"):
        config.storage.trace_dir = trace_dir
    return config


def load_config(path: Path | str | None = None) -> AppConfig:
    config_path = Path(path or os.getenv("CGSO_CONFIG") or DEFAULT_CONFIG_PATH)
    if not config_path.is_absolute():
        config_path = BACKEND_ROOT / config_path
    if not config_path.exists():
        raise FileNotFoundError(f"config not found: {config_path}")

    raw = yaml.safe_load(config_path.read_text(encoding="utf-8")) or {}
    config = AppConfig.model_validate(raw)
    return _apply_env(config)


def get_api_key(env_name: str) -> str | None:
    value = os.getenv(env_name)
    return value.strip() if value else None

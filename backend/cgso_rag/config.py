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
    # Zero-shot Mistral labelling: one short generation per query. Only the Mistral
    # provider implements it; other providers use the rule classifier.
    llm_classifier: bool = False


class RetrievalConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    top_k: int = Field(default=5, ge=1, le=50)
    rrf_k: int = 60
    embedding_dim: int = 384
    corpus_path: str = "data/corpus/corpus.jsonl"
    # Weight of dense vs BM25 in the fused ranking: 0.5 weighs them equally.
    hybrid_alpha: float = Field(default=0.5, ge=0.0, le=1.0)


class SanitizeConfig(BaseModel):
    """Layer 1 sanitizer thresholds (see cgso_rag/ingest/sanitize.py)."""

    tiny_font_pt: float = 6.0
    semantic_min_similarity: float = 0.02  # cosine to the document centroid
    min_outlier_blocks: int = 5  # the outlier check needs at least this many blocks


class IngestConfig(BaseModel):
    """Layer 1 ingest: where uploads go, and how documents are read (cgso_rag/ingest/engine.py)."""

    upload_dir: str = "data/uploads"
    image_dir: str = "data/images"
    max_upload_mb: int = Field(default=50, ge=1, le=500)
    max_pages: int = Field(default=500, ge=1)
    # Docling layout, table-structure and RapidOCR weights (scripts/download_model.py --only docling).
    # When the folder is missing, Docling downloads the weights to its own cache on first use.
    models_dir: str = "models/docling"
    ocr_model_size: Literal["small", "medium"] = "medium"  # medium: ~91% word recall on scans, ~15 s/page
    ocr_lang: list[str] = ["en"]
    # Pages whose OCR text averages below this confidence are reported as low quality.
    ocr_min_confidence: float = Field(default=0.75, ge=0.0, le=1.0)
    pages_per_batch: int = Field(default=4, ge=1)  # pages converted per Docling call (progress granularity)
    # Visibility check (cgso_rag/ingest/visibility.py): render each PDF page with and without its
    # text layer and quarantine words that change no pixels, i.e. text a reader cannot see.
    visibility_check: bool = True
    visibility_dpi: int = Field(default=144, ge=72, le=400)


class ConfidenceConfig(BaseModel):
    weights: dict[str, float] = {"ets": 0.40, "scs": 0.35, "rsg": 0.25}
    # Used when only one draft exists (self-consistency cannot be measured): token confidence,
    # grounding in the passages, and retrieval gap.
    single_draft_weights: dict[str, float] = {"ets": 0.40, "grounding": 0.35, "rsg": 0.25}
    # Below this grounding score, RSI-Jev is asked whether the whole answer is supported.
    grounding_check: float = 0.5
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
    deadline_ms: int = Field(default=15000, ge=1000, le=600000)


class GenerationConfig(BaseModel):
    provider: Literal["mock", "mistral", "local", "llamacpp", "ollama", "openai"] = "mock"
    model: str = "qwen3:8b"
    temperature: float = 0.0
    max_tokens: int = 400
    ollama_base_url: str = "http://127.0.0.1:11434"
    openai_base_url: str = "https://openrouter.ai/api/v1"
    openai_api_key_env: str = "OPENROUTER_API_KEY"
    # Local Mistral-7B (transformers, CPU). Weights are written by scripts/download_model.py.
    mistral_path: str = "models/mistral"
    mistral_dtype: Literal["float32", "bfloat16"] = "bfloat16"
    mistral_sample_temperature: float = 0.7
    local_path: str = "models/qwen2.5-1.5b-instruct"  # provider "local": any local chat model
    # Provider "llamacpp": Pluto V1.0, the project's Reader (GGUF), served by llama-server (training/README.md).
    # With a server path set, the API starts llama-server itself if nothing answers at the URL.
    llamacpp_base_url: str = "http://127.0.0.1:8089"
    llamacpp_model_path: str = "models/pluto-v1.0/pluto-v1.0-Q4_K_M.gguf"
    llamacpp_model_name: str | None = "Pluto V1.0"  # the name shown with answers
    llamacpp_server_path: str | None = None
    llamacpp_gpu_layers: int = 99  # 0 = CPU only
    llamacpp_context: int = 4096
    llamacpp_max_passages: int | None = 3  # what the Reader was trained on
    stream: bool = True  # send draft tokens to the client as they are generated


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
    # Local weights (scripts/download_model.py) for the in-process transport.
    local_path: str = "models/rsi-jev"
    dtype: str = "fp32"  # CPU: fp32; the 0.8B model is small enough for 32 GB RAM


class NCMConfig(BaseModel):
    """NCM (Next-Concept Modeling) summaries: the offline XSum arm, and optionally live.

    With `live` on, overview questions ("what is this document about?") get a fast NCM
    draft that RSI-Jev must verify before it is shown; otherwise the Reader answers. NCM
    runs in its own process and environment (`scripts/ncm_server.py`, `.venv-ncm`), which
    the API starts itself.
    """

    checkpoint_dir: str = "data/ncm/artifacts/xsum"
    config_path: str = "vendor/ncm/config/eval/xsum.yaml"
    prefix_len: int = 512
    live: bool = False
    base_url: str = "http://127.0.0.1:8090"
    python_path: str | None = ".venv-ncm/Scripts/python.exe"  # None: use a server that is already running
    server_script: str = "scripts/ncm_server.py"
    timeout_s: float = 30.0
    min_document_chars: int = 600  # NCM was trained on full news articles; short text gives nothing
    # NCM writes free text, and the 0.8B verifier passes fluent nonsense at the usual 0.5
    # claim threshold, so a summary must clear a higher bar and reuse the passages' words.
    accept_threshold: float = 0.8
    min_grounded_share: float = 0.8


class StorageConfig(BaseModel):
    # One LanceDB database: documents (vectors), requests (traces), feedback, thresholds.
    lancedb_path: str = "data/lancedb"


class ServerConfig(BaseModel):
    cors_origins: list[str] = ["http://localhost:3000", "http://127.0.0.1:3000"]


class ObservabilityConfig(BaseModel):
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_format: Literal["text", "json"] = "text"
    # JSON lines, rotated at 10 MB x 5. None: stdout only.
    log_file: str | None = "data/logs/api.jsonl"
    # False: questions, answers and passages appear in logs only as length + hash.
    log_content: bool = False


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
    ncm: NCMConfig = NCMConfig()
    sanitize: SanitizeConfig = SanitizeConfig()
    ingest: IngestConfig = IngestConfig()
    storage: StorageConfig = StorageConfig()
    server: ServerConfig = ServerConfig()
    observability: ObservabilityConfig = ObservabilityConfig()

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
    if lancedb_path := os.getenv("CGSO_LANCEDB_PATH"):
        config.storage.lancedb_path = lancedb_path
    observability = config.observability
    if level := os.getenv("CGSO_LOG_LEVEL"):
        observability.log_level = level.upper()  # type: ignore[assignment]
    if log_format := os.getenv("CGSO_LOG_FORMAT"):
        observability.log_format = log_format.lower()  # type: ignore[assignment]
    if (log_file := os.getenv("CGSO_LOG_FILE")) is not None:
        observability.log_file = None if log_file.strip().lower() in ("", "none", "off") else log_file
    if (log_content := os.getenv("CGSO_LOG_CONTENT")) is not None:
        observability.log_content = log_content.strip().lower() in ("1", "true", "yes", "on")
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

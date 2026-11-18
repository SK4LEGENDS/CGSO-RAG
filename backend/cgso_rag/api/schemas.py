"""Request and response models. The wire format is camelCase for the React client."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from cgso_rag.core.types import PipelineResult


def to_camel(value: str) -> str:
    head, *tail = value.split("_")
    return head + "".join(word.capitalize() for word in tail)


class ApiModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        serialize_by_alias=True,
    )


class ThresholdOverride(BaseModel):
    high: float = Field(ge=0.0, le=1.0)
    mid: float = Field(ge=0.0, le=1.0)
    low: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _ordered(self) -> ThresholdOverride:
        if not (self.low < self.mid < self.high):
            raise ValueError("thresholds must satisfy low < mid < high")
        return self


class QueryRequest(ApiModel):
    question: str = Field(min_length=2, max_length=2000)
    trace_id: str | None = None
    # Demo-only overrides so the UI sliders affect a real backend run.
    theta_high: float | None = Field(default=None, ge=0.0, le=1.0)
    theta_mid: float | None = Field(default=None, ge=0.0, le=1.0)
    theta_low: float | None = Field(default=None, ge=0.0, le=1.0)
    # Documents the question is scoped to. None or empty means all indexed documents.
    sources: list[str] | None = None

    @model_validator(mode="after")
    def _validate_overrides(self) -> QueryRequest:
        values = (self.theta_high, self.theta_mid, self.theta_low)
        if any(value is not None for value in values) and any(value is None for value in values):
            raise ValueError("provide theta_high, theta_mid and theta_low together")
        if all(value is not None for value in values):
            high, mid, low = values  # type: ignore[misc]
            if not (low < mid < high):
                raise ValueError("thresholds must satisfy theta_low < theta_mid < theta_high")
        return self

    def threshold_override(self) -> ThresholdOverride | None:
        values = (self.theta_high, self.theta_mid, self.theta_low)
        if any(value is None for value in values):
            return None
        return ThresholdOverride(high=self.theta_high, mid=self.theta_mid, low=self.theta_low)  # type: ignore[arg-type]


class SignalsOut(ApiModel):
    ets: float
    scs: float
    rsg: float
    grounding: float = 0.0


class SourceOut(ApiModel):
    id: str
    title: str
    doc: str
    snippet: str
    score: float


class TraceStepOut(ApiModel):
    id: str
    label: str
    detail: str
    at_ms: int


class CostOut(ApiModel):
    retrievals: int
    regenerations: int
    llm_calls: int
    tokens: int
    latency_ms: int


class QueryResponse(ApiModel):
    trace_id: str
    question: str
    answer: str
    action: str
    confidence: float
    signals: SignalsOut
    thresholds: dict[str, float]
    fired_threshold: float
    query_class: str
    query_class_reason: str
    rare_entities: list[str]
    sources: list[SourceOut]
    trace: list[TraceStepOut]
    cost: CostOut
    model: str = "unknown"
    actions: list[str]
    notes: list[str]
    abstained: bool
    used_retrieval: bool
    scs_skipped: bool
    scs_measured: bool = True
    groundedness: str = ""
    truncated: bool = False
    unverified: bool = False
    gate_source: str

    @classmethod
    def from_result(cls, result: PipelineResult) -> QueryResponse:
        return cls.model_validate(result.model_dump())


class FeedbackRequest(ApiModel):
    trace_id: str = Field(min_length=4, max_length=64)
    correct: bool
    source: Literal["user", "verify", "experiment"] = "user"


class ThresholdRow(ApiModel):
    high: float
    mid: float
    low: float


class ThresholdsResponse(ApiModel):
    thresholds: dict[str, ThresholdRow]
    learning_rate: float


class FeedbackResponse(ApiModel):
    accepted: bool
    trace_id: str
    thresholds: dict[str, ThresholdRow]


class HealthResponse(ApiModel):
    status: str
    llm: str
    router: str
    router_model: str
    router_reachable: bool
    router_error: str | None = None
    documents: int  # retrievable chunks (kept for older clients)
    chunks: int
    sources: int
    security_flags: int
    warm_up: str = "idle"  # idle | loading | ready | failed: <reason>
    embedder: str
    vocabulary: int
    thresholds: dict[str, ThresholdRow]
    labelled_requests: dict[str, int]

"""Domain models shared by the pipeline, the API and the experiment scripts."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

QueryClass = Literal["simple", "factoid", "multi-hop", "open-ended"]
Action = Literal["accept", "re-retrieve", "verify", "regenerate"]
Stage = Literal["classify", "retrieve", "draft", "score", "gate", "verify", "regenerate"]


class Document(BaseModel):
    id: str
    title: str
    doc: str
    text: str


class Source(BaseModel):
    id: str
    title: str
    doc: str
    snippet: str
    score: float


class Signals(BaseModel):
    ets: float = Field(ge=0.0, le=1.0)
    scs: float = Field(ge=0.0, le=1.0)
    rsg: float = Field(ge=0.0, le=1.0)


class TraceStep(BaseModel):
    id: str
    label: str
    detail: str
    at_ms: int


class Cost(BaseModel):
    retrievals: int = 0
    regenerations: int = 0
    llm_calls: int = 0
    tokens: int = 0
    latency_ms: int = 0


class Generation(BaseModel):
    """One sampled completion plus the token-level information CCE needs."""

    text: str
    token_logprobs: list[float]
    tokens: int
    variant: int = 0
    entropy_source: Literal["logprobs", "estimated"] = "logprobs"


class ClaimCheck(BaseModel):
    claim: str
    supported: bool
    evidence_id: str | None = None
    score: float = 0.0


class GateProposal(BaseModel):
    action: Action
    source: Literal["model", "rules"]
    probabilities: dict[str, float] = Field(default_factory=dict)
    fired_threshold: float
    reason: str
    fallback: bool = False


class PipelineResult(BaseModel):
    trace_id: str
    question: str
    answer: str
    action: Action
    confidence: float
    signals: Signals
    thresholds: dict[str, float]
    fired_threshold: float
    query_class: QueryClass
    query_class_reason: str
    rare_entities: list[str]
    sources: list[Source]
    trace: list[TraceStep]
    cost: Cost
    model: str = "unknown"
    actions: list[Action] = Field(default_factory=list)
    claims: list[ClaimCheck] = Field(default_factory=list)
    notes: list[str] = Field(default_factory=list)
    abstained: bool = False
    used_retrieval: bool = True
    scs_skipped: bool = False
    gate_source: Literal["model", "rules"] = "rules"

    def summary(self) -> dict[str, object]:
        return {
            "trace_id": self.trace_id,
            "query_class": self.query_class,
            "action": self.action,
            "confidence": self.confidence,
            "cost": self.cost.model_dump(),
            "abstained": self.abstained,
        }

"""The orchestrator: one question, one traced pipeline run.

The loop is deliberately explicit — classify, retrieve, draft, score, decide, act —
because the trace it emits is the same data the paper's figures are built from.
Every iteration is bounded by the request budget (retrievals, regenerations, LLM
calls and a wall-clock deadline).
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from cgso_rag.config import AppConfig, Thresholds
from cgso_rag.core import confidence as cce
from cgso_rag.core import qcc
from cgso_rag.core.gate import decide
from cgso_rag.core.generation import LLM, GenerationRequest
from cgso_rag.core.retrieval import HybridRetriever, RetrievalResult
from cgso_rag.core.rsi_jev import RouterClient
from cgso_rag.core.tso import ThresholdOptimizer
from cgso_rag.core.types import (
    Action,
    ClaimCheck,
    Cost,
    PipelineResult,
    QueryClass,
    Signals,
    Source,
    TraceStep,
)

logger = logging.getLogger(__name__)

EventCallback = Callable[[str, dict[str, Any]], Awaitable[None]]


@dataclass
class Budget:
    max_retrievals: int
    max_regenerations: int
    max_llm_calls: int
    deadline_ms: int

    retrievals: int = 0
    regenerations: int = 0
    llm_calls: int = 0
    tokens: int = 0
    started_at: float = field(default_factory=time.perf_counter)

    def can_retrieve(self) -> bool:
        return self.retrievals < self.max_retrievals

    def can_regenerate(self) -> bool:
        return self.regenerations < self.max_regenerations

    def can_call_llm(self) -> bool:
        return self.llm_calls < self.max_llm_calls

    def expired(self) -> bool:
        return (time.perf_counter() - self.started_at) * 1000 >= self.deadline_ms

    def elapsed_ms(self) -> int:
        return int((time.perf_counter() - self.started_at) * 1000)


def split_claims(answer: str, limit: int = 6) -> list[str]:
    raw = re.split(r"(?<=[.!?])\s+", answer.strip())
    claims = [sentence.strip() for sentence in raw if len(sentence.strip()) >= 15]
    return claims[:limit]


class Pipeline:
    def __init__(
        self,
        *,
        config: AppConfig,
        retriever: HybridRetriever,
        llm: LLM,
        router: RouterClient,
        tso: ThresholdOptimizer,
    ) -> None:
        self.config = config
        self.retriever = retriever
        self.llm = llm
        self.router = router
        self.tso = tso
        self.embedder = retriever.embedder

    async def run(
        self,
        question: str,
        *,
        trace_id: str | None = None,
        on_event: EventCallback | None = None,
        threshold_override: Thresholds | None = None,
        force_retrieval: bool = False,
    ) -> PipelineResult:
        started = time.perf_counter()
        trace_id = trace_id or uuid.uuid4().hex
        budget = Budget(
            max_retrievals=self.config.budgets.max_retrievals,
            max_regenerations=self.config.budgets.max_regenerations,
            max_llm_calls=self.config.budgets.max_llm_calls,
            deadline_ms=self.config.budgets.deadline_ms,
        )

        trace: list[TraceStep] = []
        notes: list[str] = []
        actions: list[Action] = []
        claims: list[ClaimCheck] = []

        def step(step_id: str, label: str, detail: str) -> None:
            trace.append(
                TraceStep(
                    id=step_id,
                    label=label,
                    detail=detail,
                    at_ms=int((time.perf_counter() - started) * 1000),
                )
            )

        async def emit(stage: str, payload: dict[str, Any]) -> None:
            if on_event is None:
                return
            try:
                await on_event(stage, {"trace_id": trace_id, **payload})
            except Exception:  # noqa: BLE001 - a dead consumer must not kill the request
                logger.debug("event handler failed", exc_info=True)

        # ---------------------------------------------------------- 1. classify
        classification = qcc.classify_query(
            question,
            self.retriever.vocabulary,
            force_on_rare_entity=self.config.qcc.rare_entity_force_retrieval,
        )
        query_class: QueryClass = classification.query_class
        thresholds = threshold_override or self.tso.for_class(query_class)
        if threshold_override is not None:
            notes.append("threshold override supplied by the caller (demo mode)")

        step(
            "classify",
            "Query classified",
            f"{query_class} · {classification.reason}"
            + (f" · rare: {', '.join(classification.rare_entities)}" if classification.rare_entities else ""),
        )
        await emit(
            "classify",
            {
                "query_class": query_class,
                "rare_entities": classification.rare_entities,
                "force_retrieval": classification.force_retrieval,
            },
        )

        # ---------------------------------------------------------- 2. first pass
        should_retrieve = force_retrieval or classification.force_retrieval or query_class != "simple"
        retrieval: RetrievalResult | None = None
        search_query = question
        answer = ""
        signals = Signals(ets=0.5, scs=0.5, rsg=0.0)
        confidence_value = 0.0
        proposal = None
        final_action: Action = "accept"
        abstained = False
        used_retrieval = False
        scs_skipped = False
        iteration = 0

        while iteration < 6:
            iteration += 1
            if budget.expired():
                notes.append("deadline reached; returning the best answer so far")
                abstained = True
                break

            # --------------------------------------------------------- retrieve
            if should_retrieve and budget.can_retrieve():
                await emit("retrieve", {"query": search_query, "iteration": iteration})
                retrieval = self.retriever.search(
                    search_query,
                    top_k=self.config.retrieval.top_k + (budget.retrievals * 2),
                    forced=classification.force_retrieval,
                )
                budget.retrievals += 1
                used_retrieval = True
                step(
                    "retrieve",
                    "Passages retrieved",
                    f"{len(retrieval.sources)} passages · BM25 + dense fused with RRF · RSG {retrieval.rsg:.2f}",
                )
                await emit(
                    "retrieve_done",
                    {
                        "sources": [source.model_dump() for source in retrieval.sources],
                        "rsg": retrieval.rsg,
                    },
                )
            elif should_retrieve and not budget.can_retrieve():
                notes.append("retrieval budget exhausted")
                abstained = True

            sources: list[Source] = retrieval.sources if retrieval else []
            dense_scores = retrieval.dense_scores if retrieval else []

            # ------------------------------------------------------------ draft
            if not budget.can_call_llm():
                notes.append("LLM call budget exhausted")
                abstained = True
                break

            await emit("draft", {"iteration": iteration, "passages": len(sources)})
            draft = await self.llm.generate(
                GenerationRequest(
                    question=question,
                    passages=sources,
                    mode="draft",
                    max_tokens=self.config.generation.max_tokens,
                    temperature=self.config.generation.temperature,
                )
            )
            budget.llm_calls += 1
            budget.tokens += draft.tokens
            answer = draft.text
            step(
                "draft",
                "Draft generated",
                f"{draft.tokens} tokens · {len(sources)} passages in context · entropy {draft.entropy_source}",
            )

            # ------------------------------------------------------------ score
            ets_probe = cce.entropy_trend_score(draft.token_logprobs)
            rsg_probe = cce.retrieval_gap_score(dense_scores)
            skip_scs = (
                ets_probe >= self.config.confidence.lazy_ets_threshold
                and rsg_probe >= self.config.confidence.lazy_rsg_threshold
            )

            answers = [draft.text]
            if not skip_scs:
                samples = max(1, self.config.confidence.scs_samples - 1)
                for variant in range(1, samples + 1):
                    if not budget.can_call_llm() or budget.expired():
                        notes.append("self-consistency sampling cut short by the budget")
                        break
                    sample = await self.llm.generate(
                        GenerationRequest(
                            question=question,
                            passages=sources,
                            mode="variant",
                            variant=variant,
                            max_tokens=self.config.generation.max_tokens,
                            temperature=self.config.generation.temperature,
                        )
                    )
                    budget.llm_calls += 1
                    budget.tokens += sample.tokens
                    answers.append(sample.text)

            estimate = cce.estimate(
                logprobs=draft.token_logprobs,
                answers=answers,
                dense_scores=dense_scores,
                embedder=self.embedder,
                weights=self.config.confidence.weights,
                lazy_ets_threshold=self.config.confidence.lazy_ets_threshold,
                lazy_rsg_threshold=self.config.confidence.lazy_rsg_threshold,
                scs_prior=self.config.confidence.scs_prior,
            )
            signals = estimate.signals
            confidence_value = estimate.confidence
            scs_skipped = estimate.scs_skipped
            notes.extend(estimate.notes)

            step(
                "score",
                "Confidence estimated",
                f"ETS {signals.ets:.2f} · SCS {signals.scs:.2f} · RSG {signals.rsg:.2f} → C {confidence_value:.2f}"
                + (" · SCS skipped" if scs_skipped else ""),
            )
            await emit(
                "score",
                {
                    "signals": signals.model_dump(),
                    "confidence": confidence_value,
                    "scs_skipped": scs_skipped,
                },
            )

            # ------------------------------------------------------------- gate
            proposal = await decide(
                question=question,
                confidence=confidence_value,
                thresholds=thresholds,
                query_class=query_class,
                router=self.router,
                extra={
                    "query_class_reason": classification.reason,
                    "retrievals": budget.retrievals,
                    "regenerations": budget.regenerations,
                    "scs_skipped": scs_skipped,
                },
            )
            final_action = proposal.action
            actions.append(proposal.action)
            step(
                "gate",
                "Gate decision",
                f"{proposal.action.upper()} at θ {proposal.fired_threshold:.2f} · {proposal.source}"
                + (" (fallback)" if proposal.fallback else ""),
            )
            await emit(
                "gate",
                {
                    "action": proposal.action,
                    "fired_threshold": proposal.fired_threshold,
                    "probabilities": proposal.probabilities,
                    "source": proposal.source,
                },
            )

            if proposal.action == "accept":
                break

            if proposal.action == "re-retrieve":
                if budget.can_retrieve() and not budget.expired():
                    should_retrieve = True
                    continue
                notes.append("re-retrieval requested but the budget is exhausted")
                abstained = True
                break

            if proposal.action == "verify":
                await emit("verify", {"claims": len(split_claims(answer))})
                claims = []
                for claim in split_claims(answer):
                    check = await self.router.verify_claim(claim, sources)
                    claims.append(check)
                    if not check.supported:
                        notes.append(f"unsupported claim: {claim[:80]}")
                        break

                unsupported = [check for check in claims if not check.supported]
                if unsupported:
                    supported = [check.claim for check in claims if check.supported]
                    repaired = await self.llm.generate(
                        GenerationRequest(
                            question=question,
                            passages=sources,
                            mode="repair",
                            supported_claims=supported,
                            max_tokens=self.config.generation.max_tokens,
                        )
                    )
                    budget.llm_calls += 1
                    budget.tokens += repaired.tokens
                    answer = repaired.text
                    notes.append(f"answer repaired: {len(unsupported)} claim(s) removed or rewritten")
                step(
                    "verify",
                    "Claims verified",
                    f"{len(claims)} claims · {len(unsupported)} unsupported",
                )
                break

            if proposal.action == "regenerate":
                if budget.can_regenerate() and not budget.expired():
                    budget.regenerations += 1
                    await emit("regenerate", {"round": budget.regenerations})
                    rewritten = await self.llm.generate(
                        GenerationRequest(
                            question=question,
                            passages=sources,
                            mode="rewrite",
                            max_tokens=64,
                        )
                    )
                    budget.llm_calls += 1
                    budget.tokens += rewritten.tokens
                    search_query = rewritten.text.strip() or f"{question} detailed evidence"
                    should_retrieve = True
                    step(
                        "regenerate",
                        "Query rewritten",
                        f'round {budget.regenerations}: "{search_query[:90]}"',
                    )
                    continue
                notes.append("regeneration requested but the budget is exhausted")
                abstained = True
                break

        if abstained and not answer:
            answer = "The system could not produce an answer within its cost budget."
            confidence_value = 0.0

        sources_final = retrieval.sources if retrieval else []
        result = PipelineResult(
            trace_id=trace_id,
            question=question,
            answer=answer,
            action=final_action,
            confidence=confidence_value,
            signals=signals,
            thresholds={
                "high": thresholds.high,
                "mid": thresholds.mid,
                "low": thresholds.low,
            },
            fired_threshold=proposal.fired_threshold if proposal else thresholds.low,
            query_class=query_class,
            query_class_reason=classification.reason,
            rare_entities=classification.rare_entities,
            sources=sources_final,
            trace=trace,
            cost=Cost(
                retrievals=budget.retrievals,
                regenerations=budget.regenerations,
                llm_calls=budget.llm_calls,
                tokens=budget.tokens,
                latency_ms=budget.elapsed_ms(),
            ),
            model=getattr(self.llm, "model", self.llm.name),
            actions=actions,
            claims=claims,
            notes=notes,
            abstained=abstained,
            used_retrieval=used_retrieval,
            scs_skipped=scs_skipped,
            gate_source=proposal.source if proposal else "rules",
        )

        await emit("done", {"result": result.model_dump()})
        return result


async def run_with_timeout(pipeline: Pipeline, question: str, **kwargs: Any) -> PipelineResult:
    """Hard stop in case a provider ignores its own timeout."""
    timeout = pipeline.config.budgets.deadline_ms / 1000 + 5
    try:
        return await asyncio.wait_for(pipeline.run(question, **kwargs), timeout=timeout)
    except TimeoutError:
        raise TimeoutError("pipeline exceeded its hard deadline") from None

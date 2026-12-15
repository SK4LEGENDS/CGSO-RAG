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
from cgso_rag.core.generation import LLM, GenerationRequest, is_refusal
from cgso_rag.core.ncm import MODEL_NAME as NCM_MODEL
from cgso_rag.core.ncm import NCMClient, NCMError, summary_problem, wants_summary
from cgso_rag.core.retrieval import HybridRetriever, RetrievalResult
from cgso_rag.core.rsi_jev import RouterClient
from cgso_rag.core.table_check import check_table_claim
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
from cgso_rag.observability import bind as bind_log_context
from cgso_rag.observability import redact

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

    def snapshot(self) -> dict[str, int]:
        return {
            "retrievals": self.retrievals,
            "regenerations": self.regenerations,
            "llm_calls": self.llm_calls,
            "tokens": self.tokens,
            "elapsed_ms": self.elapsed_ms(),
        }


# Trace steps whose detail quotes the question (see `redact`).
_CONTENT_STEPS = {"classify", "regenerate"}


def _log_llm_call(mode: str, tokens: int, started: float) -> None:
    elapsed_ms = (time.perf_counter() - started) * 1000
    logger.debug(
        "LLM %s: %d tokens in %.0f ms", mode, tokens, elapsed_ms,
        extra={"llm_mode": mode, "tokens": tokens, "duration_ms": round(elapsed_ms, 1)},
    )


_BULLET = re.compile(r"^\s*(?:[-*\u2022]|\d+[.)])\s+")
_MARKUP = re.compile(r"[*_`#]+")
_CITATION = re.compile(r"\s*\[\d+\]")
_SENTENCE_END = re.compile(r"(?<=[.!?])\s+")


@dataclass
class AnswerPiece:
    """One sentence of an answer: how it was written, and the claim to check (if any)."""

    line: int
    raw: str
    claim: str | None


def split_answer(answer: str, limit: int = 6) -> list[AnswerPiece]:
    """Split an answer into sentences, keeping the line each one came from.

    A piece is a checkable claim when, with bullets, markdown and [n] markers removed, it is
    a real statement: long enough and not a lead-in ending in a colon. At most `limit`
    claims are checked; the rest of the answer is kept as written.
    """
    pieces: list[AnswerPiece] = []
    checkable = 0
    for line_number, line in enumerate(answer.splitlines()):
        for sentence in _SENTENCE_END.split(line.strip()):
            raw = sentence.strip()
            if not raw:
                continue
            cleaned = _CITATION.sub("", _MARKUP.sub("", _BULLET.sub("", raw))).strip()
            is_claim = len(cleaned) >= 15 and not cleaned.endswith(":") and checkable < limit
            checkable += int(is_claim)
            pieces.append(AnswerPiece(line=line_number, raw=raw, claim=cleaned if is_claim else None))
    return pieces


def split_claims(answer: str, limit: int = 6) -> list[str]:
    return [piece.claim for piece in split_answer(answer, limit) if piece.claim]


BREAK_PARAGRAPH = chr(10) + chr(10)
BREAK_LINE = chr(10)


def join_pieces(pieces: list[AnswerPiece], rejected: set[int]) -> str:
    """Rebuild the answer without the rejected pieces.

    A blank line is kept only where the original had one; a line that was removed closes the
    gap with a single line break, so the list shape survives.
    """
    lines: dict[int, list[str]] = {}
    had_text: set[int] = set()
    for index, piece in enumerate(pieces):
        had_text.add(piece.line)
        if index not in rejected:
            lines.setdefault(piece.line, []).append(piece.raw)
    text = ""
    previous: int | None = None
    for number in sorted(lines):
        if previous is not None:
            gap = range(previous + 1, number)
            text += BREAK_PARAGRAPH if len(gap) > 0 and not any(line in had_text for line in gap) else BREAK_LINE
        text += " ".join(lines[number])
        previous = number
    return text


def trim_to_sentence(text: str) -> str:
    """Cut a length-limited draft back to its last complete sentence when most of it survives."""
    stripped = text.rstrip()
    if stripped.endswith((".", "!", "?")):
        return stripped
    ends = [match.end() for match in re.finditer(r"[.!?](?=\s|$)", stripped)]
    if ends and ends[-1] >= len(stripped) * 0.5:
        return stripped[: ends[-1]]
    return stripped


class Pipeline:
    def __init__(
        self,
        *,
        config: AppConfig,
        retriever: HybridRetriever,
        llm: LLM,
        router: RouterClient,
        tso: ThresholdOptimizer,
        ncm: NCMClient | None = None,
    ) -> None:
        self.config = config
        self.retriever = retriever
        self.llm = llm
        self.router = router
        self.tso = tso
        self.ncm = ncm
        self.embedder = retriever.embedder

    async def _ncm_draft(
        self, sources: list[Source], emit, step, notes: list[str]  # noqa: ANN001
    ) -> tuple[str, ClaimCheck] | None:
        """An NCM summary of the passages, returned only if RSI-Jev finds it supported.

        NCM's XSum checkpoint was trained on BBC news and can invent facts elsewhere, so an
        unverified or unsupported summary is never shown: the caller lets the Reader answer.
        """
        assert self.ncm is not None
        text = "\n".join(source.snippet for source in sources)
        if len(text) < self.config.ncm.min_document_chars:
            step("ncm", "NCM skipped", f"{len(text)} characters is too little text for NCM · Reader answers")
            return None
        await emit("ncm", {"passages": len(sources)})
        try:
            summary = await self.ncm.summarise(text)
        except NCMError as error:
            logger.warning("NCM unavailable, the Reader answers: %s", error)
            notes.append(f"NCM unavailable ({error}); the Reader answers")
            step("ncm", "NCM unavailable", "Reader answers")
            return None
        if not summary.text:
            step("ncm", "NCM summary", f"empty draft in {summary.seconds:.1f} s · Reader answers")
            return None
        problem = summary_problem(summary.text, text, self.config.ncm.min_grounded_share)
        if problem is not None:
            step(
                "ncm",
                "NCM summary",
                f"coarse-to-fine draft in {summary.seconds:.1f} s · rejected: {problem} · Reader writes the summary",
            )
            logger.info("NCM draft rejected: %s", problem, extra={"ncm_seconds": summary.seconds})
            notes.append(f'NCM draft rejected ({problem}): "{summary.text[:160]}"')
            return None
        check = await self.router.verify_claim(summary.text, sources)
        # Stricter than ordinary claims: NCM was trained on news and writes fluent guesses.
        accepted = check.checked and check.score >= self.config.ncm.accept_threshold
        verdict = "supported" if accepted else ("not checked" if not check.checked else "not supported")
        step(
            "ncm",
            "NCM summary",
            f"coarse-to-fine draft in {summary.seconds:.1f} s · RSI-Jev: {verdict} ({check.score:.2f})"
            + ("" if accepted else " · Reader writes the summary"),
        )
        if accepted:
            return summary.text, check
        logger.info("NCM draft rejected by RSI-Jev: %s (%.2f)", verdict, check.score)
        notes.append(f'NCM draft rejected by RSI-Jev ({verdict}, {check.score:.2f}): "{summary.text[:160]}"')
        return None

    async def _check_claims(self, claims: list[str], sources: list[Source]) -> list[ClaimCheck]:
        """Table claims are settled exactly first; the rest go to RSI-Jev.

        RSI-Jev cannot compare numbers, so "South had the highest sales (980)" failed against
        the table it came from. `check_table_claim` decides value and highest/lowest claims
        about labelled table rows and returns None for everything else. The remaining claims
        go to the router in one call when it supports that, else one call each.
        """
        decided = [check_table_claim(claim, sources) for claim in claims]
        pending = [claim for claim, verdict in zip(claims, decided, strict=True) if verdict is None]
        if len(pending) < len(claims):
            logger.info("table check decided %d of %d claims", len(claims) - len(pending), len(claims))
        if not pending:
            checked: list[ClaimCheck] = []
        elif hasattr(self.router, "verify_claims"):
            checked = list(await self.router.verify_claims(pending, sources))  # type: ignore[attr-defined]
        else:
            checked = [await self.router.verify_claim(claim, sources) for claim in pending]
        answers = iter(checked)
        return [verdict if verdict is not None else next(answers) for verdict in decided]

    async def _verified_alternative(
        self,
        question: str,
        draft: str,
        samples: list[str],
        sources: list[Source],
        budget: Budget,
        limit,  # noqa: ANN001
    ) -> tuple[str, list[ClaimCheck], int] | None:
        """The first other answer to the same question that RSI-Jev can confirm.

        Used when no claim of the draft is supported. The candidates are the self-consistency
        samples already written for the confidence score; when SCS was skipped, up to
        `scs_samples - 1` are sampled now within the LLM budget. A candidate is taken only if
        its first claim (the direct answer) is confirmed, and its unsupported claims are
        removed, so the retry never shows text that was not checked against the passages.
        Returns (answer, claims, removed claims) or None.
        """
        seen = {" ".join(draft.split()).lower()}

        async def confirmed(text: str) -> tuple[str, list[ClaimCheck], int] | None:
            key = " ".join(text.split()).lower()
            if not key or key in seen or is_refusal(text):
                return None
            seen.add(key)
            pieces = split_answer(trim_to_sentence(text))
            checkable = [(index, piece) for index, piece in enumerate(pieces) if piece.claim]
            if not checkable:
                return None
            checks = await self._check_claims([piece.claim or "" for _, piece in checkable], sources)
            # The first sentence is the direct answer; a candidate whose answer is not confirmed
            # would be cut down to side remarks ("West had a warehouse closure") that answer nothing.
            if not (checks[0].checked and checks[0].supported):
                return None
            rejected = {
                index
                for (index, _), check in zip(checkable, checks, strict=True)
                if check.checked and not check.supported
            }
            return join_pieces(pieces, rejected), checks, len(rejected)

        for text in samples:
            if budget.expired():
                limit("deadline reached while checking other answers")
                return None
            if (found := await confirmed(text)) is not None:
                return found
        if samples:
            return None

        # SCS was skipped, so no samples exist: draw them now, checking each as it arrives.
        for variant in range(1, max(0, self.config.confidence.scs_samples - 1) + 1):
            if not budget.can_call_llm() or budget.expired():
                limit("retry sampling cut short by the budget")
                return None
            llm_started = time.perf_counter()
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
            _log_llm_call(f"retry variant {variant}", sample.tokens, llm_started)
            if (found := await confirmed(sample.text)) is not None:
                return found
        return None

    async def _draft(self, request: GenerationRequest, emit) -> Any:  # noqa: ANN001
        """One draft. Streams tokens through `emit("token", ...)` when the model supports it."""
        if self.config.generation.stream and hasattr(self.llm, "generate_stream"):
            final = None
            async for item in self.llm.generate_stream(request):  # type: ignore[attr-defined]
                if isinstance(item, str):
                    await emit("token", {"text": item})
                else:
                    final = item
            if final is None:
                raise RuntimeError("the model returned no draft")
            return final
        return await self.llm.generate(request)

    async def run(
        self,
        question: str,
        *,
        trace_id: str | None = None,
        on_event: EventCallback | None = None,
        threshold_override: Thresholds | None = None,
        force_retrieval: bool = False,
        scope: list[str] | None = None,
    ) -> PipelineResult:
        trace_id = trace_id or uuid.uuid4().hex
        # Every log line written during this run carries the trace_id the UI and query_log show.
        with bind_log_context(trace_id=trace_id):
            return await self._run(
                question,
                trace_id=trace_id,
                on_event=on_event,
                threshold_override=threshold_override,
                force_retrieval=force_retrieval,
                scope=scope,
            )

    async def _run(
        self,
        question: str,
        *,
        trace_id: str,
        on_event: EventCallback | None,
        threshold_override: Thresholds | None,
        force_retrieval: bool,
        scope: list[str] | None,
    ) -> PipelineResult:
        started = time.perf_counter()
        logger.debug(
            "query started", extra={"question": redact(question), "scope": len(scope) if scope else 0}
        )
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
            # Rare entities and rewritten queries are words from the question; the rest is numbers.
            logger.debug("%s · %s", label, redact(detail) if step_id in _CONTENT_STEPS else detail)

        def limit(note: str) -> None:
            """A budget or deadline cut the run short: a note for the answer, a warning for the log."""
            notes.append(note)
            logger.warning("%s", note, extra={"cost": budget.snapshot()})

        emit_failed = False

        async def emit(stage: str, payload: dict[str, Any]) -> None:
            nonlocal emit_failed
            if on_event is None:
                return
            try:
                await on_event(stage, {"trace_id": trace_id, **payload})
            except Exception:  # noqa: BLE001 - a dead consumer must not kill the request
                # Once per run: a consumer that failed once usually fails for every token.
                if not emit_failed:
                    emit_failed = True
                    logger.warning("event handler failed at stage %s; the run continues", stage, exc_info=True)

        # ---------------------------------------------------------- 1. classify
        classification = qcc.classify_query(
            question,
            self.retriever.vocabulary,
            force_on_rare_entity=self.config.qcc.rare_entity_force_retrieval,
        )
        # Zero-shot Mistral label when enabled; the rule label stays as the fallback.
        if self.config.qcc.llm_classifier and hasattr(self.llm, "classify"):
            llm_label = await self.llm.classify(question)  # type: ignore[attr-defined]
            if llm_label is not None:
                budget.llm_calls += 1
                classification = qcc.Classification(
                    query_class=llm_label,  # type: ignore[arg-type]
                    reason=f"{llm_label} (Mistral zero-shot; rules said {classification.query_class})",
                    rare_entities=classification.rare_entities,
                    force_retrieval=classification.force_retrieval,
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
        # A chat scoped to documents always reads them: a "simple" question answered from the
        # model's memory ignores the document the user picked.
        should_retrieve = (
            force_retrieval or classification.force_retrieval or query_class != "simple" or bool(scope)
        )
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
        scs_measured = True
        groundedness_text = ""
        truncated = False
        unverified = False
        iteration = 0
        answered_by = getattr(self.llm, "model", self.llm.name)
        summary_request = wants_summary(question)
        if summary_request and self.ncm is not None:
            should_retrieve = True  # an overview needs the document's text
        # "What is this document about?" in a scoped chat reads the document's section openings
        # in order; ranking by similarity to the question would pick arbitrary passages.
        overview = summary_request and bool(scope)

        while iteration < 6:
            iteration += 1
            if budget.expired():
                limit("deadline reached; returning the best answer so far")
                abstained = True
                break

            # --------------------------------------------------------- retrieve
            if should_retrieve and budget.can_retrieve():
                await emit("retrieve", {"query": search_query, "iteration": iteration})
                top_k = self.config.retrieval.top_k + (budget.retrievals * 2)
                if overview:
                    retrieval = self.retriever.overview(scope or [], top_k=top_k)
                    how = "opening of each section, in document order"
                else:
                    retrieval = self.retriever.search(
                        search_query,
                        top_k=top_k,
                        forced=classification.force_retrieval,
                        sources=scope,
                    )
                    how = "BM25 + dense fused with RRF"
                budget.retrievals += 1
                used_retrieval = True
                step(
                    "retrieve",
                    "Passages retrieved",
                    f"{len(retrieval.sources)} passages · {how} · RSG {retrieval.rsg:.2f}",
                )
                await emit(
                    "retrieve_done",
                    {
                        "sources": [source.model_dump() for source in retrieval.sources],
                        "rsg": retrieval.rsg,
                    },
                )
            elif should_retrieve and not budget.can_retrieve():
                limit("retrieval budget exhausted")
                abstained = True

            sources: list[Source] = retrieval.sources if retrieval else []
            dense_scores = retrieval.dense_scores if retrieval else []

            # ------------------------------------------------------------- NCM
            # Overview questions get a fast coarse-to-fine NCM summary first. It is shown
            # only if RSI-Jev verifies it against the passages; otherwise the Reader answers.
            if iteration == 1 and summary_request and self.ncm is not None and sources:
                verified = await self._ncm_draft(sources, emit, step, notes)
                if verified is not None:
                    answer, check = verified
                    answered_by = NCM_MODEL
                    final_action = "accept"
                    actions.append("accept")
                    confidence_value = round(check.score, 4)
                    signals = Signals(
                        ets=0.5,
                        scs=0.5,
                        rsg=round(retrieval.rsg, 4) if retrieval else 0.0,
                        grounding=round(check.score, 4),
                    )
                    scs_skipped, scs_measured = True, False
                    groundedness_text = cce.groundedness_label(signals.grounding)
                    claims = [check]
                    step("gate", "Gate decision", f"ACCEPT · NCM summary verified by RSI-Jev ({check.score:.2f})")
                    await emit("gate", {"action": "accept", "source": "ncm-verified"})
                    break

            # ------------------------------------------------------------ draft
            if not budget.can_call_llm():
                limit("LLM call budget exhausted")
                abstained = True
                break

            await emit("draft", {"iteration": iteration, "passages": len(sources)})
            llm_started = time.perf_counter()
            draft = await self._draft(
                GenerationRequest(
                    question=question,
                    passages=sources,
                    mode="draft",
                    max_tokens=self.config.generation.max_tokens,
                    temperature=self.config.generation.temperature,
                ),
                emit,
            )
            budget.llm_calls += 1
            budget.tokens += draft.tokens
            _log_llm_call("draft", draft.tokens, llm_started)
            answer = draft.text
            truncated = draft.tokens >= self.config.generation.max_tokens
            if truncated:
                answer = trim_to_sentence(answer)
            in_context = min(len(sources), getattr(self.llm, "max_passages", None) or len(sources))
            step(
                "draft",
                "Draft generated",
                f"{draft.tokens} tokens · {in_context} passages in context · entropy {draft.entropy_source}",
            )

            # The Reader declined: no passage holds the answer. There is no claim to sample,
            # ground, gate or verify, so the refusal is returned as an abstention.
            if is_refusal(answer):
                abstained = True
                final_action = "accept"
                confidence_value = 0.0
                signals = Signals(
                    ets=round(cce.token_confidence(draft.token_logprobs), 4),
                    scs=0.5,  # not measured
                    rsg=round(cce.retrieval_gap_score(dense_scores), 4),
                )
                scs_skipped, scs_measured = True, False
                notes.append("the Reader found no answer in the passages; confidence scoring and verification skipped")
                step("gate", "Reader abstained", "no passage contains the answer · gate and verification skipped")
                break

            # ------------------------------------------------------------ score
            ets_probe = cce.token_confidence(draft.token_logprobs)
            rsg_probe = cce.retrieval_gap_score(dense_scores)
            skip_scs = (
                ets_probe >= self.config.confidence.lazy_ets_threshold
                and rsg_probe >= self.config.confidence.lazy_rsg_threshold
            )

            answers = [draft.text]
            if not skip_scs:
                # scs_samples counts the draft; 1 means no extra samples (fast profile).
                samples = max(0, self.config.confidence.scs_samples - 1)
                for variant in range(1, samples + 1):
                    if not budget.can_call_llm() or budget.expired():
                        limit("self-consistency sampling cut short by the budget")
                        break
                    llm_started = time.perf_counter()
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
                    _log_llm_call(f"variant {variant}", sample.tokens, llm_started)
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
                answer=answer,
                passages=[source.snippet for source in sources],
                single_draft_weights=self.config.confidence.single_draft_weights,
            )
            signals = estimate.signals
            confidence_value = estimate.confidence
            scs_skipped = estimate.scs_skipped
            scs_measured = estimate.scs_measured

            # Weak grounding: ask RSI-Jev whether the whole answer is supported by the passages.
            # A supported answer raises the grounding score; a refusal leaves it as measured.
            if signals.grounding < self.config.confidence.grounding_check and sources:
                check = await self.router.verify_claim(" ".join(answer.split())[:600], sources)
                if check.checked:
                    verdict = "supported" if check.supported else "not supported"
                    notes.append(
                        f"grounding {signals.grounding:.2f} is low; RSI-Jev finds the answer {verdict} "
                        f"(score {check.score:.2f})"
                    )
                    if check.supported:
                        signals = signals.model_copy(
                            update={"grounding": round(max(signals.grounding, check.score), 4)}
                        )
                        if not scs_measured:
                            confidence_value = cce.single_draft_confidence(
                                signals, self.config.confidence.single_draft_weights
                            )
            groundedness_text = cce.groundedness_label(signals.grounding)
            notes.extend(estimate.notes)

            step(
                "score",
                "Confidence estimated",
                (
                    f"TC {signals.ets:.2f} · SCS {signals.scs:.2f} · RSG {signals.rsg:.2f} → C {confidence_value:.2f}"
                    if scs_measured
                    else f"TC {signals.ets:.2f} · GRD {signals.grounding:.2f} · RSG {signals.rsg:.2f} → C {confidence_value:.2f}"
                )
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
                limit("re-retrieval requested but the budget is exhausted")
                abstained = True
                break

            if proposal.action == "verify":
                pieces = split_answer(answer)
                checkable = [(index, piece) for index, piece in enumerate(pieces) if piece.claim]
                await emit("verify", {"claims": len(checkable)})
                claims = await self._check_claims([piece.claim or "" for _, piece in checkable], sources)
                logger.info(
                    "verify: %d claims, support scores %s",
                    len(claims),
                    [round(check.score, 2) for check in claims],
                )

                rejected = {
                    index
                    for (index, _), check in zip(checkable, claims, strict=True)
                    if check.checked and not check.supported
                }
                unknown = [check for check in claims if not check.checked]
                for check in claims:
                    if check.checked and not check.supported:
                        notes.append(f"unsupported claim: {check.claim[:80]}")
                if unknown:
                    notes.append(f"{len(unknown)} claim(s) could not be checked; kept as written")

                # The first sentence is the direct answer. If it is rejected, removing it would
                # leave side remarks that no longer answer the question, so that case is treated
                # like "nothing confirmed".
                lead_rejected = bool(checkable) and checkable[0][0] in rejected
                if rejected and not lead_rejected and len(rejected) < len(checkable):
                    # Remove what the sources do not support; never write new text in its place.
                    answer = join_pieces(pieces, rejected)
                    notes.append(f"answer repaired: {len(rejected)} unsupported claim(s) removed")
                elif rejected:
                    # The answer itself was not confirmed. A rewrite from zero supported claims can
                    # only invent text, so instead try the other answers Pluto wrote for the same
                    # question and take the first one whose answer RSI-Jev confirms. If none is
                    # confirmed, the draft stays and is marked unverified.
                    alternative = await self._verified_alternative(
                        question, answer, answers[1:], sources, budget, limit
                    )
                    if alternative is not None:
                        answer, claims, removed = alternative
                        notes.append(
                            "the first draft's answer could not be confirmed; another answer that RSI-Jev "
                            "confirms is shown instead"
                            + (f" ({removed} unsupported claim(s) removed)" if removed else "")
                        )
                        step(
                            "verify",
                            "Claims verified",
                            f"{len(checkable)} claims · {len(rejected)} unsupported · first draft replaced",
                        )
                        step(
                            "retry",
                            "Other answer verified",
                            f"{len(claims)} claims · {removed} unsupported · shown instead of the first draft",
                        )
                        break
                    unverified = True
                    notes.append("the answer could not be confirmed against the sources; the draft is shown unverified")
                step(
                    "verify",
                    "Claims verified",
                    f"{len(claims)} claims · {len(rejected)} unsupported"
                    + (f" · {len(unknown)} unchecked" if unknown else ""),
                )
                break

            if proposal.action == "regenerate":
                if budget.can_regenerate() and not budget.expired():
                    budget.regenerations += 1
                    await emit("regenerate", {"round": budget.regenerations})
                    llm_started = time.perf_counter()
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
                    _log_llm_call("rewrite", rewritten.tokens, llm_started)
                    search_query = rewritten.text.strip() or f"{question} detailed evidence"
                    should_retrieve = True
                    step(
                        "regenerate",
                        "Query rewritten",
                        f'round {budget.regenerations}: "{search_query[:90]}"',
                    )
                    continue
                limit("regeneration requested but the budget is exhausted")
                abstained = True
                break

        if abstained and not answer:
            answer = "The system could not produce an answer within its cost budget."
            confidence_value = 0.0

        if truncated:
            notes.append("the answer reached the length limit and was trimmed to a full sentence")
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
            model=answered_by,
            actions=actions,
            claims=claims,
            notes=notes,
            abstained=abstained,
            used_retrieval=used_retrieval,
            scs_skipped=scs_skipped,
            scs_measured=scs_measured,
            groundedness=groundedness_text,
            truncated=truncated,
            unverified=unverified,
            gate_source=proposal.source if proposal else "rules",
        )

        logger.info(
            "query done: %s · %s · C %.2f · %d ms · %d LLM calls",
            final_action.upper() + (" (abstained)" if abstained else ""),
            query_class,
            confidence_value,
            result.cost.latency_ms,
            budget.llm_calls,
            extra={
                "question": redact(question),
                "query_class": query_class,
                "action": final_action,
                "confidence": confidence_value,
                "abstained": abstained,
                "truncated": truncated,
                "unverified": unverified,
                "model": answered_by,
                "gate_source": result.gate_source,
                "sources": len(sources_final),
                "scope": len(scope) if scope else 0,
                "cost": result.cost.model_dump(),
            },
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

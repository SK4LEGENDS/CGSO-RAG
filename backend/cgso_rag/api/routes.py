"""HTTP routes. Everything here is thin: validation, delegation, persistence."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, Query, Request, UploadFile
from sse_starlette.sse import EventSourceResponse

from cgso_rag.api.schemas import (
    FeedbackRequest,
    FeedbackResponse,
    HealthResponse,
    QueryRequest,
    QueryResponse,
    ThresholdRow,
    ThresholdsResponse,
)
from cgso_rag.config import Thresholds
from cgso_rag.core.pipeline import run_with_timeout
from cgso_rag.core.types import PipelineResult
from cgso_rag.indexing import retriever_from_table
from cgso_rag.ingest.parsers import UnsupportedFile
from cgso_rag.ingest.pipeline import ingest_bytes

logger = logging.getLogger(__name__)
router = APIRouter()


def _threshold_rows(optimizer) -> dict[str, ThresholdRow]:  # noqa: ANN001
    return {
        name: ThresholdRow(high=value.high, mid=value.mid, low=value.low)
        for name, value in optimizer.thresholds.items()
    }


async def _execute(app, payload: QueryRequest, on_event=None) -> PipelineResult:  # noqa: ANN001
    override = payload.threshold_override()
    result = await run_with_timeout(
        app.state.pipeline,
        payload.question,
        trace_id=payload.trace_id,
        threshold_override=Thresholds(high=override.high, mid=override.mid, low=override.low)
        if override
        else None,
        on_event=on_event,
        scope=payload.sources or None,
    )
    app.state.store.record_request(result)

    # Weak automatic label: verification is itself evidence about correctness.
    if result.action == "verify" and result.claims:
        all_supported = all(claim.supported for claim in result.claims)
        app.state.store.record_feedback(result.trace_id, all_supported, source="verify")
        app.state.tso.update(
            result.query_class,
            result.confidence,
            all_supported,
            weight=0.5,
        )

    return result


@router.post("/query", response_model=QueryResponse)
async def query(payload: QueryRequest, request: Request) -> QueryResponse:
    result = await _execute(request.app, payload)
    return QueryResponse.from_result(result)


@router.get("/query/stream")
async def query_stream(
    request: Request,
    question: str = Query(min_length=2, max_length=2000),
    theta_high: float | None = Query(default=None, ge=0.0, le=1.0),
    theta_mid: float | None = Query(default=None, ge=0.0, le=1.0),
    theta_low: float | None = Query(default=None, ge=0.0, le=1.0),
    sources: list[str] = Query(default=[]),
) -> EventSourceResponse:
    payload = QueryRequest(
        question=question,
        theta_high=theta_high,
        theta_mid=theta_mid,
        theta_low=theta_low,
        sources=sources or None,
    )
    app = request.app
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()

    async def on_event(stage: str, data: dict[str, Any]) -> None:
        await queue.put({"event": "stage", "payload": {"stage": stage, **data}})

    async def run() -> None:
        try:
            result = await _execute(app, payload, on_event=on_event)
            await queue.put(
                {
                    "event": "result",
                    "payload": QueryResponse.from_result(result).model_dump(by_alias=True),
                }
            )
        except Exception as error:  # noqa: BLE001 - surfaced to the client as an SSE error
            logger.exception("streaming query failed")
            await queue.put({"event": "error", "payload": {"message": str(error)}})
        finally:
            await queue.put({"event": "end", "payload": {}})

    task = asyncio.create_task(run())

    async def generator():
        try:
            while True:
                item = await queue.get()
                if item["event"] == "end":
                    break
                yield {"event": item["event"], "data": json.dumps(item["payload"])}
                if await request.is_disconnected():
                    break
        finally:
            task.cancel()

    return EventSourceResponse(generator())


@router.post("/feedback", response_model=FeedbackResponse)
async def feedback(
    payload: FeedbackRequest,
    request: Request,
    background: BackgroundTasks,
) -> FeedbackResponse:
    app = request.app
    row = app.state.store.get_request(payload.trace_id)
    if row is None:
        raise HTTPException(status_code=404, detail="unknown trace_id")

    def apply() -> None:
        app.state.tso.record_outcome(payload.trace_id, payload.correct, source=payload.source)

    background.add_task(apply)

    return FeedbackResponse(
        accepted=True,
        trace_id=payload.trace_id,
        thresholds=_threshold_rows(app.state.tso),
    )


@router.get("/thresholds", response_model=ThresholdsResponse)
async def thresholds(request: Request) -> ThresholdsResponse:
    optimizer = request.app.state.tso
    return ThresholdsResponse(
        thresholds=_threshold_rows(optimizer),
        learning_rate=optimizer.learning_rate,
    )


@router.get("/health", response_model=HealthResponse)
async def health(request: Request) -> HealthResponse:
    app = request.app
    router_reachable = await app.state.router.health()
    router_config = app.state.config.router
    return HealthResponse(
        status="ok",
        llm=app.state.llm.name,
        router=app.state.router.name,
        router_model=router_config.model,
        router_reachable=router_reachable,
        router_error=getattr(app.state.router, "last_error", None),
        documents=len(app.state.retriever.documents),
        chunks=app.state.store.chunk_count(),
        sources=len(app.state.store.sources()),
        security_flags=len(app.state.store.security_entries(1000)),
        warm_up=getattr(app.state, "warm_status", "idle"),
        embedder=app.state.retriever.embedder.name,
        vocabulary=len(app.state.retriever.vocabulary),
        thresholds=_threshold_rows(app.state.tso),
        labelled_requests=app.state.store.label_stats(),
    )


def refresh_retriever(app) -> None:  # noqa: ANN001
    """Rebuild the in-memory BM25 side from the chunks table and swap it into the pipeline."""
    components = app.state
    retriever = retriever_from_table(components.store, components.embedder, components.config)
    components.retriever = retriever
    pipeline = components.pipeline
    pipeline.retriever = retriever
    pipeline.embedder = retriever.embedder


@router.post("/ingest")
async def ingest(request: Request, file: UploadFile = File(...)) -> dict:
    """Layer 1: parse, sanitize, chunk and index one document."""
    app = request.app
    config = app.state.config
    name = Path(file.filename or "upload").name
    data = await file.read(config.ingest.max_upload_mb * 1024 * 1024 + 1)
    if len(data) > config.ingest.max_upload_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"file is larger than {config.ingest.max_upload_mb} MB")
    if not data:
        raise HTTPException(status_code=400, detail="file is empty")

    try:
        report = await asyncio.to_thread(
            ingest_bytes,
            name,
            data,
            store=app.state.store,
            embedder=app.state.embedder,
            config=config,
            origin="upload",
        )
    except UnsupportedFile as error:
        raise HTTPException(status_code=415, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    upload_dir = config.resolve(config.ingest.upload_dir)
    upload_dir.mkdir(parents=True, exist_ok=True)
    (upload_dir / name).write_bytes(data)

    await asyncio.to_thread(refresh_retriever, app)
    return report.as_dict()


@router.get("/sources")
async def sources(request: Request) -> dict:
    return {"sources": request.app.state.store.sources()}


@router.delete("/sources/{source}")
async def delete_source(source: str, request: Request) -> dict:
    """Remove an uploaded document from the library (the seed corpus cannot be removed here)."""
    app = request.app
    removed = app.state.store.delete_source("upload", Path(source).name)
    if removed == 0:
        raise HTTPException(status_code=404, detail="no uploaded document with that name")
    await asyncio.to_thread(refresh_retriever, app)
    return {"source": source, "removedChunks": removed}


@router.get("/security/log")
async def security_log(request: Request, limit: int = Query(default=200, ge=1, le=1000)) -> dict:
    entries = request.app.state.store.security_entries(limit)
    return {
        "entries": [
            {
                "logId": entry["log_id"],
                "document": entry["document"],
                "flagType": entry["flag_type"],
                "flaggedText": entry["flagged_text"],
                "actionTaken": entry["action_taken"],
                "timestamp": entry["timestamp"],
            }
            for entry in entries
        ]
    }

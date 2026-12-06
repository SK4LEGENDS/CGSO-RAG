"""FastAPI application factory.

The app is a thin shell: it loads components once in the lifespan, then delegates
every request to the pipeline package.
"""

from __future__ import annotations

import logging
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from cgso_rag.api.routes import router
from cgso_rag.bootstrap import build_components
from cgso_rag.config import AppConfig, load_config
from cgso_rag.ingest.jobs import IngestJobs
from cgso_rag.observability import configure_logging
from cgso_rag.observability.middleware import (
    REQUEST_ID_HEADER,
    TRACE_ID_HEADER,
    RequestContextMiddleware,
)

logger = logging.getLogger(__name__)


def _warm_up(app: FastAPI) -> None:
    """Load local models in the background so the first query is not the one that waits."""
    try:
        for component in (app.state.llm, app.state.router):
            if hasattr(component, "warm_up"):
                component.warm_up()
        app.state.warm_status = "ready"
        logger.info("models loaded")
    except Exception as error:  # noqa: BLE001 - reported in /health, the API keeps serving
        app.state.warm_status = f"failed: {error}"
        logger.exception("model warm-up failed")
        return
    ncm = getattr(app.state, "ncm", None)
    if ncm is None:
        return
    try:
        # NCM is optional: if its server cannot start, overview questions go to the Reader.
        ncm.warm_up()
        logger.info("NCM summary server ready")
    except Exception:  # noqa: BLE001
        logger.exception("NCM unavailable; overview questions will use the Reader")


def create_app(config: AppConfig | None = None) -> FastAPI:
    resolved = config or load_config()
    # Before anything logs: the lifespan, uvicorn's startup lines and import-time warnings.
    configure_logging(resolved.observability)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        components = build_components(resolved)

        app.state.config = components.config
        app.state.retriever = components.retriever
        app.state.store = components.store
        app.state.tso = components.tso
        app.state.llm = components.llm
        app.state.router = components.router
        app.state.pipeline = components.pipeline
        app.state.ncm = components.ncm
        app.state.embedder = components.retriever.embedder
        app.state.ingest_jobs = IngestJobs()
        app.state.warm_status = "idle"
        if hasattr(components.llm, "warm_up") or hasattr(components.router, "warm_up") or components.ncm:
            app.state.warm_status = "loading"
            threading.Thread(target=_warm_up, args=(app,), daemon=True).start()

        logger.info(
            "ready — %d documents, embedder=%s, llm=%s, router=%s",
            len(components.retriever.documents),
            components.retriever.embedder.name,
            components.llm.name,
            components.router.name,
        )
        yield
        app.state.ingest_jobs.shutdown()

    app = FastAPI(
        title="CGSO-RAG API",
        version="2.0.0",
        description=(
            "Confidence-gated retrieval-augmented generation. The pipeline scores its own "
            "answer, routes it through a decision gate, and records the trace."
        ),
        lifespan=lifespan,
    )

    # Added first so it sits inside CORS: its JSON 500s still get CORS headers.
    app.add_middleware(RequestContextMiddleware)
    # Our access line replaces uvicorn's (it has the route template, duration and request ID).
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved.server.cors_origins,
        expose_headers=[REQUEST_ID_HEADER, TRACE_ID_HEADER],
        # Local web apps on any port (3000 for `start.bat`, others for previews and builds).
        allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router)

    @app.get("/", include_in_schema=False)
    async def index() -> dict:
        return {
            "name": "cgso-rag",
            "version": "2.0.0",
            "docs": "/docs",
            "endpoints": [
                "/ingest",
                "/ingest/jobs",
                "/sources",
                "/query",
                "/query/stream",
                "/feedback",
                "/thresholds",
                "/security/log",
                "/health",
            ],
        }

    return app


app = create_app()

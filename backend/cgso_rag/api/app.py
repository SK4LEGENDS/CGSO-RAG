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

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)-7s %(name)s — %(message)s",
        )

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

    app = FastAPI(
        title="CGSO-RAG API",
        version="2.0.0",
        description=(
            "Confidence-gated retrieval-augmented generation. The pipeline scores its own "
            "answer, routes it through a decision gate, and records the trace."
        ),
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved.server.cors_origins,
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

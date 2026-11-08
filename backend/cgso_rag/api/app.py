"""FastAPI application factory.

The app is a thin shell: it loads components once in the lifespan, then delegates
every request to the pipeline package.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from cgso_rag.api.routes import router
from cgso_rag.bootstrap import build_components
from cgso_rag.config import AppConfig, load_config

logger = logging.getLogger(__name__)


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
            "endpoints": ["/query", "/query/stream", "/feedback", "/thresholds", "/health"],
        }

    return app


app = create_app()

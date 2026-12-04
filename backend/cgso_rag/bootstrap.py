"""One place that assembles the pipeline, shared by the API and every script."""

from __future__ import annotations

from dataclasses import dataclass

from cgso_rag.config import AppConfig
from cgso_rag.core.generation import LLM, build_llm
from cgso_rag.core.ncm import NCMClient, build_ncm
from cgso_rag.core.pipeline import Pipeline
from cgso_rag.core.retrieval import HybridRetriever
from cgso_rag.core.rsi_jev import RouterClient, build_router
from cgso_rag.core.store import Store
from cgso_rag.core.tso import ThresholdOptimizer
from cgso_rag.indexing import load_or_build_index


@dataclass
class Components:
    config: AppConfig
    retriever: HybridRetriever
    store: Store
    tso: ThresholdOptimizer
    llm: LLM
    router: RouterClient
    pipeline: Pipeline
    ncm: NCMClient | None = None


def build_components(config: AppConfig) -> Components:
    store = Store(config.storage)
    store.init()
    retriever = load_or_build_index(config, store)
    tso = ThresholdOptimizer(store, config.thresholds)
    llm = build_llm(config.generation)
    router = build_router(config.router)
    ncm = build_ncm(config.ncm, config.resolve)
    pipeline = Pipeline(config=config, retriever=retriever, llm=llm, router=router, tso=tso, ncm=ncm)
    return Components(
        config=config,
        retriever=retriever,
        store=store,
        tso=tso,
        llm=llm,
        router=router,
        pipeline=pipeline,
        ncm=ncm,
    )

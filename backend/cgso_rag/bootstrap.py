"""One place that assembles the pipeline, shared by the API and every script."""

from __future__ import annotations

from dataclasses import dataclass

from cgso_rag.config import AppConfig
from cgso_rag.core.generation import LLM, build_llm
from cgso_rag.core.jev import JevClient, build_jev
from cgso_rag.core.pipeline import Pipeline
from cgso_rag.core.retrieval import HybridRetriever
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
    jev: JevClient
    pipeline: Pipeline


def build_components(config: AppConfig) -> Components:
    retriever = load_or_build_index(config)
    store = Store(config.storage)
    store.init()
    tso = ThresholdOptimizer(store, config.thresholds)
    llm = build_llm(config.generation)
    jev = build_jev(config.jev)
    pipeline = Pipeline(config=config, retriever=retriever, llm=llm, jev=jev, tso=tso)
    return Components(
        config=config,
        retriever=retriever,
        store=store,
        tso=tso,
        llm=llm,
        jev=jev,
        pipeline=pipeline,
    )

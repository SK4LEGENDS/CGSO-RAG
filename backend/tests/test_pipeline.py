import pytest

VALID_ACTIONS = {"accept", "re-retrieve", "verify", "regenerate"}


async def test_pipeline_returns_a_traced_answer(components) -> None:
    result = await components.pipeline.run("What is the composite confidence estimator?")

    assert result.answer.strip()
    assert result.action in VALID_ACTIONS
    assert 0.0 <= result.confidence <= 1.0
    assert result.sources, "a factoid question should retrieve sources"

    step_ids = [step.id for step in result.trace]
    assert {"classify", "retrieve", "draft", "score", "gate"} <= set(step_ids)
    assert result.cost.llm_calls >= 1
    assert result.cost.latency_ms >= 0


async def test_signals_are_populated(components) -> None:
    result = await components.pipeline.run("How does the decision gate choose an action?")
    assert 0.0 <= result.signals.ets <= 1.0
    assert 0.0 <= result.signals.scs <= 1.0
    assert 0.0 <= result.signals.rsg <= 1.0
    if result.scs_measured:
        expected = 0.4 * result.signals.ets + 0.35 * result.signals.scs + 0.25 * result.signals.rsg
    else:
        # A single draft: C uses token confidence, grounding and RSG (weights sum to 1).
        expected = 0.4 * result.signals.ets + 0.35 * result.signals.grounding + 0.25 * result.signals.rsg
    assert result.confidence == pytest.approx(expected, abs=1e-3)


async def test_simple_arithmetic_can_skip_retrieval(components) -> None:
    result = await components.pipeline.run("2 + 2")
    # It may decide to retrieve after a low score, but the classifier must call it simple.
    assert result.query_class == "simple"


async def test_retrieval_budget_is_enforced(components) -> None:
    components.config.budgets.max_retrievals = 1
    components.config.budgets.max_regenerations = 0
    result = await components.pipeline.run(
        "Compare BM25 and dense retrieval, explain the fusion step, and discuss the confidence implications"
    )
    assert result.cost.retrievals <= 1
    assert result.cost.regenerations <= 0


async def test_llm_budget_is_enforced(components) -> None:
    components.config.budgets.max_llm_calls = 1
    result = await components.pipeline.run("What is the retrieval similarity gap?")
    assert result.cost.llm_calls <= 1


async def test_threshold_override_reaches_the_gate(components) -> None:
    from cgso_rag.config import Thresholds

    result = await components.pipeline.run(
        "What is the composite confidence estimator?",
        threshold_override=Thresholds(high=0.02, mid=0.01, low=0.005),
    )
    assert result.thresholds["high"] == pytest.approx(0.02)
    # Every action is now permitted; the gate must accept one of them and record
    # the high band as the fired threshold.
    assert result.action in VALID_ACTIONS
    assert result.fired_threshold == pytest.approx(0.02)


async def test_events_are_emitted_in_order(components) -> None:
    stages: list[str] = []

    async def on_event(stage: str, payload: dict) -> None:
        stages.append(stage)

    await components.pipeline.run("How is confidence measured?", on_event=on_event)

    assert stages[0] == "classify"
    assert "retrieve" in stages
    assert "score" in stages
    assert stages[-1] == "done"


async def test_trace_id_is_returned_and_unique(components) -> None:
    first = await components.pipeline.run("What is the decision gate?")
    second = await components.pipeline.run("What is the decision gate?")
    assert first.trace_id != second.trace_id


async def test_reader_refusal_is_an_abstention_without_gate_or_verify(components) -> None:
    from cgso_rag.core.generation import REFUSAL
    from cgso_rag.core.types import Generation

    class RefusingReader:
        name = model = "refusing-reader"
        calls = 0

        async def generate(self, request):  # noqa: ANN001, ANN202
            RefusingReader.calls += 1
            return Generation(text=REFUSAL, token_logprobs=[-0.01] * 9, tokens=9, variant=request.variant)

    class NoRouter:
        def __getattr__(self, name: str):  # noqa: ANN204 - any router call fails the test
            raise AssertionError(f"router.{name} must not be called for a refusal")

    pipeline = components.pipeline
    pipeline.llm, pipeline.router = RefusingReader(), NoRouter()
    pipeline.config.generation.stream = False
    result = await pipeline.run("Which model tiers does the pipeline route between?")

    assert result.answer == REFUSAL
    assert result.abstained and result.confidence == 0.0 and not result.claims
    assert RefusingReader.calls == 1  # no self-consistency samples for a refusal
    assert "verify" not in [step.id for step in result.trace]
    assert result.signals.ets > 0.9


def test_refusal_detection_ignores_citations_and_case() -> None:
    from cgso_rag.core.generation import is_refusal

    assert is_refusal("The provided passages do not contain the answer.")
    assert is_refusal("the provided passages do not contain the answer [2]")
    assert not is_refusal("Rome [3].")
    assert not is_refusal("The provided passages do not contain the answer, but Rome is likely.")

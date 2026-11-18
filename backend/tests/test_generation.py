"""Generation provider wiring. These tests never load the 7B weights."""

from __future__ import annotations

import pytest

from cgso_rag.config import GenerationConfig
from cgso_rag.core.generation import GenerationError, GenerationRequest, MistralLLM, build_llm
from cgso_rag.core.types import Source


def test_build_llm_selects_local_chat_model(tmp_path) -> None:
    config = GenerationConfig(provider="local", local_path=str(tmp_path / "qwen-missing"))
    llm = build_llm(config)
    assert isinstance(llm, MistralLLM)  # alias of LocalChatLLM
    assert llm.name == "qwen-missing"


def test_build_llm_selects_mistral(tmp_path) -> None:
    config = GenerationConfig(provider="mistral", mistral_path=str(tmp_path / "missing"))
    assert build_llm(config).name == "missing"


async def test_missing_weights_is_a_provider_error(tmp_path) -> None:
    llm = MistralLLM(path=tmp_path / "missing")
    request = GenerationRequest(
        question="What is C?",
        passages=[Source(id="p1", title="CCE", doc="a.md", snippet="C is a sum.", score=0.9)],
    )
    with pytest.raises(GenerationError, match="download_model"):
        await llm.generate(request)


def test_parse_query_class_takes_the_first_known_label() -> None:
    from cgso_rag.core.generation import parse_query_class

    assert parse_query_class("factoid") == "factoid"
    assert parse_query_class("  Multi-hop.\n") == "multi-hop"
    assert parse_query_class("The label is open-ended") == "open-ended"
    assert parse_query_class("I cannot decide") is None


async def test_pipeline_uses_the_llm_label_when_enabled(components) -> None:
    class LabellingLLM:
        name = "labelling-llm"
        model = "labelling-llm"

        async def classify(self, question: str) -> str:
            return "open-ended"

        async def generate(self, request):  # noqa: ANN001
            return await components.llm.generate(request)

    components.config.qcc.llm_classifier = True
    components.pipeline.llm = LabellingLLM()
    result = await components.pipeline.run("What is the composite confidence estimator?")
    assert result.query_class == "open-ended"
    assert "Mistral zero-shot" in result.query_class_reason


async def test_pipeline_falls_back_to_rules_when_llm_label_is_unknown(components) -> None:
    class SilentLLM:
        name = "silent-llm"
        model = "silent-llm"

        async def classify(self, question: str):  # noqa: ANN201
            return None

        async def generate(self, request):  # noqa: ANN001
            return await components.llm.generate(request)

    components.config.qcc.llm_classifier = True
    components.pipeline.llm = SilentLLM()
    result = await components.pipeline.run("2 + 2")
    assert result.query_class == "simple"
    assert "zero-shot" not in result.query_class_reason


async def test_pipeline_draft_falls_back_when_model_cannot_stream(components) -> None:
    from cgso_rag.core.generation import Generation

    class PlainLLM:
        name = "plain"
        model = "plain"

        async def generate(self, request):  # noqa: ANN001
            return Generation(text="Plain draft.", token_logprobs=[-0.1, -0.2], tokens=2, entropy_source="logprobs")

    components.pipeline.llm = PlainLLM()
    result = await components.pipeline.run("What is the composite confidence estimator?")
    assert result.answer


async def test_streaming_draft_emits_token_events(components) -> None:
    from cgso_rag.core.generation import Generation

    class StreamingLLM:
        name = "streaming"
        model = "streaming"

        async def generate(self, request):  # noqa: ANN001
            # Only the self-consistency variants come through here; the draft streams.
            assert request.mode != "draft", "the draft should use the streaming path"
            return Generation(text="Hello there.", token_logprobs=[-0.1], tokens=1, entropy_source="logprobs")

        async def generate_stream(self, request):  # noqa: ANN001
            for chunk in ["Hello ", "there."]:
                yield chunk
            yield Generation(text="Hello there.", token_logprobs=[-0.1, -0.1], tokens=2, entropy_source="logprobs")

    events: list[tuple[str, dict]] = []

    async def capture(stage, payload):  # noqa: ANN001
        events.append((stage, payload))

    components.pipeline.llm = StreamingLLM()
    components.config.generation.stream = True
    await components.pipeline.run("What is the composite confidence estimator?", on_event=capture)
    tokens = [payload["text"] for stage, payload in events if stage == "token"]
    assert tokens == ["Hello ", "there."]

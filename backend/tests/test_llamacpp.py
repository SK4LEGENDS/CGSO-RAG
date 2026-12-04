"""Pluto V1.0 on llama-server: request shape, log-probabilities, streaming. No server needed."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from cgso_rag.config import GenerationConfig
from cgso_rag.core.generation import (
    GenerationError,
    GenerationRequest,
    LlamaCppLLM,
    LocalChatLLM,
    build_llm,
)
from cgso_rag.core.types import Source


def _passages(n: int) -> list[Source]:
    return [Source(id=f"s{i}", title=f"T{i}", doc="d", snippet=f"text {i}", score=0.0) for i in range(n)]


def _llm(handler) -> LlamaCppLLM:  # noqa: ANN001
    return LlamaCppLLM(base_url="http://reader.test", transport=httpx.MockTransport(handler), max_passages=3)


def test_payload_matches_the_training_prompt() -> None:
    llm = LlamaCppLLM(base_url="http://reader.test", max_passages=3)
    body = llm.payload(GenerationRequest(question="Q?", passages=_passages(5)))
    system, user = body["messages"]
    assert system["content"] == LocalChatLLM.SYSTEM
    assert user["content"].startswith("Question: Q?\n\nPassages:\n[1] T0 (d)\ntext 0")
    assert "[3] T2" in user["content"] and "[4]" not in user["content"]  # trained on 3 passages
    assert body["chat_template_kwargs"] == {"enable_thinking": False}
    assert body["logprobs"] is True and body["temperature"] == 0.0 and "seed" not in body


def test_variants_sample_with_a_reproducible_seed() -> None:
    llm = LlamaCppLLM(base_url="http://reader.test", sample_temperature=0.7)
    body = llm.payload(GenerationRequest(question="Q?", passages=_passages(2), mode="variant", variant=2))
    assert body["temperature"] == 0.7 and body["seed"] == 2


async def test_generate_returns_measured_logprobs() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/chat/completions"
        return httpx.Response(200, json={"choices": [{
            "message": {"content": " 1889 [1]. "},
            "logprobs": {"content": [{"logprob": -0.1}, {"logprob": -0.2}]},
        }]})

    generation = await _llm(handler).generate(GenerationRequest(question="Q?", passages=_passages(3)))
    assert generation.text == "1889 [1]."
    assert generation.token_logprobs == [-0.1, -0.2]
    assert generation.entropy_source == "logprobs"


async def test_stream_yields_chunks_then_the_generation() -> None:
    events = [
        {"choices": [{"delta": {"content": "Rome"}, "logprobs": {"content": [{"logprob": -0.05}]}}]},
        {"choices": [{"delta": {"content": " [3]."}, "logprobs": {"content": [{"logprob": -0.3}]}}]},
        {"choices": [{"delta": {}, "finish_reason": "stop"}]},
    ]
    sse = "".join(f"data: {json.dumps(e)}\n\n" for e in events) + "data: [DONE]\n\n"

    def handler(request: httpx.Request) -> httpx.Response:
        assert json.loads(request.content)["stream"] is True
        return httpx.Response(200, text=sse, headers={"content-type": "text/event-stream"})

    items = [item async for item in _llm(handler).generate_stream(GenerationRequest(question="Q?", passages=_passages(3)))]
    assert items[:2] == ["Rome", " [3]."]
    assert items[-1].text == "Rome [3]." and items[-1].token_logprobs == [-0.05, -0.3]


async def test_server_errors_are_provider_errors() -> None:
    llm = _llm(lambda request: httpx.Response(503, json={"error": "loading"}))
    with pytest.raises(GenerationError):
        await llm.generate(GenerationRequest(question="Q?", passages=_passages(1)))


def test_warm_up_without_a_server_path_explains_itself() -> None:
    llm = LlamaCppLLM(base_url="http://127.0.0.1:9")  # nothing listens there
    with pytest.raises(GenerationError, match="no llama-server"):
        llm.warm_up()


def test_warm_up_reports_a_missing_gguf(tmp_path: Path) -> None:
    server = tmp_path / "llama-server.exe"
    server.write_bytes(b"")
    llm = LlamaCppLLM(base_url="http://127.0.0.1:9", server_path=server, model_path=tmp_path / "missing.gguf")
    with pytest.raises(GenerationError, match="GGUF model not found"):
        llm.warm_up()


def test_build_llm_selects_llamacpp_and_resolves_paths() -> None:
    llm = build_llm(GenerationConfig(provider="llamacpp", llamacpp_server_path="tools/x/llama-server.exe"))
    assert isinstance(llm, LlamaCppLLM)
    assert llm.name == "Pluto V1.0"
    assert llm.model_path is not None and llm.model_path.name == "pluto-v1.0-Q4_K_M.gguf"
    assert llm.server_path is not None and llm.server_path.is_absolute()
    command = llm.server_command()
    assert command[command.index("--port") + 1] == "8089" and "--jinja" in command


def test_looping_answers_are_cut() -> None:
    from cgso_rag.core.generation import drop_repeated_sentences

    loop = "Joel and Ellie [2]. Ellie is a young girl [2]. " + "Ellie is Ellie [2]. " * 40 + "Ellie"
    assert drop_repeated_sentences(loop) == "Joel and Ellie [2]. Ellie is a young girl [2]. Ellie is Ellie [2]."
    listed = "- Coffee came from Ethiopia [1].\n- Brazil leads production [2]."
    assert drop_repeated_sentences(listed) == listed
    assert drop_repeated_sentences("1889 [1].") == "1889 [1]."


def test_payload_has_no_repetition_penalty() -> None:
    # A penalty that counts the prompt punishes copying answers out of the passages.
    body = LlamaCppLLM(base_url="http://reader.test").payload(GenerationRequest(question="Q?", passages=_passages(1)))
    assert not any(key.startswith(("dry_", "repeat_", "frequency_", "presence_")) for key in body)

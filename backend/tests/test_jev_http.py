import json

import httpx
import pytest

from cgso_rag.config import JevConfig
from cgso_rag.core.jev import HttpJev
from cgso_rag.core.types import Source

SOURCES = [
    Source(id="cce-01", title="Composite confidence estimator", doc="architecture.md", snippet="C is a weighted sum.", score=0.8),
    Source(id="ets-01", title="Entropy trend", doc="architecture.md", snippet="Entropy trend watches uncertainty.", score=0.7),
]


@pytest.fixture()
def jev_config(tmp_path, monkeypatch):
    monkeypatch.setenv("JEV_API_KEY", "test-key")
    return JevConfig(
        provider="http",
        decisions_url="https://example.test/api/alpha/decisions",
        cache_dir=str(tmp_path / "cache"),
        claim_threshold=0.5,
        timeout_s=2.0,
    )


def choice_response(probabilities=None, choice="verify", confidence=0.7) -> httpx.Response:
    answer = {"type": "choice", "choice": choice, "confidence": confidence}
    if probabilities is not None:
        answer["probabilities"] = probabilities
    return httpx.Response(200, json={"model": "typesafe/jev-1.13", "answers": {"action": answer}})


async def test_propose_parses_probabilities(jev_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return choice_response(
            {"accept": 0.1, "re-retrieve": 0.2, "verify": 0.6, "regenerate": 0.1}
        )

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    probabilities = await client.propose({"confidence": 0.64, "query_class": "factoid"})

    assert probabilities is not None
    assert probabilities["verify"] == pytest.approx(0.6)
    assert sum(probabilities.values()) == pytest.approx(1.0, abs=1e-3)


async def test_propose_normalises_unnormalised_probabilities(jev_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return choice_response({"accept": 1.0, "verify": 3.0})

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    probabilities = await client.propose({"confidence": 0.5})

    assert probabilities is not None
    assert probabilities["verify"] == pytest.approx(0.75)
    assert probabilities["accept"] == pytest.approx(0.25)


async def test_propose_falls_back_to_choice_when_probabilities_missing(jev_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return choice_response(None, choice="accept", confidence=0.9)

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    probabilities = await client.propose({"confidence": 0.9})

    assert probabilities == {"accept": pytest.approx(1.0)}


async def test_request_uses_typed_choice_question(jev_config) -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content))
        return choice_response({"verify": 1.0})

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    await client.propose({"confidence": 0.64, "query_class": "factoid", "question": "why?"})

    assert captured["model"] == "typesafe/jev-1.13"
    question = captured["questions"]["action"]
    assert question["type"] == "choice"
    assert set(question["criteria"]) == {"accept", "re-retrieve", "verify", "regenerate"}
    assert captured["state"]["query_class"] == "factoid"


async def test_verify_claim_uses_noul_question(jev_config) -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "answers": {
                    "claim_support": {"type": "noul", "noul": 0.82, "confidence": 0.9},
                }
            },
        )

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    check = await client.verify_claim("C is a weighted sum.", SOURCES)

    assert check.supported is True
    assert check.score == pytest.approx(0.82)
    assert captured["questions"]["claim_support"]["type"] == "noul"
    assert captured["state"]["claim"] == "C is a weighted sum."
    assert len(captured["state"]["evidence"]) == 2


async def test_verify_claim_below_threshold_is_unsupported(jev_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"answers": {"claim_support": {"type": "noul", "noul": 0.21}}})

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    check = await client.verify_claim("Unrelated claim.", SOURCES)

    assert check.supported is False
    assert check.score == pytest.approx(0.21)


async def test_missing_credits_degrades_without_raising(jev_config) -> None:
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return httpx.Response(
            402,
            json={"error": {"message": "Insufficient credits.", "code": 402}},
        )

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    probabilities = await client.propose({"confidence": 0.5})

    assert probabilities is None
    assert client.last_error is not None
    assert "402" in client.last_error

    # The circuit breaker stops a billing failure from being retried on every
    # gate pass inside a single request.
    await client.propose({"confidence": 0.8})
    assert calls["count"] == 1


async def test_responses_are_cached(jev_config) -> None:
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return choice_response({"accept": 0.4, "verify": 0.6})

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    state = {"confidence": 0.5, "question": "cached?"}

    first = await client.propose(state)
    second = await client.propose(state)

    assert first == second
    assert calls["count"] == 1


async def test_health_reflects_key_presence(jev_config, monkeypatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return choice_response({"accept": 1.0})

    client = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    assert await client.health() is True

    monkeypatch.delenv("JEV_API_KEY")
    without_key = HttpJev(jev_config, transport=httpx.MockTransport(handler))
    assert await without_key.health() is False

import json

import httpx
import pytest

from cgso_rag.config import RouterConfig
from cgso_rag.core.rsi_jev import RSIJevHTTPRouter
from cgso_rag.core.types import Source

SOURCES = [
    Source(id="cce-01", title="Composite confidence estimator", doc="architecture.md", snippet="C is a weighted sum.", score=0.8),
    Source(id="ets-01", title="Entropy trend", doc="architecture.md", snippet="Entropy trend watches uncertainty.", score=0.7),
]


@pytest.fixture()
def router_config(tmp_path):
    return RouterConfig(
        provider="http",
        base_url="http://rsi-jev.test:8000",
        model="jev-latest",
        cache_dir=str(tmp_path / "cache"),
        claim_threshold=0.5,
        timeout_s=2.0,
    )


def decision_response(probabilities=None, choice="verify", confidence=0.7) -> httpx.Response:
    answer = {"type": "choice", "choice": choice, "confidence": confidence}
    if probabilities is not None:
        answer["probabilities"] = probabilities
    return httpx.Response(
        200,
        json={"model": "jev-latest", "answers": {"action": answer}},
    )


async def test_propose_hits_the_systemone_endpoint(router_config) -> None:
    seen: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        return decision_response({"accept": 0.1, "verify": 0.6, "re-retrieve": 0.2, "regenerate": 0.1})

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    probabilities = await router.propose({"confidence": 0.64, "query_class": "factoid"})

    assert seen["url"] == "http://rsi-jev.test:8000/v1/systemone"
    assert seen["body"]["model"] == "jev-latest"
    assert seen["body"]["questions"]["action"]["type"] == "choice"
    assert set(seen["body"]["questions"]["action"]["criteria"]) == {
        "accept",
        "re-retrieve",
        "verify",
        "regenerate",
    }
    assert probabilities["verify"] == pytest.approx(0.6)


async def test_probabilities_are_normalised(router_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return decision_response({"accept": 1.0, "verify": 3.0})

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    probabilities = await router.propose({"confidence": 0.5})

    assert probabilities["verify"] == pytest.approx(0.75)
    assert probabilities["accept"] == pytest.approx(0.25)


async def test_choice_without_probabilities_is_used(router_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return decision_response(None, choice="accept", confidence=0.9)

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    assert await router.propose({"confidence": 0.9}) == {"accept": pytest.approx(1.0)}


async def test_verify_claim_uses_a_noul_question(router_config) -> None:
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content))
        return httpx.Response(
            200,
            json={"answers": {"claim_support": {"type": "noul", "noul": 0.82}}},
        )

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    check = await router.verify_claim("C is a weighted sum.", SOURCES)

    assert check.supported is True
    assert check.score == pytest.approx(0.82)
    assert captured["questions"]["claim_support"]["type"] == "noul"
    assert captured["state"]["claim"] == "C is a weighted sum."
    assert len(captured["state"]["evidence"]) == 2


async def test_claim_below_threshold_is_unsupported(router_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"answers": {"claim_support": {"type": "noul", "noul": 0.21}}})

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    check = await router.verify_claim("Unrelated claim.", SOURCES)

    assert check.supported is False
    assert check.score == pytest.approx(0.21)


async def test_unreachable_server_degrades_and_trips_the_breaker(router_config) -> None:
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        raise httpx.ConnectError("connection refused", request=request)

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    assert await router.propose({"confidence": 0.5}) is None
    assert router.last_error is not None

    # The breaker stops a dead server from being retried on every gate pass.
    assert await router.propose({"confidence": 0.8}) is None
    assert calls["count"] <= 2


async def test_responses_are_cached(router_config) -> None:
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return decision_response({"accept": 0.4, "verify": 0.6})

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    state = {"confidence": 0.5, "question": "cached?"}

    first = await router.propose(state)
    second = await router.propose(state)

    assert first == second
    assert calls["count"] == 1


async def test_health_uses_the_health_route(router_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/health"
        return httpx.Response(200, json={"status": "ok"})

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    assert await router.health() is True


async def test_health_false_when_server_is_down(router_config) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    assert await router.health() is False


async def test_api_key_is_sent_when_configured(router_config, monkeypatch) -> None:
    monkeypatch.setenv("RSIJEV_API_KEY", "secret-token")
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["auth"] = request.headers.get("authorization")
        return decision_response({"verify": 1.0})

    router = RSIJevHTTPRouter(router_config, transport=httpx.MockTransport(handler))
    await router.propose({"confidence": 0.5})

    assert captured["auth"] == "Bearer secret-token"

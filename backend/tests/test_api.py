import pytest
from fastapi.testclient import TestClient

from cgso_rag.api.app import create_app


@pytest.fixture()
def client(config):
    with TestClient(create_app(config)) as test_client:
        yield test_client


def test_health_reports_components(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["documents"] > 0
    assert body["llm"]
    assert set(body["thresholds"]) >= {"factoid", "multi-hop"}


def test_query_returns_camel_case_payload(client: TestClient) -> None:
    response = client.post(
        "/query", json={"question": "What is the composite confidence estimator?"}
    )
    assert response.status_code == 200

    body = response.json()
    assert body["answer"]
    assert body["action"] in {"accept", "re-retrieve", "verify", "regenerate"}
    assert 0.0 <= body["confidence"] <= 1.0
    assert {"ets", "scs", "rsg"} <= set(body["signals"])
    assert {"high", "mid", "low"} <= set(body["thresholds"])
    assert body["sources"]

    # The React client depends on these aliases.
    assert "traceId" in body
    assert "firedThreshold" in body
    assert "queryClass" in body
    assert "trace" in body and body["trace"][0]["atMs"] >= 0


def test_query_validates_input(client: TestClient) -> None:
    assert client.post("/query", json={"question": "x"}).status_code == 422
    assert client.post("/query", json={"question": ""}).status_code == 422


def test_threshold_override_must_be_ordered(client: TestClient) -> None:
    response = client.post(
        "/query",
        json={"question": "What is the gate?", "theta_high": 0.4, "theta_mid": 0.6, "theta_low": 0.2},
    )
    assert response.status_code == 422


def test_feedback_updates_thresholds(client: TestClient) -> None:
    query = client.post("/query", json={"question": "What is the decision gate?"}).json()
    trace_id = query["traceId"]
    query_class = query["queryClass"]

    before = client.get("/thresholds").json()["thresholds"][query_class]["high"]
    feedback = client.post("/feedback", json={"traceId": trace_id, "correct": False})
    assert feedback.status_code == 200
    assert feedback.json()["accepted"] is True

    after = client.get("/thresholds").json()["thresholds"][query_class]["high"]
    assert after >= before


def test_feedback_rejects_unknown_trace(client: TestClient) -> None:
    response = client.post("/feedback", json={"traceId": "nope-nope", "correct": True})
    assert response.status_code == 404


def test_stream_emits_stages_and_result(client: TestClient) -> None:
    with client.stream(
        "GET", "/query/stream", params={"question": "How is confidence measured?"}
    ) as response:
        assert response.status_code == 200
        payload = "".join(response.iter_text())

    assert "event: stage" in payload
    assert "event: result" in payload
    assert '"answer"' in payload

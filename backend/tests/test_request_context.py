"""Request context middleware: request IDs, trace headers, access lines, JSON 500s."""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from cgso_rag.api.app import create_app
from cgso_rag.observability.logs import ContextFilter

ACCESS = "cgso_rag.access"


@pytest.fixture()
def app(config):  # noqa: ANN001, ANN201
    app = create_app(config)

    async def boom() -> None:
        raise RuntimeError("kaboom")

    app.add_api_route("/boom", boom)
    return app


@pytest.fixture()
def client(app) -> Iterator[TestClient]:  # noqa: ANN001
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def access(caplog: pytest.LogCaptureFixture) -> pytest.LogCaptureFixture:
    caplog.handler.addFilter(ContextFilter())
    caplog.set_level(logging.DEBUG, logger=ACCESS)
    return caplog


def _access_records(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [record for record in caplog.records if record.name == ACCESS and hasattr(record, "status")]


def test_request_id_is_generated_and_echoed(client: TestClient) -> None:
    response = client.get("/sources")
    request_id = response.headers["X-Request-ID"]
    assert len(request_id) == 32
    assert client.get("/sources").headers["X-Request-ID"] != request_id


def test_valid_incoming_request_id_is_kept(client: TestClient) -> None:
    response = client.get("/sources", headers={"X-Request-ID": "ui-42.retry:1"})
    assert response.headers["X-Request-ID"] == "ui-42.retry:1"


def test_unsafe_incoming_request_id_is_replaced(client: TestClient) -> None:
    response = client.get("/sources", headers={"X-Request-ID": "a b\tc" + "x" * 80})
    assert response.headers["X-Request-ID"] != "a b\tc" + "x" * 80
    assert len(response.headers["X-Request-ID"]) == 32


def test_query_returns_trace_id_header(client: TestClient, access: pytest.LogCaptureFixture) -> None:
    response = client.post("/query", json={"question": "What is the composite confidence estimator?"})
    assert response.status_code == 200
    trace_id = response.json()["traceId"]
    assert response.headers["X-Trace-Id"] == trace_id

    [line] = [r for r in _access_records(access) if r.path == "/query"]
    assert line.levelno == logging.INFO
    assert line.status == 200 and line.method == "POST"
    assert line.trace_id == trace_id
    assert line.request_id == response.headers["X-Request-ID"]
    assert line.bytes == len(response.content)


def test_stream_carries_trace_id_header_and_still_streams(client: TestClient) -> None:
    with client.stream("GET", "/query/stream", params={"question": "How is confidence measured?"}) as response:
        assert response.status_code == 200
        header_trace = response.headers["X-Trace-Id"]
        events = [line for line in response.iter_lines() if line.startswith("data:")]

    assert len(events) > 2  # stage events arrive one by one, then the result
    result = json.loads(events[-1].removeprefix("data:").strip())
    assert result["traceId"] == header_trace


def test_logs_inside_a_query_carry_request_and_trace_ids(
    client: TestClient, access: pytest.LogCaptureFixture
) -> None:
    access.set_level(logging.INFO)
    response = client.post(
        "/query",
        json={"question": "What is the composite confidence estimator?"},
        headers={"X-Request-ID": "req-under-test"},
    )
    pipeline_lines = [r for r in access.records if r.name.startswith("cgso_rag.core")]
    assert pipeline_lines, "the mock run should log at least the verify/TSO lines"
    for record in pipeline_lines:
        assert record.request_id == "req-under-test"
        assert record.trace_id == response.json()["traceId"]


def test_route_template_is_logged_not_the_raw_path(client: TestClient, access: pytest.LogCaptureFixture) -> None:
    response = client.delete("/sources/never-uploaded.pdf")
    assert response.status_code == 404
    assert response.headers["X-Request-ID"]
    [line] = [r for r in _access_records(access) if r.method == "DELETE"]
    assert line.path == "/sources/{source}" and line.status == 404


def test_health_is_logged_at_debug(client: TestClient, access: pytest.LogCaptureFixture) -> None:
    client.get("/health")
    [line] = [r for r in _access_records(access) if r.path == "/health"]
    assert line.levelno == logging.DEBUG


def test_unhandled_error_becomes_json_500_logged_once(
    client: TestClient, access: pytest.LogCaptureFixture
) -> None:
    response = client.get("/boom", headers={"X-Request-ID": "req-boom"})
    assert response.status_code == 500
    assert response.json() == {"detail": "internal server error", "request_id": "req-boom"}
    assert response.headers["X-Request-ID"] == "req-boom"

    errors = [r for r in access.records if r.exc_info]
    assert len(errors) == 1 and errors[0].request_id == "req-boom"
    assert "kaboom" in str(errors[0].exc_info[1])
    [line] = [r for r in _access_records(access) if r.path == "/boom"]
    assert line.status == 500 and line.levelno == logging.WARNING


def test_cors_exposes_the_id_headers(client: TestClient) -> None:
    response = client.get("/sources", headers={"Origin": "http://localhost:3000"})
    exposed = response.headers["Access-Control-Expose-Headers"].lower()
    assert "x-request-id" in exposed and "x-trace-id" in exposed


def test_cors_headers_on_a_500(client: TestClient) -> None:
    response = client.get("/boom", headers={"Origin": "http://localhost:3000"})
    assert response.status_code == 500
    assert response.headers["Access-Control-Allow-Origin"] == "http://localhost:3000"

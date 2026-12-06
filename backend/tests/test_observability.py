"""Logging setup: handlers, formats, context binding, redaction and env overrides."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Iterator
from pathlib import Path

import pytest

from cgso_rag.config import ObservabilityConfig, _apply_env, load_config
from cgso_rag.observability import bind, configure_logging, current, logs, redact
from cgso_rag.observability.logs import ContextFilter, JsonFormatter, TextFormatter


@pytest.fixture(autouse=True)
def restore_logging() -> Iterator[None]:
    """Leave the root logger as the suite found it."""
    root = logging.getLogger()
    handlers, level = list(root.handlers), root.level
    yield
    for handler in root.handlers:
        if handler not in handlers:
            handler.close()
    root.handlers[:] = handlers
    root.setLevel(level)
    logs._log_content = False


def _record(message: str = "hello", **extra: object) -> logging.LogRecord:
    record = logging.LogRecord("cgso.test", logging.INFO, __file__, 1, message, None, None)
    for key, value in extra.items():
        setattr(record, key, value)
    ContextFilter().filter(record)
    return record


def _cgso_handlers() -> list[logging.Handler]:
    return [h for h in logging.getLogger().handlers if getattr(h, "_cgso_handler", False)]


def test_file_handler_writes_json_lines_with_context(tmp_path: Path) -> None:
    configure_logging(ObservabilityConfig(log_file="logs/api.jsonl"), base_dir=tmp_path)
    logger = logging.getLogger("cgso.test")
    with bind(trace_id="a" * 32, request_id="req-1"):
        logger.info("answered %d claims", 3, extra={"action": "verify"})
    logger.info("outside")
    for handler in _cgso_handlers():
        handler.flush()

    lines = [json.loads(line) for line in (tmp_path / "logs" / "api.jsonl").read_text("utf-8").splitlines()]
    inside, outside = lines[-2], lines[-1]
    assert inside["msg"] == "answered 3 claims"
    assert inside["trace_id"] == "a" * 32
    assert inside["request_id"] == "req-1"
    assert inside["action"] == "verify"
    assert inside["level"] == "INFO" and inside["logger"] == "cgso.test"
    assert "trace_id" not in outside


def test_configure_is_idempotent(tmp_path: Path) -> None:
    config = ObservabilityConfig(log_file="api.jsonl")
    configure_logging(config, base_dir=tmp_path)
    configure_logging(config, base_dir=tmp_path)
    assert len(_cgso_handlers()) == 2  # console + file, not four


def test_log_file_override_and_level(tmp_path: Path) -> None:
    configure_logging(ObservabilityConfig(log_file="api.jsonl"), log_file=None, level="warning", base_dir=tmp_path)
    assert len(_cgso_handlers()) == 1
    assert logging.getLogger().level == logging.WARNING


def test_unknown_level_falls_back_to_info() -> None:
    configure_logging(ObservabilityConfig(log_file=None), level="LOUD")
    assert logging.getLogger().level == logging.INFO


def test_uvicorn_loggers_propagate_to_root() -> None:
    access = logging.getLogger("uvicorn.access")
    access.addHandler(logging.NullHandler())
    access.propagate = False
    configure_logging(ObservabilityConfig(log_file=None))
    assert access.handlers == [] and access.propagate


def test_text_format_tags_context_and_keeps_traceback_below() -> None:
    with bind(trace_id="0123456789abcdef" * 2):
        try:
            raise ValueError("boom")
        except ValueError:
            import sys

            record = _record("failed")
            record.exc_info = sys.exc_info()
    first, *rest = TextFormatter().format(record).splitlines()
    assert first.endswith("failed [trace=01234567]")
    assert any("ValueError: boom" in line for line in rest)


def test_json_formatter_lets_extra_override_context() -> None:
    with bind(trace_id="from-context"):
        record = _record(trace_id="explicit")
    assert json.loads(JsonFormatter().format(record))["trace_id"] == "explicit"


def test_bind_rejects_unknown_fields_and_resets() -> None:
    with pytest.raises(ValueError):
        with bind(user="x"):
            pass
    with bind(route="/query"):
        assert current("route") == "/query"
    assert current("route") is None


async def test_bound_context_reaches_child_tasks() -> None:
    async def child() -> str | None:
        return current("trace_id")

    with bind(trace_id="t1"):
        assert await asyncio.create_task(child()) == "t1"


def test_redact_hides_content_unless_enabled() -> None:
    configure_logging(ObservabilityConfig(log_file=None, log_content=False))
    hidden = redact("What is the composite confidence estimator?")
    assert "confidence" not in hidden and hidden.startswith("<43 chars sha1:")
    assert hidden == redact("What is the composite confidence estimator?")

    configure_logging(ObservabilityConfig(log_file=None, log_content=True))
    assert redact("plain") == "plain"


def test_env_overrides(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CGSO_LOG_LEVEL", "debug")
    monkeypatch.setenv("CGSO_LOG_FORMAT", "JSON")
    monkeypatch.setenv("CGSO_LOG_FILE", "off")
    monkeypatch.setenv("CGSO_LOG_CONTENT", "true")
    observability = _apply_env(load_config()).observability
    assert observability.log_level == "DEBUG"
    assert observability.log_format == "json"
    assert observability.log_file is None
    assert observability.log_content is True


async def test_pipeline_logs_carry_its_trace_id(components, caplog: pytest.LogCaptureFixture) -> None:  # noqa: ANN001
    caplog.handler.addFilter(ContextFilter())
    seen: list[str | None] = []

    async def capture(stage: str, data: dict) -> None:
        seen.append(current("trace_id"))
        logging.getLogger("cgso.test").info("stage %s", stage)

    with caplog.at_level(logging.INFO):
        result = await components.pipeline.run("What is the composite confidence estimator?", on_event=capture)

    assert seen and set(seen) == {result.trace_id}
    assert {getattr(r, "trace_id", None) for r in caplog.records if r.name == "cgso.test"} == {result.trace_id}
    assert current("trace_id") is None

"""Logging setup.

Call sites keep using `logging.getLogger(__name__)`. This module decides where the records go
and what they carry:

* a console handler, plain text or JSON (`observability.log_format`);
* an optional rotating file of JSON lines (`observability.log_file`), one object per record;
* request context — `trace_id`, `request_id`, `route` — added to every record from contextvars,
  so a line logged deep inside the pipeline can be tied to the request that caused it.

`configure_logging` is idempotent: it replaces only the handlers it installed itself, so the
test suite and `uvicorn --reload` can call it repeatedly.
"""

from __future__ import annotations

import hashlib
import json
import logging
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from cgso_rag.config import BACKEND_ROOT, ObservabilityConfig

CONTEXT_FIELDS = ("trace_id", "request_id", "route")

_context: dict[str, ContextVar[str | None]] = {
    name: ContextVar(f"cgso_{name}", default=None) for name in CONTEXT_FIELDS
}

# Attributes every LogRecord has; anything else on a record came from `extra=`.
_RECORD_ATTRS = set(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {
    "message",
    "asctime",
    "taskName",
    "color_message",  # uvicorn's ANSI-coloured copy of the message
}

# Loggers that are chatty at INFO and add nothing the API's own lines don't already say.
_QUIET = {"httpx": logging.WARNING, "httpcore": logging.WARNING}

_UVICORN = ("uvicorn", "uvicorn.error", "uvicorn.access")

_MARK = "_cgso_handler"
_log_content = False


# ------------------------------------------------------------------ context


@contextmanager
def bind(**values: str | None) -> Iterator[None]:
    """Attach request context to every record logged inside the block (and tasks it starts)."""
    unknown = set(values) - set(CONTEXT_FIELDS)
    if unknown:
        raise ValueError(f"unknown log context field(s): {', '.join(sorted(unknown))}")
    tokens = [(_context[name], _context[name].set(value)) for name, value in values.items()]
    try:
        yield
    finally:
        for var, token in reversed(tokens):
            var.reset(token)


def current(name: str) -> str | None:
    """The bound value of one context field, or None."""
    return _context[name].get()


def redact(text: str | None) -> str:
    """User content for a log line: verbatim when `log_content` is on, else length + short hash.

    The hash lets two lines about the same question be matched without storing the question.
    """
    if text is None:
        return "<none>"
    if _log_content:
        return text
    digest = hashlib.sha1(text.encode("utf-8")).hexdigest()[:10]
    return f"<{len(text)} chars sha1:{digest}>"


class ContextFilter(logging.Filter):
    """Copy the bound context onto the record. Values passed with `extra=` win."""

    def filter(self, record: logging.LogRecord) -> bool:
        for name, var in _context.items():
            if getattr(record, name, None) is None:
                setattr(record, name, var.get())
        return True


# --------------------------------------------------------------- formatters


class JsonFormatter(logging.Formatter):
    """One JSON object per record: fixed keys, then context, then any `extra=` fields."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
        }
        for name in CONTEXT_FIELDS:
            value = getattr(record, name, None)
            if value:
                payload[name] = value
        for key, value in record.__dict__.items():
            if key in _RECORD_ATTRS or key in CONTEXT_FIELDS or key.startswith("_"):
                continue
            payload[key] = value
        if record.exc_info:
            payload["exc_info"] = self.formatException(record.exc_info)
        if record.stack_info:
            payload["stack_info"] = self.formatStack(record.stack_info)
        return json.dumps(payload, default=str, ensure_ascii=False)


class TextFormatter(logging.Formatter):
    """The console format the API used before, with the request context appended when bound."""

    def __init__(self) -> None:
        super().__init__("%(asctime)s %(levelname)-7s %(name)s — %(message)s")

    def format(self, record: logging.LogRecord) -> str:
        line = super().format(record)
        tags = []
        if trace_id := getattr(record, "trace_id", None):
            tags.append(f"trace={trace_id[:8]}")
        if request_id := getattr(record, "request_id", None):
            tags.append(f"req={request_id[:8]}")
        if not tags:
            return line
        head, newline, rest = line.partition("\n")  # keep tracebacks below the tagged line
        return f"{head} [{' '.join(tags)}]{newline}{rest}"


# -------------------------------------------------------------------- setup


_UNSET: Any = object()


def configure_logging(
    config: ObservabilityConfig,
    *,
    log_file: str | None = _UNSET,
    level: str | None = None,
    base_dir: Path = BACKEND_ROOT,
) -> None:
    """Install the console (and file) handlers on the root logger.

    `log_file` and `level` override the config for one caller (scripts log to the console
    only, at WARNING, unless told otherwise). A relative `log_file` is under `base_dir`.
    """
    global _log_content
    _log_content = config.log_content

    level_name = (level or config.log_level).upper()
    resolved_level = logging.getLevelName(level_name)
    bad_level = not isinstance(resolved_level, int)
    if bad_level:
        resolved_level = logging.INFO

    root = logging.getLogger()
    for handler in [h for h in root.handlers if getattr(h, _MARK, False)]:
        root.removeHandler(handler)
        handler.close()

    context = ContextFilter()
    console = logging.StreamHandler(sys.stderr)
    console.setFormatter(JsonFormatter() if config.log_format == "json" else TextFormatter())
    handlers: list[logging.Handler] = [console]

    path_raw = config.log_file if log_file is _UNSET else log_file
    file_error: Exception | None = None
    if path_raw:
        path = Path(path_raw)
        path = path if path.is_absolute() else base_dir / path
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            file_handler = RotatingFileHandler(
                path, maxBytes=10 * 1024 * 1024, backupCount=5, encoding="utf-8", delay=True
            )
            file_handler.setFormatter(JsonFormatter())
            handlers.append(file_handler)
        except OSError as error:  # an unwritable log folder must not stop the API
            file_error = error

    for handler in handlers:
        setattr(handler, _MARK, True)
        handler.addFilter(context)
        root.addHandler(handler)
    root.setLevel(resolved_level)

    # Uvicorn installs its own handlers before importing the app; send its records through ours
    # so the console has one format and the file gets the server's lines too.
    for name in _UVICORN:
        uvicorn_logger = logging.getLogger(name)
        uvicorn_logger.handlers.clear()
        uvicorn_logger.propagate = True
    for name, quiet_level in _QUIET.items():
        logging.getLogger(name).setLevel(logging.DEBUG if resolved_level <= logging.DEBUG else quiet_level)

    logger = logging.getLogger(__name__)
    if bad_level:
        logger.warning("unknown log level %r; using INFO", level_name)
    if file_error is not None:
        logger.warning("log file disabled: %s", file_error)

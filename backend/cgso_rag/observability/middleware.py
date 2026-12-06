"""Request context for every HTTP request.

A pure ASGI middleware, not Starlette's `BaseHTTPMiddleware`: that one buffers the response
body, which would hold back the `/query/stream` server-sent events until the stream ended.

Per request it:

* takes a sane `X-Request-ID` from the client or makes one, and binds it (plus the path) to the
  log context, so every line logged while serving the request carries it;
* echoes `X-Request-ID` on the response, and `X-Trace-Id` once a route has set
  `request.state.trace_id` (the pipeline's trace, the one the UI and `query_log` show);
* writes one access line: method, route template, status, duration, bytes;
* turns an unhandled error into a JSON 500 that names the request ID, logged once with its
  traceback, so a user's error report can be found in the logs.
"""

from __future__ import annotations

import logging
import re
import time
import uuid

from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from cgso_rag.observability.logs import bind

logger = logging.getLogger("cgso_rag.access")

REQUEST_ID_HEADER = "X-Request-ID"
TRACE_ID_HEADER = "X-Trace-Id"
_VALID_REQUEST_ID = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")


def _incoming_request_id(scope: Scope) -> str | None:
    for name, value in scope.get("headers", ()):
        if name == b"x-request-id":
            candidate = value.decode("latin-1").strip()
            return candidate if _VALID_REQUEST_ID.match(candidate) else None
    return None


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp, *, quiet_paths: tuple[str, ...] = ("/health",)) -> None:
        self.app = app
        # Polled endpoints log at DEBUG so they do not bury the requests people make.
        self.quiet_paths = set(quiet_paths)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        request_id = _incoming_request_id(scope) or uuid.uuid4().hex
        state = scope.setdefault("state", {})
        state["request_id"] = request_id
        started = time.perf_counter()
        status: int | None = None
        size = 0

        async def send_with_headers(message: Message) -> None:
            nonlocal status, size
            if message["type"] == "http.response.start":
                status = message["status"]
                message.setdefault("headers", [])
                headers = MutableHeaders(scope=message)
                headers[REQUEST_ID_HEADER] = request_id
                if trace_id := state.get("trace_id"):
                    headers[TRACE_ID_HEADER] = trace_id
            elif message["type"] == "http.response.body":
                size += len(message.get("body", b""))
            await send(message)

        with bind(request_id=request_id, route=scope.get("path")):
            try:
                await self.app(scope, receive, send_with_headers)
            except Exception:
                if status is not None:
                    # Headers are gone; the server closes the connection. Log it and let it.
                    logger.exception("request failed after the response started")
                    raise
                logger.exception("unhandled error")
                response = JSONResponse(
                    {"detail": "internal server error", "request_id": request_id},
                    status_code=500,
                )
                await response(scope, receive, send_with_headers)
            finally:
                self._access(scope, status, size, started)

    def _access(self, scope: Scope, status: int | None, size: int, started: float) -> None:
        duration_ms = round((time.perf_counter() - started) * 1000, 1)
        route = scope.get("route")
        template = getattr(route, "path", None) or scope.get("path", "")
        method = scope.get("method", "")
        if status is None:
            level = logging.INFO  # the client went away before a response began
        elif status >= 500:
            level = logging.WARNING
        elif scope.get("path") in self.quiet_paths or method == "OPTIONS":
            level = logging.DEBUG
        else:
            level = logging.INFO
        logger.log(
            level,
            "%s %s %s %.0fms",
            method,
            template,
            status if status is not None else "disconnected",
            duration_ms,
            extra={
                "method": method,
                "path": template,
                "status": status,
                "duration_ms": duration_ms,
                "bytes": size,
                "client": (scope.get("client") or ("", 0))[0],
                "trace_id": scope.get("state", {}).get("trace_id"),
            },
        )

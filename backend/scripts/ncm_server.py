"""Serve NCM summaries over HTTP for the live pipeline.

Runs in the separate `.venv-ncm` environment (torch, omegaconf, transformers and the
vendored NCM code), so the API never imports NCM's dependencies. The API starts this
process itself when `ncm.live` is on (see `cgso_rag/core/ncm.py`).

    GET  /health                -> 200 {"status": "ok"} once the checkpoint is loaded
    POST /summarize {"text"}    -> {"summary", "seconds", "input_tokens", "truncated"}

Usage (from backend/):
    .venv-ncm\\Scripts\\python scripts\\ncm_server.py --port 8090
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

logger = logging.getLogger("ncm-server")

MAX_TEXT_CHARS = 20_000  # NCM reads 512 tokens; anything far past that is never seen


def handle_summarize(summariser, body: bytes) -> tuple[int, dict]:  # noqa: ANN001
    """Validate one request and summarise it. Pure apart from the model call, so it is testable."""
    try:
        payload = json.loads(body or b"{}")
    except json.JSONDecodeError:
        return 400, {"error": "body is not JSON"}
    text = payload.get("text") if isinstance(payload, dict) else None
    if not isinstance(text, str) or not text.strip():
        return 400, {"error": "'text' must be a non-empty string"}
    result = summariser.summarise(text[:MAX_TEXT_CHARS])
    return 200, {
        "summary": result.text,
        "seconds": result.seconds,
        "input_tokens": result.input_tokens,
        "truncated": result.truncated,
    }


def make_handler(summariser):  # noqa: ANN001, ANN201
    lock = threading.Lock()  # one generation at a time on the CPU

    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, payload: dict) -> None:
            data = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802 - http.server API
            if self.path == "/health":
                self._send(200, {"status": "ok"})
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/summarize":
                self._send(404, {"error": "not found"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(min(length, 4 * MAX_TEXT_CHARS))
            try:
                with lock:
                    status, payload = handle_summarize(summariser, body)
            except Exception as error:  # noqa: BLE001 - reported to the caller, server keeps running
                logger.exception("summarisation failed")
                status, payload = 500, {"error": f"summarisation failed: {error}"}
            self._send(status, payload)

        def log_message(self, format: str, *args) -> None:  # noqa: A002, ANN002
            logger.info("%s %s", self.address_string(), format % args)

    return Handler


def main() -> None:
    from cgso_rag.ncm_runtime import DEFAULT_CHECKPOINT, DEFAULT_CONFIG, NCMSummariser

    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8090)
    parser.add_argument("--checkpoint", type=Path, default=DEFAULT_CHECKPOINT)
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    args = parser.parse_args()
    # Its own minimal setup: this runs in .venv-ncm, which does not have the API's dependencies.
    # stdout goes to the server log file the API opens for it (see core/local_server.py).
    logging.basicConfig(
        level=logging.INFO,
        stream=sys.stdout,
        format="%(asctime)s %(levelname)-7s %(name)s — %(message)s",
        force=True,
    )
    logger.info("loading the NCM checkpoint from %s", args.checkpoint)

    summariser = NCMSummariser(args.checkpoint, args.config)  # loaded before /health answers
    server = ThreadingHTTPServer((args.host, args.port), make_handler(summariser))
    logger.info("ready on http://%s:%d", args.host, args.port)
    server.serve_forever()


if __name__ == "__main__":
    main()

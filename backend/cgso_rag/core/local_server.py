"""Start a local model server once, wait until it answers, stop it when the API exits.

Used for llama-server (Pluto V1.0) and the NCM summary server, which run as their own
processes: llama.cpp is a native binary and NCM needs its own Python environment.
"""

from __future__ import annotations

import atexit
import logging
import subprocess
import threading
import time
from pathlib import Path

import httpx

logger = logging.getLogger(__name__)


class LocalServer:
    def __init__(
        self,
        *,
        name: str,
        base_url: str,
        command: list[str] | None,
        log_path: Path | None = None,
        startup_timeout_s: float = 120.0,
        error: type[Exception] = RuntimeError,
    ) -> None:
        self.name = name
        self.base_url = base_url.rstrip("/")
        self.command = command  # None: never start it, only use one that is already running
        self.log_path = log_path
        self.startup_timeout_s = startup_timeout_s
        self.error = error
        self._process: subprocess.Popen | None = None
        self._lock = threading.Lock()

    def healthy(self) -> bool:
        try:
            return httpx.get(f"{self.base_url}/health", timeout=1.0).status_code == 200
        except httpx.HTTPError:
            return False

    def ensure_running(self) -> None:
        """Return once /health answers 200, starting the process first if nothing answers."""
        with self._lock:
            if self.healthy():
                logger.debug("%s already answering at %s", self.name, self.base_url)
                return
            if self.command is None:
                raise self.error(f"no {self.name} answering at {self.base_url}")
            if self._process is None or self._process.poll() is not None:
                log = open(self.log_path, "ab") if self.log_path else subprocess.DEVNULL  # noqa: SIM115
                self._process = subprocess.Popen(self.command, stdout=log, stderr=subprocess.STDOUT)
                atexit.register(self._process.terminate)
                logger.info(
                    "started %s (pid %d), waiting up to %.0f s for %s/health",
                    self.name,
                    self._process.pid,
                    self.startup_timeout_s,
                    self.base_url,
                    extra={"command": self.command, "server_log": str(self.log_path) if self.log_path else None},
                )
            started = time.monotonic()
            deadline = started + self.startup_timeout_s
            while time.monotonic() < deadline:
                if self._process.poll() is not None:
                    where = f"; see {self.log_path}" if self.log_path else ""
                    logger.error("%s exited during startup with code %s%s", self.name, self._process.returncode, where)
                    raise self.error(f"{self.name} exited during startup{where}")
                if self.healthy():  # servers answer /health only once the model is loaded
                    logger.info("%s ready in %.1f s", self.name, time.monotonic() - started)
                    return
                time.sleep(0.5)
            logger.error("%s did not become ready in %.0f s", self.name, self.startup_timeout_s)
            raise self.error(f"{self.name} did not become ready in {self.startup_timeout_s:.0f} s")

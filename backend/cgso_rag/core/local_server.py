"""Start a local model server once, wait until it answers, stop it when the API exits.

Used for llama-server (CGSO-Reader) and the NCM summary server, which run as their own
processes: llama.cpp is a native binary and NCM needs its own Python environment.
"""

from __future__ import annotations

import atexit
import subprocess
import threading
import time
from pathlib import Path

import httpx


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
                return
            if self.command is None:
                raise self.error(f"no {self.name} answering at {self.base_url}")
            if self._process is None or self._process.poll() is not None:
                log = open(self.log_path, "ab") if self.log_path else subprocess.DEVNULL  # noqa: SIM115
                self._process = subprocess.Popen(self.command, stdout=log, stderr=subprocess.STDOUT)
                atexit.register(self._process.terminate)
            deadline = time.monotonic() + self.startup_timeout_s
            while time.monotonic() < deadline:
                if self._process.poll() is not None:
                    where = f"; see {self.log_path}" if self.log_path else ""
                    raise self.error(f"{self.name} exited during startup{where}")
                if self.healthy():  # servers answer /health only once the model is loaded
                    return
                time.sleep(0.5)
            raise self.error(f"{self.name} did not become ready in {self.startup_timeout_s:.0f} s")

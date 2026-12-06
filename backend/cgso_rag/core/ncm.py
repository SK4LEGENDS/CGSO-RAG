"""Live NCM summaries: the API side of `scripts/ncm_server.py`.

NCM (Next-Concept Modeling; Kumbong et al. 2026, MIT) generates text coarse to fine in
parallel. The released XSum checkpoint writes one-sentence summaries of up to 48 tokens
from the first 512 tokens of a document. It was trained on BBC news, so on other text it
can invent facts: the pipeline never shows an NCM summary that RSI-Jev has not verified
against the passages, and the Reader writes the summary when the check fails.
"""

from __future__ import annotations

import logging
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import httpx

from cgso_rag.core.local_server import LocalServer

MODEL_NAME = "ncm-xsum"

logger = logging.getLogger(__name__)

_SUMMARY_REQUEST = re.compile(
    r"\b(summar(y|ise|ize|ies|ising|izing)|overview|gist|tl;?dr)\b"
    r"|\bwhat(?:'s| is| are)\s+(?:this|the|these)\s+"
    r"(?:document|doc|file|paper|report|text|article|pdf|passages?)s?\s+(?:all\s+)?about\b"
    r"|\b(?:main|key)\s+(?:points|ideas|takeaways|topics)\b",
    re.IGNORECASE,
)


class NCMError(RuntimeError):
    """NCM unavailable or failed. The pipeline falls back to the Reader."""


def wants_summary(question: str) -> bool:
    """True for questions that ask for an overview of a document rather than a fact."""
    return bool(_SUMMARY_REQUEST.search(question))


_WORD = re.compile(r"[a-z0-9]+(?:[-'][a-z0-9]+)*")
_STOP = frozenset(
    "a an the of and or to in on for is are was were be been by with as at from that this it its "
    "which who what when where how why their they he she his her them these those has have had "
    "not but into than then there also can will would may".split()
)


def _stem(word: str) -> str:
    for suffix in ("ing", "ies", "ied", "es", "ed", "s", "e", "y"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[: -len(suffix)]
    return word


def _content_stems(text: str) -> list[str]:
    return [_stem(w) for w in _WORD.findall(text.lower()) if w not in _STOP and len(w) > 2]


def summary_problem(summary: str, passages: str, min_grounded_share: float) -> str | None:
    """Why an NCM summary is unusable before it reaches RSI-Jev, or None if it looks sound.

    Catches the two ways the XSum checkpoint fails on non-news text: degenerate repetition
    ("identify and identified image images") and words the passages never use.
    """
    stems = _content_stems(summary)
    if not stems:
        return "no content words"
    for i, stem in enumerate(stems):
        if stem in stems[i + 1 : i + 3]:
            return "repeats itself"
    source = set(_content_stems(passages))
    share = sum(stem in source for stem in stems) / len(stems)
    if share < min_grounded_share:
        return f"only {share:.0%} of its words are in the passages"
    return None


@dataclass(slots=True)
class NCMSummary:
    text: str
    seconds: float
    input_tokens: int
    truncated: bool


class NCMClient:
    name = MODEL_NAME

    def __init__(
        self,
        *,
        base_url: str,
        python_path: Path | None = None,
        server_script: Path | None = None,
        checkpoint_dir: Path | None = None,
        timeout_s: float = 30.0,
        startup_timeout_s: float = 180.0,
        transport: httpx.AsyncBaseTransport | None = None,  # tests
    ) -> None:
        from urllib.parse import urlparse

        self.base_url = base_url.rstrip("/")
        self.python_path = python_path
        self.server_script = server_script
        self.checkpoint_dir = checkpoint_dir
        self.timeout_s = timeout_s
        self.transport = transport
        command = None
        if python_path and server_script:
            url = urlparse(self.base_url)
            command = [str(python_path), str(server_script), "--port", str(url.port or 8090)]
            if url.hostname:
                command += ["--host", url.hostname]
            if checkpoint_dir:
                command += ["--checkpoint", str(checkpoint_dir)]
        self._server = LocalServer(
            name="ncm-server",
            base_url=self.base_url,
            command=command,
            log_path=Path(server_script).parent.parent / "ncm-server.log" if server_script else None,
            startup_timeout_s=startup_timeout_s,
            error=NCMError,
        )

    def warm_up(self) -> None:
        if self.python_path and not self._server.healthy():
            missing = [
                (path, what)
                for path, what in (
                    (self.python_path, "the .venv-ncm Python"),
                    (self.server_script, "scripts/ncm_server.py"),
                    (self.checkpoint_dir / "generator.pt" if self.checkpoint_dir else None, "the NCM checkpoint"),
                )
                if path is not None and not Path(path).exists()
            ]
            if missing:
                path, what = missing[0]
                raise NCMError(f"{what} not found: {path}")
        self._server.ensure_running()

    async def summarise(self, text: str) -> NCMSummary:
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_s, transport=self.transport) as client:
                response = await client.post(f"{self.base_url}/summarize", json={"text": text})
                response.raise_for_status()
                body = response.json()
        except Exception as error:  # noqa: BLE001 - provider errors are opaque
            logger.warning(
                "ncm-server failed after %.0f ms: %s",
                (time.perf_counter() - started) * 1000,
                f"{type(error).__name__}: {error}".strip(": "),
                extra={"provider": "ncm-server"},
            )
            raise NCMError(f"NCM request failed: {error}") from error
        return NCMSummary(
            text=str(body.get("summary") or "").strip(),
            seconds=float(body.get("seconds") or 0.0),
            input_tokens=int(body.get("input_tokens") or 0),
            truncated=bool(body.get("truncated")),
        )


def build_ncm(config, resolve) -> NCMClient | None:  # noqa: ANN001 - NCMConfig, AppConfig.resolve
    """The live NCM client, or None when `ncm.live` is off."""
    if not config.live:
        return None
    python = resolve(config.python_path) if config.python_path else None
    if python is not None and sys.platform != "win32" and python.suffix == ".exe":
        python = python.with_suffix("")
    return NCMClient(
        base_url=config.base_url,
        python_path=python,
        server_script=resolve(config.server_script) if config.python_path else None,
        checkpoint_dir=resolve(config.checkpoint_dir),
        timeout_s=config.timeout_s,
    )

"""RSI-Jev router client — the decision model behind the gate.

RSI-Jev (https://github.com/Shanghua-Gao/RSI-Jev, code MIT, weights Apache-2.0) is
an open-weight model that speaks Jev's typed-decision API: a state plus typed
questions (`noul`, `choice`, `score`), one forward pass, probabilities per option.

Two live transports:

* `RSIJevHTTPRouter` — talks to `rsi-jev serve` on `POST /v1/systemone`.
* `RSIJevInProcessRouter` — uses `rsijev.Decider` directly when the package and a
  checkpoint are installed (useful on a CPU-only box, at a latency cost).

`MockRouter` stays as the deterministic default so tests, experiments and the
offline demo run without weights. Any failure degrades to the rule gate.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import threading
import time
from pathlib import Path
from typing import Protocol

import httpx
from diskcache import Cache
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from cgso_rag.config import RouterConfig, get_api_key
from cgso_rag.core.embeddings import tokenize
from cgso_rag.core.types import Action, ClaimCheck, Source

logger = logging.getLogger(__name__)

ACTIONS: tuple[Action, ...] = ("accept", "re-retrieve", "verify", "regenerate")

ACTION_CRITERIA = {
    "accept": "The answer is correct and confident. Return it without extra retrieval or rewriting.",
    "re-retrieve": "The answer is roughly right but the context is thin. Retrieve more evidence.",
    "verify": "Specific factual claims may be wrong. Check them against the sources and fix them.",
    "regenerate": "The answer is off track. Rewrite the query and generate again from scratch.",
}

GATE_QUESTION = "action"
CLAIM_QUESTION = "claim_support"


class RouterClient(Protocol):
    name: str

    async def propose(self, state: dict) -> dict[str, float] | None: ...

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck: ...

    async def health(self) -> bool: ...


def _hash01(text: str) -> float:
    digest = hashlib.blake2b(text.encode("utf-8"), digest_size=4).digest()
    return int.from_bytes(digest, "big") / 0xFFFFFFFF


class MockRouter:
    """Deterministic, explainable stand-in for the routing model."""

    name = "mock-router"

    async def propose(self, state: dict) -> dict[str, float]:
        confidence = float(state.get("confidence", 0.5))
        query_class = str(state.get("query_class", "factoid"))
        noise = (_hash01(f"{state.get('question', '')}|{query_class}") - 0.5) * 0.12

        raw = {
            "accept": 6.0 * (confidence - 0.62) + noise,
            "re-retrieve": 3.0 * (0.62 - confidence) + 2.0 * (confidence - 0.35) + noise * 0.5,
            "verify": 2.6 - 4.0 * abs(confidence - 0.45) + noise * 0.4,
            "regenerate": 5.0 * (0.36 - confidence) + noise * 0.3,
        }
        highest = max(raw.values())
        weights = {action: pow(2.718281828, value - highest) for action, value in raw.items()}
        total = sum(weights.values())
        return {action: round(weight / total, 4) for action, weight in weights.items()}

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        claim_terms = set(tokenize(claim))
        if not claim_terms:
            return ClaimCheck(claim=claim, supported=False, score=0.0)

        best_score = 0.0
        best_id: str | None = None
        for source in evidence:
            overlap = claim_terms & set(tokenize(f"{source.title} {source.snippet}"))
            score = len(overlap) / max(1, len(claim_terms))
            if score > best_score:
                best_score = score
                best_id = source.id

        return ClaimCheck(
            claim=claim,
            supported=best_score >= 0.34,
            evidence_id=best_id,
            score=round(best_score, 3),
        )

    async def health(self) -> bool:
        return True


def _gate_questions() -> dict:
    return {
        GATE_QUESTION: {
            "type": "choice",
            "instructions": (
                "A retrieval-augmented pipeline has drafted an answer to the question in the "
                "state. Choose the next action for the decision gate."
            ),
            "criteria": ACTION_CRITERIA,
        }
    }


def _claim_questions(claim: str) -> dict:
    return {
        CLAIM_QUESTION: {
            "type": "noul",
            "instructions": (
                f"Is this claim fully supported by the evidence in the state? "
                f"Claim: {claim}"
            ),
        }
    }


def _probabilities(answer: dict) -> dict[str, float] | None:
    values: dict[str, float] = {}

    raw = answer.get("probabilities")
    if isinstance(raw, dict):
        for action in ACTIONS:
            if action in raw:
                try:
                    values[action] = max(0.0, float(raw[action]))
                except (TypeError, ValueError):
                    continue

    if not values:
        choice = answer.get("choice")
        if choice in ACTIONS:
            confidence = answer.get("confidence")
            values = {
                str(choice): float(confidence)
                if isinstance(confidence, (int, float))
                else 1.0
            }

    if not values:
        return None

    total = sum(values.values()) or 1.0
    return {action: round(value / total, 4) for action, value in values.items()}


class RSIJevHTTPRouter:
    """Client for `rsi-jev serve` (Jev-compatible)."""

    name = "rsi-jev-http"

    def __init__(
        self,
        config: RouterConfig,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.config = config
        self.cache = Cache(str(Path(config.cache_dir)))
        self.transport = transport
        self.api_key = get_api_key(config.api_key_env)
        self.last_error: str | None = None
        self._blocked_until: float = 0.0

    @property
    def endpoint(self) -> str:
        return f"{self.config.base_url.rstrip('/')}/v1/systemone"

    async def propose(self, state: dict) -> dict[str, float] | None:
        if self._blocked():
            return None

        cache_key = self._key("propose", state)
        cached = self.cache.get(cache_key)
        if cached is not None:
            logger.debug("rsi-jev gate proposal from cache")
            return cached

        payload = {
            "model": self.config.model,
            "state": state,
            "questions": _gate_questions(),
        }
        data = await self._post(payload)
        if data is None:
            return None

        answer = (data.get("answers") or {}).get(GATE_QUESTION) or {}
        probabilities = _probabilities(answer)
        if not probabilities:
            logger.warning("rsi-jev returned no usable probabilities: %s", json.dumps(answer)[:200])
            return None

        self.cache.set(cache_key, probabilities)
        return probabilities

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        if self._blocked():
            return ClaimCheck(claim=claim, supported=False, score=0.0, checked=False)

        cache_key = self._key(
            "claim",
            {"claim": claim, "evidence": [source.id for source in evidence]},
        )
        cached = self.cache.get(cache_key)
        if cached is not None:
            return ClaimCheck.model_validate(cached)

        payload = {
            "model": self.config.model,
            "state": {
                "claim": claim,
                "evidence": [
                    {"id": source.id, "title": source.title, "text": source.snippet}
                    for source in evidence
                ],
            },
            "questions": _claim_questions(claim),
        }

        data = await self._post(payload)
        answer = ((data or {}).get("answers") or {}).get(CLAIM_QUESTION) or {}
        try:
            probability = float(answer.get("noul", 0.0))
        except (TypeError, ValueError):
            probability = 0.0

        check = ClaimCheck(
            claim=claim,
            supported=probability >= self.config.claim_threshold,
            score=round(probability, 4),
            checked=data is not None and "noul" in answer,
        )
        if data is not None:
            self.cache.set(cache_key, check.model_dump())
        return check

    async def health(self) -> bool:
        if self._blocked():
            return False
        try:
            async with httpx.AsyncClient(
                timeout=httpx.Timeout(self.config.health_timeout_s, connect=0.3),
                transport=self.transport,
            ) as client:
                response = await client.get(f"{self.config.base_url.rstrip('/')}/health")
                return response.status_code < 500
        except Exception:  # noqa: BLE001 - a health probe never raises
            return False

    # ------------------------------------------------------------------ helpers

    def _blocked(self) -> bool:
        return time.monotonic() < self._blocked_until

    def _key(self, kind: str, payload: dict) -> str:
        blob = json.dumps(
            {
                "kind": kind,
                "payload": payload,
                "model": self.config.model,
                "endpoint": self.endpoint,
                "template": 3,
            },
            sort_keys=True,
        )
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()

    @retry(
        # Retry a stalled read, not an absent server: connection failures should
        # fall back to the rule gate in one attempt.
        retry=retry_if_exception_type((httpx.ReadTimeout, httpx.RemoteProtocolError)),
        stop=stop_after_attempt(2),
        wait=wait_exponential(multiplier=0.2, max=1.0),
        reraise=True,
    )
    async def _request(self, payload: dict) -> dict:
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(self.config.timeout_s, connect=0.5),
            transport=self.transport,
        ) as client:
            response = await client.post(self.endpoint, json=payload, headers=headers)
            response.raise_for_status()
            return response.json()

    async def _post(self, payload: dict) -> dict | None:
        started = time.perf_counter()
        try:
            return await self._request(payload)
        except Exception as error:  # noqa: BLE001 - the gate degrades, never fails
            self.last_error = f"{type(error).__name__}: {error}".strip(": ")
            # Any transport-level failure means the server is not there; stop
            # hammering it on every gate pass inside the request.
            blocked = isinstance(error, (httpx.TransportError, TimeoutError, ConnectionError))
            if blocked:
                self._blocked_until = time.monotonic() + 30.0
            logger.warning(
                "rsi-jev call failed after %.0fms: %s%s",
                (time.perf_counter() - started) * 1000,
                self.last_error,
                "; rule gate for the next 30 s" if blocked else "",
            )
            return None


class RSIJevInProcessRouter:
    """Runs `rsijev.Decider` in this process; no server, no network."""

    name = "rsi-jev-inprocess"

    def __init__(self, config: RouterConfig) -> None:
        self.config = config
        self._decider = None
        self._load_error: str | None = None
        self._failed_at = 0.0
        self._lock = asyncio.Lock()
        self._load_lock = threading.Lock()

    @property
    def last_error(self) -> str | None:
        return self._load_error

    def warm_up(self) -> None:
        self._load()

    def _load(self):
        with self._load_lock:
            return self._load_unlocked()

    RETRY_AFTER_S = 30.0  # a failed load is retried, not remembered for the life of the process

    def _load_unlocked(self):
        if self._decider is not None:
            return self._decider
        if self._load_error is not None and time.monotonic() - self._failed_at < self.RETRY_AFTER_S:
            return None
        try:
            from cgso_rag.core.hf_lock import HF_IMPORT_LOCK

            with HF_IMPORT_LOCK:
                from rsijev import Decider  # type: ignore

            # Local weights from scripts/download_model.py when present; otherwise the
            # package resolves the name (alias or Hugging Face repo id) itself.
            local = Path(self.config.local_path)
            model = str(local.resolve()) if local.is_dir() else self.config.checkpoint
            started = time.perf_counter()
            self._decider = Decider(model, device=self.config.device, dtype=self.config.dtype)
            self._load_error = None
            logger.info(
                "loaded RSI-Jev %s on %s in %.1f s", model, self.config.device, time.perf_counter() - started
            )
        except Exception as error:  # noqa: BLE001 - optional dependency
            self._load_error = str(error)
            self._failed_at = time.monotonic()
            logger.error("could not load the RSI-Jev checkpoint: %s", error)
        return self._decider

    def _decide(self, state, questions) -> dict:
        decider = self._load()
        if decider is None:
            return {}
        return decider.decide(state, questions)

    async def _call(self, state, questions) -> dict:
        async with self._lock:
            try:
                return await asyncio.to_thread(self._decide, state, questions)
            except Exception as error:  # noqa: BLE001
                self._load_error = str(error)
                logger.warning("rsi-jev in-process call failed: %s", error)
                return {}

    async def propose(self, state: dict) -> dict[str, float] | None:
        answers = await self._call(state, _gate_questions())
        answer = (answers or {}).get(GATE_QUESTION) or {}
        return _probabilities(answer)

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        state = {
            "claim": claim,
            "evidence": [
                {"id": source.id, "title": source.title, "text": source.snippet}
                for source in evidence
            ],
        }
        answers = await self._call(state, _claim_questions(claim))
        return self._to_check(claim, (answers or {}).get(CLAIM_QUESTION) or {})

    async def verify_claims(self, claims: list[str], evidence: list[Source]) -> list[ClaimCheck]:
        """Check every claim in one call: one typed question per claim over shared evidence."""
        if not claims:
            return []
        state = {
            "evidence": [
                {"id": source.id, "title": source.title, "text": source.snippet}
                for source in evidence
            ],
        }
        questions = {
            f"claim_{index}": _claim_questions(claim)[CLAIM_QUESTION]
            for index, claim in enumerate(claims)
        }
        answers = await self._call(state, questions)
        return [
            self._to_check(claim, (answers or {}).get(f"claim_{index}") or {})
            for index, claim in enumerate(claims)
        ]

    def _to_check(self, claim: str, answer: dict) -> ClaimCheck:
        try:
            probability = float(answer.get("noul", 0.0))
        except (TypeError, ValueError):
            probability = 0.0
        return ClaimCheck(
            claim=claim,
            supported=probability >= self.config.claim_threshold,
            score=round(probability, 4),
            checked="noul" in answer,
        )

    async def health(self) -> bool:
        return self._load() is not None


def build_router(config: RouterConfig) -> RouterClient:
    if config.provider == "http":
        return RSIJevHTTPRouter(config)
    if config.provider == "inprocess":
        return RSIJevInProcessRouter(config)
    return MockRouter()

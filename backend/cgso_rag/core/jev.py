"""Jev client — the routing model behind the decision gate.

Jev is not a chat model. It answers typed questions about a `state` and returns an
option with probabilities, via OpenRouter's `Alpha.Decisions` endpoint:

    POST https://openrouter.ai/api/alpha/decisions
    {"model": "typesafe/jev-1.13",
     "questions": {"action": {"type": "choice", "criteria": {...}}},
     "state": {...}}

The gate asks one `choice` question (the four actions). Claim checks ask one
`noul` question (is this claim supported?), whose answer is a probability in
[0, 1] tuned by `jev.claim_threshold`.

Two implementations:

* `MockJev` — deterministic, no key, keeps tests and the offline demo working.
* `HttpJev` — the live endpoint, disk-cached, 2 s timeout, rule fallback on failure.

Nothing in the pipeline depends on Jev being reachable: failures are recorded and
the request still completes.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
from pathlib import Path
from typing import Protocol

import httpx
from diskcache import Cache
from tenacity import retry, retry_if_exception_type, stop_after_attempt, wait_exponential

from cgso_rag.config import JevConfig, get_api_key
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


class JevClient(Protocol):
    name: str

    async def propose(self, state: dict) -> dict[str, float] | None: ...

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck: ...

    async def health(self) -> bool: ...


def _hash01(text: str) -> float:
    digest = hashlib.blake2b(text.encode("utf-8"), digest_size=4).digest()
    return int.from_bytes(digest, "big") / 0xFFFFFFFF


class MockJev:
    """Deterministic, explainable stand-in for the routing model."""

    name = "mock-jev"

    async def propose(self, state: dict) -> dict[str, float]:
        confidence = float(state.get("confidence", 0.5))
        query_class = str(state.get("query_class", "factoid"))
        noise = (_hash01(f"{state.get('question', '')}|{query_class}") - 0.5) * 0.12

        # A softmax-shaped preference: high confidence favours accept, low favours
        # regenerate, with verify/re-retrieve occupying the middle.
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


class HttpJev:
    """Live Jev through OpenRouter's Alpha.Decisions endpoint."""

    name = "http-jev"

    def __init__(
        self,
        config: JevConfig,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.config = config
        self.cache = Cache(str(Path(config.cache_dir)))
        self.api_key = get_api_key(config.api_key_env)
        self.transport = transport
        self.last_error: str | None = None
        # A 402 is a billing state, not a blip: stop hammering the endpoint.
        self._blocked_until: float = 0.0

    async def propose(self, state: dict) -> dict[str, float] | None:
        if self._blocked():
            return None

        cache_key = self._key("propose", state)
        cached = self.cache.get(cache_key)
        if cached is not None:
            return cached

        payload = {
            "model": self.config.model,
            "questions": {
                "action": {
                    "type": "choice",
                    "instructions": (
                        "A retrieval-augmented pipeline has drafted an answer to the question "
                        "in the state. Choose the next action for the decision gate."
                    ),
                    "criteria": ACTION_CRITERIA,
                }
            },
            "state": state,
        }

        data = await self._post(payload)
        if data is None:
            return None

        answer = (data.get("answers") or {}).get("action") or {}
        probabilities = self._probabilities(answer)
        if not probabilities:
            logger.warning("jev returned no usable probabilities: %s", json.dumps(answer)[:200])
            return None

        self.cache.set(cache_key, probabilities)
        return probabilities

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        if self._blocked():
            return ClaimCheck(claim=claim, supported=False, score=0.0)

        cache_key = self._key(
            "claim",
            {"claim": claim, "evidence": [source.id for source in evidence]},
        )
        cached = self.cache.get(cache_key)
        if cached is not None:
            return ClaimCheck.model_validate(cached)

        payload = {
            "model": self.config.model,
            "questions": {
                "claim_support": {
                    "type": "noul",
                    "instructions": (
                        "Is the claim in the state fully supported by the evidence passages? "
                        "Answer true only when every part of the claim is entailed by the evidence."
                    ),
                }
            },
            "state": {
                "claim": claim,
                "evidence": [
                    {"id": source.id, "title": source.title, "text": source.snippet}
                    for source in evidence
                ],
            },
        }

        data = await self._post(payload)
        answer = ((data or {}).get("answers") or {}).get("claim_support") or {}
        try:
            probability = float(answer.get("noul", 0.0))
        except (TypeError, ValueError):
            probability = 0.0

        check = ClaimCheck(
            claim=claim,
            supported=probability >= self.config.claim_threshold,
            score=round(probability, 4),
        )
        if data is not None:
            self.cache.set(cache_key, check.model_dump())
        return check

    async def health(self) -> bool:
        return bool(self.api_key)

    # ------------------------------------------------------------------ helpers

    def _blocked(self) -> bool:
        return time.monotonic() < self._blocked_until

    def _key(self, kind: str, payload: dict) -> str:
        blob = json.dumps(
            {
                "kind": kind,
                "payload": payload,
                "model": self.config.model,
                "endpoint": self.config.decisions_url,
                "template": 2,
            },
            sort_keys=True,
        )
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()

    @staticmethod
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

    @retry(
        retry=retry_if_exception_type((httpx.TransportError, TimeoutError)),
        stop=stop_after_attempt(2),
        wait=wait_exponential(multiplier=0.2, max=1.0),
        reraise=True,
    )
    async def _request(self, payload: dict) -> dict:
        if not self.api_key:
            raise RuntimeError("missing Jev API key")
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        async with httpx.AsyncClient(
            timeout=self.config.timeout_s,
            transport=self.transport,
        ) as client:
            response = await client.post(self.config.decisions_url, json=payload, headers=headers)
            if response.status_code == 402:
                # Account has no credits: a configuration problem, not a transient one.
                raise JevUnavailable(
                    "Jev returned 402 (no OpenRouter credits); add credits or use the rule gate"
                )
            response.raise_for_status()
            return response.json()

    async def _post(self, payload: dict) -> dict | None:
        started = time.perf_counter()
        try:
            return await self._request(payload)
        except JevUnavailable as error:
            self.last_error = str(error)
            self._blocked_until = time.monotonic() + 60.0
            logger.error("jev unavailable: %s", error)
            return None
        except Exception as error:  # noqa: BLE001 - the gate degrades, never fails
            self.last_error = str(error)
            logger.warning(
                "jev call failed after %.0fms: %s",
                (time.perf_counter() - started) * 1000,
                error,
            )
            return None


class JevUnavailable(RuntimeError):
    """Raised when Jev cannot serve the request for a non-transient reason."""


def build_jev(config: JevConfig) -> JevClient:
    if config.provider == "http":
        return HttpJev(config)
    return MockJev()

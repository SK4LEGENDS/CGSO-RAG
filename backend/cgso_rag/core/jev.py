"""Jev client — the routing model behind the decision gate.

Two implementations:

* `MockJev` computes deterministic action probabilities from the pipeline state and
  checks claims by lexical overlap. It keeps the service honest about its
  interface while running with no API key.
* `HttpJev` calls an OpenAI-compatible endpoint, caches every response on disk by
  request hash, and gives up after a short timeout so the gate can fall back to
  the rule-based thresholds.

Nothing in the pipeline depends on Jev being reachable: a failure is recorded and
the request still completes.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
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

        # Short claims need less evidence than long ones; 0.34 is the demo cut-off.
        return ClaimCheck(
            claim=claim,
            supported=best_score >= 0.34,
            evidence_id=best_id,
            score=round(best_score, 3),
        )

    async def health(self) -> bool:
        return True


class HttpJev:
    """OpenAI-compatible routing model with a disk cache and a hard timeout."""

    name = "http-jev"

    def __init__(self, config: JevConfig) -> None:
        self.config = config
        self.cache = Cache(str(Path(config.cache_dir)))
        self.api_key = get_api_key(config.api_key_env)

    async def propose(self, state: dict) -> dict[str, float] | None:
        cache_key = self._key("propose", state)
        cached = self.cache.get(cache_key)
        if cached is not None:
            return cached

        prompt = (
            "You are the routing policy of a retrieval-augmented generation system. "
            "Choose the next action. Reply with JSON only: "
            '{"accept": p, "re-retrieve": p, "verify": p, "regenerate": p}.\n\n'
            f"State:\n{json.dumps(state, indent=2)}"
        )
        content = await self._complete(prompt)
        if content is None:
            return None

        probabilities = self._parse_probabilities(content)
        if probabilities is None:
            logger.warning("jev returned unparseable probabilities: %s", content[:200])
            return None

        self.cache.set(cache_key, probabilities)
        return probabilities

    async def verify_claim(self, claim: str, evidence: list[Source]) -> ClaimCheck:
        cache_key = self._key("claim", {"claim": claim, "evidence": [source.id for source in evidence]})
        cached = self.cache.get(cache_key)
        if cached is not None:
            return ClaimCheck.model_validate(cached)

        passages = "\n".join(f"[{source.id}] {source.snippet}" for source in evidence)
        prompt = (
            "Decide whether the claim is supported by the evidence. "
            'Reply with JSON only: {"supported": true|false, "score": 0..1}.\n\n'
            f"Claim: {claim}\n\nEvidence:\n{passages}"
        )
        content = await self._complete(prompt)
        if content is None:
            return ClaimCheck(claim=claim, supported=False, score=0.0)

        payload = self._parse_json(content)
        if not isinstance(payload, dict):
            return ClaimCheck(claim=claim, supported=False, score=0.0)

        check = ClaimCheck(
            claim=claim,
            supported=bool(payload.get("supported")),
            score=float(payload.get("score") or 0.0),
        )
        self.cache.set(cache_key, check.model_dump())
        return check

    async def health(self) -> bool:
        return bool(self.api_key)

    # ------------------------------------------------------------------ helpers

    def _key(self, kind: str, payload: dict) -> str:
        blob = json.dumps({"kind": kind, "payload": payload, "model": self.config.model}, sort_keys=True)
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()

    @retry(
        retry=retry_if_exception_type((httpx.HTTPError, TimeoutError)),
        stop=stop_after_attempt(2),
        wait=wait_exponential(multiplier=0.2, max=1.0),
        reraise=True,
    )
    async def _post(self, prompt: str) -> str:
        if not self.api_key:
            raise RuntimeError("missing Jev API key")
        payload = {
            "model": self.config.model,
            "messages": [
                {"role": "system", "content": "You are a strict JSON-only routing model."},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0,
            "max_tokens": 200,
        }
        headers = {"Authorization": f"Bearer {self.api_key}"}
        async with httpx.AsyncClient(timeout=self.config.timeout_s) as client:
            response = await client.post(
                f"{self.config.base_url.rstrip('/')}/chat/completions",
                json=payload,
                headers=headers,
            )
            response.raise_for_status()
            body = response.json()
        return body["choices"][0]["message"]["content"]

    async def _complete(self, prompt: str) -> str | None:
        started = time.perf_counter()
        try:
            return await self._post(prompt)
        except Exception as error:  # noqa: BLE001 - the gate degrades, never fails
            logger.warning(
                "jev call failed after %.0fms: %s", (time.perf_counter() - started) * 1000, error
            )
            return None

    @staticmethod
    def _parse_json(content: str) -> dict | list | None:
        match = re.search(r"\{.*\}", content, re.DOTALL)
        if not match:
            return None
        try:
            return json.loads(match.group(0))
        except json.JSONDecodeError:
            return None

    @classmethod
    def _parse_probabilities(cls, content: str) -> dict[str, float] | None:
        payload = cls._parse_json(content)
        if not isinstance(payload, dict):
            return None

        values: dict[str, float] = {}
        for action in ACTIONS:
            raw = payload.get(action)
            if raw is None:
                continue
            try:
                values[action] = max(0.0, float(raw))
            except (TypeError, ValueError):
                continue

        if not values:
            return None
        total = sum(values.values()) or 1.0
        return {action: round(value / total, 4) for action, value in values.items()}


def build_jev(config: JevConfig) -> JevClient:
    if config.provider == "http":
        return HttpJev(config)
    return MockJev()

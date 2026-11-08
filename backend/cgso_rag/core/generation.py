"""Generation providers.

The pipeline talks to an `LLM` implementation, never to a vendor SDK. Three ship:

* `MockLLM`   — deterministic extractive answers with simulated token log-probabilities.
                It keeps the demo and the test-suite runnable with no weights and no GPU.
* `OllamaLLM` — local Qwen3 tiers over the Ollama HTTP API.
* `OpenAILLM` — any OpenAI-compatible endpoint that returns token log-probabilities
                (OpenRouter, vLLM's server, etc.).

Only the provider that returns real log-probabilities can feed a true entropy
trend; the others mark `entropy_source="estimated"` so the paper never reports a
simulated signal as measured.
"""

from __future__ import annotations

import hashlib
import math
import re
from dataclasses import dataclass, field
from typing import Literal, Protocol

import httpx

from cgso_rag.core.types import Generation, Source

Mode = Literal["draft", "variant", "rewrite", "repair"]


class GenerationError(RuntimeError):
    """Provider failure. The pipeline degrades instead of crashing the request."""


@dataclass(slots=True)
class GenerationRequest:
    question: str
    passages: list[Source]
    mode: Mode = "draft"
    max_tokens: int = 400
    temperature: float = 0.0
    variant: int = 0
    supported_claims: list[str] = field(default_factory=list)


class LLM(Protocol):
    name: str

    async def generate(self, request: GenerationRequest) -> Generation: ...


def _hash01(text: str) -> float:
    digest = hashlib.blake2b(text.encode("utf-8"), digest_size=4).digest()
    return int.from_bytes(digest, "big") / 0xFFFFFFFF


def _tokens(text: str) -> list[str]:
    return re.findall(r"\S+\s*", text) or [text]


class MockLLM:
    """Extractive answer synthesis with reproducible pseudo log-probabilities."""

    name = "mock-extractive"

    def __init__(self, model: str = "mock-qwen3") -> None:
        self.model = model

    async def generate(self, request: GenerationRequest) -> Generation:
        if request.mode == "rewrite":
            text = self._rewrite(request.question)
        elif request.mode == "repair":
            text = self._repair(request)
        else:
            text = self._answer(request)

        logprobs = self._pseudo_logprobs(text, request)
        return Generation(
            text=text,
            token_logprobs=logprobs,
            tokens=len(logprobs),
            variant=request.variant,
            entropy_source="estimated",
        )

    # ------------------------------------------------------------------ content

    def _answer(self, request: GenerationRequest) -> str:
        passages = request.passages
        if not passages:
            return (
                "I could not find supporting passages for this question in the current index. "
                "The gate therefore returns the best available answer marked as low confidence."
            )

        selected = self._select(passages, request.variant)
        parts: list[str] = []
        for index, passage in enumerate(selected, start=1):
            snippet = passage.snippet.strip()
            if not snippet:
                continue
            lead = f"According to {passage.title}, " if index == 1 else "The same material adds that "
            sentence = snippet[0].lower() + snippet[1:] if snippet[0].isupper() else snippet
            parts.append(f"{lead}{sentence} [{index}]")

        return " ".join(parts)

    def _select(self, passages: list[Source], variant: int) -> list[Source]:
        count = len(passages)
        if variant == 0:
            return passages[: min(3, count)]
        if variant == 1:
            # Slightly narrower evidence set — models the natural variance of sampling.
            return passages[:1] + passages[2:3]
        return passages[1:][:2] or passages[:1]

    def _rewrite(self, question: str) -> str:
        cleaned = re.sub(
            r"^(why|how|what|who|when|where|which|explain|describe)\s+", "", question.strip(), flags=re.I
        )
        cleaned = re.sub(r"\s+", " ", cleaned).strip(" ?.")
        return f"{cleaned} in the CGSO-RAG pipeline, with retrieved evidence"

    def _repair(self, request: GenerationRequest) -> str:
        claims = request.supported_claims
        if not claims:
            return self._answer(request)
        citations = " ".join(f"[{index}]" for index in range(1, min(3, len(request.passages)) + 1))
        body = " ".join(claim.strip().rstrip(".") + "." for claim in claims)
        return f"{body} {citations}".strip()

    # --------------------------------------------------------------- logprobs

    def _pseudo_logprobs(self, text: str, request: GenerationRequest) -> list[float]:
        tokens = _tokens(text)
        if not tokens:
            return []

        # Base confidence rises with retrieval quality and falls for long answers
        # and for questions with rare entities.
        top_score = request.passages[0].score if request.passages else 0.3
        second_score = request.passages[1].score if len(request.passages) > 1 else top_score
        gap = min(0.35, max(0.0, top_score - second_score))
        base = 0.58 + 0.18 * gap + 0.10 * min(1.0, top_score) - 0.0004 * len(tokens)

        logprobs: list[float] = []
        for index, token in enumerate(tokens):
            progress = index / max(1, len(tokens) - 1)
            drift = 0.10 * progress  # confidence improves as the answer settles
            jitter = (_hash01(f"{request.question}|{token}|{index}") - 0.5) * 0.06
            probability = min(0.995, max(0.05, base + drift + jitter))
            logprobs.append(math.log(probability))
        return logprobs


class OpenAILLM:
    """OpenAI-compatible chat completions with token log-probabilities."""

    name = "openai-compatible"

    def __init__(
        self,
        *,
        base_url: str,
        model: str,
        api_key: str | None,
        timeout_s: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.api_key = api_key
        self.timeout_s = timeout_s

    async def generate(self, request: GenerationRequest) -> Generation:
        if not self.api_key:
            raise GenerationError("missing API key for the openai generation provider")

        prompt = self._prompt(request)
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": "Answer only from the provided passages and cite them as [n]."},
                {"role": "user", "content": prompt},
            ],
            "temperature": request.temperature,
            "max_tokens": request.max_tokens,
            "logprobs": True,
            "top_logprobs": 1,
        }
        headers = {"Authorization": f"Bearer {self.api_key}"}

        try:
            async with httpx.AsyncClient(timeout=self.timeout_s) as client:
                response = await client.post(
                    f"{self.base_url}/chat/completions", json=payload, headers=headers
                )
                response.raise_for_status()
                body = response.json()
        except Exception as error:  # noqa: BLE001 - provider errors are opaque
            raise GenerationError(f"generation request failed: {error}") from error

        choice = body["choices"][0]
        text = choice["message"]["content"]
        content = (choice.get("logprobs") or {}).get("content") or []
        logprobs = [float(item["logprob"]) for item in content if "logprob" in item]

        return Generation(
            text=text,
            token_logprobs=logprobs or [-1.0] * max(1, len(_tokens(text))),
            tokens=len(logprobs) or len(_tokens(text)),
            variant=request.variant,
            entropy_source="logprobs" if logprobs else "estimated",
        )

    @staticmethod
    def _prompt(request: GenerationRequest) -> str:
        passages = "\n\n".join(
            f"[{index}] {source.title} ({source.doc})\n{source.snippet}"
            for index, source in enumerate(request.passages, start=1)
        )
        if request.mode == "rewrite":
            return f"Rewrite this search query to retrieve better evidence:\n{request.question}"
        if request.mode == "repair":
            claims = "\n".join(f"- {claim}" for claim in request.supported_claims)
            return f"Question: {request.question}\n\nSupported claims:\n{claims}\n\nRewrite the answer using only these claims."
        return f"Question: {request.question}\n\nPassages:\n{passages}"


class OllamaLLM:
    """Local Qwen3 tiers served by Ollama.

    Ollama does not expose token log-probabilities, so the entropy signal is marked
    as estimated. Use the OpenAI-compatible provider for a measured ETS.
    """

    name = "ollama"

    def __init__(self, *, base_url: str, model: str, timeout_s: float = 60.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout_s = timeout_s

    async def generate(self, request: GenerationRequest) -> Generation:
        prompt = OpenAILLM._prompt(request)
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": "Answer only from the provided passages and cite them as [n]."},
                {"role": "user", "content": prompt},
            ],
            "stream": False,
            "options": {"temperature": request.temperature, "num_predict": request.max_tokens},
        }

        try:
            async with httpx.AsyncClient(timeout=self.timeout_s) as client:
                response = await client.post(f"{self.base_url}/api/chat", json=payload)
                response.raise_for_status()
                body = response.json()
        except Exception as error:  # noqa: BLE001
            raise GenerationError(f"ollama request failed: {error}") from error

        text = (body.get("message") or {}).get("content", "")
        if not text:
            raise GenerationError("ollama returned an empty completion")

        tokens = _tokens(text)
        return Generation(
            text=text,
            token_logprobs=[-0.5] * len(tokens),
            tokens=len(tokens),
            variant=request.variant,
            entropy_source="estimated",
        )


def build_llm(config) -> LLM:  # noqa: ANN001 - GenerationConfig
    provider = config.provider
    if provider == "ollama":
        return OllamaLLM(base_url=config.ollama_base_url, model=config.model)
    if provider == "openai":
        import os

        return OpenAILLM(
            base_url=config.openai_base_url,
            model=config.model,
            api_key=os.getenv(config.openai_api_key_env),
        )
    return MockLLM(model=config.model)

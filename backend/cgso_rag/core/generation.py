"""Generation providers.

The pipeline talks to an `LLM` implementation, never to a vendor SDK. These ship:

* `MockLLM`   — deterministic extractive answers with simulated token log-probabilities.
                It keeps the demo and the test-suite runnable with no weights and no GPU.
* `LlamaCppLLM` — Pluto V1.0, the project's Reader fine-tuned from Qwen3.5-2B (GGUF), on llama-server,
                with measured token log-probabilities.
* `LocalChatLLM` — any local transformers chat model on CPU.
* `OllamaLLM` — local Qwen3 tiers over the Ollama HTTP API.
* `OpenAILLM` — any OpenAI-compatible endpoint that returns token log-probabilities
                (OpenRouter, vLLM's server, etc.).

Only the provider that returns real log-probabilities can feed a true entropy
trend; the others mark `entropy_source="estimated"` so the paper never reports a
simulated signal as measured.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import math
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal, Protocol

import httpx

from cgso_rag.core.local_server import LocalServer
from cgso_rag.core.types import Generation, Source

Mode = Literal["draft", "variant", "rewrite", "repair"]

logger = logging.getLogger(__name__)


# What Pluto V1.0 says when the passages do not hold the answer (training/README.md).
REFUSAL = "The provided passages do not contain the answer."


def is_refusal(text: str) -> bool:
    """True when the whole draft is the Reader's refusal, not an answer that mentions it."""
    cleaned = re.sub(r"\s*\[\d+\]", "", text).strip().rstrip(".").lower()
    return cleaned == REFUSAL.rstrip(".").lower()


class GenerationError(RuntimeError):
    """Provider failure. The pipeline degrades instead of crashing the request."""


def _provider_failure(provider: str, what: str, started: float, error: Exception) -> GenerationError:
    """Log one provider failure (with latency and HTTP status) and return the error to raise.

    The traceback is logged once, where the request fails; this line adds what only the
    provider knows: which backend, how long it took, and what it answered.
    """
    elapsed_ms = (time.perf_counter() - started) * 1000
    status = error.response.status_code if isinstance(error, httpx.HTTPStatusError) else None
    logger.warning(
        "%s failed after %.0f ms: %s",
        provider,
        elapsed_ms,
        f"{type(error).__name__}: {error}".strip(": "),
        extra={"provider": provider, "http_status": status, "duration_ms": round(elapsed_ms, 1)},
    )
    return GenerationError(f"{what}: {error}")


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

        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_s) as client:
                response = await client.post(
                    f"{self.base_url}/chat/completions", json=payload, headers=headers
                )
                response.raise_for_status()
                body = response.json()
        except Exception as error:  # noqa: BLE001 - provider errors are opaque
            raise _provider_failure("openai-compatible", "generation request failed", started, error) from error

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

        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_s) as client:
                response = await client.post(f"{self.base_url}/api/chat", json=payload)
                response.raise_for_status()
                body = response.json()
        except Exception as error:  # noqa: BLE001
            raise _provider_failure("ollama", "ollama request failed", started, error) from error

        text = (body.get("message") or {}).get("content", "")
        if not text:
            logger.warning("ollama returned an empty completion", extra={"provider": "ollama"})
            raise GenerationError("ollama returned an empty completion")

        tokens = _tokens(text)
        return Generation(
            text=text,
            token_logprobs=[-0.5] * len(tokens),
            tokens=len(tokens),
            variant=request.variant,
            entropy_source="estimated",
        )


QUERY_CLASSES_PROMPT = (
    "Classify the user's question into exactly one label and reply with the label only.\n"
    "simple: arithmetic or a definition that needs no document.\n"
    "factoid: asks for one specific fact, a name, a number or a value.\n"
    "multi-hop: needs several facts combined, or a comparison between things.\n"
    "open-ended: asks for an explanation, reasons, implications or a discussion."
)
QUERY_LABELS = ("simple", "factoid", "multi-hop", "open-ended")


def parse_query_class(reply: str) -> str | None:
    """The first known label that appears in the reply, or None."""
    lowered = reply.strip().lower()
    found = [(lowered.find(label), label) for label in QUERY_LABELS if label in lowered]
    return min(found)[1] if found else None


class LocalChatLLM:
    """A local instruct model on CPU through transformers (Mistral-7B or Qwen2.5 chat models).

    Token log-probabilities come from the model's own scores (`compute_transition_scores`),
    so the entropy-trend signal is measured, not estimated. Draft and rewrite are greedy;
    self-consistency variants sample at `sample_temperature` with a per-variant seed so
    a rerun reproduces them.
    """

    SYSTEM = "Answer only from the provided passages and cite them as [n]."

    def __init__(
        self,
        *,
        path: Path,
        dtype: str = "bfloat16",
        sample_temperature: float = 0.7,
    ) -> None:
        self.path = Path(path)
        self.name = self.path.name
        self.dtype = dtype
        self.sample_temperature = sample_temperature
        self.model = self.name
        self._tokenizer = None
        self._model = None
        self._lock = asyncio.Lock()
        self._load_lock = threading.Lock()  # warm-up thread and first request must not both load

    # ----------------------------------------------------------------- loading

    def warm_up(self) -> None:
        """Load the weights now (called from a background thread at API startup)."""
        self._load()

    def _load(self) -> None:
        with self._load_lock:
            if self._model is None:
                self._load_unlocked()

    def _load_unlocked(self) -> None:
        if not (self.path / "config.json").exists():
            raise GenerationError(
                f"model weights not found in {self.path}; run `python -m scripts.download_model`"
            )
        import torch

        from cgso_rag.core.hf_lock import HF_IMPORT_LOCK

        with HF_IMPORT_LOCK:
            from transformers import AutoModelForCausalLM, AutoTokenizer

        torch_dtype = torch.bfloat16 if self.dtype == "bfloat16" else torch.float32
        started = time.perf_counter()
        self._tokenizer = AutoTokenizer.from_pretrained(str(self.path))
        self._model = AutoModelForCausalLM.from_pretrained(
            str(self.path), dtype=torch_dtype, low_cpu_mem_usage=True
        )
        self._model.eval()
        logger.info("loaded %s (%s) in %.1f s", self.name, self.dtype, time.perf_counter() - started)

    # --------------------------------------------------------------- generate

    async def generate(self, request: GenerationRequest) -> Generation:
        async with self._lock:  # one forward pass at a time on the CPU
            try:
                return await asyncio.to_thread(self._generate_sync, request)
            except GenerationError:
                raise
            except Exception as error:  # noqa: BLE001 - surface as a provider error
                logger.warning("%s generation failed: %s", self.name, error, extra={"provider": "local"})
                raise GenerationError(f"mistral generation failed: {error}") from error

    async def classify(self, question: str) -> str | None:
        """Zero-shot query class with Mistral. Returns None if the reply is not a known label."""
        async with self._lock:
            try:
                return await asyncio.to_thread(self._classify_sync, question)
            except Exception:  # noqa: BLE001 - the classifier must never fail a request
                logger.warning("zero-shot classifier failed; the rule label is used", exc_info=True)
                return None

    def _classify_sync(self, question: str) -> str | None:
        import torch

        self._load()
        assert self._tokenizer is not None and self._model is not None
        messages = [
            {"role": "system", "content": QUERY_CLASSES_PROMPT},
            {"role": "user", "content": question},
        ]
        encoded = self._tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, return_tensors="pt", return_dict=True
        )
        with torch.inference_mode():
            output = self._model.generate(
                encoded["input_ids"], max_new_tokens=8, do_sample=False, temperature=None, top_p=None
            )
        reply = self._tokenizer.decode(output[0, encoded["input_ids"].shape[1]:], skip_special_tokens=True)
        return parse_query_class(reply)

    def _prepare(self, request: GenerationRequest):  # noqa: ANN202
        import torch

        assert self._tokenizer is not None and self._model is not None
        messages = [
            {"role": "system", "content": self.SYSTEM},
            {"role": "user", "content": OpenAILLM._prompt(request)},
        ]
        encoded = self._tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, return_tensors="pt", return_dict=True
        )
        input_ids = encoded["input_ids"]

        sample = request.mode == "variant"
        kwargs: dict = {
            "max_new_tokens": request.max_tokens,
            "return_dict_in_generate": True,
            "output_scores": True,
        }
        if sample:
            torch.manual_seed(request.variant)
            kwargs.update(do_sample=True, temperature=self.sample_temperature, top_p=0.95)
        else:
            kwargs.update(do_sample=False, temperature=None, top_p=None)
        return input_ids, kwargs

    def _finish(self, output, input_ids, request: GenerationRequest) -> Generation:  # noqa: ANN001
        assert self._tokenizer is not None and self._model is not None
        generated = output.sequences[:, input_ids.shape[1]:]
        transition = self._model.compute_transition_scores(
            output.sequences, output.scores, normalize_logits=True
        )[0, : generated.shape[1]]
        logprobs = [float(value) for value in transition.tolist()]
        text = self._tokenizer.decode(generated[0], skip_special_tokens=True).strip()
        return Generation(
            text=text,
            token_logprobs=logprobs,
            tokens=len(logprobs),
            variant=request.variant,
            entropy_source="logprobs",
        )

    def _generate_sync(self, request: GenerationRequest) -> Generation:
        import torch

        self._load()
        input_ids, kwargs = self._prepare(request)
        with torch.inference_mode():
            output = self._model.generate(input_ids, **kwargs)  # type: ignore[union-attr]
        return self._finish(output, input_ids, request)

    async def generate_stream(self, request: GenerationRequest):  # noqa: ANN201
        """Yield text chunks as they are generated, then the final Generation.

        The model runs in a worker thread; a TextIteratorStreamer hands its tokens to
        this coroutine, so the first words reach the caller while the rest is still
        being computed. Holds the same lock as `generate`.
        """
        import threading

        from cgso_rag.core.hf_lock import HF_IMPORT_LOCK

        with HF_IMPORT_LOCK:
            from transformers import TextIteratorStreamer

        async with self._lock:
            await asyncio.to_thread(self._load)
            input_ids, kwargs = self._prepare(request)
            streamer = TextIteratorStreamer(self._tokenizer, skip_prompt=True, skip_special_tokens=True)  # type: ignore[arg-type]
            outcome: dict = {}

            def run() -> None:
                import torch

                try:
                    with torch.inference_mode():
                        outcome["output"] = self._model.generate(input_ids, streamer=streamer, **kwargs)  # type: ignore[union-attr]
                except Exception as error:  # noqa: BLE001 - re-raised in the caller
                    outcome["error"] = error
                    streamer.end()

            thread = threading.Thread(target=run, daemon=True)
            thread.start()
            chunks = iter(streamer)
            while True:
                chunk = await asyncio.to_thread(next, chunks, None)
                if chunk is None:
                    break
                yield chunk
            thread.join()
            if "error" in outcome:
                raise GenerationError(f"mistral generation failed: {outcome['error']}") from outcome["error"]
            yield self._finish(outcome["output"], input_ids, request)


MistralLLM = LocalChatLLM  # the class serves any local chat model; the name stays for old imports


_SENTENCE_BREAK = re.compile(r"(?<=[.!?])\s+")


def drop_repeated_sentences(text: str) -> str:
    """Cut a looping answer at the point where a sentence comes back a second time.

    Each line is checked on its own, so a list keeps its structure. A sentence that has
    already appeared (citations ignored) is dropped, and the answer stops at the first
    sentence seen twice before: past that point the model is repeating, not answering.
    """
    seen: dict[str, int] = {}
    out_lines = []
    for line in text.splitlines():
        kept = []
        for sentence in _SENTENCE_BREAK.split(line.strip()):
            key = re.sub(r"\s*\[\d+\]", "", sentence).strip(" .!?").lower()
            if not key:
                continue
            seen[key] = seen.get(key, 0) + 1
            if seen[key] == 1:
                kept.append(sentence)
            elif seen[key] >= 3:
                if kept:
                    out_lines.append(" ".join(kept))
                return "\n".join(out_lines)
        if kept:
            out_lines.append(" ".join(kept))
    return "\n".join(out_lines)


def _logprobs_of(choice: dict) -> list[float]:
    content = (choice.get("logprobs") or {}).get("content") or []
    return [float(item["logprob"]) for item in content if "logprob" in item]


class LlamaCppLLM:
    """Pluto V1.0 (a GGUF file) served by llama.cpp's `llama-server`.

    Speaks llama-server's OpenAI-compatible API with token log-probabilities, so the
    entropy signal is measured. The prompt is the one the Reader was fine-tuned on
    (`LocalChatLLM.SYSTEM` + `OpenAILLM._prompt`), rendered by the chat template embedded
    in the GGUF with thinking disabled. At most `max_passages` passages are sent, the
    number the Reader saw in training; citation [n] still points at `passages[n-1]`.

    If `server_path` is set, `warm_up` starts llama-server itself when nothing answers
    at `base_url`, and stops it when the API exits.
    """

    def __init__(
        self,
        *,
        base_url: str,
        model_path: Path | None = None,
        server_path: Path | None = None,
        gpu_layers: int = 99,
        context: int = 4096,
        max_passages: int | None = 3,
        sample_temperature: float = 0.7,
        timeout_s: float = 60.0,
        startup_timeout_s: float = 120.0,
        transport: httpx.AsyncBaseTransport | None = None,  # tests
        name: str | None = None,  # shown with each answer; defaults to the GGUF file name
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model_path = model_path
        self.server_path = server_path
        self.gpu_layers = gpu_layers
        self.context = context
        self.max_passages = max_passages
        self.sample_temperature = sample_temperature
        self.timeout_s = timeout_s
        self.startup_timeout_s = startup_timeout_s
        self.transport = transport
        self.name = name or (model_path.stem if model_path else "llama.cpp")
        self.model = self.name
        self._server = LocalServer(
            name="llama-server",
            base_url=self.base_url,
            command=self.server_command() if server_path else None,
            log_path=Path(server_path).parent / "llama-server.log" if server_path else None,
            startup_timeout_s=startup_timeout_s,
            error=GenerationError,
        )

    # ----------------------------------------------------------------- server

    def server_command(self) -> list[str]:
        from urllib.parse import urlparse

        url = urlparse(self.base_url)
        return [
            str(self.server_path),
            "-m", str(self.model_path),
            "--host", url.hostname or "127.0.0.1",
            "--port", str(url.port or 8089),
            "-ngl", str(self.gpu_layers),
            "-c", str(self.context),
            "--jinja",
        ]

    def warm_up(self) -> None:
        """Make sure a server answers (starting one if configured), then load the weights."""
        if self.server_path is not None and not self._server.healthy():
            for path, what in ((self.server_path, "llama-server"), (self.model_path, "GGUF model")):
                if path is None or not Path(path).exists():
                    raise GenerationError(f"{what} not found: {path}; see training/README.md")
        self._server.ensure_running()

    # --------------------------------------------------------------- generate

    def payload(self, request: GenerationRequest, *, stream: bool = False) -> dict:
        passages = request.passages[: self.max_passages] if self.max_passages else request.passages
        trimmed = GenerationRequest(
            question=request.question,
            passages=passages,
            mode=request.mode,
            supported_claims=request.supported_claims,
        )
        sample = request.mode == "variant"
        body: dict = {
            "messages": [
                {"role": "system", "content": LocalChatLLM.SYSTEM},
                {"role": "user", "content": OpenAILLM._prompt(trimmed)},
            ],
            "max_tokens": request.max_tokens,
            "temperature": self.sample_temperature if sample else 0.0,
            "logprobs": True,
            "top_logprobs": 1,
            "chat_template_kwargs": {"enable_thinking": False},
            "stream": stream,
            # No repetition penalty (DRY, repeat_penalty): llama.cpp counts the prompt too, so
            # it punishes copying from the passages, which is the Reader's job. It cut
            # "0.40 times ETS plus 0.35 times SCS ..." short. Loops are removed afterwards by
            # `drop_repeated_sentences`, which looks at the answer only.
        }
        if sample:
            body.update(top_p=0.95, seed=request.variant)
        return body

    def _generation(self, text: str, logprobs: list[float], request: GenerationRequest) -> Generation:
        text = drop_repeated_sentences(text.strip())
        if not text:
            logger.warning("llama-server returned an empty completion", extra={"provider": "llama-server"})
            raise GenerationError("llama-server returned an empty completion")
        return Generation(
            text=text,
            token_logprobs=logprobs or [-1.0] * max(1, len(_tokens(text))),
            tokens=len(logprobs) or len(_tokens(text)),
            variant=request.variant,
            entropy_source="logprobs" if logprobs else "estimated",
        )

    async def generate(self, request: GenerationRequest) -> Generation:
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_s, transport=self.transport) as client:
                response = await client.post(f"{self.base_url}/v1/chat/completions", json=self.payload(request))
                response.raise_for_status()
                choice = response.json()["choices"][0]
        except Exception as error:  # noqa: BLE001 - provider errors are opaque
            raise _provider_failure("llama-server", "llama.cpp request failed", started, error) from error
        return self._generation(choice["message"].get("content") or "", _logprobs_of(choice), request)

    async def generate_stream(self, request: GenerationRequest):  # noqa: ANN201
        """Yield text chunks from llama-server's SSE stream, then the final Generation."""
        import json

        parts: list[str] = []
        logprobs: list[float] = []
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=self.timeout_s, transport=self.transport) as client:
                async with client.stream(
                    "POST", f"{self.base_url}/v1/chat/completions", json=self.payload(request, stream=True)
                ) as response:
                    response.raise_for_status()
                    async for line in response.aiter_lines():
                        if not line.startswith("data: ") or line == "data: [DONE]":
                            continue
                        choices = json.loads(line[6:]).get("choices") or []
                        if not choices:
                            continue
                        logprobs += _logprobs_of(choices[0])
                        chunk = (choices[0].get("delta") or {}).get("content")
                        if chunk:
                            parts.append(chunk)
                            yield chunk
        except Exception as error:  # noqa: BLE001
            raise _provider_failure("llama-server", "llama.cpp stream failed", started, error) from error
        yield self._generation("".join(parts), logprobs, request)


def build_llm(config) -> LLM:  # noqa: ANN001 - GenerationConfig
    provider = config.provider
    if provider in ("mistral", "local"):
        from cgso_rag.config import BACKEND_ROOT

        raw = config.mistral_path if provider == "mistral" else config.local_path
        path = Path(raw)
        return LocalChatLLM(
            path=path if path.is_absolute() else BACKEND_ROOT / path,
            dtype=config.mistral_dtype,
            sample_temperature=config.mistral_sample_temperature,
        )
    if provider == "llamacpp":
        from cgso_rag.config import BACKEND_ROOT

        def resolve(raw: str | None) -> Path | None:
            if not raw:
                return None
            path = Path(raw)
            return path if path.is_absolute() else BACKEND_ROOT / path

        return LlamaCppLLM(
            base_url=config.llamacpp_base_url,
            model_path=resolve(config.llamacpp_model_path),
            server_path=resolve(config.llamacpp_server_path),
            gpu_layers=config.llamacpp_gpu_layers,
            context=config.llamacpp_context,
            max_passages=config.llamacpp_max_passages,
            sample_temperature=config.mistral_sample_temperature,
            name=config.llamacpp_model_name,
        )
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

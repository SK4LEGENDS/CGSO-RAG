"""Live NCM summaries: routing, the HTTP client and server handler, and the verify-or-fallback rule."""

from __future__ import annotations

import json

import httpx
import pytest

from cgso_rag.core.ncm import MODEL_NAME, NCMClient, NCMError, NCMSummary, wants_summary
from cgso_rag.core.types import ClaimCheck


@pytest.mark.parametrize(
    "question",
    [
        "What is this document about?",
        "what's the document about",
        "Summarize this report.",
        "Give me a summary of the passages",
        "What are the main points?",
        "Can you give an overview?",
    ],
)
def test_overview_questions_go_to_ncm(question: str) -> None:
    assert wants_summary(question)


@pytest.mark.parametrize(
    "question",
    ["Who is the chairperson?", "How many solar panels does the plant have?", "What does C equal?"],
)
def test_fact_questions_go_to_the_reader(question: str) -> None:
    assert not wants_summary(question)


async def test_client_reads_the_server_reply() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/summarize" and json.loads(request.content)["text"] == "doc"
        return httpx.Response(200, json={"summary": " A cooperative runs a solar plant. ", "seconds": 3.1,
                                         "input_tokens": 480, "truncated": False})

    client = NCMClient(base_url="http://ncm.test", transport=httpx.MockTransport(handler))
    summary = await client.summarise("doc")
    assert summary == NCMSummary("A cooperative runs a solar plant.", 3.1, 480, False)


async def test_client_errors_are_ncm_errors() -> None:
    client = NCMClient(base_url="http://ncm.test", transport=httpx.MockTransport(lambda r: httpx.Response(500)))
    with pytest.raises(NCMError):
        await client.summarise("doc")


def test_server_handler_validates_and_summarises() -> None:
    from scripts.ncm_server import handle_summarize

    class FakeSummariser:
        def summarise(self, text: str):  # noqa: ANN202
            return NCMSummary(f"summary of {len(text)} chars", 0.5, 7, False)

    assert handle_summarize(FakeSummariser(), b"not json")[0] == 400
    assert handle_summarize(FakeSummariser(), b'{"text": "  "}')[0] == 400
    status, body = handle_summarize(FakeSummariser(), b'{"text": "hello"}')
    assert status == 200 and body["summary"] == "summary of 5 chars" and body["input_tokens"] == 7


# ------------------------------------------------------------------ pipeline


class FakeNCM:
    """Returns `text`, or by default the first sentence of the passages (a faithful summary)."""

    def __init__(self, text: str | None = None, fail: bool = False) -> None:
        self.text, self.fail, self.calls = text, fail, 0

    async def summarise(self, text: str) -> NCMSummary:
        self.calls += 1
        if self.fail:
            raise NCMError("server down")
        summary = self.text or text.split(". ")[0].rstrip(".") + "."
        self.last = summary
        return NCMSummary(summary, 3.2, 480, False)


def _router_says(pipeline, supported: bool, checked: bool = True) -> None:  # noqa: ANN001
    async def verify_claim(claim, evidence):  # noqa: ANN001, ANN202
        return ClaimCheck(claim=claim, supported=supported, score=0.82 if supported else 0.1, checked=checked)

    pipeline.router.verify_claim = verify_claim


async def test_verified_ncm_summary_is_the_answer(components) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM()
    _router_says(pipeline, supported=True)
    result = await pipeline.run("What is this document about?")

    assert result.answer == pipeline.ncm.last
    assert result.model == MODEL_NAME and result.action == "accept"
    assert result.confidence == pytest.approx(0.82)
    ids = [step.id for step in result.trace]
    assert "ncm" in ids and "draft" not in ids  # the Reader was never asked
    assert result.cost.llm_calls == 0


async def test_unsupported_ncm_summary_falls_back_to_the_reader(components) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM()
    _router_says(pipeline, supported=False)
    result = await pipeline.run("What is this document about?")

    assert result.model != MODEL_NAME and result.cost.llm_calls >= 1
    assert any("NCM draft rejected" in note for note in result.notes)
    ncm_step = next(step for step in result.trace if step.id == "ncm")
    assert "not supported" in ncm_step.detail and "Reader" in ncm_step.detail


async def test_ncm_summary_needs_more_than_the_usual_claim_score(components) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM()

    async def lukewarm(claim, evidence):  # noqa: ANN001, ANN202
        return ClaimCheck(claim=claim, supported=True, score=0.68, checked=True)

    pipeline.router.verify_claim = lukewarm  # passes the 0.5 claim bar, not NCM's 0.8
    result = await pipeline.run("What is this document about?")
    assert result.model != MODEL_NAME


@pytest.mark.parametrize(
    ("summary", "reason"),
    [
        ("A company that developed practical ways to identify and identified image images.", "repeats itself"),
        ("Authorities in Delhi run the largest solar plant.", "of its words are in the passages"),
    ],
)
async def test_garbled_or_foreign_ncm_summaries_never_reach_rsi_jev(components, summary: str, reason: str) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM(text=summary)
    calls = []

    async def verify_claim(claim, evidence):  # noqa: ANN001, ANN202
        calls.append(claim)
        return ClaimCheck(claim=claim, supported=True, score=0.99, checked=True)

    pipeline.router.verify_claim = verify_claim
    result = await pipeline.run("What is this document about?")
    assert result.model != MODEL_NAME and summary not in calls
    ncm_step = next(step for step in result.trace if step.id == "ncm")
    assert reason in ncm_step.detail


def test_summary_check_accepts_a_faithful_summary() -> None:
    from cgso_rag.core.ncm import summary_problem

    passages = "This project presents a web-based object detection system using React, Flask, and YOLO."
    assert summary_problem("A web-based system detects objects using YOLO.", passages, 0.8) is None


async def test_unchecked_ncm_summary_is_never_shown(components) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM()
    _router_says(pipeline, supported=True, checked=False)  # RSI-Jev could not answer
    result = await pipeline.run("Summarize the documents.")
    assert result.model != MODEL_NAME


async def test_ncm_failure_and_fact_questions_use_the_reader(components) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM(fail=True)
    result = await pipeline.run("What is this document about?")
    assert result.model != MODEL_NAME and any("NCM unavailable" in note for note in result.notes)

    pipeline.ncm = FakeNCM()
    await pipeline.run("What is the retrieval similarity gap?")
    assert pipeline.ncm.calls == 0


async def test_too_little_text_skips_ncm(components) -> None:
    pipeline = components.pipeline
    pipeline.ncm = FakeNCM()
    pipeline.config.ncm.min_document_chars = 10**6
    result = await pipeline.run("What is this document about?")
    assert pipeline.ncm.calls == 0 and result.model != MODEL_NAME

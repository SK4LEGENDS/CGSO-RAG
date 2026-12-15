"""When Verify confirms no claim of the draft, another answer RSI-Jev confirms is shown instead."""

from __future__ import annotations

from cgso_rag.config import Thresholds
from cgso_rag.core.pipeline import Budget
from cgso_rag.core.types import ClaimCheck, Generation

WRONG = "North recorded the highest AeroFan Mini sales in September with 640 units [1]."
RIGHT = "South recorded the highest AeroFan Mini sales in September with 980 units [1]."
QUESTION = "Which region recorded the highest AeroFan Mini sales in September?"
VERIFY_ONLY = Thresholds(high=0.99, mid=0.98, low=0.0)  # verify and regenerate allowed, nothing else


class ScriptedLLM:
    """Draft and samples come from fixed lists; logprobs are low so SCS is always sampled."""

    name = "scripted"
    model = "Pluto V1.0"

    def __init__(self, draft: str, variants: list[str]) -> None:
        self.draft = draft
        self.variants = variants
        self.calls: list[str] = []

    async def generate(self, request):  # noqa: ANN001, ANN201
        self.calls.append(request.mode)
        text = self.draft if request.mode == "draft" else self.variants[(request.variant - 1) % len(self.variants)]
        return Generation(text=text, token_logprobs=[-2.0] * 12, tokens=12, variant=request.variant)


class SouthRouter:
    """Asks for verify and supports only claims that name the South region."""

    name = "south"

    def __init__(self) -> None:
        self.checked: list[str] = []

    async def propose(self, state):  # noqa: ANN001, ANN201
        return {"verify": 1.0}

    async def verify_claim(self, claim, evidence):  # noqa: ANN001, ANN201
        self.checked.append(claim)
        supported = "South" in claim
        return ClaimCheck(claim=claim, supported=supported, score=0.9 if supported else 0.1)

    async def health(self):  # noqa: ANN201
        return True


async def _run(components, draft: str, variants: list[str]):  # noqa: ANN001, ANN202
    llm = ScriptedLLM(draft, variants)
    components.pipeline.llm = llm
    components.pipeline.router = SouthRouter()
    components.config.confidence.scs_samples = 3
    result = await components.pipeline.run(QUESTION, threshold_override=VERIFY_ONLY, force_retrieval=True)
    return result, llm


async def test_verified_sample_replaces_an_unconfirmed_draft(components) -> None:
    result, llm = await _run(components, WRONG, [WRONG, RIGHT])
    assert result.action == "verify"
    assert result.answer == RIGHT
    assert result.unverified is False
    assert any(claim.supported for claim in result.claims)
    assert any("another answer that RSI-Jev confirms" in note for note in result.notes)
    assert any(step.id == "retry" for step in result.trace)
    assert llm.calls.count("variant") == 2  # the SCS samples are reused, none are added


async def test_draft_stays_unverified_when_no_sample_is_confirmed(components) -> None:
    other_wrong = "West recorded the highest AeroFan Mini sales in September with 450 units [1]."
    result, _ = await _run(components, WRONG, [other_wrong, WRONG])
    assert result.answer == WRONG
    assert result.unverified is True
    assert any("shown unverified" in note for note in result.notes)
    assert not any(step.id == "retry" for step in result.trace)


async def test_refusing_samples_are_not_candidates(components) -> None:
    result, _ = await _run(components, WRONG, ["The provided passages do not contain the answer."])
    assert result.answer == WRONG
    assert result.unverified is True


async def test_unsupported_sentences_of_the_chosen_sample_are_removed(components) -> None:
    mixed = RIGHT + " North came second with 640 units [1]."
    result, _ = await _run(components, WRONG, [mixed])
    assert result.answer == RIGHT
    assert any("1 unsupported claim(s) removed" in note for note in result.notes)


async def test_samples_are_drawn_when_scs_was_skipped(components) -> None:
    llm = ScriptedLLM(WRONG, [RIGHT])
    pipeline = components.pipeline
    pipeline.llm = llm
    pipeline.router = SouthRouter()
    components.config.confidence.scs_samples = 3
    budget = Budget(max_retrievals=2, max_regenerations=1, max_llm_calls=6, deadline_ms=15000)
    sources = components.retriever.search(QUESTION, top_k=3).sources
    notes: list[str] = []
    found = await pipeline._verified_alternative(QUESTION, WRONG, [], sources, budget, notes.append)
    assert found is not None
    assert found[0] == RIGHT
    assert llm.calls == ["variant"]  # the first sample is confirmed, so no second one is drawn
    assert budget.llm_calls == 1


async def test_no_samples_are_drawn_without_llm_budget(components) -> None:
    llm = ScriptedLLM(WRONG, [RIGHT])
    components.pipeline.llm = llm
    components.pipeline.router = SouthRouter()
    budget = Budget(max_retrievals=2, max_regenerations=1, max_llm_calls=1, deadline_ms=15000)
    budget.llm_calls = 1
    notes: list[str] = []
    found = await components.pipeline._verified_alternative(QUESTION, WRONG, [], [], budget, notes.append)
    assert found is None
    assert llm.calls == []
    assert any("cut short by the budget" in note for note in notes)


async def test_sample_whose_answer_is_unconfirmed_is_not_cut_to_a_side_remark(components) -> None:
    # The 2026-12-15 failure: only the side sentence was confirmed, so the answer was removed.
    side = "The South region had a warehouse closure during the month [2]."
    sample = "West recorded the highest AeroFan Mini sales in September with 450 units [1]. " + side
    result, _ = await _run(components, WRONG, [sample])
    assert result.answer == WRONG
    assert result.unverified is True


async def test_draft_whose_answer_is_rejected_is_not_repaired_to_a_side_remark(components) -> None:
    side = "The South region also sold 1420 units in August [1]."
    result, _ = await _run(components, WRONG + " " + side, [RIGHT])
    assert result.answer == RIGHT  # the retry finds the sample whose answer is confirmed
    assert not any(note.startswith("answer repaired") for note in result.notes)


async def test_supported_answer_keeps_ordinary_repair(components) -> None:
    extra = "North came second with 640 units [1]."
    result, _ = await _run(components, RIGHT + " " + extra, [WRONG])
    assert result.answer == RIGHT
    assert any(note.startswith("answer repaired: 1") for note in result.notes)
    assert not any(step.id == "retry" for step in result.trace)

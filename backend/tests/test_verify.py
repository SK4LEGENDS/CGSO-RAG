"""Claim verification: an unavailable checker must not rewrite the answer."""

from __future__ import annotations

from cgso_rag.config import RouterConfig
from cgso_rag.core.rsi_jev import RSIJevHTTPRouter
from cgso_rag.core.types import ClaimCheck, Source

SOURCE = Source(id="s1", title="Gate", doc="a.md", snippet="The gate uses RSI-Jev.", score=0.9)


async def test_unreachable_router_marks_claims_unchecked(tmp_path) -> None:
    config = RouterConfig(provider="http", base_url="http://rsi-jev.test:1", cache_dir=str(tmp_path / "c"))
    router = RSIJevHTTPRouter(config)
    router._blocked_until = 10**12  # simulate the breaker being open
    check = await router.verify_claim("The gate uses RSI-Jev.", [SOURCE])
    assert check.checked is False


def test_claim_check_defaults_to_checked() -> None:
    assert ClaimCheck(claim="x", supported=True).checked is True


async def test_verify_branch_keeps_answer_when_checker_is_down(components) -> None:
    class DownRouter:
        name = "down"

        async def propose(self, state):  # noqa: ANN001
            return {"verify": 1.0}

        async def verify_claim(self, claim, evidence):  # noqa: ANN001
            return ClaimCheck(claim=claim, supported=False, checked=False)

        async def health(self):  # noqa: ANN201
            return False

    calls = {"repair": 0}
    original = components.pipeline.llm

    class CountingLLM:
        name = original.name
        model = original.model

        async def generate(self, request):  # noqa: ANN001
            if request.mode == "repair":
                calls["repair"] += 1
            return await original.generate(request)

    components.pipeline.router = DownRouter()
    components.pipeline.llm = CountingLLM()
    components.config.budgets.max_regenerations = 0
    result = await components.pipeline.run("What is the composite confidence estimator?")
    if result.action == "verify":
        assert calls["repair"] == 0
        assert any("could not be checked" in note for note in result.notes)

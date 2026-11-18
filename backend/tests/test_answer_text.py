"""Answer splitting for verification, trimming of length-limited drafts, passage overlap."""

from __future__ import annotations

from cgso_rag.core.pipeline import join_pieces, split_answer, split_claims, trim_to_sentence
from cgso_rag.core.retrieval import passages_overlap
from cgso_rag.core.types import Document


def test_bullets_and_lead_ins_are_not_claims() -> None:
    answer = "The document discusses these points:\n- The system should include image validation.\n- Short."
    claims = split_claims(answer)
    assert claims == ["The system should include image validation."]


def test_rejected_sentence_is_removed_and_structure_kept() -> None:
    answer = "First claim is supported here.\n- Second claim is invented by the model.\n- Third claim is supported here."
    pieces = split_answer(answer)
    rejected = {i for i, p in enumerate(pieces) if p.claim and "invented" in p.claim}
    rebuilt = join_pieces(pieces, rejected)
    assert "invented" not in rebuilt
    assert rebuilt.splitlines() == ["First claim is supported here.", "- Third claim is supported here."]


def test_citations_and_markup_are_stripped_from_claims() -> None:
    claims = split_claims("**Entropy trend** tracks uncertainty over time [1].")
    assert claims == ["Entropy trend tracks uncertainty over time."]


def test_truncated_draft_is_trimmed_to_last_full_sentence() -> None:
    text = "The gate picks an action. The answer is then checked against the sources. It was cut off mid"
    assert trim_to_sentence(text) == "The gate picks an action. The answer is then checked against the sources."


def test_short_fragment_is_not_trimmed_away() -> None:
    # Cutting back to "Yes." would discard almost the whole draft, so the draft is kept.
    text = "Yes. Then a long unfinished thought that goes on and on"
    assert trim_to_sentence(text) == text


def test_neighbouring_passages_are_recognised_as_overlapping() -> None:
    first = Document(id="1", title="t", doc="d", text="w", raw="Alpha beta. Gamma delta.", core="Alpha beta.")
    second = Document(id="2", title="t", doc="d", text="w", raw="Gamma delta. Epsilon.", core="Gamma delta.")
    other = Document(id="3", title="t", doc="d", text="w", raw="Unrelated sentence here.", core="Unrelated sentence here.")
    assert passages_overlap(first, second)
    assert not passages_overlap(first, other)

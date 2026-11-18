from __future__ import annotations

import importlib.util
from pathlib import Path

from cgso_rag.training import sft

_SPEC = importlib.util.spec_from_file_location(
    "train_reader", Path(__file__).resolve().parents[1] / "training" / "train_reader.py"
)
train_reader = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(train_reader)  # type: ignore[union-attr]


def test_refusal_text_matches_the_data_builder() -> None:
    assert train_reader.REFUSAL == sft.REFUSAL


def test_score_answer_and_citation() -> None:
    result = train_reader.score("Leeds [1][3].", "Leeds [1][3].")
    assert result == {"refusal_correct": True, "answer_match": True, "citation_match": True, "answerable": True}
    wrong_cite = train_reader.score("Leeds [2].", "Leeds [1][3].")
    assert wrong_cite["answer_match"] and not wrong_cite["citation_match"]


def test_score_refusals() -> None:
    assert train_reader.score(sft.REFUSAL, sft.REFUSAL)["refusal_correct"]
    guessed = train_reader.score("Paris [1].", sft.REFUSAL)
    assert not guessed["refusal_correct"] and not guessed["answer_match"]

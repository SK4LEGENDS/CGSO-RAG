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
    assert result == {
        "refusal_correct": True, "answer_match": True, "citation_match": True, "answerable": True,
        "long": False, "long_f1": None, "gold_match": None,
    }
    wrong_cite = train_reader.score("Leeds [2].", "Leeds [1][3].")
    assert wrong_cite["answer_match"] and not wrong_cite["citation_match"]


def test_score_refusals() -> None:
    assert train_reader.score(sft.REFUSAL, sft.REFUSAL)["refusal_correct"]
    guessed = train_reader.score("Paris [1].", sft.REFUSAL)
    assert not guessed["refusal_correct"] and not guessed["answer_match"]


def test_long_answers_are_scored_by_word_overlap() -> None:
    reference = "The cooperative runs a solar plant near the station [1]. It sells spare power to the grid [2]."
    close = "The cooperative runs a solar plant by the station [1]. It sells extra power to the grid [2]."
    result = train_reader.score(close, reference)
    assert result["long"] and not result["answer_match"]
    assert 0.8 < result["long_f1"] < 1.0 and result["citation_match"]
    assert train_reader.score("Something else entirely.", reference)["long_f1"] == 0.0


def test_full_answers_are_checked_for_the_gold_fact() -> None:
    reference = "The plant has 3,200 solar panels on 6 acres near the railway station [2]."
    result = train_reader.score("It has 3,200 solar panels on six acres [2].", reference, gold="3,200 solar panels")
    assert result["gold_match"] is True
    assert train_reader.score("It has many panels [2].", reference, gold="3,200 solar panels")["gold_match"] is False
    assert train_reader.score("x [1].", reference)["gold_match"] is None

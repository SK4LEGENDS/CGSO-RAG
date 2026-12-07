"""Round-3 reasoning sets: converters, loading and the teacher-answer filter for them."""

from __future__ import annotations

import json

from cgso_rag.training.reasoning_sets import (
    from_boolq,
    from_drop,
    from_glaive_rag,
    from_musique,
    from_neural_rag,
    from_qasper,
    load_reasoning_sets,
)
from cgso_rag.training.sft import check_teacher_answer, to_messages

PASSAGE = (
    "The Lions scored first with a 23-yard field goal by Jason Hanson. The Buccaneers tied it with a "
    "38-yard field goal by Connor Barth. Hanson then kicked two more field goals before halftime."
)
OTHER = "Python uses indentation to mark blocks of code. The if, elif and else keywords choose a branch."


def _valid(record: dict) -> None:
    assert 1 <= len(record["passages"]) <= 3
    assert all(0 <= i < len(record["passages"]) for i in record["cited"])
    assert to_messages(record)["messages"][1]["content"].startswith("Question:")


def test_drop_keeps_every_span_and_cites_its_own_passage() -> None:
    rows = [
        {"query_id": "q1", "passage": PASSAGE, "question": "How many field goals did Hanson kick?",
         "answers_spans": {"spans": ["3"], "types": ["number"]}},
        {"query_id": "q2", "passage": OTHER, "question": "Which keywords choose a branch?",
         "answers_spans": {"spans": ["if", "elif"], "types": ["span", "span"]}},
    ]
    records = list(from_drop(rows, seed=1))
    assert [r["answers"][0] for r in records] == ["3", "if, elif"]
    assert records[1]["spans"] == ["if", "elif"]
    for record in records:
        _valid(record)
        cited_text = " ".join(record["passages"][i]["text"] for i in record["cited"])
        assert cited_text.startswith(("The Lions", "Python"))


def test_boolq_becomes_a_question_with_a_yes_or_no_answer() -> None:
    record = next(from_boolq([{"question": "is python indented", "answer": True, "passage": OTHER}]))
    assert record["question"] == "Is python indented?" and record["answers"] == ["yes"]
    _valid(record)


def test_musique_uses_the_supporting_paragraphs() -> None:
    row = {
        "id": "2hop__1", "question": "Who kicked for the team that scored first?", "answer": "Jason Hanson",
        "answerable": True,
        "paragraphs": [
            {"idx": 0, "title": "Game", "paragraph_text": PASSAGE, "is_supporting": True},
            {"idx": 1, "title": "Lions", "paragraph_text": "The Lions are a team from Detroit.", "is_supporting": True},
            {"idx": 2, "title": "Python", "paragraph_text": OTHER, "is_supporting": False},
        ],
    }
    record = next(from_musique([row]))
    assert len(record["cited"]) == 2 and {record["passages"][i]["title"] for i in record["cited"]} == {"Game", "Lions"}
    _valid(record)


def _paper() -> dict:
    paragraphs = [" ".join([f"Paragraph {i} describes experiment {i} on sentiment data with several models."] * 3)
                  for i in range(5)]
    return {"p1": {
        "title": "A study", "full_text": [{"section_name": "Intro", "paragraphs": paragraphs}],
        "qas": [
            {"question": "Which data is used?", "question_id": "a",
             "answers": [{"answer": {"unanswerable": False, "extractive_spans": ["sentiment data"], "yes_no": None,
                                     "free_form_answer": "", "evidence": [paragraphs[2]]}}]},
            {"question": "What GPU was used?", "question_id": "b",
             "answers": [{"answer": {"unanswerable": True, "extractive_spans": [], "yes_no": None,
                                     "free_form_answer": "", "evidence": []}}]},
        ],
    }}


def test_qasper_gives_evidence_passages_and_on_topic_refusals() -> None:
    answerable, refusal = list(from_qasper(_paper(), seed=3))
    assert answerable["answers"] == ["sentiment data"] and len(answerable["cited"]) == 1
    assert "Paragraph 2" in answerable["passages"][answerable["cited"][0]]["text"]
    assert refusal["answers"] == [] and refusal["cited"] == [] and len(refusal["passages"]) == 3
    _valid(answerable)


def test_glaive_keeps_grounded_answers_and_strips_citation_tags() -> None:
    documents = "Document:0\n\nTitle: Kicks\n\nText: " + PASSAGE + "\n\nDocument:1\n\nTitle: Code\n\nText: " + OTHER
    rows = [
        {"documents": documents, "question": "Who kicked first?", "answer_mode": "Grounded",
         "answer": "Cited Documents: 0\nAnswer: <co:0>Jason Hanson kicked first</co>."},
        {"documents": documents, "question": "Who kicked first?", "answer_mode": "Mixed",
         "answer": "Cited Documents: 0\nAnswer: Hanson."},
    ]
    records = list(from_glaive_rag(rows))
    assert len(records) == 1 and records[0]["answers"] == ["Jason Hanson kicked first."]
    assert records[0]["passages"][records[0]["cited"][0]]["title"] == "Kicks"


def test_neural_rag_skips_pages_longer_than_three_passages() -> None:
    long_page = " ".join([PASSAGE] * 20)
    rows = [{"context": OTHER, "question": "How are blocks marked?", "answer": "By indentation."},
            {"context": long_page, "question": "Who kicked?", "answer": "Hanson."}]
    records = list(from_neural_rag(rows))
    assert [r["question"] for r in records] == ["How are blocks marked?"]


def test_load_reasoning_sets_reads_the_fetch_folder(tmp_path) -> None:  # noqa: ANN001
    (tmp_path / "boolq.jsonl").write_text(json.dumps({"question": "is it", "answer": False, "passage": OTHER}) + "\n")
    (tmp_path / "qasper-train-v0.3.json").write_text(json.dumps(_paper()))
    found = load_reasoning_sets(tmp_path)
    assert set(found) == {"boolq", "qasper"}


# ------------------------------------------------------------------ teacher filter


def _drop_record() -> dict:
    return {"id": "drop-x", "source": "drop", "question": "How many field goals did Hanson kick?",
            "answers": ["3"], "spans": ["3"], "passages": [{"title": "Game", "doc": "drop", "text": PASSAGE}],
            "cited": [0]}


def test_a_worked_out_count_written_as_a_word_is_accepted() -> None:
    answer = "Jason Hanson kicked three field goals in total [1]. He scored the first one from 23 yards [1]."
    kept, reason = check_teacher_answer(answer, _drop_record())
    assert reason == "ok" and kept


def test_a_wrong_count_is_rejected() -> None:
    answer = "Jason Hanson kicked two field goals in total during the game [1]."
    assert check_teacher_answer(answer, _drop_record())[1] == "gold answer missing"


def test_every_drop_span_must_appear() -> None:
    record = {**_drop_record(), "answers": ["if, elif"], "spans": ["if", "elif"],
              "passages": [{"title": "Code", "doc": "drop", "text": OTHER}]}
    only_one = "The if keyword chooses a branch in Python code [1]."
    both = "Python chooses a branch with the if and elif keywords, plus else [1]."
    assert check_teacher_answer(only_one, record)[1] == "gold answer missing"
    assert check_teacher_answer(both, record)[1] == "ok"


def test_free_form_sets_skip_the_gold_string_check() -> None:
    record = {"id": "n", "source": "neural_rag", "question": "How are blocks marked?",
              "answers": ["By indentation, which Python uses."], "passages": [{"title": "Code", "doc": "web", "text": OTHER}],
              "cited": [0]}
    answer = "Python marks blocks of code with indentation [1]. The if, elif and else keywords choose a branch [1]."
    assert check_teacher_answer(answer, record)[1] == "ok"

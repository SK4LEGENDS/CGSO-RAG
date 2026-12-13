from __future__ import annotations

import pytest

from cgso_rag.core.generation import LocalChatLLM
from cgso_rag.training import sft
from cgso_rag.training.sft import (
    REFUSAL,
    apply_compression,
    from_hotpotqa,
    from_squad_v2,
    split_of,
    target_text,
    text_key,
    to_messages,
    window_around,
)

SQUAD = {
    "data": [
        {
            "title": "Normans",
            "paragraphs": [
                {
                    "context": "The Normans were the people who in the 10th and 11th centuries gave their name to Normandy, a region in France.",
                    "qas": [
                        {"id": "a1", "question": "In what country is Normandy?", "is_impossible": False,
                         "answers": [{"text": "France", "answer_start": 104}]},
                        {"id": "a2", "question": "Who gave their name to Brittany?", "is_impossible": True, "answers": []},
                    ],
                },
                {"context": "Rollo was a Viking leader.", "qas": []},
                {"context": "Norman architecture used rounded arches.", "qas": []},
            ],
        }
    ]
}

HOTPOT = [
    {
        "_id": "h1",
        "question": "Which city hosts the university that Ada attended?",
        "answer": "Leeds",
        "supporting_facts": [["Ada", 0], ["Univ", 0]],
        "context": [["Ada", ["Ada attended Univ."]], ["Univ", ["Univ is in Leeds."]], ["Other", ["Unrelated."]]],
    }
]


def test_squad_answerable_cites_the_gold_passage() -> None:
    records = {r["id"]: r for r in from_squad_v2(SQUAD)}
    answerable = records["squad-a1"]
    assert len(answerable["passages"]) == 3
    (gold,) = answerable["cited"]
    assert "France" in answerable["passages"][gold]["text"]
    assert target_text("France", answerable["cited"]) == f"France [{gold + 1}]."


def test_squad_impossible_becomes_refusal() -> None:
    record = {r["id"]: r for r in from_squad_v2(SQUAD)}["squad-a2"]
    assert record["cited"] == []
    assert to_messages(record)["messages"][-1]["content"] == REFUSAL


def test_hotpot_cites_both_supporting_passages() -> None:
    (record,) = list(from_hotpotqa(HOTPOT))
    titles = sorted(record["passages"][i]["title"] for i in record["cited"])
    assert titles == ["Ada", "Univ"]
    assert to_messages(record)["messages"][-1]["content"].count("[") == 2


def test_messages_use_the_serving_prompt() -> None:
    (record,) = list(from_hotpotqa(HOTPOT))
    system, user, _ = to_messages(record)["messages"]
    assert system["content"] == LocalChatLLM.SYSTEM
    assert user["content"].startswith(f"Question: {record['question']}\n\nPassages:\n[1] ")


def test_window_keeps_the_answer_span() -> None:
    text = "x " * 600 + "ANSWER here" + " y" * 600
    window = window_around(text, text.index("ANSWER"), limit=200)
    assert "ANSWER" in window and len(window) <= 205


def test_compression_never_drops_the_answer() -> None:
    record = {"answers": ["Leeds"], "cited": [0], "passages": [
        {"title": "Univ", "doc": "d", "text": "Univ is in Leeds, a city."},
        {"title": "Other", "doc": "d", "text": "Long unrelated paragraph."},
    ]}
    summaries = {
        text_key(record["passages"][0]["text"]): "A university.",  # lost the answer: keep full text
        text_key(record["passages"][1]["text"]): "Unrelated.",
    }
    out = apply_compression(record, summaries)
    assert out["passages"][0]["text"] == record["passages"][0]["text"]
    assert out["passages"][1]["text"] == "Unrelated."


def test_split_is_deterministic() -> None:
    assert split_of("squad-a1") == split_of("squad-a1")
    shares = sum(split_of(f"id-{i}") == "val" for i in range(4000)) / 4000
    assert 0.03 < shares < 0.07


DOLLY_ROWS = [
    {"category": "summarization", "instruction": "Summarize the history of the town.",
     "context": "Velmuri was founded in 1820 by traders. It grew around the railway station built in 1902. "
                "Today it is known for solar farming.",
     "response": "Velmuri began as a trading town in 1820. It is now known for solar farming."},
    {"category": "closed_qa", "instruction": "When was the station built?",
     "context": "The railway station was built in 1902 and rebuilt in 1990.", "response": "1902"},
    {"category": "brainstorming", "instruction": "Ideas?", "context": "", "response": "Many."},
]


def test_dolly_answers_cite_every_sentence() -> None:
    from cgso_rag.training.sft import from_dolly

    records = list(from_dolly(DOLLY_ROWS, 3, refusal_share=0.0, generic_share=0.0))
    assert [r["question"] for r in records] == ["Summarize the history of the town.", "When was the station built?"]
    summary = to_messages(records[0])["messages"][-1]["content"]
    gold = records[0]["cited"][0] + 1
    assert summary == f"Velmuri began as a trading town in 1820 [{gold}]. It is now known for solar farming [{gold}]."
    assert len(records[0]["passages"]) == 2  # own context + one passage from another row


def test_dolly_refusals_and_generic_questions() -> None:
    from cgso_rag.training.sft import GENERIC_SUMMARY_QUESTIONS, REFUSAL, from_dolly

    records = list(from_dolly(DOLLY_ROWS, 3, refusal_share=1.0, generic_share=1.0))
    summary, refusal = records
    assert summary["question"] in GENERIC_SUMMARY_QUESTIONS
    assert summary["cited"] == [0] and len(summary["passages"]) == 1  # only its own document
    assert refusal["cited"] == [] and to_messages(refusal)["messages"][-1]["content"] == REFUSAL
    assert all("1902" not in p["text"] for p in refusal["passages"])


def test_chunk_text_keeps_whole_sentences() -> None:
    from cgso_rag.training.sft import chunk_text

    text = " ".join(f"Sentence number {i} is here." for i in range(60))
    chunks = chunk_text(text, limit=200)
    assert all(len(c) <= 200 and c.endswith(".") for c in chunks)
    assert " ".join(chunks) == text


def test_lists_keep_their_lines_and_numbers_are_not_sentences() -> None:
    from cgso_rag.training.sft import cite_sentences

    passages = ["Coffee came from Ethiopia. It reached Yemen in the 15th century.", "Brazil leads coffee production."]
    bullets = "* Coffee came from Ethiopia\n*   It reached Yemen in the 15th century.\n* Brazil leads production"
    assert cite_sentences(bullets, passages, [0, 1]) == (
        "* Coffee came from Ethiopia [1].\n* It reached Yemen in the 15th century [1].\n* Brazil leads production [2]."
    )
    inline = "1. Coffee came from Ethiopia. 2. Brazil leads coffee production."
    assert cite_sentences(inline, passages, [0, 1]) == (
        "1. Coffee came from Ethiopia [1]. 2. Brazil leads coffee production [2]."
    )


def test_initials_and_titles_do_not_end_a_sentence() -> None:
    from cgso_rag.training.sft import split_sentences

    assert split_sentences("Team: Magin K. S., Jai Krishna R. E., Sarath. Next one.") == [
        "Team: Magin K. S., Jai Krishna R. E., Sarath.",
        "Next one.",
    ]
    assert split_sentences("Dr. Rao wrote it in 1937. It sold well.") == ["Dr. Rao wrote it in 1937.", "It sold well."]


# ------------------------------------------------------------------ round 3: teacher answers


def _teacher_record(source: str = "squad_v2", answers: list[str] | None = None) -> dict:
    return {
        "id": "r1",
        "source": source,
        "question": "What powers the plant?",
        "answers": answers if answers is not None else ["3,200 solar panels"],
        "cited": [1],
        "passages": [
            {"title": "Members", "doc": "d", "text": "Membership costs 1,500 rupees per year."},
            {"title": "Plant", "doc": "d", "text": "The plant has 3,200 solar panels on 6 acres near the railway station."},
            {"title": "Plans", "doc": "d", "text": "A second plant near Kottai Lake is planned."},
        ],
    }


def test_teacher_answer_is_kept_when_full_cited_and_grounded() -> None:
    answer = "The plant is powered by 3,200 solar panels, which sit on 6 acres near the railway station [2]."
    assert sft.check_teacher_answer(answer, _teacher_record()) == (answer, "ok")


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        ("3,200 solar panels [2].", "length"),
        ("The plant is powered by 3,200 solar panels on 6 acres [4].", "bad citations"),
        ("The plant is powered by 3,200 solar panels on 6 acres [1].", "misses the gold passage"),
        ("The plant is powered by solar panels on 6 acres near the station [2].", "gold answer missing"),
        ("The plant is powered by 3,200 solar panels on 6 acres [2]. Everyone loves it.", "uncited sentence"),
        ("The plant uses 3,200 solar panels on 6 acres, as passage 2 explains [2].", "mentions the passages"),
        ("The plant is powered by 3,200 solar panels imported from Germany in 1995 [2].", "not grounded"),
    ],
)
def test_teacher_answer_filter_rejects(answer: str, reason: str) -> None:
    assert sft.check_teacher_answer(answer, _teacher_record()) == (None, reason)


@pytest.mark.parametrize(
    ("answer", "repaired"),
    [
        # citation written after the full stop
        (
            "The plant is powered by 3,200 solar panels. [2]",
            "The plant is powered by 3,200 solar panels [2].",
        ),
        # a sentence without a citation takes the cited passage it clearly comes from
        (
            "The plant is powered by 3,200 solar panels. They sit on 6 acres near the railway station [2].",
            "The plant is powered by 3,200 solar panels [2]. They sit on 6 acres near the railway station [2].",
        ),
        # a lead-in about the passages is removed and the sentence recapitalised
        (
            "According to the passages, the plant uses 3,200 solar panels on 6 acres [2].",
            "The plant uses 3,200 solar panels on 6 acres [2].",
        ),
        (
            "The plant uses 3,200 solar panels, as described in the passages [2].",
            "The plant uses 3,200 solar panels [2].",
        ),
    ],
)
def test_teacher_answer_style_slips_are_repaired(answer: str, repaired: str) -> None:
    assert sft.check_teacher_answer(answer, _teacher_record()) == (repaired, "ok")


def test_repair_never_cites_a_passage_the_answer_did_not_cite() -> None:
    # Passage 3 holds "Kottai Lake", but the answer cites only [2]: the sentence stays uncited.
    answer = "The plant is powered by 3,200 solar panels [2]. A second plant near Kottai Lake is planned."
    assert sft.check_teacher_answer(answer, _teacher_record()) == (None, "uncited sentence")


def test_ordinary_according_to_is_not_talk_about_the_passages() -> None:
    record = _teacher_record()
    record["passages"][1]["text"] += " According to the 2011 census, the town has 3,200 homes."
    answer = "The plant is powered by 3,200 solar panels on 6 acres [2]. According to the 2011 census, the town has 3,200 homes [2]."
    assert sft.check_teacher_answer(answer, record) == (answer, "ok")


def test_teacher_yes_no_answer_must_lead_with_the_gold() -> None:
    record = _teacher_record(answers=["yes"])
    assert sft.check_teacher_answer("Yes, the plant has 3,200 solar panels on 6 acres [2].", record)[1] == "ok"
    assert sft.check_teacher_answer("No, the plant has 3,200 solar panels on 6 acres [2].", record)[1] == "wrong yes/no"


def test_teacher_targets_only_fit_the_same_passages() -> None:
    record = _teacher_record()
    row = {"id": "r1", "target": "T [2].", "passages_key": sft.passages_key(record)}
    assert sft.apply_teacher([record], {"r1": row})[0]["target"] == "T [2]."

    reordered = {**record, "passages": record["passages"][::-1]}
    assert "target" not in sft.apply_teacher([reordered], {"r1": row})[0]
    assert sft.apply_teacher([reordered], {"r1": row}, require=True) == []


def test_teacher_prompt_shows_the_readers_passages() -> None:
    messages = sft.teacher_messages(_teacher_record())
    assert messages[0]["content"] == sft.TEACHER_SYSTEM
    assert messages[1]["content"].startswith("Question: What powers the plant?\n\nPassages:\n[1] Members")


def test_examples_carry_the_gold_short_answer() -> None:
    assert sft.to_messages(_teacher_record())["meta"]["gold"] == "3,200 solar panels"

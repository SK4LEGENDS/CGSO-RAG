from __future__ import annotations

from cgso_rag.core.generation import LocalChatLLM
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

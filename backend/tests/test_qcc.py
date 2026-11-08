from cgso_rag.core.qcc import classify, classify_query, detect_rare_entities


def test_arithmetic_is_simple() -> None:
    query_class, reason = classify("2 + 2?")
    assert query_class == "simple"
    assert "arithmetic" in reason


def test_factoid_question() -> None:
    query_class, _ = classify("What is the composite confidence estimator?")
    assert query_class == "factoid"


def test_multihop_comparison() -> None:
    query_class, _ = classify("Compare BM25 and dense retrieval for multi-hop questions")
    assert query_class == "multi-hop"


def test_open_ended_explanation() -> None:
    query_class, _ = classify("Why is retrieval conditional in this system?")
    assert query_class == "open-ended"


def test_rare_entity_detection_uses_vocabulary() -> None:
    vocabulary = {"retrieval", "confidence", "gate"}
    rare = detect_rare_entities("How does Zeppelinfabrik handle retrieval?", vocabulary)
    assert "Zeppelinfabrik" in rare


def test_known_entity_is_not_rare() -> None:
    vocabulary = {"retrieval", "sqlite"}
    rare = detect_rare_entities("Does SQLite store thresholds?", vocabulary)
    assert rare == []


def test_rare_entity_forces_retrieval() -> None:
    classification = classify_query(
        "What does Zeppelinfabrik do?",
        {"what", "does", "do", "retrieval"},
        force_on_rare_entity=True,
    )
    assert classification.force_retrieval is True
    assert classification.query_class == "factoid"


def test_forcing_can_be_disabled() -> None:
    classification = classify_query(
        "What does Zeppelinfabrik do?",
        {"what", "does", "do"},
        force_on_rare_entity=False,
    )
    assert classification.force_retrieval is False

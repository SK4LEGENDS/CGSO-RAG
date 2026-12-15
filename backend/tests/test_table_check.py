"""Exact checks for claims about table rows (the AeroFan Mini cases from 2026-12-15 testing)."""

from __future__ import annotations

import pytest

from cgso_rag.core.table_check import check_table_claim, parse_tables
from cgso_rag.core.types import Source
from cgso_rag.ingest.parsers import render_table

HEADER = ["Region", "Product", "July units", "August units", "September units", "Price per unit (₹)"]
ROWS = [
    ["North", "KoolBrew Kettle", "410", "380", "520", "2499"],
    ["North", "AeroFan Mini", "900", "1150", "640", "1299"],
    ["South", "KoolBrew Kettle", "520", "610", "700", "2499"],
    ["South", "AeroFan Mini", "1300", "1420", "980", "1299"],
    ["West", "KoolBrew Kettle", "300", "290", "310", "2499"],
    ["West", "AeroFan Mini", "760", "800", "450", "1299"],
]
SALES = Source(
    id="s1",
    title="05-q3-sales.xlsx",
    doc="05-q3-sales.xlsx",
    snippet=render_table(HEADER, ROWS, caption=None) + " <05-q3-sales.xlsx, p.1>",
    score=1.0,
)
NOTES = Source(
    id="s2",
    title="05-q3-sales.xlsx",
    doc="05-q3-sales.xlsx",
    snippet="- Note: AeroFan Mini sales drop every September as the summer ends.\n"
    "- Note: West region had a warehouse closure from 5 to 19 August.",
    score=0.9,
)
PASSAGES = [SALES, NOTES]


def verdict(claim: str):  # noqa: ANN201
    return check_table_claim(claim, PASSAGES)


def test_rows_are_read_from_the_labelled_table_format() -> None:
    tables = parse_tables(PASSAGES)
    assert len(tables) == 1  # the one-column notes are not a table of values
    assert tables[0].rows[3]["September units"] == "980"
    assert tables[0].columns == HEADER


@pytest.mark.parametrize(
    "claim",
    [
        "The South region recorded the highest AeroFan Mini sales in September with 980 units [1].",
        "The South region recorded the highest AeroFan Mini sales in September with a figure of 980 units [1].",
        "The South region sold the most KoolBrew Kettles in August with 610 units [1].",
        "The West region had the lowest AeroFan Mini sales in July, with 760 units [1].",
        "The West region sold the fewest KoolBrew Kettles in September [1].",
        "The West region had the lowest AeroFan Mini sales in July with 760 units, compared to 900 in "
        "the North and 1300 in the South [1].",
    ],
)
def test_correct_highest_and_lowest_claims_are_supported(claim: str) -> None:
    check = verdict(claim)
    assert check is not None and check.supported and check.checked
    assert check.claim == claim  # the claim is reported as written, citations included


@pytest.mark.parametrize(
    "claim",
    [
        "The North region recorded the highest AeroFan Mini sales in September with a figure of 640 units [1].",
        "The North region sold the most KoolBrew Kettles in August with 380 units [1].",
        "The South region had the lowest AeroFan Mini sales in July, with 1300 units [1].",
        # several regions named: the first one is the subject (Pluto's sampled answer, 2026-12-15)
        "The South region had the lowest AeroFan Mini sales in July with 1300 units, compared to 900 "
        "in the North, 760 in the West [1].",
    ],
)
def test_wrong_highest_and_lowest_claims_are_rejected(claim: str) -> None:
    check = verdict(claim)
    assert check is not None and not check.supported and check.checked


@pytest.mark.parametrize(
    "claim",
    [
        "The South sold 1420 units of the AeroFan Mini in August [1].",
        "The South sold 1,420 AeroFan Mini units in August [1].",
        "The KoolBrew Kettle costs ₹2,499 per unit in the North [1].",
    ],
)
def test_values_in_the_named_row_and_column_are_supported(claim: str) -> None:
    check = verdict(claim)
    assert check is not None and check.supported


@pytest.mark.parametrize(
    "claim",
    [
        # a number the named row does not hold: RSI-Jev decides, the checker never confirms it
        "The South sold 1500 AeroFan Mini units in August [1].",
        # the right number in the wrong month
        "The South sold 980 AeroFan Mini units in August [1].",
        # the reference value is in another sentence
        "This figure is higher than the North region's 640 units and the West region's 450 units [1].",
        # no number and no table row
        "AeroFan Mini sales drop every September as the summer ends [2].",
        # numbers that are not table values
        "The West region had a warehouse closure from 5 to 19 August [2].",
        # names no row at all
        "Revenue grew by 12% in the third quarter [1].",
    ],
)
def test_claims_the_table_cannot_settle_go_to_rsi_jev(claim: str) -> None:
    assert verdict(claim) is None


def test_old_pipe_tables_are_left_to_rsi_jev() -> None:
    old = Source(id="o", title="x", doc="x", score=1.0, snippet="columns: Region | Units\nSouth | 980\nNorth | 640")
    assert check_table_claim("South had the highest units with 980 [1].", [old]) is None


async def test_pipeline_settles_table_claims_before_the_router(components) -> None:
    asked: list[str] = []

    class Router:
        name = "r"

        async def verify_claims(self, claims, evidence):  # noqa: ANN001, ANN201
            from cgso_rag.core.types import ClaimCheck

            asked.extend(claims)
            return [ClaimCheck(claim=c, supported=False, score=0.1) for c in claims]

    components.pipeline.router = Router()
    claims = [
        "The South region recorded the highest AeroFan Mini sales in September with 980 units.",
        "AeroFan Mini sales drop every September as the summer ends.",
        "The North region recorded the highest AeroFan Mini sales in September with 640 units.",
    ]
    checks = await components.pipeline._check_claims(claims, PASSAGES)
    assert [c.supported for c in checks] == [True, False, False]
    assert [c.claim for c in checks] == claims
    assert asked == [claims[1]]  # only the claim the table cannot settle reaches RSI-Jev


def _air_blocks() -> list[Source]:
    from cgso_rag.ingest.parsers import render_table_groups

    cities = ["Tirunagar", "Kovalpet", "Maranur", "Selvapuram", "Ambur Hills", "Nellikuppam"]
    aqi = [[142, 168, 121], [88, 95, 79], [201, 236, 187], [64, 71, 58], [39, 44, 36], [115, 129, 104]]
    body = [
        [city, month, str(value)]
        for city, values in zip(cities, aqi, strict=True)
        for month, value in zip(["October", "November", "December"], values, strict=True)
    ]
    texts = render_table_groups(["City", "Month", "Average AQI"], body, caption="air.csv")
    return [Source(id=f"b{i}", title="air.csv", doc="air.csv", snippet=t, score=1.0) for i, t in enumerate(texts)]


def test_split_tables_say_which_rows_each_block_holds() -> None:
    blocks = _air_blocks()
    assert [b.snippet.splitlines()[1] for b in blocks] == ["(rows 1–12 of 18)", "(rows 13–18 of 18)"]


def test_highest_or_lowest_is_not_decided_on_part_of_a_split_table() -> None:
    first, _ = _air_blocks()
    # Selvapuram (58) is the lowest of rows 1-12, but Ambur Hills (36) in rows 13-18 is lower.
    claim = "Selvapuram had the lowest average AQI in December with 58 [1]."
    assert check_table_claim(claim, [first]) is None
    # values can still be confirmed from the block that holds them
    assert check_table_claim("Selvapuram had an average AQI of 58 in December [1].", [first]).supported


def test_blocks_of_a_split_table_are_joined_when_all_are_retrieved() -> None:
    first, second = _air_blocks()
    wrong = check_table_claim("Selvapuram had the lowest average AQI in December with 58 [1].", [second, first])
    right = check_table_claim("Ambur Hills had the lowest average AQI in December with 36 [2].", [first, second])
    assert wrong is not None and not wrong.supported
    assert right is not None and right.supported

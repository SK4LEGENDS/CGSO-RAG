"""Persistence: SQLite for state and summaries, JSONL for full traces."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from cgso_rag.config import StorageConfig, Thresholds
from cgso_rag.core.types import PipelineResult

SCHEMA = """
CREATE TABLE IF NOT EXISTS requests (
    trace_id      TEXT PRIMARY KEY,
    created_at    TEXT NOT NULL,
    question      TEXT NOT NULL,
    query_class   TEXT NOT NULL,
    action        TEXT NOT NULL,
    confidence    REAL NOT NULL,
    signals_json  TEXT NOT NULL,
    cost_json     TEXT NOT NULL,
    latency_ms    INTEGER NOT NULL,
    correct       INTEGER,
    feedback_source TEXT
);

CREATE TABLE IF NOT EXISTS thresholds (
    query_class TEXT PRIMARY KEY,
    high        REAL NOT NULL,
    mid         REAL NOT NULL,
    low         REAL NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    trace_id   TEXT NOT NULL,
    correct    INTEGER NOT NULL,
    source     TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_requests_class ON requests(query_class);
"""


class Store:
    def __init__(self, config: StorageConfig) -> None:
        self.config = config
        self.sqlite_path = Path(config.sqlite_path)
        self.trace_dir = Path(config.trace_dir)

    def init(self) -> None:
        self.sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        self.trace_dir.mkdir(parents=True, exist_ok=True)
        with self._connect() as connection:
            connection.executescript(SCHEMA)

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        connection = sqlite3.connect(self.sqlite_path, timeout=5.0)
        connection.row_factory = sqlite3.Row
        try:
            yield connection
            connection.commit()
        finally:
            connection.close()

    # ------------------------------------------------------------------ traces

    def record_request(self, result: PipelineResult) -> None:
        now = datetime.now(UTC).isoformat()
        with self._connect() as connection:
            connection.execute(
                """
                INSERT OR REPLACE INTO requests
                (trace_id, created_at, question, query_class, action, confidence,
                 signals_json, cost_json, latency_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    result.trace_id,
                    now,
                    result.question,
                    result.query_class,
                    result.action,
                    result.confidence,
                    json.dumps(result.signals.model_dump()),
                    json.dumps(result.cost.model_dump()),
                    result.cost.latency_ms,
                ),
            )

        trace_file = self.trace_dir / f"traces-{datetime.now(UTC):%Y%m%d}.jsonl"
        with trace_file.open("a", encoding="utf-8") as handle:
            handle.write(result.model_dump_json() + "\n")

    def get_request(self, trace_id: str) -> dict | None:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM requests WHERE trace_id = ?", (trace_id,)
            ).fetchone()
        return dict(row) if row else None

    def record_feedback(self, trace_id: str, correct: bool, source: str = "user") -> bool:
        now = datetime.now(UTC).isoformat()
        with self._connect() as connection:
            updated = connection.execute(
                "UPDATE requests SET correct = ?, feedback_source = ? WHERE trace_id = ?",
                (1 if correct else 0, source, trace_id),
            ).rowcount
            if updated:
                connection.execute(
                    "INSERT INTO feedback (trace_id, correct, source, created_at) VALUES (?, ?, ?, ?)",
                    (trace_id, 1 if correct else 0, source, now),
                )
        return bool(updated)

    def label_stats(self) -> dict[str, int]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT COALESCE(correct, -1) AS label, COUNT(*) AS count FROM requests GROUP BY label"
            ).fetchall()
        return {str(row["label"]): int(row["count"]) for row in rows}

    def labelled_rows(self) -> list[dict]:
        """Requests that carry a correctness label, newest first."""
        with self._connect() as connection:
            rows = connection.execute(
                """
                SELECT trace_id, query_class, confidence, signals_json, action, correct
                FROM requests WHERE correct IS NOT NULL
                ORDER BY created_at DESC
                """
            ).fetchall()
        return [
            {
                "trace_id": row["trace_id"],
                "query_class": row["query_class"],
                "confidence": float(row["confidence"]),
                "signals": json.loads(row["signals_json"]),
                "action": row["action"],
                "correct": bool(row["correct"]),
            }
            for row in rows
        ]

    # -------------------------------------------------------------- thresholds

    def load_thresholds(self, defaults: dict[str, Thresholds]) -> dict[str, Thresholds]:
        loaded = dict(defaults)
        with self._connect() as connection:
            rows = connection.execute("SELECT * FROM thresholds").fetchall()
        for row in rows:
            try:
                loaded[row["query_class"]] = Thresholds(
                    high=float(row["high"]), mid=float(row["mid"]), low=float(row["low"])
                )
            except Exception:  # noqa: BLE001 - corrupt row falls back to the YAML default
                continue
        return loaded

    def save_thresholds(self, query_class: str, thresholds: Thresholds) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO thresholds (query_class, high, mid, low, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(query_class) DO UPDATE SET
                    high = excluded.high, mid = excluded.mid,
                    low = excluded.low, updated_at = excluded.updated_at
                """,
                (
                    query_class,
                    thresholds.high,
                    thresholds.mid,
                    thresholds.low,
                    datetime.now(UTC).isoformat(),
                ),
            )

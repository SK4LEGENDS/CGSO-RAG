"""Persistence: one LanceDB database holds every table CGSO-RAG writes.

Tables (all under `storage.lancedb_path`):

* `chunks`       — ingested content: contextual chunks with embedding vectors
* `query_log`    — one row per pipeline run, including the full trace as JSON
* `feedback`     — every correctness label, with where it came from
* `thresholds`   — the per-class thresholds the optimizer maintains
* `security_log` — blocks quarantined or flagged by the ingest sanitizer

The optimizer, the API and the scripts talk to `Store`, never to LanceDB directly.
"""

from __future__ import annotations

import functools
import json
import logging
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import lancedb
import pyarrow as pa

from cgso_rag.config import StorageConfig, Thresholds
from cgso_rag.core.types import PipelineResult

logger = logging.getLogger(__name__)

SLOW_WRITE_MS = 200


def _timed_write(method):  # noqa: ANN001, ANN202
    """Log a write that holds the caller longer than SLOW_WRITE_MS.

    The API calls the store from async routes, so a slow LanceDB write blocks the event loop.
    """

    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):  # noqa: ANN001, ANN002, ANN003, ANN202
        started = time.perf_counter()
        try:
            return method(self, *args, **kwargs)
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            if elapsed_ms >= SLOW_WRITE_MS:
                logger.info(
                    "slow store write: %s took %.0f ms",
                    method.__name__,
                    elapsed_ms,
                    extra={"operation": method.__name__, "duration_ms": round(elapsed_ms, 1)},
                )

    return wrapper

QUERY_LOG = "query_log"

QUERY_LOG_SCHEMA = pa.schema(
    [
        pa.field("trace_id", pa.string()),
        pa.field("created_at", pa.string()),
        pa.field("question", pa.string()),
        pa.field("query_class", pa.string()),
        pa.field("action", pa.string()),
        pa.field("confidence", pa.float64()),
        pa.field("signals_json", pa.string()),
        pa.field("cost_json", pa.string()),
        pa.field("latency_ms", pa.int64()),
        pa.field("correct", pa.int64()),  # null until labelled; 1 / 0 once labelled
        pa.field("feedback_source", pa.string()),
        pa.field("trace_json", pa.string()),
    ]
)

FEEDBACK_SCHEMA = pa.schema(
    [
        pa.field("id", pa.string()),
        pa.field("trace_id", pa.string()),
        pa.field("correct", pa.int64()),
        pa.field("source", pa.string()),
        pa.field("created_at", pa.string()),
    ]
)

THRESHOLDS_SCHEMA = pa.schema(
    [
        pa.field("query_class", pa.string()),
        pa.field("high", pa.float64()),
        pa.field("mid", pa.float64()),
        pa.field("low", pa.float64()),
        pa.field("updated_at", pa.string()),
    ]
)

SECURITY_SCHEMA = pa.schema(
    [
        pa.field("log_id", pa.string()),
        pa.field("document", pa.string()),
        pa.field("flag_type", pa.string()),
        pa.field("flagged_text", pa.string()),
        pa.field("action_taken", pa.string()),
        pa.field("timestamp", pa.string()),
    ]
)

CHUNK_FIELDS = [
    "chunk_id",
    "text",
    "raw",
    "vector",
    "source",
    "origin",
    "page",
    "block_type",
    "parent_heading",
    "proposition_context",
    "has_image",
    "image_path",
    "timestamp",
]


def chunks_schema(dim: int) -> pa.Schema:
    return pa.schema(
        [
            pa.field("chunk_id", pa.string()),
            pa.field("text", pa.string()),  # indexed + shown to the generator (wrapped)
            pa.field("raw", pa.string()),  # the proposition or block text itself
            pa.field("vector", pa.list_(pa.float32(), dim)),
            pa.field("source", pa.string()),
            pa.field("origin", pa.string()),  # "corpus" | "upload"
            pa.field("page", pa.int64()),
            pa.field("block_type", pa.string()),
            pa.field("parent_heading", pa.string()),
            pa.field("proposition_context", pa.string()),  # JSON {prev, next}
            pa.field("has_image", pa.bool_()),
            pa.field("image_path", pa.string()),
            pa.field("timestamp", pa.string()),
        ]
    )


def _lit(value: str) -> str:
    """Quote a value for a LanceDB SQL filter."""
    return "'" + value.replace("'", "''") + "'"


class Store:
    def __init__(self, config: StorageConfig) -> None:
        self.config = config
        self.path = Path(config.lancedb_path)
        self._db: lancedb.DBConnection | None = None

    # ---------------------------------------------------------------- plumbing

    @property
    def db(self) -> lancedb.DBConnection:
        if self._db is None:
            self.path.mkdir(parents=True, exist_ok=True)
            self._db = lancedb.connect(str(self.path))
        return self._db

    def table_names(self) -> set[str]:
        return set(self.db.list_tables().tables)

    def _table(self, name: str):  # noqa: ANN202 - lancedb table type
        return self.db.open_table(name)

    def init(self) -> None:
        """Create the operational tables if they do not exist yet."""
        existing = self.table_names()
        if QUERY_LOG not in existing:
            self.db.create_table(QUERY_LOG, schema=QUERY_LOG_SCHEMA)
        if "feedback" not in existing:
            self.db.create_table("feedback", schema=FEEDBACK_SCHEMA)
        if "thresholds" not in existing:
            self.db.create_table("thresholds", schema=THRESHOLDS_SCHEMA)
        if "security_log" not in existing:
            self.db.create_table("security_log", schema=SECURITY_SCHEMA)

    # ----------------------------------------------------------------- queries

    @_timed_write
    def record_request(self, result: PipelineResult) -> None:
        log = self._table(QUERY_LOG)
        log.delete(f"trace_id = {_lit(result.trace_id)}")
        log.add(
            [
                {
                    "trace_id": result.trace_id,
                    "created_at": datetime.now(UTC).isoformat(),
                    "question": result.question,
                    "query_class": result.query_class,
                    "action": result.action,
                    "confidence": float(result.confidence),
                    "signals_json": json.dumps(result.signals.model_dump()),
                    "cost_json": json.dumps(result.cost.model_dump()),
                    "latency_ms": int(result.cost.latency_ms),
                    "correct": None,
                    "feedback_source": None,
                    "trace_json": result.model_dump_json(),
                }
            ]
        )

    def get_request(self, trace_id: str) -> dict | None:
        rows = (
            self._table(QUERY_LOG)
            .search()
            .where(f"trace_id = {_lit(trace_id)}")
            .limit(1)
            .to_list()
        )
        return _public_row(rows[0]) if rows else None

    @_timed_write
    def record_feedback(self, trace_id: str, correct: bool, source: str = "user") -> bool:
        if self.get_request(trace_id) is None:
            return False
        now = datetime.now(UTC).isoformat()
        self._table(QUERY_LOG).update(
            where=f"trace_id = {_lit(trace_id)}",
            values={"correct": 1 if correct else 0, "feedback_source": source},
        )
        self._table("feedback").add(
            [
                {
                    "id": uuid.uuid4().hex,
                    "trace_id": trace_id,
                    "correct": 1 if correct else 0,
                    "source": source,
                    "created_at": now,
                }
            ]
        )
        return True

    def label_stats(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for row in self._table(QUERY_LOG).search().select(["correct"]).to_list():
            label = "-1" if row["correct"] is None else str(row["correct"])
            counts[label] = counts.get(label, 0) + 1
        return counts

    def labelled_rows(self) -> list[dict]:
        """Requests that carry a correctness label, newest first."""
        rows = self._table(QUERY_LOG).search().where("correct IS NOT NULL").to_list()
        rows.sort(key=lambda row: row["created_at"], reverse=True)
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
        for row in self._table("thresholds").search().to_list():
            try:
                loaded[row["query_class"]] = Thresholds(
                    high=float(row["high"]), mid=float(row["mid"]), low=float(row["low"])
                )
            except Exception:  # noqa: BLE001 - corrupt row falls back to the YAML default
                continue
        return loaded

    @_timed_write
    def save_thresholds(self, query_class: str, thresholds: Thresholds) -> None:
        table = self._table("thresholds")
        table.delete(f"query_class = {_lit(query_class)}")
        table.add(
            [
                {
                    "query_class": query_class,
                    "high": thresholds.high,
                    "mid": thresholds.mid,
                    "low": thresholds.low,
                    "updated_at": datetime.now(UTC).isoformat(),
                }
            ]
        )

    # ---------------------------------------------------------- security log

    @_timed_write
    def log_security(self, entries: list[dict]) -> None:
        if not entries:
            return
        now = datetime.now(UTC).isoformat()
        self._table("security_log").add(
            [
                {
                    "log_id": uuid.uuid4().hex,
                    "document": entry["document"],
                    "flag_type": entry["flag_type"],
                    "flagged_text": entry["flagged_text"][:500],
                    "action_taken": entry["action_taken"],
                    "timestamp": now,
                }
                for entry in entries
            ]
        )

    def security_entries(self, limit: int = 200) -> list[dict]:
        rows = self._table("security_log").search().to_list()
        rows.sort(key=lambda row: row["timestamp"], reverse=True)
        return rows[:limit]

    # --------------------------------------------------------------- chunks

    def chunk_table(self, dim: int):  # noqa: ANN201
        """Create (or reuse) the `chunks` table for vectors of width `dim`."""
        if "chunks" not in self.table_names():
            return self.db.create_table("chunks", schema=chunks_schema(dim))
        return self._table("chunks")

    @_timed_write
    def replace_chunks(self, rows: list[dict], *, dim: int, origin: str, source: str) -> None:
        """Replace every chunk of one (origin, source) document with `rows`."""
        table = self.chunk_table(dim)
        table.delete(f"origin = {_lit(origin)} AND source = {_lit(source)}")
        if rows:
            table.add(rows)

    @_timed_write
    def delete_source(self, origin: str, source: str) -> int:
        """Remove one document's chunks. Returns how many chunks were removed."""
        if "chunks" not in self.table_names():
            return 0
        table = self._table("chunks")
        before = table.count_rows()
        table.delete(f"origin = {_lit(origin)} AND source = {_lit(source)}")
        return before - table.count_rows()

    def delete_origin(self, origin: str) -> None:
        if "chunks" in self.table_names():
            self._table("chunks").delete(f"origin = {_lit(origin)}")

    def chunk_count(self) -> int:
        if "chunks" not in self.table_names():
            return 0
        return int(self._table("chunks").count_rows())

    def chunks_for_source(self, source: str) -> list[dict]:
        if "chunks" not in self.table_names():
            return []
        return self._table("chunks").search().where(f"source = {_lit(source)}").to_list()

    def sources(self) -> list[dict]:
        """One summary row per ingested source document."""
        if "chunks" not in self.table_names():
            return []
        rows = self._table("chunks").search().select(["source", "origin", "block_type", "timestamp"]).to_list()
        summary: dict[tuple[str, str], dict] = {}
        for row in rows:
            key = (row["source"], row["origin"])
            entry = summary.setdefault(
                key,
                {"source": row["source"], "origin": row["origin"], "chunks": 0, "timestamp": row["timestamp"]},
            )
            entry["chunks"] += 1
        return sorted(summary.values(), key=lambda entry: entry["source"])


def _public_row(row: dict) -> dict:
    """Shape a query_log row the way the optimizer expects it (no trace payload)."""
    return {key: value for key, value in row.items() if key != "trace_json"}

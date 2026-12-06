"""Background ingest jobs: upload returns at once, reading and OCR run on a worker thread.

A scanned PDF takes seconds per page (layout, table structure, OCR), far longer than an
HTTP request should block. `IngestJobs.submit` queues the work on a single worker (the
layout and OCR models are used one document at a time) and returns a job id; the job's
stage and page progress are polled at GET /ingest/jobs/{id} or streamed from
GET /ingest/jobs/{id}/events. Jobs live in memory for `KEEP_SECONDS` after they finish.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Literal

from cgso_rag.ingest.engine import Progress
from cgso_rag.ingest.pipeline import IngestReport

logger = logging.getLogger(__name__)

JobStatus = Literal["queued", "running", "done", "failed"]
KEEP_SECONDS = 3600


@dataclass
class IngestJob:
    id: str
    source: str
    status: JobStatus = "queued"
    stage: str = "queued"
    done: int = 0
    total: int = 0
    report: dict | None = None
    error: str | None = None
    error_status: int | None = None  # the HTTP status the synchronous route would have used
    created: float = field(default_factory=time.time)
    finished: float | None = None
    version: int = 0  # bumped on every change, so a stream sends only real updates

    @property
    def terminal(self) -> bool:
        return self.status in ("done", "failed")

    def as_dict(self) -> dict:
        return {
            "jobId": self.id,
            "source": self.source,
            "status": self.status,
            "stage": self.stage,
            "done": self.done,
            "total": self.total,
            "progress": self.progress,
            "report": self.report,
            "error": self.error,
            "errorStatus": self.error_status,
        }

    @property
    def progress(self) -> float:
        """Overall progress 0..1 across the stages of a document."""
        if self.status == "done":
            return 1.0
        weights = {"queued": (0.0, 0.0), "checking for hidden text": (0.0, 0.15), "reading pages": (0.15, 0.85),
                   "reading document": (0.1, 0.85), "reading image": (0.1, 0.85), "indexing": (0.9, 0.1)}
        start, span = weights.get(self.stage, (0.0, 0.0))
        fraction = self.done / self.total if self.total else 0.0
        return round(min(0.99, start + span * fraction), 3)


class IngestJobs:
    def __init__(self) -> None:
        self._jobs: dict[str, IngestJob] = {}
        self._lock = threading.Lock()
        self._changed = threading.Condition(self._lock)
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ingest")

    def submit(
        self,
        source: str,
        work: Callable[[Progress], IngestReport],
        on_done: Callable[[IngestReport], None] | None = None,
        error_status: Callable[[Exception], int] | None = None,
    ) -> IngestJob:
        job = IngestJob(id=uuid.uuid4().hex, source=source)
        with self._lock:
            self._prune()
            self._jobs[job.id] = job

        def progress(stage: str, done: int, total: int) -> None:
            self._update(job, stage=stage, done=done, total=total)

        def run() -> None:
            self._update(job, status="running", stage="starting")
            try:
                report = work(progress)
                if on_done:
                    on_done(report)
            except Exception as error:  # noqa: BLE001 - every failure is reported on the job
                logger.warning("ingest job %s for %s failed: %s", job.id, source, error)
                status = error_status(error) if error_status else 500
                self._update(job, status="failed", stage="failed", error=str(error) or type(error).__name__,
                             error_status=status, finished=time.time())
                return
            self._update(job, status="done", stage="done", report=report.as_dict(), finished=time.time())

        self._executor.submit(run)
        return job

    def get(self, job_id: str) -> IngestJob | None:
        with self._lock:
            return self._jobs.get(job_id)

    def wait_for_change(self, job: IngestJob, seen_version: int, timeout: float) -> int:
        """Block until the job changes past `seen_version` (or the timeout); return its version."""
        with self._changed:
            self._changed.wait_for(lambda: job.version != seen_version, timeout=timeout)
            return job.version

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)

    def _update(self, job: IngestJob, **changes) -> None:  # noqa: ANN003
        with self._changed:
            for key, value in changes.items():
                setattr(job, key, value)
            job.version += 1
            self._changed.notify_all()

    def _prune(self) -> None:
        cutoff = time.time() - KEEP_SECONDS
        for job_id in [k for k, j in self._jobs.items() if j.finished and j.finished < cutoff]:
            del self._jobs[job_id]

"""Database-backed job queue.

A broker-less queue keeps local development to two processes (api + worker) with
no Redis dependency, while still providing real asynchronous processing, bounded
retries with backoff, attempt tracking and a visible failure state. Claiming
uses a conditional UPDATE so two workers can never take the same job.
"""

from __future__ import annotations

import logging
import os
import socket
from datetime import datetime, timedelta, timezone

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import Job

log = logging.getLogger(__name__)

WORKER_ID = f"{socket.gethostname()}-{os.getpid()}"
STALE_LOCK_SECONDS = 300


def enqueue(
    db: Session,
    *,
    task: str,
    target_type: str | None = None,
    target_id: str | None = None,
    payload: dict | None = None,
    org_id: str | None = None,
    queue: str = "ingest",
    delay_seconds: float = 0.0,
    max_attempts: int | None = None,
) -> Job:
    now = datetime.now(timezone.utc)
    job = Job(
        org_id=org_id,
        queue=queue,
        task=task,
        target_type=target_type,
        target_id=target_id,
        payload=payload or {},
        status="QUEUED",
        max_attempts=max_attempts or settings.worker_max_attempts,
        run_after=now + timedelta(seconds=delay_seconds),
        created_at=now,
    )
    db.add(job)
    db.flush()
    return job


def claim(db: Session, *, queues: list[str] | None = None) -> Job | None:
    """Atomically take the oldest runnable job.

    The conditional UPDATE (`WHERE status='QUEUED'`) is what makes this safe
    across workers: only one UPDATE can match a given row.
    """
    now = datetime.now(timezone.utc)
    stmt = select(Job).where(Job.status == "QUEUED", Job.run_after <= now)
    if queues:
        stmt = stmt.where(Job.queue.in_(queues))
    stmt = stmt.order_by(Job.run_after, Job.created_at).limit(10)

    for candidate in db.scalars(stmt).all():
        result = db.execute(
            update(Job)
            .where(Job.id == candidate.id, Job.status == "QUEUED")
            .values(
                status="RUNNING",
                locked_by=WORKER_ID,
                locked_at=now,
                started_at=now,
                attempts=Job.attempts + 1,
            )
        )
        if result.rowcount:
            db.commit()
            db.refresh(candidate)
            return candidate
        db.rollback()
    return None


def reclaim_stale(db: Session) -> int:
    """Return jobs abandoned by a crashed worker to the queue."""
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=STALE_LOCK_SECONDS)
    result = db.execute(
        update(Job)
        .where(Job.status == "RUNNING", Job.locked_at < cutoff)
        .values(status="QUEUED", locked_by=None, locked_at=None)
    )
    db.commit()
    return result.rowcount or 0


def progress(db: Session, job: Job, *, stage: str, percent: int) -> None:
    job.stage = stage
    job.progress = max(0, min(100, percent))
    db.flush()


def complete(db: Session, job: Job) -> None:
    job.status = "SUCCEEDED"
    job.progress = 100
    job.error = None
    job.finished_at = datetime.now(timezone.utc)
    job.locked_by = None
    db.flush()


def fail(db: Session, job: Job, error: str, *, retryable: bool = True) -> None:
    """Exponential backoff, then a terminal FAILED state that the UI surfaces."""
    job.error = error[:2000]
    job.locked_by = None
    if retryable and job.attempts < job.max_attempts:
        backoff = 2 ** job.attempts
        job.status = "QUEUED"
        job.run_after = datetime.now(timezone.utc) + timedelta(seconds=backoff)
    else:
        job.status = "FAILED"
        job.finished_at = datetime.now(timezone.utc)
    db.flush()


def queue_stats(db: Session) -> dict:
    rows = db.execute(
        select(Job.status, Job.queue, Job.task).where(
            Job.status.in_(["QUEUED", "RUNNING", "FAILED"])
        )
    ).all()
    stats = {"queued": 0, "running": 0, "failed": 0, "byQueue": {}}
    for status, queue, _task in rows:
        key = {"QUEUED": "queued", "RUNNING": "running", "FAILED": "failed"}[status]
        stats[key] += 1
        stats["byQueue"].setdefault(queue, {"queued": 0, "running": 0, "failed": 0})
        stats["byQueue"][queue][key] += 1
    return stats

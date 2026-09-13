"""Background worker.

Runs as its own process (`python -m app.workers.worker`) so ingestion never
competes with request handling for the GIL. Polls the database-backed queue,
claims one job at a time with a conditional UPDATE, and reports progress into
the job row so the UI's pipeline visual reflects real backend state.
"""

from __future__ import annotations

import logging
import signal
import sys
import threading
import time
from collections.abc import Callable

from app.core.config import settings
from app.db.models import Base, Job
from app.db.session import SessionLocal, engine, ensure_extensions
from app.services import jobs as job_service
from app.services.pipeline import StageFailure, process_document

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s worker | %(message)s",
)
log = logging.getLogger("eci.worker")

_running = True


def _stop(signum, _frame):  # pragma: no cover - signal path
    global _running
    log.info("Signal %s received; finishing current job then exiting.", signum)
    _running = False


TASKS = {"process_document"}


def handle(db, job: Job) -> None:
    if job.task != "process_document":
        raise ValueError(f"Unknown task: {job.task}")

    def on_progress(stage: str, percent: int) -> None:
        job_service.progress(db, job, stage=stage, percent=percent)
        db.commit()

    process_document(db, job.target_id, on_progress=on_progress)


def run_once(db) -> bool:
    """Claim and run one job. Returns True when a job was processed."""
    job = job_service.claim(db, queues=["ingest", "intel"])
    if job is None:
        return False

    log.info("claimed %s task=%s target=%s attempt=%s", job.id[:8], job.task, job.target_id, job.attempts)
    try:
        handle(db, job)
        job_service.complete(db, job)
        db.commit()
        log.info("completed %s", job.id[:8])
    except StageFailure as exc:
        db.commit()  # the pipeline already recorded the document failure state
        job_service.fail(db, job, f"{exc.code}: {exc}", retryable=exc.retryable)
        db.commit()
        log.warning("failed %s at %s (%s)", job.id[:8], exc.stage, exc.code)
    except Exception as exc:  # pragma: no cover - defensive
        db.rollback()
        job_service.fail(db, job, str(exc), retryable=True)
        db.commit()
        log.exception("errored %s", job.id[:8])
    return True


def main() -> int:
    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)

    ensure_extensions()
    # Development convenience only - see the note in app/main.py. A worker that
    # creates its own schema would re-introduce the drift the API no longer can.
    if settings.environment in {"development", "test"}:
        Base.metadata.create_all(bind=engine)
    log.info(
        "worker started (db=%s, embeddings=%s)",
        "postgres" if settings.is_postgres else "sqlite",
        settings.embedding_provider,
    )
    run_forever()
    log.info("worker stopped")
    return 0


def run_forever(should_continue: Callable[[], bool] = lambda: True) -> None:
    idle_ticks = 0
    while _running and should_continue():
        db = SessionLocal()
        try:
            if idle_ticks % 60 == 0:
                reclaimed = job_service.reclaim_stale(db)
                if reclaimed:
                    log.info("reclaimed %s stale job(s)", reclaimed)
            worked = run_once(db)
        finally:
            db.close()

        if worked:
            idle_ticks = 0
        else:
            idle_ticks += 1
            time.sleep(settings.worker_poll_seconds)


def start_embedded() -> Callable[[], None]:
    """Run the job loop on a daemon thread inside the API process.

    Returns a shutdown function that lets the current job finish, then joins.
    """
    stop = threading.Event()
    thread = threading.Thread(
        target=run_forever,
        args=(lambda: not stop.is_set(),),
        name="embedded-worker",
        daemon=True,
    )
    thread.start()
    log.info("embedded worker started")

    def shutdown() -> None:
        stop.set()
        thread.join(timeout=10)

    return shutdown


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())

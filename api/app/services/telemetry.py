"""Measurement recording.

Two rules:

* **Recording must never break the request it measures.** Every write here is
  wrapped: a telemetry failure is logged and swallowed, because losing a metric
  is acceptable and losing a user's case update is not.
* **Estimated values are labelled estimated.** `TokenUsage.estimated` is True
  unless the provider reported real usage, so cost can never be presented as
  measured when it was inferred.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.db.models import RequestMetric, TokenUsage

log = logging.getLogger(__name__)

#: Approximate characters per token for English prose. Used only for the local
#: providers, which have no tokenizer of their own; hosted providers report real
#: counts and those are stored verbatim.
CHARS_PER_TOKEN = 4

METRIC_RETENTION_DAYS = 14

#: Route → coarse bucket, so dashboards can group without parsing paths.
_KIND_PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"/ask$|/ai-responses$|/summarise$"), "ai"),
    (re.compile(r"/search$|/retrieval-records"), "retrieval"),
    (re.compile(r"/documents$|/retry$|/reindex$"), "ingest"),
]


def classify_route(path: str) -> str:
    for pattern, kind in _KIND_PATTERNS:
        if pattern.search(path):
            return kind
    return "api"


def normalise_route(path: str) -> str:
    """Collapse ids so `/cases/<uuid>/ask` groups with every other case's ask.

    Without this, per-route percentiles would be computed over a population of
    one and mean nothing.
    """
    collapsed = re.sub(
        r"/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
        "/{id}",
        path,
        flags=re.IGNORECASE,
    )
    return re.sub(r"/\d+(?=/|$)", "/{n}", collapsed)[:160]


def record_request(
    db: Session,
    *,
    path: str,
    method: str,
    status_code: int,
    duration_ms: float,
    org_id: str | None = None,
    request_id: str | None = None,
) -> None:
    try:
        db.add(
            RequestMetric(
                org_id=org_id,
                route=normalise_route(path),
                method=method,
                status_code=status_code,
                duration_ms=round(duration_ms, 2),
                kind=classify_route(path),
                request_id=request_id,
                created_at=datetime.now(timezone.utc),
            )
        )
        db.commit()
    except Exception:  # pragma: no cover - telemetry must never break a request
        log.warning("failed to record request metric for %s", path, exc_info=True)
        db.rollback()


def record_tokens(
    db: Session,
    *,
    operation: str,
    provider: str,
    model_id: str,
    input_text: str = "",
    output_text: str = "",
    input_tokens: int | None = None,
    output_tokens: int | None = None,
    calls: int = 1,
    duration_ms: int = 0,
    org_id: str | None = None,
    case_id: str | None = None,
    cost_usd: float | None = None,
) -> None:
    """Record one model call. Counts are exact when the provider supplies them,
    character-estimated otherwise - and the row says which."""
    estimated = input_tokens is None and output_tokens is None
    try:
        db.add(
            TokenUsage(
                org_id=org_id,
                case_id=case_id,
                operation=operation,
                provider=provider,
                model_id=model_id,
                input_tokens=(
                    input_tokens
                    if input_tokens is not None
                    else len(input_text) // CHARS_PER_TOKEN
                ),
                output_tokens=(
                    output_tokens
                    if output_tokens is not None
                    else len(output_text) // CHARS_PER_TOKEN
                ),
                calls=calls,
                estimated=estimated,
                cost_usd=cost_usd,
                duration_ms=duration_ms,
                created_at=datetime.now(timezone.utc),
            )
        )
        db.flush()
    except Exception:  # pragma: no cover
        log.warning("failed to record token usage for %s", operation, exc_info=True)


def prune(db: Session, *, days: int = METRIC_RETENTION_DAYS) -> int:
    """Metrics are operational, not evidential - they age out on a short window
    so the table cannot grow without bound."""
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    result = db.execute(delete(RequestMetric).where(RequestMetric.created_at < cutoff))
    db.commit()
    return result.rowcount or 0

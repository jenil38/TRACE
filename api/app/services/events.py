"""The single choke point for the append-only case ledger.

Events are written in the same transaction as the state change they describe.
No dual-write, no outbox drift: both succeed or both roll back (docs/12 §5).
"""

from __future__ import annotations

from datetime import datetime, timezone

from decimal import Decimal

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.db.models import AuditEvent, Case, CaseEvent


def _jsonable(value):
    """Coerce ORM value types into something the JSON column can store.

    Numeric columns surface as Decimal and datetimes as objects; either one
    would raise at INSERT time and take the whole transaction - including the
    state change the event describes - down with it.
    """
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_jsonable(v) for v in value]
    return value


def emit(
    db: Session,
    *,
    case: Case,
    event_type: str,
    summary: str,
    actor_type: str = "SYSTEM",
    actor_id: str | None = None,
    actor_label: str = "System",
    subject_type: str | None = None,
    subject_id: str | None = None,
    detail: str | None = None,
    payload: dict | None = None,
    request_id: str | None = None,
) -> CaseEvent:
    """Append one ledger row.

    `seq` comes from a per-case counter with a unique constraint, so gaps and
    reordering are detectable.

    The increment is done **by the database**, not in Python. It used to read
    `case.event_seq` into the process, add one, and write it back - so two
    concurrent appends to the same case (an upload finishing while a reviewer
    acts, which is routine) both read the same value and both tried to write the
    next one. The unique constraint then turned that race into an IntegrityError
    that failed a legitimate request, and without the constraint it would have
    silently produced two rows claiming the same position in an append-only
    ledger.

    `UPDATE ... SET event_seq = event_seq + 1 RETURNING event_seq` is atomic and
    takes a row lock for the rest of the transaction, so concurrent appends
    serialise instead of colliding. Supported by PostgreSQL and by SQLite 3.35+.
    """
    seq = db.scalar(
        update(Case)
        .where(Case.id == case.id)
        .values(event_seq=func.coalesce(Case.event_seq, 0) + 1)
        .returning(Case.event_seq)
    )
    # Keep the in-session object consistent with what the database now holds,
    # otherwise a later flush would write back the stale Python-side value.
    case.event_seq = seq

    event = CaseEvent(
        org_id=case.org_id,
        case_id=case.id,
        seq=seq,
        event_type=event_type,
        actor_type=actor_type,
        actor_id=actor_id,
        actor_label=actor_label,
        subject_type=subject_type,
        subject_id=subject_id,
        summary=summary[:400],
        detail=detail,
        payload=_jsonable(payload or {}),
        request_id=request_id,
        occurred_at=datetime.now(timezone.utc),
    )
    db.add(event)
    db.flush()
    return event


def audit(
    db: Session,
    *,
    action: str,
    org_id: str | None = None,
    actor_id: str | None = None,
    actor_label: str = "anonymous",
    resource_type: str | None = None,
    resource_id: str | None = None,
    outcome: str = "SUCCESS",
    ip_address: str | None = None,
    user_agent: str | None = None,
    request_id: str | None = None,
    detail: dict | None = None,
) -> AuditEvent:
    """Security/access log - deliberately separate from the case ledger."""
    row = AuditEvent(
        org_id=org_id,
        actor_id=actor_id,
        actor_label=actor_label,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        outcome=outcome,
        ip_address=ip_address,
        user_agent=(user_agent or "")[:400] or None,
        request_id=request_id,
        detail=_jsonable(detail or {}),
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    return row


def latest(db: Session, case_id: str, limit: int = 50) -> list[CaseEvent]:
    return list(
        db.scalars(
            select(CaseEvent)
            .where(CaseEvent.case_id == case_id)
            .order_by(CaseEvent.seq.desc())
            .limit(limit)
        ).all()
    )

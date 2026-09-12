"""Unified audit trail and the operational dashboard."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, Query
from sqlalchemy import case as sa_case, func, or_, select

from app.api.deps import DbSession, Principal, require
from app.core.config import settings
from app.core.permissions import Permission
from app.db.models import (
    AuditEvent,
    Case,
    CaseEvent,
    Chunk,
    Document,
    Job,
    RequestMetric,
)
from app.ingestion import ocr
from app.intelligence import evaluation
from app.intelligence.embeddings import get_embedder
from app.services import jobs

router = APIRouter(tags=["observability"])


@router.get("/audit/trail")
def audit_trail(
    db: DbSession,
    principal: Principal = Depends(require(Permission.AUDIT_READ)),
    actor: str | None = Query(default=None, description="user id or label substring"),
    case_id: str | None = Query(default=None, alias="caseId"),
    action: str | None = Query(default=None, description="prefix match, e.g. FINDING."),
    source_type: list[str] | None = Query(default=None, alias="sourceType"),
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = Query(default=200, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
):
    """One immutable trail across the case ledger and the security log.

    The two tables stay separate at rest - different readers, volumes and
    retention - but compliance asks a single question ("who did what to this
    case"), so they are merged here, tagged by origin, and sorted on one axis.
    """
    entries: list[dict] = []
    fetch = limit + offset

    if not source_type or "CASE" in source_type:
        stmt = (
            select(CaseEvent, Case)
            .join(Case, Case.id == CaseEvent.case_id)
            .where(CaseEvent.org_id == principal.org_id)
        )
        if case_id:
            stmt = stmt.where(CaseEvent.case_id == case_id)
        if action:
            stmt = stmt.where(CaseEvent.event_type.like(f"{action}%"))
        if since:
            stmt = stmt.where(CaseEvent.occurred_at >= since)
        if until:
            stmt = stmt.where(CaseEvent.occurred_at <= until)
        if actor:
            stmt = stmt.where(
                or_(
                    CaseEvent.actor_id == actor,
                    func.lower(CaseEvent.actor_label).like(f"%{actor.lower()}%"),
                )
            )
        wanted = [
            s for s in (source_type or [])
            if s in {"USER", "MODEL", "SYSTEM", "INTEGRATION"}
        ]
        if wanted:
            stmt = stmt.where(CaseEvent.actor_type.in_(wanted))

        for event, case_row in db.execute(
            stmt.order_by(CaseEvent.occurred_at.desc()).limit(fetch)
        ).all():
            payload = event.payload or {}
            entries.append(
                {
                    "id": event.id,
                    "origin": "CASE",
                    "at": event.occurred_at,
                    "action": event.event_type,
                    "actorType": event.actor_type,
                    "actorId": event.actor_id,
                    "actorLabel": event.actor_label,
                    "caseId": event.case_id,
                    "caseNumber": case_row.case_number,
                    "subjectType": event.subject_type,
                    "subjectId": event.subject_id,
                    "summary": event.summary,
                    "detail": event.detail,
                    # before/after only where the emitter recorded them; showing
                    # the whole payload otherwise would be noise, not provenance.
                    "before": payload.get("before"),
                    "after": payload.get("after") or payload.get("changes"),
                    "meta": payload,
                    "seq": event.seq,
                }
            )

    if not source_type or "SECURITY" in source_type:
        stmt = select(AuditEvent).where(AuditEvent.org_id == principal.org_id)
        if action:
            stmt = stmt.where(AuditEvent.action.like(f"{action}%"))
        if since:
            stmt = stmt.where(AuditEvent.created_at >= since)
        if until:
            stmt = stmt.where(AuditEvent.created_at <= until)
        if actor:
            stmt = stmt.where(
                or_(
                    AuditEvent.actor_id == actor,
                    func.lower(AuditEvent.actor_label).like(f"%{actor.lower()}%"),
                )
            )
        if case_id:
            stmt = stmt.where(AuditEvent.resource_id == case_id)

        for row in db.scalars(
            stmt.order_by(AuditEvent.created_at.desc()).limit(fetch)
        ).all():
            detail = row.detail or {}
            entries.append(
                {
                    "id": row.id,
                    "origin": "SECURITY",
                    "at": row.created_at,
                    "action": row.action,
                    "actorType": "USER",
                    "actorId": row.actor_id,
                    "actorLabel": row.actor_label,
                    "caseId": row.resource_id if row.resource_type == "case" else None,
                    "caseNumber": None,
                    "subjectType": row.resource_type,
                    "subjectId": row.resource_id,
                    "summary": f"{row.action} ({row.outcome.lower()})",
                    "detail": None,
                    "before": detail.get("before"),
                    "after": detail.get("after") or detail.get("changes"),
                    "meta": {**detail, "ip": row.ip_address, "outcome": row.outcome},
                    "seq": None,
                }
            )

    entries.sort(key=lambda e: e["at"], reverse=True)

    return {
        "total": len(entries),
        "limit": limit,
        "offset": offset,
        "entries": entries[offset : offset + limit],
        "filters": {
            "actions": sorted({e["action"] for e in entries})[:80],
            "actorTypes": sorted({e["actorType"] for e in entries if e["actorType"]}),
            "origins": sorted({e["origin"] for e in entries}),
        },
        "integrity": (
            "case_event has UPDATE and DELETE revoked at the database role level "
            "with a rejecting trigger on PostgreSQL. Entries are append-only."
        ),
    }


@router.get("/observability")
def observability(
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
    hours: int = Query(default=24, ge=1, le=168),
):
    """Operational dashboard, measured from stored telemetry."""
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    queue = jobs.queue_stats(db)

    route_rows = db.execute(
        select(
            RequestMetric.route,
            func.count(RequestMetric.id),
            func.avg(RequestMetric.duration_ms),
            func.max(RequestMetric.duration_ms),
            func.sum(sa_case((RequestMetric.status_code >= 500, 1), else_=0)),
        )
        .where(RequestMetric.created_at >= since)
        .group_by(RequestMetric.route)
        .order_by(func.avg(RequestMetric.duration_ms).desc())
        .limit(15)
    ).all()

    # Storage is measured from disk rather than summed from byte_size, so an
    # orphaned or duplicated file is visible instead of hidden.
    storage_bytes, file_count = 0, 0
    storage_ok = True
    try:
        for path in settings.storage_dir.glob("*"):
            if path.is_file():
                storage_bytes += path.stat().st_size
                file_count += 1
    except OSError:
        storage_ok = False

    db_bytes = None
    if not settings.is_postgres:
        try:
            db_bytes = Path(settings.database_url.replace("sqlite:///", "")).stat().st_size
        except OSError:
            db_bytes = None

    by_status = {
        s: c
        for s, c in db.execute(
            select(Document.status, func.count(Document.id))
            .where(Document.org_id == principal.org_id, Document.deleted_at.is_(None))
            .group_by(Document.status)
        ).all()
    }

    ocr_failures = db.scalar(
        select(func.count(Document.id)).where(
            Document.org_id == principal.org_id,
            Document.failure_code.in_(["OCR_LOW_QUALITY", "OCR_UNAVAILABLE"]),
        )
    ) or 0

    total_chunks = db.scalar(
        select(func.count(Chunk.id)).where(Chunk.org_id == principal.org_id)
    ) or 0
    embedded_chunks = db.scalar(
        select(func.count(Chunk.id)).where(
            Chunk.org_id == principal.org_id, Chunk.embedding.isnot(None)
        )
    ) or 0

    recent_failures = db.scalars(
        select(Job)
        .where(Job.status == "FAILED", Job.org_id == principal.org_id)
        .order_by(Job.created_at.desc())
        .limit(10)
    ).all()

    return {
        "windowHours": hours,
        "system": [m.as_dict() for m in evaluation.system_metrics(db, hours=hours)],
        "routes": [
            {
                "route": route,
                "count": count,
                "avgMs": round(float(avg or 0), 1),
                "maxMs": round(float(mx or 0), 1),
                "errors": int(errors or 0),
            }
            for route, count, avg, mx, errors in route_rows
        ],
        "queue": {
            **queue,
            "recentFailures": [
                {
                    "id": j.id,
                    "task": j.task,
                    "targetId": j.target_id,
                    "attempts": j.attempts,
                    "error": (j.error or "")[:200],
                    "createdAt": j.created_at,
                }
                for j in recent_failures
            ],
        },
        "worker": {
            "running": queue["running"],
            "queued": queue["queued"],
            "failed": queue["failed"],
            # Liveness is inferred from the most recent claim: there is no
            # heartbeat table, and an invented "UP" badge would be a lie.
            "lastClaimAt": db.scalar(
                select(func.max(Job.started_at)).where(Job.org_id == principal.org_id)
            ),
        },
        "documents": {
            "byStatus": by_status,
            "total": sum(by_status.values()),
            "ocrFailures": ocr_failures,
        },
        "embeddings": {
            "chunksTotal": total_chunks,
            "chunksEmbedded": embedded_chunks,
            "coverage": (
                round(embedded_chunks / total_chunks, 4) if total_chunks else None
            ),
            "model": get_embedder().name,
            "dimensions": settings.embedding_dim,
        },
        "storage": {
            "documentBytes": storage_bytes,
            "fileCount": file_count,
            "databaseBytes": db_bytes,
            "available": storage_ok,
        },
        "database": {
            "dialect": "postgresql" if settings.is_postgres else "sqlite",
            "vectorIndex": (
                "ivfflat" if settings.is_postgres else "brute-force (in-process)"
            ),
            "reachable": True,
        },
        "ocr": {"available": ocr.is_available(), "engine": ocr.available_engine()},
    }

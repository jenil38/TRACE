"""Review queue, processing status, SSE stream, health and audit."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sse_starlette.sse import EventSourceResponse

from app.api.deps import CurrentUser, DbSession, Principal, get_case_or_404, require
from app.core.config import settings
from app.core.permissions import Permission
from app.core.security import TokenError, create_stream_token, decode_token
from app.db.models import (
    AuditEvent,
    Case,
    CaseEvent,
    Chunk,
    Document,
    Job,
    ReviewItem,
    User,
)
from app.db.session import SessionLocal
from app.ingestion import ocr
from app.intelligence.embeddings import get_embedder
from app.schemas import JobOut, ReviewItemOut, UserRef
from app.services import events, jobs
from app.services.cases import recompute_case_intelligence

router = APIRouter(tags=["system"])


def _user_ref(user) -> UserRef | None:
    if user is None:
        return None
    return UserRef(id=user.id, name=user.display_name, initials=user.initials, role=user.role)


# ---------------------------------------------------------------- review ---

@router.get("/review", response_model=list[ReviewItemOut])
def review_queue(
    db: DbSession,
    principal: Principal = Depends(require(Permission.REVIEW_READ)),
    status: list[str] | None = Query(default=None),
):
    stmt = (
        select(ReviewItem, Case)
        .join(Case, Case.id == ReviewItem.case_id)
        .where(ReviewItem.org_id == principal.org_id)
    )
    stmt = stmt.where(
        ReviewItem.status.in_(status) if status else ReviewItem.status.in_(["PENDING", "IN_PROGRESS"])
    )
    rows = db.execute(stmt.order_by(ReviewItem.sla_due_at.asc().nullslast())).all()
    return [
        ReviewItemOut(
            id=item.id,
            case_id=item.case_id,
            case_number=case.case_number,
            case_title=case.title,
            reason_codes=list(item.reason_codes or []),
            headline=item.headline,
            status=item.status,
            assigned_to=_user_ref(item.assigned_to),
            sla_due_at=item.sla_due_at,
            created_at=item.created_at,
        )
        for item, case in rows
    ]


@router.post("/review/{item_id}/claim", response_model=ReviewItemOut)
def claim_review(
    item_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.REVIEW_ACT)),
):
    item, case = _review(db, principal, item_id)
    item.assigned_to_id = principal.id
    item.status = "IN_PROGRESS"
    events.emit(
        db, case=case, event_type="REVIEW.CLAIMED",
        summary=f"Review claimed by {principal.label}",
        actor_type="USER", actor_id=principal.id, actor_label=principal.label,
        subject_type="review", subject_id=item.id,
    )
    db.commit()
    db.refresh(item)
    return _review_out(item, case)


@router.post("/review/{item_id}/approve", response_model=ReviewItemOut)
def approve_review(
    item_id: str,
    db: DbSession,
    note: str = Query(default="Approved"),
    principal: Principal = Depends(require(Permission.REVIEW_ACT)),
):
    item, case = _review(db, principal, item_id)
    if float(case.claim_value or 0) > float(principal.user.authority_limit):
        raise HTTPException(
            status_code=403,
            detail=f"Claim value exceeds your authority limit of {float(principal.user.authority_limit):,.2f}",
        )
    item.status = "APPROVED"
    item.decision_note = note
    item.decided_by_id = principal.id
    item.decided_at = datetime.now(timezone.utc)
    if case.state == "IN_REVIEW":
        case.state = "READY_FOR_DECISION"
    events.emit(
        db, case=case, event_type="REVIEW.APPROVED", summary="Review approved",
        detail=note, actor_type="USER", actor_id=principal.id,
        actor_label=principal.label, subject_type="review", subject_id=item.id,
    )
    db.commit()
    db.refresh(item)
    return _review_out(item, case)


@router.post("/review/{item_id}/return", response_model=ReviewItemOut)
def return_review(
    item_id: str,
    db: DbSession,
    note: str = Query(default="Returned for more evidence"),
    principal: Principal = Depends(require(Permission.REVIEW_ACT)),
):
    item, case = _review(db, principal, item_id)
    item.status = "RETURNED"
    item.decision_note = note
    item.decided_by_id = principal.id
    item.decided_at = datetime.now(timezone.utc)
    if case.state == "IN_REVIEW":
        case.state = "ANALYSIS"
    events.emit(
        db, case=case, event_type="REVIEW.RETURNED", summary="Returned to analyst",
        detail=note, actor_type="USER", actor_id=principal.id,
        actor_label=principal.label, subject_type="review", subject_id=item.id,
    )
    db.commit()
    db.refresh(item)
    return _review_out(item, case)


def _review(db, principal, item_id: str) -> tuple[ReviewItem, Case]:
    item = db.get(ReviewItem, item_id)
    if item is None or item.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Review item not found")
    case = db.get(Case, item.case_id)
    return item, case


def _review_out(item: ReviewItem, case: Case) -> ReviewItemOut:
    return ReviewItemOut(
        id=item.id, case_id=item.case_id, case_number=case.case_number,
        case_title=case.title, reason_codes=list(item.reason_codes or []),
        headline=item.headline, status=item.status,
        assigned_to=_user_ref(item.assigned_to), sla_due_at=item.sla_due_at,
        created_at=item.created_at,
    )


# ------------------------------------------------------------ processing ---

@router.get("/cases/{case_id}/processing")
def processing_status(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
):
    """Drives the pipeline visual: real per-document stage + job telemetry."""
    case = get_case_or_404(db, principal, case_id)
    documents = db.scalars(
        select(Document).where(
            Document.case_id == case.id, Document.deleted_at.is_(None)
        )
    ).all()
    job_rows = db.scalars(
        select(Job)
        .where(Job.target_id.in_([d.id for d in documents] or [""]))
        .order_by(Job.created_at.desc())
    ).all()
    job_by_doc: dict[str, Job] = {}
    for j in job_rows:
        job_by_doc.setdefault(j.target_id, j)

    return {
        "caseId": case.id,
        "documents": [
            {
                "id": d.id,
                "filename": d.filename,
                "status": d.status,
                "stageIndex": d.stage_index,
                "failureStage": d.failure_stage,
                "failureCode": d.failure_code,
                "failureMessage": d.failure_message,
                "retryCount": d.retry_count,
                "pageCount": d.page_count,
                "chunkCount": d.chunk_count,
                "ocrUsed": d.ocr_used,
                "ocrConfidence": float(d.ocr_confidence) if d.ocr_confidence is not None else None,
                "job": (
                    {
                        "id": job_by_doc[d.id].id,
                        "status": job_by_doc[d.id].status,
                        "attempts": job_by_doc[d.id].attempts,
                        "maxAttempts": job_by_doc[d.id].max_attempts,
                        "progress": job_by_doc[d.id].progress,
                        "stage": job_by_doc[d.id].stage,
                        "error": job_by_doc[d.id].error,
                    }
                    if d.id in job_by_doc
                    else None
                ),
            }
            for d in documents
        ],
        "queue": jobs.queue_stats(db),
    }


@router.get("/jobs", response_model=list[JobOut])
def list_jobs(
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
    status: list[str] | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
):
    stmt = select(Job).where(Job.org_id == principal.org_id)
    if status:
        stmt = stmt.where(Job.status.in_(status))
    rows = db.scalars(stmt.order_by(Job.created_at.desc()).limit(limit)).all()
    return [JobOut.model_validate(j) for j in rows]


# ------------------------------------------------------------------ SSE ----

@router.post("/cases/{case_id}/stream-ticket")
def stream_ticket(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    """Mint a 60-second credential for one case's event stream.

    Obtained over a normal authenticated request — bearer in a header — so the
    access token never has to appear in a URL. The caller must already be able
    to read the case, which is checked here rather than inside the stream.
    """
    get_case_or_404(db, principal, case_id)
    return {
        "ticket": create_stream_token(
            user_id=principal.id, org_id=principal.org_id, case_id=case_id
        ),
        "expiresIn": 60,
    }


@router.get("/cases/{case_id}/stream")
async def stream(case_id: str, request: Request, ticket: str = Query(...)):
    """Live case updates.

    Authorised by a short-lived, case-scoped ticket rather than the access
    token. `typ="stream"` means this value is rejected by every other endpoint,
    so a URL captured from a log or history grants nothing but sixty seconds of
    one case's event feed.
    """
    try:
        claims = decode_token(ticket, expect="stream")
    except TokenError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc

    if claims.get("case") != case_id:
        # A ticket for one case must not open another's stream.
        raise HTTPException(status_code=403, detail="Ticket is not valid for this case")

    async def publisher():
        last_seq = 0
        last_status: dict[str, str] = {}
        while True:
            if await request.is_disconnected():
                break
            db = SessionLocal()
            try:
                case = db.get(Case, case_id)
                if case is None or case.org_id != claims.get("org"):
                    yield {"event": "error", "data": json.dumps({"detail": "Not found"})}
                    break

                # The connection was authorised once, but it can live for hours.
                # Re-check the account each pass so disabling a user actually
                # ends their open streams rather than only their next request.
                viewer = db.get(User, claims.get("sub"))
                if viewer is None or not viewer.is_active or viewer.status != "ACTIVE":
                    yield {
                        "event": "error",
                        "data": json.dumps({"detail": "Session is no longer valid"}),
                    }
                    break

                new_events = db.scalars(
                    select(CaseEvent)
                    .where(CaseEvent.case_id == case_id, CaseEvent.seq > last_seq)
                    .order_by(CaseEvent.seq)
                    .limit(50)
                ).all()
                for event in new_events:
                    last_seq = event.seq
                    yield {
                        "event": "case-event",
                        "data": json.dumps(
                            {
                                "id": event.id,
                                "seq": event.seq,
                                "type": event.event_type,
                                "actorType": event.actor_type,
                                "actorLabel": event.actor_label,
                                "summary": event.summary,
                                "subjectType": event.subject_type,
                                "subjectId": event.subject_id,
                                "occurredAt": event.occurred_at.isoformat(),
                            }
                        ),
                    }

                docs = db.scalars(
                    select(Document).where(
                        Document.case_id == case_id, Document.deleted_at.is_(None)
                    )
                ).all()
                for d in docs:
                    signature = f"{d.status}:{d.stage_index}"
                    if last_status.get(d.id) != signature:
                        last_status[d.id] = signature
                        yield {
                            "event": "document-status",
                            "data": json.dumps(
                                {
                                    "id": d.id,
                                    "filename": d.filename,
                                    "status": d.status,
                                    "stageIndex": d.stage_index,
                                    "failureCode": d.failure_code,
                                    "failureMessage": d.failure_message,
                                    "pageCount": d.page_count,
                                    "chunkCount": d.chunk_count,
                                }
                            ),
                        }
            finally:
                db.close()
            await asyncio.sleep(1.5)

    return EventSourceResponse(publisher())


# --------------------------------------------------------------- health ---

@router.get("/health")
def health():
    return {"status": "ok", "environment": settings.environment}


@router.get("/health/detail")
def health_detail(
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
):
    queue = jobs.queue_stats(db)
    documents = db.execute(
        select(Document.status, func.count(Document.id))
        .where(Document.org_id == principal.org_id)
        .group_by(Document.status)
    ).all()
    by_status = {status: count for status, count in documents}
    total = sum(by_status.values()) or 1
    failed = by_status.get("FAILED", 0)

    ocr_rows = db.scalars(
        select(Document.ocr_confidence).where(
            Document.org_id == principal.org_id, Document.ocr_confidence.isnot(None)
        )
    ).all()
    buckets: dict[str, int] = {}
    for value in ocr_rows:
        low = int(float(value) * 10) / 10
        buckets[f"{low:.1f}–{low + 0.1:.1f}"] = buckets.get(f"{low:.1f}–{low + 0.1:.1f}", 0) + 1

    chunk_count = db.scalar(
        select(func.count(Chunk.id)).where(Chunk.org_id == principal.org_id)
    ) or 0
    embedder = get_embedder()

    return {
        "services": [
            {"id": "api", "name": "API", "status": "OPERATIONAL", "latencyMs": 0,
             "detail": f"{settings.environment}"},
            {"id": "database", "name": "Database", "status": "OPERATIONAL", "latencyMs": 0,
             "detail": "PostgreSQL + pgvector" if settings.is_postgres else "SQLite (dev)"},
            {"id": "worker", "name": "Ingestion worker",
             "status": "DEGRADED" if queue["failed"] else "OPERATIONAL",
             "latencyMs": 0,
             "detail": f"{queue['queued']} queued, {queue['running']} running, {queue['failed']} failed"},
            {"id": "ocr", "name": "OCR engine",
             "status": "OPERATIONAL" if ocr.is_available() else "DOWN",
             "latencyMs": 0,
             "detail": ocr.available_engine() or "no backend installed"},
            {"id": "embeddings", "name": "Embeddings", "status": "OPERATIONAL",
             "latencyMs": 0, "detail": embedder.name},
        ],
        "queueDepth": queue["queued"],
        "workers": {"active": queue["running"], "total": queue["running"] + queue["queued"]},
        "documentsByStatus": by_status,
        "extractionFailureRate": round(failed / total, 4),
        "chunkCount": chunk_count,
        "embeddingModel": embedder.name,
        "embeddingDim": settings.embedding_dim,
        "ocrAvailable": ocr.is_available(),
        "ocrConfidenceBuckets": [
            {"bucket": k, "count": v} for k, v in sorted(buckets.items())
        ],
        "thresholds": {
            "tauAuto": settings.tau_auto,
            "tauReview": settings.tau_review,
            "tauRetrieval": settings.tau_retrieval,
        },
    }


@router.get("/audit")
def audit_log(
    db: DbSession,
    principal: Principal = Depends(require(Permission.AUDIT_READ)),
    limit: int = Query(default=100, ge=1, le=500),
):
    rows = db.scalars(
        select(AuditEvent)
        .where(AuditEvent.org_id == principal.org_id)
        .order_by(AuditEvent.created_at.desc())
        .limit(limit)
    ).all()
    return [
        {
            "id": r.id, "action": r.action, "actorLabel": r.actor_label,
            "resourceType": r.resource_type, "resourceId": r.resource_id,
            "outcome": r.outcome, "ipAddress": r.ip_address,
            "detail": r.detail, "createdAt": r.created_at,
        }
        for r in rows
    ]


@router.get("/users", response_model=list[UserRef])
def list_users(
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    rows = db.scalars(
        select(User).where(User.org_id == principal.org_id, User.is_active.is_(True))
    ).all()
    return [_user_ref(u) for u in rows]


@router.post("/cases/{case_id}/reindex", status_code=202)
def reindex_case(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_RETRY)),
):
    """Re-run the pipeline over every document in the case."""
    case = get_case_or_404(db, principal, case_id)
    documents = db.scalars(
        select(Document).where(
            Document.case_id == case.id, Document.deleted_at.is_(None)
        )
    ).all()
    for d in documents:
        d.status = "QUEUED"
        d.stage_index = 0
        jobs.enqueue(
            db, task="process_document", target_type="document",
            target_id=d.id, org_id=case.org_id,
        )
    recompute_case_intelligence(db, case)
    db.commit()
    return {"queued": len(documents)}

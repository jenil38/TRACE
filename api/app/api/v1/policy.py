"""Policy knowledge base: versioned org-wide policy documents.

Kept deliberately separate from case evidence. A policy is org-scoped, has an
effective window and is retrieved across cases; case evidence must never leave
its case. Mixing the two is how one claimant's documents end up cited in
another's decision.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import Field
from sqlalchemy import or_, select

from app.api.deps import DbSession, Principal, get_case_or_404, require
from app.core.config import settings
from app.core.permissions import Permission
from app.db.models import Case, Chunk, Document, PolicySource
from app.ingestion.detect import UnsupportedFileType, validate_upload
from app.intelligence.retrieval import RetrievalFilters, search
from app.schemas import Schema
from app.services import events, jobs

router = APIRouter(prefix="/policies", tags=["policy"])


class PolicyOut(Schema):
    id: str
    policy_key: str
    title: str
    version: str
    effective_from: datetime | None
    effective_to: datetime | None
    tags: list[str]
    jurisdiction: str | None
    is_active: bool
    document_id: str | None
    #: mirrors the underlying document so the UI can show processing state
    status: str | None = None
    chunk_count: int = 0
    page_count: int | None = None
    embedded: bool = False
    failure_code: str | None = None
    created_at: datetime


class PolicyUpdate(Schema):
    title: str | None = None
    version: str | None = None
    effective_from: datetime | None = None
    effective_to: datetime | None = None
    tags: list[str] | None = None
    jurisdiction: str | None = None
    is_active: bool | None = None


def _out(db, p: PolicySource) -> PolicyOut:
    document = db.get(Document, p.document_id) if p.document_id else None
    embedded = False
    if document:
        embedded = bool(
            db.scalar(
                select(Chunk.id)
                .where(Chunk.document_id == document.id, Chunk.embedding.isnot(None))
                .limit(1)
            )
        )
    return PolicyOut(
        id=p.id, policy_key=p.policy_key, title=p.title, version=p.version,
        effective_from=p.effective_from, effective_to=p.effective_to,
        tags=list(p.tags or []), jurisdiction=p.jurisdiction, is_active=p.is_active,
        document_id=p.document_id,
        status=document.status if document else None,
        chunk_count=document.chunk_count if document else 0,
        page_count=document.page_count if document else None,
        embedded=embedded,
        failure_code=document.failure_code if document else None,
        created_at=p.created_at,
    )


@router.get("", response_model=list[PolicyOut])
def list_policies(
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    q: str | None = None,
    tag: str | None = None,
    active_only: bool = Query(default=False, alias="activeOnly"),
    effective_on: datetime | None = Query(default=None, alias="effectiveOn"),
):
    stmt = select(PolicySource).where(PolicySource.org_id == principal.org_id)
    if active_only:
        stmt = stmt.where(PolicySource.is_active.is_(True))
    if q:
        pattern = f"%{q.lower()}%"
        stmt = stmt.where(
            or_(
                PolicySource.title.ilike(pattern),
                PolicySource.policy_key.ilike(pattern),
            )
        )
    if effective_on:
        # A policy applies on a date if its window contains it; an open end is
        # treated as still in force.
        stmt = stmt.where(
            or_(PolicySource.effective_from.is_(None), PolicySource.effective_from <= effective_on),
            or_(PolicySource.effective_to.is_(None), PolicySource.effective_to >= effective_on),
        )
    rows = db.scalars(stmt.order_by(PolicySource.policy_key, PolicySource.version)).all()
    if tag:
        rows = [r for r in rows if tag in (r.tags or [])]
    return [_out(db, r) for r in rows]


@router.post("", response_model=PolicyOut, status_code=202)
async def upload_policy(
    db: DbSession,
    file: UploadFile = File(...),
    policy_key: str = Form(..., alias="policyKey"),
    title: str = Form(...),
    version: str = Form("1.0"),
    tags: str = Form(""),
    jurisdiction: str = Form(""),
    effective_from: str = Form("", alias="effectiveFrom"),
    effective_to: str = Form("", alias="effectiveTo"),
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    """Upload a policy version.

    The document is attached to a hidden per-organisation policy case so it
    reuses the entire ingestion pipeline - extraction, OCR, chunking, embedding
    - rather than needing a parallel path that would inevitably drift.
    """
    data = await file.read()
    try:
        detected = validate_upload(
            data, file.filename or "policy", settings.max_upload_mb * 1024 * 1024
        )
    except UnsupportedFileType as exc:
        raise HTTPException(
            status_code=415, detail=f"Unsupported policy file type: {exc.detected}"
        ) from exc
    except ValueError as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc

    library = _library_case(db, principal)
    digest = hashlib.sha256(data).hexdigest()

    existing = db.scalar(
        select(Document).where(
            Document.case_id == library.id,
            Document.sha256 == digest,
            Document.deleted_at.is_(None),
        )
    )
    if existing:
        document = existing
    else:
        storage_name = f"policy_{digest[:16]}_{Path(file.filename or 'policy').name}"
        (settings.storage_dir / storage_name).write_bytes(data)
        document = Document(
            org_id=principal.org_id,
            case_id=library.id,
            filename=file.filename or "policy",
            mime_type=detected.mime_type,
            byte_size=len(data),
            sha256=digest,
            storage_key=storage_name,
            status="QUEUED",
            stage_index=0,
            is_policy=True,
            doc_class="POLICY_SCHEDULE",
            uploaded_by_id=principal.id,
        )
        db.add(document)
        db.flush()
        jobs.enqueue(
            db, task="process_document", target_type="document",
            target_id=document.id, org_id=principal.org_id,
        )

    row = PolicySource(
        org_id=principal.org_id,
        document_id=document.id,
        policy_key=policy_key.strip().upper()[:64],
        title=title.strip()[:240],
        version=version.strip()[:32] or "1.0",
        effective_from=_parse_date(effective_from),
        effective_to=_parse_date(effective_to),
        tags=[t.strip() for t in tags.split(",") if t.strip()][:12],
        jurisdiction=jurisdiction.strip()[:32] or None,
        is_active=True,
        uploaded_by_id=principal.id,
    )
    db.add(row)
    db.flush()

    # A new version supersedes older ones of the same key.
    superseded = db.scalars(
        select(PolicySource).where(
            PolicySource.org_id == principal.org_id,
            PolicySource.policy_key == row.policy_key,
            PolicySource.id != row.id,
            PolicySource.is_active.is_(True),
        )
    ).all()
    for old in superseded:
        old.is_active = False
        if old.effective_to is None and row.effective_from:
            old.effective_to = row.effective_from

    events.audit(
        db,
        action="POLICY.UPLOADED",
        org_id=principal.org_id,
        actor_id=principal.id,
        actor_label=principal.label,
        resource_type="policy",
        resource_id=row.id,
        detail={
            "policyKey": row.policy_key,
            "version": row.version,
            "supersededVersions": len(superseded),
        },
    )
    db.commit()
    db.refresh(row)
    return _out(db, row)


@router.patch("/{policy_id}", response_model=PolicyOut)
def update_policy(
    policy_id: str,
    payload: PolicyUpdate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    row = _get(db, principal, policy_id)
    changes: dict[str, list] = {}
    for field, value in payload.model_dump(exclude_unset=True, by_alias=False).items():
        before = getattr(row, field, None)
        if before != value:
            setattr(row, field, value)
            changes[field] = [
                before.isoformat() if isinstance(before, datetime) else before,
                value.isoformat() if isinstance(value, datetime) else value,
            ]
    if changes:
        events.audit(
            db, action="POLICY.UPDATED", org_id=principal.org_id,
            actor_id=principal.id, actor_label=principal.label,
            resource_type="policy", resource_id=row.id, detail={"changes": changes},
        )
    db.commit()
    db.refresh(row)
    return _out(db, row)


@router.post("/search")
def search_policies(
    db: DbSession,
    query: str = Query(..., min_length=1, max_length=500),
    top_k: int = Query(default=8, ge=1, le=25, alias="topK"),
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    """Semantic search across the policy library only."""
    library = _library_case(db, principal, create=False)
    if library is None:
        return {"results": [], "candidateCount": 0, "note": "No policy has been uploaded yet."}

    result = search(
        db,
        query,
        filters=RetrievalFilters(case_id=library.id, policy_only=True),
        top_k=top_k,
        mode="hybrid",
        org_id=principal.org_id,
    )
    db.commit()

    by_document = {
        p.document_id: p
        for p in db.scalars(
            select(PolicySource).where(PolicySource.org_id == principal.org_id)
        ).all()
    }
    return {
        "query": result.query,
        "normalisedQuery": result.normalised_query,
        "candidateCount": result.candidate_count,
        "threshold": result.threshold,
        "durationMs": result.duration_ms,
        "results": [_clause(s, by_document) for s in result.results],
    }


@router.post("/compare/{case_id}")
def compare_against_case(
    case_id: str,
    db: DbSession,
    top_k: int = Query(default=5, ge=1, le=15, alias="topK"),
    principal: Principal = Depends(require(Permission.AI_INVOKE)),
):
    """For each open contradiction and evidence gap on a case, retrieve the
    policy clauses that bear on it.

    This is the concrete "compare policy against case evidence" operation: it
    turns a library into something that participates in the investigation
    instead of sitting beside it.
    """
    from app.db.models import Contradiction, EvidenceGap

    case = get_case_or_404(db, principal, case_id)
    library = _library_case(db, principal, create=False)
    if library is None:
        return {"caseId": case.id, "comparisons": [], "note": "No policy has been uploaded yet."}

    probes: list[tuple[str, str, str]] = []
    for c in db.scalars(
        select(Contradiction).where(
            Contradiction.case_id == case.id, Contradiction.status == "OPEN"
        )
    ).all():
        probes.append(("contradiction", c.id, f"{c.title} {c.category or ''}"))
    for g in db.scalars(
        select(EvidenceGap).where(
            EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
        )
    ).all():
        probes.append(("gap", g.id, g.label))

    if not probes:
        probes.append(("case", case.id, f"{case.title} {case.case_type}"))

    by_document = {
        p.document_id: p
        for p in db.scalars(
            select(PolicySource).where(PolicySource.org_id == principal.org_id)
        ).all()
    }

    comparisons = []
    for kind, subject_id, probe in probes[:8]:
        result = search(
            db, probe,
            filters=RetrievalFilters(case_id=library.id, policy_only=True),
            top_k=top_k, mode="hybrid", persist=False, org_id=principal.org_id,
        )
        comparisons.append(
            {
                "subjectType": kind,
                "subjectId": subject_id,
                "probe": probe,
                "clauses": [_clause(s, by_document) for s in result.results],
            }
        )
    db.commit()
    return {"caseId": case.id, "comparisons": comparisons}


# ---------------------------------------------------------------- helpers --

LIBRARY_TITLE = "Policy library"


def _clause(scored, by_document: dict) -> dict:
    """One retrieved policy clause.

    Search and case-comparison return the identical shape: a clause is the same
    object whichever question surfaced it, and two near-identical payloads would
    guarantee the UI drifted into handling them differently.
    """
    source = by_document.get(scored.chunk.document_id)
    return {
        "chunkId": scored.chunk.id,
        "documentId": scored.chunk.document_id,
        "documentName": scored.document_name,
        "page": scored.chunk.page_number,
        "sectionPath": scored.chunk.section_path,
        "excerpt": scored.chunk.content[:600],
        "score": round(scored.score, 4),
        "rank": scored.rank,
        "policyKey": source.policy_key if source else None,
        "version": source.version if source else None,
        "title": source.title if source else None,
        "isActive": source.is_active if source else None,
    }


def _library_case(db, principal, *, create: bool = True) -> Case | None:
    """The hidden per-org case that owns policy documents."""
    row = db.scalar(
        select(Case).where(
            Case.org_id == principal.org_id, Case.case_number == "POLICY-LIBRARY"
        )
    )
    if row or not create:
        return row
    row = Case(
        org_id=principal.org_id,
        case_number="POLICY-LIBRARY",
        title=LIBRARY_TITLE,
        description="Container for org-wide policy documents. Not an investigation.",
        case_type="LIABILITY",
        state="ANALYSIS",
        priority="LOW",
        archived=True,  # kept out of the case list
        risk_components={},
    )
    db.add(row)
    db.flush()
    return row


def _get(db, principal, policy_id: str) -> PolicySource:
    row = db.get(PolicySource, policy_id)
    if row is None or row.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Policy not found")
    return row


def _parse_date(value: str) -> datetime | None:
    if not value or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None

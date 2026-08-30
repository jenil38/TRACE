"""Findings, entities, contradictions, search and the copilot."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select

from app.api.deps import CurrentUser, DbSession, Principal, get_case_or_404, require
from app.core.permissions import Permission
from app.db.models import (
    AIResponse,
    Case,
    Chunk,
    Citation,
    Contradiction,
    Document,
    Entity,
    EntityMention,
    Finding,
    Relationship,
    RetrievalRecord,
)
from app.intelligence import contradictions as contra
from app.intelligence.copilot import CopilotMode, CopilotRequest, ask
from app.intelligence.retrieval import RetrievalFilters, search
from app.intelligence.safety import UnsafeQuestion
from app.schemas import (
    AskRequest,
    AskResponse,
    CitationOut,
    ContradictionOut,
    ContradictionResolve,
    EntityMentionOut,
    EntityOut,
    FindingDecision,
    FindingOut,
    RelationshipOut,
    SearchHit,
    SearchRequest,
    SearchResponse,
    UserRef,
)
from app.services import events, findings as findings_service
from app.services.cases import recompute_case_intelligence

router = APIRouter(tags=["intelligence"])


def _user_ref(user) -> UserRef | None:
    if user is None:
        return None
    return UserRef(id=user.id, name=user.display_name, initials=user.initials, role=user.role)


def _finding_out(f: Finding) -> FindingOut:
    return FindingOut(
        id=f.id,
        case_id=f.case_id,
        finding_type=f.finding_type,
        category=f.category,
        label=f.label,
        detail=f.detail,
        value=f.value,
        confidence=float(f.confidence),
        status=f.status,
        auto_accepted=f.auto_accepted,
        model_id=f.model_id,
        prompt_version=f.prompt_version,
        source_document_id=f.source_document_id,
        decided_by=_user_ref(f.decided_by),
        decided_at=f.decided_at,
        created_at=f.created_at,
        citations=[
            CitationOut(
                id=c.id,
                document_id=c.document_id,
                document_name=c.document_name,
                page=c.page,
                bbox=c.bbox,
                quote=c.quote,
                relevance=float(c.relevance),
                chunk_id=c.chunk_id,
                rank=c.rank,
            )
            for c in f.citations
        ],
    )


# -------------------------------------------------------------- findings ---

@router.get("/cases/{case_id}/findings", response_model=list[FindingOut])
def list_findings(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.FINDING_READ)),
    status: list[str] | None = Query(default=None),
    category: str | None = None,
):
    case = get_case_or_404(db, principal, case_id)
    stmt = select(Finding).where(Finding.case_id == case.id)
    if status:
        stmt = stmt.where(Finding.status.in_(status))
    if category:
        stmt = stmt.where(Finding.category == category)
    rows = db.scalars(stmt.order_by(Finding.confidence.desc())).all()
    return [_finding_out(f) for f in rows]


@router.post("/findings/{finding_id}/accept", response_model=FindingOut)
def accept_finding(
    finding_id: str,
    payload: FindingDecision,
    db: DbSession,
    principal: Principal = Depends(require(Permission.FINDING_DECIDE)),
):
    return _decide(db, principal, finding_id, True, payload.note)


@router.post("/findings/{finding_id}/reject", response_model=FindingOut)
def reject_finding(
    finding_id: str,
    payload: FindingDecision,
    db: DbSession,
    principal: Principal = Depends(require(Permission.FINDING_DECIDE)),
):
    return _decide(db, principal, finding_id, False, payload.note)


def _decide(db, principal, finding_id: str, accept: bool, note: str | None) -> FindingOut:
    finding = db.get(Finding, finding_id)
    if finding is None or finding.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Finding not found")

    case = db.get(Case, finding.case_id)
    findings_service.decide(db, finding, accept=accept, user_id=principal.id, note=note)
    events.emit(
        db,
        case=case,
        event_type="FINDING.ACCEPTED" if accept else "FINDING.REJECTED",
        summary=f"{'Accepted' if accept else 'Rejected'} {finding.label}",
        detail=note,
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="finding",
        subject_id=finding.id,
        payload={"confidence": float(finding.confidence)},
    )
    recompute_case_intelligence(db, case)
    db.commit()
    db.refresh(finding)
    return _finding_out(finding)


# -------------------------------------------------------------- entities ---

@router.get("/cases/{case_id}/entities", response_model=list[EntityOut])
def list_entities(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    entity_type: list[str] | None = Query(default=None, alias="entityType"),
    q: str | None = None,
):
    case = get_case_or_404(db, principal, case_id)
    stmt = select(Entity).where(Entity.case_id == case.id)
    if entity_type:
        stmt = stmt.where(Entity.entity_type.in_(entity_type))
    if q:
        stmt = stmt.where(Entity.normalised_value.like(f"%{q.lower()}%"))
    rows = db.scalars(stmt.order_by(Entity.mention_count.desc())).all()

    doc_map: dict[str, list[str]] = {}
    for entity_id, document_id in db.execute(
        select(EntityMention.entity_id, EntityMention.document_id)
        .join(Entity, Entity.id == EntityMention.entity_id)
        .where(Entity.case_id == case.id)
        .distinct()
    ).all():
        doc_map.setdefault(entity_id, []).append(document_id)

    # cross-case links: the same normalised value elsewhere in the org
    values = [e.normalised_value for e in rows]
    cross: dict[str, list[str]] = {}
    if values:
        for value, other_case in db.execute(
            select(Entity.normalised_value, Entity.case_id)
            .where(
                Entity.org_id == case.org_id,
                Entity.case_id != case.id,
                Entity.normalised_value.in_(values),
            )
            .distinct()
        ).all():
            cross.setdefault(value, []).append(other_case)

    return [
        EntityOut(
            id=e.id,
            case_id=e.case_id,
            entity_type=e.entity_type,
            value=e.value,
            normalised_value=e.normalised_value,
            role=e.role,
            mention_count=e.mention_count,
            confidence=float(e.confidence),
            first_seen_at=e.first_seen_at,
            last_seen_at=e.last_seen_at,
            document_ids=doc_map.get(e.id, []),
            cross_case_ids=cross.get(e.normalised_value, []),
        )
        for e in rows
    ]


@router.get("/entities/{entity_id}/mentions", response_model=list[EntityMentionOut])
def list_mentions(
    entity_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    entity = db.get(Entity, entity_id)
    if entity is None or entity.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Entity not found")

    names = {
        d.id: d.filename
        for d in db.scalars(
            select(Document).where(Document.case_id == entity.case_id)
        ).all()
    }
    return [
        EntityMentionOut(
            id=m.id,
            document_id=m.document_id,
            document_name=names.get(m.document_id),
            chunk_id=m.chunk_id,
            page_number=m.page_number,
            surface_form=m.surface_form,
            context=m.context,
            confidence=float(m.confidence),
        )
        for m in sorted(entity.mentions, key=lambda m: (m.document_id, m.page_number or 0))
    ]


@router.get("/cases/{case_id}/relationships", response_model=list[RelationshipOut])
def list_relationships(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    case = get_case_or_404(db, principal, case_id)
    rows = db.scalars(
        select(Relationship)
        .where(Relationship.case_id == case.id)
        .order_by(Relationship.strength.desc())
        .limit(300)
    ).all()
    return [
        RelationshipOut(
            id=r.id,
            source_id=r.source_id,
            target_id=r.target_id,
            kind=r.kind,
            strength=float(r.strength),
            evidence_count=r.evidence_count,
        )
        for r in rows
    ]


# -------------------------------------------------------- contradictions ---

@router.get("/cases/{case_id}/contradictions", response_model=list[ContradictionOut])
def list_contradictions(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    status: list[str] | None = Query(default=None),
):
    case = get_case_or_404(db, principal, case_id)
    stmt = select(Contradiction).where(Contradiction.case_id == case.id)
    if status:
        stmt = stmt.where(Contradiction.status.in_(status))
    rows = db.scalars(stmt.order_by(Contradiction.severity.desc())).all()
    return [ContradictionOut.model_validate(c) for c in rows]


@router.post("/cases/{case_id}/contradictions/detect", response_model=list[ContradictionOut])
def detect_contradictions(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.AI_INVOKE)),
):
    case = get_case_or_404(db, principal, case_id)
    detected = contra.detect(db, case.id)
    created = contra.persist(db, case.id, case.org_id, detected)
    if created:
        events.emit(
            db,
            case=case,
            event_type="CONTRADICTION.DETECTED",
            summary=f"{created} new contradiction(s) detected",
            actor_type="MODEL",
            actor_label="contradiction-detectors-v1",
        )
    recompute_case_intelligence(db, case)
    db.commit()
    rows = db.scalars(
        select(Contradiction).where(Contradiction.case_id == case.id)
    ).all()
    return [ContradictionOut.model_validate(c) for c in rows]


@router.post("/contradictions/{contradiction_id}/resolve", response_model=ContradictionOut)
def resolve_contradiction(
    contradiction_id: str,
    payload: ContradictionResolve,
    db: DbSession,
    principal: Principal = Depends(require(Permission.FINDING_DECIDE)),
):
    row = db.get(Contradiction, contradiction_id)
    if row is None or row.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Contradiction not found")

    row.resolution = payload.resolution
    row.resolution_note = payload.note
    row.resolved_by_id = principal.id
    row.resolved_at = datetime.now(timezone.utc)
    row.status = "OPEN" if payload.resolution == "ESCALATED" else (
        "DISMISSED" if payload.resolution == "DISMISSED" else "RESOLVED"
    )

    case = db.get(Case, row.case_id)
    events.emit(
        db,
        case=case,
        event_type=f"CONTRADICTION.{payload.resolution}",
        summary=f"{row.title} marked {payload.resolution.lower()}",
        detail=payload.note,
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="contradiction",
        subject_id=row.id,
    )
    if payload.resolution == "ESCALATED" and case.state == "ANALYSIS":
        case.state = "IN_REVIEW"
    recompute_case_intelligence(db, case)
    db.commit()
    db.refresh(row)
    return ContradictionOut.model_validate(row)


# ---------------------------------------------------------------- search ---

@router.post("/search", response_model=SearchResponse)
def semantic_search(
    payload: SearchRequest,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    if payload.case_id:
        get_case_or_404(db, principal, payload.case_id)

    filters = RetrievalFilters(
        case_id=payload.case_id,
        document_ids=payload.document_ids,
        policy_only=payload.policy_only,
        include_policy=payload.include_policy,
        doc_class=payload.doc_class,
        language=payload.language,
    )
    result = search(
        db,
        payload.query,
        filters=filters,
        top_k=payload.top_k,
        mode=payload.mode,
        threshold=payload.threshold,
        org_id=principal.org_id,
    )
    db.commit()
    return SearchResponse(
        query=result.query,
        mode=result.mode,
        threshold=result.threshold,
        candidate_count=result.candidate_count,
        returned_count=len(result.results),
        duration_ms=result.duration_ms,
        embedding_model=result.embedding_model,
        results=[
            SearchHit(
                chunk_id=s.chunk.id,
                document_id=s.chunk.document_id,
                document_name=s.document_name,
                page=s.chunk.page_number,
                section_path=s.chunk.section_path,
                content=s.chunk.content,
                score=round(s.score, 4),
                dense=round(s.dense, 4),
                lexical=round(s.lexical, 4),
                rank=s.rank,
                bbox=s.chunk.bbox,
            )
            for s in result.results
        ],
    )


# --------------------------------------------------------------- copilot ---

@router.post("/cases/{case_id}/ask", response_model=AskResponse)
def ask_copilot(
    case_id: str,
    payload: AskRequest,
    db: DbSession,
    principal: Principal = Depends(require(Permission.AI_INVOKE)),
):
    case = get_case_or_404(db, principal, case_id)
    try:
        answer = ask(
            db,
            CopilotRequest(
                case_id=case.id,
                question=payload.question,
                mode=CopilotMode(payload.mode),
                document_ids=payload.document_ids,
                top_k=payload.top_k,
                retrieval_mode=payload.retrieval_mode,
            ),
            user_id=principal.id,
            org_id=principal.org_id,
        )
    except UnsafeQuestion as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    events.emit(
        db,
        case=case,
        event_type="AI.ANSWER_RETURNED"
        if answer.answer_type == "grounded"
        else "AI.INSUFFICIENT_EVIDENCE",
        summary=f"{payload.mode}: {payload.question[:120]}",
        actor_type="MODEL",
        actor_label=answer.model_id,
        subject_type="ai_response",
        subject_id=answer.id,
        payload={
            "citations": len(answer.citations),
            "confidence": answer.confidence,
            "answerType": answer.answer_type,
        },
    )
    db.commit()
    return AskResponse(**answer.__dict__)


@router.get("/cases/{case_id}/ai-responses", response_model=list[AskResponse])
def list_ai_responses(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    limit: int = Query(default=20, ge=1, le=100),
):
    """Copilot history, each entry still carrying its full retrieval trace."""
    case = get_case_or_404(db, principal, case_id)
    rows = db.scalars(
        select(AIResponse)
        .where(AIResponse.case_id == case.id)
        .order_by(AIResponse.created_at.desc())
        .limit(limit)
    ).all()

    out: list[AskResponse] = []
    for row in rows:
        record = (
            db.get(RetrievalRecord, row.retrieval_record_id)
            if row.retrieval_record_id
            else None
        )
        citations = db.scalars(
            select(Citation).where(Citation.ai_response_id == row.id)
        ).all()
        out.append(
            AskResponse(
                id=row.id,
                mode=row.mode,
                question=row.question,
                answer=row.answer,
                answer_type=row.answer_type,
                confidence=float(row.confidence),
                sections=row.sections,
                citations=[
                    {
                        "id": c.id,
                        "chunkId": c.chunk_id,
                        "documentId": c.document_id,
                        "documentName": c.document_name,
                        "page": c.page,
                        "bbox": c.bbox,
                        "quote": c.quote,
                        "relevance": float(c.relevance),
                        "rank": c.rank,
                    }
                    for c in citations
                ],
                retrieval={
                    "recordId": record.id if record else None,
                    "mode": record.mode if record else "hybrid",
                    "query": record.query if record else row.question,
                    "candidateCount": record.candidate_count if record else 0,
                    "returnedCount": record.returned_count if record else 0,
                    "threshold": float(record.threshold) if record else 0.35,
                    "embeddingModel": record.embedding_model if record else "",
                    "durationMs": record.duration_ms if record else 0,
                    "trace": record.results if record else [],
                },
                safety=row.safety,
                generator=row.generator,
                model_id=row.model_id,
                duration_ms=row.duration_ms,
            )
        )
    return out


@router.get("/retrieval-records/{record_id}")
def get_retrieval_record(
    record_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    """Backs the 'Why this answer?' panel: the full ranked trace with dense,
    lexical and fused scores for every candidate considered."""
    record = db.get(RetrievalRecord, record_id)
    if record is None or record.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Retrieval record not found")
    return {
        "id": record.id,
        "query": record.query,
        "mode": record.mode,
        "filters": record.filters,
        "topK": record.top_k,
        "candidateCount": record.candidate_count,
        "returnedCount": record.returned_count,
        "threshold": float(record.threshold),
        "embeddingModel": record.embedding_model,
        "durationMs": record.duration_ms,
        "results": record.results,
        "createdAt": record.created_at,
    }


@router.get("/cases/{case_id}/graph")
def case_graph(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    """Nodes and edges for the 3D evidence graph, built from real relations."""
    case = get_case_or_404(db, principal, case_id)

    documents = db.scalars(
        select(Document).where(
            Document.case_id == case.id, Document.deleted_at.is_(None)
        )
    ).all()
    entities = db.scalars(
        select(Entity).where(Entity.case_id == case.id).order_by(Entity.mention_count.desc()).limit(80)
    ).all()
    findings = db.scalars(
        select(Finding).where(Finding.case_id == case.id).order_by(Finding.confidence.desc()).limit(60)
    ).all()
    conflicts = db.scalars(
        select(Contradiction).where(Contradiction.case_id == case.id)
    ).all()

    entity_ids = {e.id for e in entities}
    mention_edges = db.execute(
        select(EntityMention.entity_id, EntityMention.document_id)
        .where(EntityMention.entity_id.in_(entity_ids or {""}))
        .distinct()
    ).all()

    nodes = []
    edges = []

    max_pages = max((d.page_count or 1) for d in documents) if documents else 1
    for d in documents:
        nodes.append({
            "id": d.id,
            "kind": "document",
            "label": d.filename,
            "sublabel": d.doc_class,
            "weight": min(1.0, (d.page_count or 1) / max(1, max_pages)),
            "status": "critical" if d.status == "FAILED" else (
                "ok" if d.status == "READY" else "processing"
            ),
            "href": f"/cases/{case.id}/documents?doc={d.id}",
        })

    max_mentions = max((e.mention_count for e in entities), default=1)
    for e in entities:
        nodes.append({
            "id": e.id,
            "kind": "entity",
            "label": e.value,
            "sublabel": e.entity_type,
            "weight": min(1.0, e.mention_count / max(1, max_mentions)),
            "status": "warn" if float(e.confidence) < 0.7 else "ok",
        })

    for f in findings:
        nodes.append({
            "id": f.id,
            "kind": "finding",
            "label": f.label,
            "sublabel": f.category,
            "weight": float(f.confidence),
            "status": "warn" if f.status == "DISPUTED" or float(f.confidence) < 0.7 else "ok",
            "href": f"/cases/{case.id}/findings?finding={f.id}",
        })
        for c in f.citations:
            edges.append({
                "id": f"cite-{c.id}",
                "from": f.id,
                "to": c.document_id,
                "kind": "cites",
                "strength": float(c.relevance),
            })

    for c in conflicts:
        nodes.append({
            "id": c.id,
            "kind": "contradiction",
            "label": c.title,
            "sublabel": c.severity,
            "weight": 0.95 if c.severity == "HIGH" else 0.6,
            "status": "critical" if c.severity == "HIGH" else "warn",
            "href": f"/cases/{case.id}/contradictions?c={c.id}",
        })
        for side in c.sides or []:
            if side.get("findingId"):
                edges.append({
                    "id": f"x-{c.id}-{side['findingId']}",
                    "from": c.id,
                    "to": side["findingId"],
                    "kind": "contradicts",
                    "strength": 0.9,
                })

    for entity_id, document_id in mention_edges:
        edges.append({
            "id": f"m-{entity_id}-{document_id}",
            "from": entity_id,
            "to": document_id,
            "kind": "mentions",
            "strength": 0.5,
        })

    node_ids = {n["id"] for n in nodes}
    edges = [e for e in edges if e["from"] in node_ids and e["to"] in node_ids]
    return {"nodes": nodes, "edges": edges}

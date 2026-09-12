from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select

from app.api.deps import (
    CurrentUser,
    DbSession,
    Principal,
    assert_can_mutate_case,
    assert_case_mutable,
    get_case_or_404,
    require,
)
from app.core.permissions import Permission
from app.db.models import (
    Case,
    CaseEvent,
    CaseNote,
    CaseTag,
    Contradiction,
    Entity,
    EvidenceGap,
    ReviewItem,
    User,
)
from app.domain.case_state import TransitionError, assert_decision_invariants, assert_transition
from app.schemas import (
    AssignRequest,
    CaseCreate,
    CaseDecision,
    CaseDetailOut,
    CaseSummaryOut,
    CaseTransition,
    CaseUpdate,
    EventOut,
    GapOut,
    NoteCreate,
    NoteOut,
    UserRef,
)
from app.services import events
from app.services.cases import (
    counts_for,
    next_case_number,
    recompute_case_intelligence,
    refresh_coverage,
)

router = APIRouter(prefix="/cases", tags=["cases"])


def _user_ref(user: User | None) -> UserRef | None:
    if user is None:
        return None
    return UserRef(id=user.id, name=user.display_name, initials=user.initials, role=user.role)


def _tags(db, case_id: str) -> list[str]:
    return [
        t.label
        for t in db.scalars(select(CaseTag).where(CaseTag.case_id == case_id)).all()
    ]


def _escalation(db, case_id: str) -> list[str]:
    item = db.scalar(
        select(ReviewItem).where(
            ReviewItem.case_id == case_id,
            ReviewItem.status.in_(["PENDING", "IN_PROGRESS"]),
        )
    )
    return list(item.reason_codes) if item else []


def _linked(db, case: Case) -> list[str]:
    """Cases sharing a normalised entity value - the constellation edges."""
    values = db.scalars(
        select(Entity.normalised_value).where(
            Entity.case_id == case.id, Entity.entity_type.in_(["ORG", "PERSON", "VEHICLE"])
        )
    ).all()
    if not values:
        return []
    rows = db.scalars(
        select(Entity.case_id)
        .where(
            Entity.org_id == case.org_id,
            Entity.case_id != case.id,
            Entity.normalised_value.in_(list(values)),
        )
        .distinct()
        .limit(12)
    ).all()
    return list(rows)


def _summary(db, case: Case) -> CaseSummaryOut:
    return CaseSummaryOut(
        id=case.id,
        case_number=case.case_number,
        title=case.title,
        case_type=case.case_type,
        state=case.state,
        priority=case.priority,
        risk_score=case.risk_score,
        risk_band=case.risk_band,
        risk_components={k: float(v) for k, v in (case.risk_components or {}).items()},
        confidence=float(case.confidence) if case.confidence is not None else None,
        claim_value=float(case.claim_value or 0),
        currency=case.currency,
        assignee=_user_ref(case.assignee),
        archived=case.archived,
        opened_at=case.opened_at,
        updated_at=case.updated_at,
        sla_due_at=case.sla_due_at,
        decided_at=case.decided_at,
        outcome=case.outcome,
        tags=_tags(db, case.id),
        counts=counts_for(db, case),
        escalation_reasons=_escalation(db, case.id),
        linked_case_ids=_linked(db, case),
    )


def _detail(db, case: Case) -> CaseDetailOut:
    base = _summary(db, case).model_dump(by_alias=False)
    return CaseDetailOut(
        **base,
        description=case.description,
        policy_number=case.policy_number,
        claimant=case.claimant,
        incident_date=case.incident_date,
        reported_date=case.reported_date,
        outcome_rationale=case.outcome_rationale,
        created_by=_user_ref(case.created_by),
    )


# ------------------------------------------------------------------ list ---

@router.get("", response_model=list[CaseSummaryOut])
def list_cases(
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    state: list[str] | None = Query(default=None),
    risk_band: list[str] | None = Query(default=None, alias="riskBand"),
    assignee_id: str | None = Query(default=None, alias="assigneeId"),
    q: str | None = None,
    archived: bool = False,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    stmt = select(Case).where(Case.org_id == principal.org_id, Case.archived == archived)
    if state:
        stmt = stmt.where(Case.state.in_(state))
    if risk_band:
        stmt = stmt.where(Case.risk_band.in_(risk_band))
    if assignee_id:
        stmt = stmt.where(Case.assignee_id == assignee_id)
    if q:
        pattern = f"%{q.lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(Case.title).like(pattern),
                func.lower(Case.case_number).like(pattern),
                func.lower(Case.claimant).like(pattern),
            )
        )
    stmt = stmt.order_by(Case.risk_score.desc().nullslast(), Case.updated_at.desc())
    stmt = stmt.limit(limit).offset(offset)
    return [_summary(db, c) for c in db.scalars(stmt).all()]


@router.post("", response_model=CaseDetailOut, status_code=201)
def create_case(
    payload: CaseCreate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_CREATE)),
):
    now = datetime.now(timezone.utc)
    case = Case(
        org_id=principal.org_id,
        case_number=next_case_number(db, principal.org_id),
        title=payload.title,
        description=payload.description,
        case_type=payload.case_type,
        state="DRAFT",
        priority=payload.priority,
        claim_value=payload.claim_value,
        currency=payload.currency,
        policy_number=payload.policy_number,
        claimant=payload.claimant,
        incident_date=payload.incident_date,
        reported_date=payload.reported_date or now,
        assignee_id=payload.assignee_id or principal.id,
        created_by_id=principal.id,
        opened_at=now,
        sla_due_at=payload.sla_due_at or now + timedelta(days=14),
        risk_components={},
    )
    db.add(case)
    db.flush()

    for label in payload.tags[:12]:
        db.add(CaseTag(case_id=case.id, label=label[:48]))

    events.emit(
        db,
        case=case,
        event_type="CASE.CREATED",
        summary=f"Case opened: {case.title}",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        payload={"caseType": case.case_type, "priority": case.priority},
    )
    refresh_coverage(db, case)
    recompute_case_intelligence(db, case)
    db.commit()
    db.refresh(case)
    return _detail(db, case)


@router.get("/{case_id}", response_model=CaseDetailOut)
def get_case(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    return _detail(db, get_case_or_404(db, principal, case_id))


@router.patch("/{case_id}", response_model=CaseDetailOut)
def update_case(
    case_id: str,
    payload: CaseUpdate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_UPDATE)),
):
    case = get_case_or_404(db, principal, case_id)
    assert_case_mutable(case)
    assert_can_mutate_case(principal, case)

    changed: dict[str, list] = {}
    data = payload.model_dump(exclude_unset=True, by_alias=False)
    tags = data.pop("tags", None)

    for field, value in data.items():
        before = getattr(case, field, None)
        if before != value:
            setattr(case, field, value)
            changed[field] = [
                before.isoformat() if isinstance(before, datetime) else before,
                value.isoformat() if isinstance(value, datetime) else value,
            ]

    if tags is not None:
        current = {t.label: t for t in db.scalars(select(CaseTag).where(CaseTag.case_id == case.id)).all()}
        wanted = {t[:48] for t in tags[:12]}
        for label, row in current.items():
            if label not in wanted:
                db.delete(row)
        for label in wanted - set(current):
            db.add(CaseTag(case_id=case.id, label=label))
        if wanted != set(current):
            changed["tags"] = [sorted(current), sorted(wanted)]

    if changed:
        events.emit(
            db,
            case=case,
            event_type="CASE.UPDATED",
            summary=f"Updated {', '.join(changed)}",
            actor_type="USER",
            actor_id=principal.id,
            actor_label=principal.label,
            payload={"changes": changed},
        )
        recompute_case_intelligence(db, case)
    db.commit()
    db.refresh(case)
    return _detail(db, case)


@router.post("/{case_id}/transition", response_model=CaseDetailOut)
def transition(
    case_id: str,
    payload: CaseTransition,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_UPDATE)),
):
    case = get_case_or_404(db, principal, case_id)
    assert_can_mutate_case(principal, case)

    try:
        assert_transition(case.state, payload.to)
    except TransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    if payload.to == "IN_REVIEW" and not principal.can(Permission.CASE_ESCALATE):
        raise HTTPException(status_code=403, detail="Escalation requires case:escalate")

    previous = case.state
    case.state = payload.to
    events.emit(
        db,
        case=case,
        event_type="CASE.STATE_CHANGED",
        summary=f"{previous} → {payload.to}",
        detail=payload.reason,
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        payload={"before": previous, "after": payload.to, "reason": payload.reason},
    )
    db.commit()
    db.refresh(case)
    return _detail(db, case)


@router.post("/{case_id}/decide", response_model=CaseDetailOut)
def decide(
    case_id: str,
    payload: CaseDecision,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_DECIDE)),
):
    case = get_case_or_404(db, principal, case_id)

    if float(case.claim_value or 0) > float(principal.user.authority_limit):
        raise HTTPException(
            status_code=403,
            detail=(
                f"Claim value {float(case.claim_value):,.2f} exceeds your authority "
                f"limit of {float(principal.user.authority_limit):,.2f}."
            ),
        )

    from app.db.models import Citation, Finding

    high_open = db.scalar(
        select(func.count(Contradiction.id)).where(
            Contradiction.case_id == case.id,
            Contradiction.status == "OPEN",
            Contradiction.severity == "HIGH",
        )
    ) or 0
    cited_accepted = db.scalar(
        select(func.count(func.distinct(Finding.id)))
        .select_from(Finding)
        .join(Citation, Citation.finding_id == Finding.id)
        .where(Finding.case_id == case.id, Finding.status == "ACCEPTED")
    ) or 0

    try:
        assert_decision_invariants(
            open_high_contradictions=high_open,
            accepted_findings_with_citations=cited_accepted,
        )
        assert_transition(case.state, "DECIDED")
    except TransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    case.state = "DECIDED"
    case.outcome = payload.outcome
    case.outcome_rationale = payload.rationale
    case.decided_at = datetime.now(timezone.utc)
    events.emit(
        db,
        case=case,
        event_type="CASE.DECIDED",
        summary=f"Decision recorded: {payload.outcome}",
        detail=payload.rationale,
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        payload={"outcome": payload.outcome},
    )
    db.commit()
    db.refresh(case)
    return _detail(db, case)


@router.post("/{case_id}/assign", response_model=CaseDetailOut)
def assign(
    case_id: str,
    payload: AssignRequest,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_ASSIGN)),
):
    case = get_case_or_404(db, principal, case_id)
    assert_case_mutable(case)

    target = None
    if payload.assignee_id:
        target = db.get(User, payload.assignee_id)
        if target is None or target.org_id != principal.org_id:
            raise HTTPException(status_code=404, detail="User not found")

    previous = case.assignee.display_name if case.assignee else "Unassigned"
    case.assignee_id = target.id if target else None
    events.emit(
        db,
        case=case,
        event_type="CASE.ASSIGNED" if target else "CASE.UNASSIGNED",
        summary=f"Reassigned from {previous} to {target.display_name if target else 'Unassigned'}",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        payload={"before": previous, "after": target.display_name if target else None},
    )
    recompute_case_intelligence(db, case)
    db.commit()
    db.refresh(case)
    return _detail(db, case)


@router.post("/{case_id}/archive", response_model=CaseDetailOut)
def archive(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_UPDATE)),
    restore: bool = False,
):
    """Archive rather than delete: the ledger must outlive the working set."""
    case = get_case_or_404(db, principal, case_id)
    case.archived = not restore
    case.archived_at = None if restore else datetime.now(timezone.utc)
    events.emit(
        db,
        case=case,
        event_type="CASE.RESTORED" if restore else "CASE.ARCHIVED",
        summary="Case restored" if restore else "Case archived",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
    )
    db.commit()
    db.refresh(case)
    return _detail(db, case)


@router.delete("/{case_id}", status_code=204)
def delete_case(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_DELETE)),
):
    """Hard delete. ADMIN only, and audited - the case ledger goes with it, so
    archiving is the correct action in almost every situation."""
    case = get_case_or_404(db, principal, case_id)
    events.audit(
        db,
        action="CASE.DELETED",
        org_id=principal.org_id,
        actor_id=principal.id,
        actor_label=principal.label,
        resource_type="case",
        resource_id=case.id,
        detail={"caseNumber": case.case_number, "title": case.title},
    )
    db.delete(case)
    db.commit()


# ----------------------------------------------------------------- notes ---

@router.get("/{case_id}/notes", response_model=list[NoteOut])
def list_notes(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    case = get_case_or_404(db, principal, case_id)
    rows = db.scalars(
        select(CaseNote)
        .where(CaseNote.case_id == case.id)
        .order_by(CaseNote.pinned.desc(), CaseNote.created_at.desc())
    ).all()
    return [
        NoteOut(
            id=n.id,
            case_id=n.case_id,
            body=n.body,
            pinned=n.pinned,
            author=_user_ref(n.author),
            anchor=n.anchor,
            created_at=n.created_at,
        )
        for n in rows
    ]


@router.post("/{case_id}/notes", response_model=NoteOut, status_code=201)
def create_note(
    case_id: str,
    payload: NoteCreate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_UPDATE)),
):
    case = get_case_or_404(db, principal, case_id)
    assert_case_mutable(case)
    note = CaseNote(
        case_id=case.id,
        author_id=principal.id,
        body=payload.body,
        pinned=payload.pinned,
        anchor=payload.anchor,
    )
    db.add(note)
    db.flush()
    events.emit(
        db,
        case=case,
        event_type="NOTE.ADDED",
        summary=f"Note added: {payload.body[:80]}",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="note",
        subject_id=note.id,
    )
    db.commit()
    db.refresh(note)
    return NoteOut(
        id=note.id,
        case_id=note.case_id,
        body=note.body,
        pinned=note.pinned,
        author=_user_ref(note.author),
        anchor=note.anchor,
        created_at=note.created_at,
    )


@router.delete("/{case_id}/notes/{note_id}", status_code=204)
def delete_note(
    case_id: str,
    note_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_UPDATE)),
):
    case = get_case_or_404(db, principal, case_id)
    note = db.get(CaseNote, note_id)
    if note is None or note.case_id != case.id:
        raise HTTPException(status_code=404, detail="Note not found")
    if note.author_id != principal.id and principal.role not in {"ADMIN", "REVIEWER"}:
        raise HTTPException(status_code=403, detail="You can only delete your own notes")
    db.delete(note)
    events.emit(
        db,
        case=case,
        event_type="NOTE.DELETED",
        summary="Note deleted",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
    )
    db.commit()


# --------------------------------------------------- events / coverage ---

@router.get("/{case_id}/events", response_model=list[EventOut])
def list_events(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    actor_type: list[str] | None = Query(default=None, alias="actorType"),
    limit: int = Query(default=200, ge=1, le=1000),
):
    case = get_case_or_404(db, principal, case_id)
    stmt = select(CaseEvent).where(CaseEvent.case_id == case.id)
    if actor_type:
        stmt = stmt.where(CaseEvent.actor_type.in_(actor_type))
    stmt = stmt.order_by(CaseEvent.seq.desc()).limit(limit)
    return [EventOut.model_validate(e) for e in db.scalars(stmt).all()]


@router.get("/{case_id}/coverage", response_model=list[GapOut])
def coverage(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    case = get_case_or_404(db, principal, case_id)
    refresh_coverage(db, case)
    db.commit()
    rows = db.scalars(select(EvidenceGap).where(EvidenceGap.case_id == case.id)).all()
    return [GapOut.model_validate(g) for g in rows]

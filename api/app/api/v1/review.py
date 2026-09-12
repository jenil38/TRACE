"""Human review: recommendation, side-by-side decision, audit."""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field
from sqlalchemy import select

from app.api.deps import CurrentUser, DbSession, Principal, get_case_or_404, require
from app.core.permissions import Permission
from app.db.models import (
    Case,
    EvidenceGap,
    Recommendation,
    ReviewDecision,
    ReviewItem,
)
from app.schemas import Schema, UserRef
from app.services import brief, events, recommendations
from app.services.cases import recompute_case_intelligence

router = APIRouter(tags=["review"])


# ----------------------------------------------------------------- schemas --

class RecommendationOut(Schema):
    id: str
    case_id: str
    action: str
    headline: str
    rationale: str
    confidence: float
    drivers: list[dict]
    evidence: list[dict]
    suggested_value: float | None
    model_id: str
    prompt_version: str
    status: str
    generated_at: datetime


class DecisionRequest(Schema):
    #: APPROVE keeps the recommendation; MODIFY changes the action or value;
    #: REJECT overturns it; REQUEST_EVIDENCE defers pending more documents.
    decision: str
    final_action: str | None = None
    final_value: float | None = None
    note: str = Field(min_length=10, max_length=4000)
    requested_evidence: list[str] = Field(default_factory=list)
    inspected_citations: list[str] = Field(default_factory=list)
    duration_seconds: int | None = None


class DecisionOut(Schema):
    id: str
    case_id: str
    decision: str
    final_action: str
    agreement: str
    final_value: float | None
    note: str
    requested_evidence: list[str]
    inspected_citations: list[str]
    reviewer: UserRef | None
    decided_at: datetime
    duration_seconds: int | None
    recommendation_id: str | None


VALID_DECISIONS = {"APPROVE", "MODIFY", "REJECT", "REQUEST_EVIDENCE"}
VALID_ACTIONS = {
    "APPROVE", "PARTIALLY_APPROVE", "DENY", "REQUEST_EVIDENCE", "REFER",
}


def _user_ref(user) -> UserRef | None:
    if user is None:
        return None
    return UserRef(id=user.id, name=user.display_name, initials=user.initials, role=user.role)


def _rec_out(r: Recommendation) -> RecommendationOut:
    return RecommendationOut(
        id=r.id, case_id=r.case_id, action=r.action, headline=r.headline,
        rationale=r.rationale, confidence=float(r.confidence),
        drivers=list(r.drivers or []), evidence=list(r.evidence or []),
        suggested_value=float(r.suggested_value) if r.suggested_value is not None else None,
        model_id=r.model_id, prompt_version=r.prompt_version, status=r.status,
        generated_at=r.generated_at,
    )


def _decision_out(d: ReviewDecision) -> DecisionOut:
    return DecisionOut(
        id=d.id, case_id=d.case_id, decision=d.decision, final_action=d.final_action,
        agreement=d.agreement,
        final_value=float(d.final_value) if d.final_value is not None else None,
        note=d.note, requested_evidence=list(d.requested_evidence or []),
        inspected_citations=list(d.inspected_citations or []),
        reviewer=_user_ref(d.reviewer), decided_at=d.decided_at,
        duration_seconds=d.duration_seconds, recommendation_id=d.recommendation_id,
    )


# --------------------------------------------------------- recommendation --

@router.get("/cases/{case_id}/recommendation", response_model=RecommendationOut)
def get_recommendation(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
    refresh: bool = Query(default=False),
):
    """The system's proposal for this case, generated from case signals."""
    case = get_case_or_404(db, principal, case_id)
    if refresh:
        existing = recommendations.current(db, case.id)
        if existing:
            existing.status = "SUPERSEDED"
        rec = recommendations.build(db, case)
    else:
        rec = recommendations.ensure(db, case)
    db.commit()
    db.refresh(rec)
    return _rec_out(rec)


@router.get("/cases/{case_id}/decisions", response_model=list[DecisionOut])
def list_decisions(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    case = get_case_or_404(db, principal, case_id)
    rows = db.scalars(
        select(ReviewDecision)
        .where(ReviewDecision.case_id == case.id)
        .order_by(ReviewDecision.decided_at.desc())
    ).all()
    return [_decision_out(d) for d in rows]


# --------------------------------------------------------------- decision --

@router.post("/cases/{case_id}/decision", response_model=DecisionOut, status_code=201)
def record_decision(
    case_id: str,
    payload: DecisionRequest,
    db: DbSession,
    principal: Principal = Depends(require(Permission.REVIEW_ACT)),
):
    """Record the human verdict against the standing recommendation.

    `agreement` is derived here rather than trusted from the client, because it
    is the field an override-rate metric is computed from - a reviewer must not
    be able to record a modification as an agreement.
    """
    case = get_case_or_404(db, principal, case_id)

    decision = payload.decision.upper()
    if decision not in VALID_DECISIONS:
        raise HTTPException(
            status_code=422,
            detail=f"decision must be one of {', '.join(sorted(VALID_DECISIONS))}",
        )

    rec = recommendations.ensure(db, case)
    final_action = (payload.final_action or "").upper() or rec.action
    if final_action not in VALID_ACTIONS:
        raise HTTPException(
            status_code=422,
            detail=f"finalAction must be one of {', '.join(sorted(VALID_ACTIONS))}",
        )

    if decision == "APPROVE":
        final_action = rec.action
        agreement = "ACCEPTED"
    elif decision == "REJECT":
        agreement = "OVERTURNED"
    elif decision == "REQUEST_EVIDENCE":
        final_action = "REQUEST_EVIDENCE"
        agreement = "ACCEPTED" if rec.action == "REQUEST_EVIDENCE" else "MODIFIED"
    else:  # MODIFY
        agreement = "MODIFIED" if final_action == rec.action else "OVERTURNED"

    # Authority is checked against the value actually being committed, not the
    # recommended one - a reviewer must not raise a settlement past their limit.
    committed = payload.final_value if payload.final_value is not None else float(
        case.claim_value or 0
    )
    if final_action in {"APPROVE", "PARTIALLY_APPROVE"} and committed > float(
        principal.user.authority_limit
    ):
        raise HTTPException(
            status_code=403,
            detail=(
                f"{committed:,.2f} exceeds your authority limit of "
                f"{float(principal.user.authority_limit):,.2f}."
            ),
        )

    now = datetime.now(timezone.utc)
    row = ReviewDecision(
        org_id=case.org_id,
        case_id=case.id,
        review_item_id=rec.review_item_id,
        recommendation_id=rec.id,
        decision=decision,
        final_action=final_action,
        agreement=agreement,
        final_value=payload.final_value,
        note=payload.note,
        requested_evidence=payload.requested_evidence,
        inspected_citations=payload.inspected_citations,
        reviewer_id=principal.id,
        decided_at=now,
        duration_seconds=payload.duration_seconds,
    )
    db.add(row)
    rec.status = "DECIDED"

    _apply_to_case(db, case, decision, final_action, payload, principal)

    events.emit(
        db,
        case=case,
        event_type=f"REVIEW.{decision}",
        summary=(
            f"Reviewer {agreement.lower()} the recommendation "
            f"({rec.action} → {final_action})"
        ),
        detail=payload.note,
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="recommendation",
        subject_id=rec.id,
        payload={
            "recommendedAction": rec.action,
            "finalAction": final_action,
            "agreement": agreement,
            "recommendationConfidence": float(rec.confidence),
            "citationsInspected": len(payload.inspected_citations),
            "before": {"state": case.state},
        },
    )

    recompute_case_intelligence(db, case)
    db.commit()
    db.refresh(row)
    return _decision_out(row)


def _apply_to_case(
    db: DbSession, case: Case, decision: str, final_action: str, payload, principal
) -> None:
    """Move the case to match the decision, respecting the state machine."""
    item = db.scalar(
        select(ReviewItem).where(
            ReviewItem.case_id == case.id,
            ReviewItem.status.in_(["PENDING", "IN_PROGRESS"]),
        )
    )

    if decision == "REQUEST_EVIDENCE":
        for label in payload.requested_evidence[:8]:
            gap = db.scalar(
                select(EvidenceGap).where(
                    EvidenceGap.case_id == case.id, EvidenceGap.required_type == label
                )
            )
            if gap:
                gap.status = "OPEN"
                gap.requested_at = datetime.now(timezone.utc)
        if case.state in {"ANALYSIS", "IN_REVIEW", "READY_FOR_DECISION"}:
            case.state = "BLOCKED"
        if item:
            item.status = "RETURNED"
            item.decision_note = payload.note
    elif decision == "REJECT":
        if case.state == "IN_REVIEW":
            case.state = "ANALYSIS"
        if item:
            item.status = "RETURNED"
            item.decision_note = payload.note
    else:  # APPROVE or MODIFY
        if final_action in {"APPROVE", "PARTIALLY_APPROVE", "DENY"}:
            if case.state in {"IN_REVIEW", "ANALYSIS"}:
                case.state = "READY_FOR_DECISION"
        elif final_action == "REFER" and case.state != "IN_REVIEW":
            case.state = "IN_REVIEW"
        if item:
            item.status = "APPROVED"
            item.decision_note = payload.note

    if item:
        item.decided_by_id = principal.id
        item.decided_at = datetime.now(timezone.utc)


@router.get("/review/stats")
def review_stats(
    db: DbSession,
    principal: Principal = Depends(require(Permission.REVIEW_READ)),
):
    """Override rate - the single most useful signal about whether the
    recommendation is actually trusted."""
    rows = db.scalars(
        select(ReviewDecision).where(ReviewDecision.org_id == principal.org_id)
    ).all()
    if not rows:
        return {
            "total": 0,
            "available": False,
            "reason": "No review decision has been recorded yet.",
        }
    counts: dict[str, int] = {}
    for r in rows:
        counts[r.agreement] = counts.get(r.agreement, 0) + 1
    durations = [r.duration_seconds for r in rows if r.duration_seconds]
    return {
        "total": len(rows),
        "available": True,
        "byAgreement": counts,
        "acceptanceRate": round(counts.get("ACCEPTED", 0) / len(rows), 4),
        "overrideRate": round(
            (counts.get("MODIFIED", 0) + counts.get("OVERTURNED", 0)) / len(rows), 4
        ),
        "medianReviewSeconds": (
            sorted(durations)[len(durations) // 2] if durations else None
        ),
    }


@router.get("/cases/{case_id}/brief")
def case_brief(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.CASE_READ)),
):
    """One assembled view of where the investigation stands.

    Deliberately not a generated summary. Every line is read from stored rows,
    and the facts carry the citations they were extracted from - this is the
    document a reviewer would have to defend line by line, so a fluent
    paragraph that cannot be traced would be the wrong artefact.

    Recomputed per request rather than cached: it is cheap, and a brief that
    silently lags the evidence is worse than no brief.
    """
    case = get_case_or_404(db, principal, case_id)
    return brief.build(db, case)

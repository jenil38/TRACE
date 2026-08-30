"""Recommendation generation.

A recommendation is *derived from case signals*, never from a free-running
model asked to "assess this claim". Each driver is a named signal with its own
weight and its own supporting evidence, so a reviewer can disagree with one
driver rather than with an opaque verdict.

This is what the side-by-side review screen compares the human decision against.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import (
    Case,
    Citation,
    Contradiction,
    Document,
    EvidenceGap,
    Finding,
    Recommendation,
    ReviewItem,
)


@dataclass
class Driver:
    key: str
    label: str
    detail: str
    #: signed contribution: positive pushes toward denial/escalation
    weight: float
    evidence_count: int = 0

    def as_dict(self) -> dict:
        return {
            "key": self.key,
            "label": self.label,
            "detail": self.detail,
            "weight": round(self.weight, 3),
            "evidenceCount": self.evidence_count,
        }


ACTIONS = {
    "APPROVE": "Approve the claim as presented",
    "PARTIALLY_APPROVE": "Approve in part, subject to the noted adjustment",
    "DENY": "Deny the claim",
    "REQUEST_EVIDENCE": "Request further evidence before deciding",
    "REFER": "Refer for specialist investigation",
}


def build(db: Session, case: Case, *, review_item: ReviewItem | None = None) -> Recommendation:
    """Compute a fresh recommendation from the case's current state."""
    documents = db.scalars(
        select(Document).where(Document.case_id == case.id, Document.deleted_at.is_(None))
    ).all()
    findings = db.scalars(select(Finding).where(Finding.case_id == case.id)).all()
    contradictions = db.scalars(
        select(Contradiction).where(
            Contradiction.case_id == case.id, Contradiction.status == "OPEN"
        )
    ).all()
    gaps = db.scalars(
        select(EvidenceGap).where(
            EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
        )
    ).all()

    drivers: list[Driver] = []

    high = [c for c in contradictions if c.severity == "HIGH"]
    if high:
        drivers.append(
            Driver(
                "contradiction_high",
                "Unresolved high-severity contradiction",
                "; ".join(c.title for c in high[:2]),
                weight=0.45,
                evidence_count=len(high),
            )
        )
    medium = [c for c in contradictions if c.severity == "MEDIUM"]
    if medium:
        drivers.append(
            Driver(
                "contradiction_medium",
                "Conflicting statements across documents",
                "; ".join(c.title for c in medium[:2]),
                weight=0.18,
                evidence_count=len(medium),
            )
        )
    if gaps:
        drivers.append(
            Driver(
                "evidence_gap",
                "Required evidence outstanding",
                ", ".join(g.label for g in gaps),
                weight=0.30,
                evidence_count=len(gaps),
            )
        )

    failed = [d for d in documents if d.status == "FAILED"]
    if failed:
        drivers.append(
            Driver(
                "ingestion_failure",
                "Evidence could not be read",
                ", ".join(f"{d.filename} ({d.failure_code})" for d in failed[:2]),
                weight=0.15,
                evidence_count=len(failed),
            )
        )

    low_conf = [f for f in findings if float(f.confidence) < settings.tau_review]
    if low_conf:
        drivers.append(
            Driver(
                "low_confidence",
                "Extractions below the review threshold",
                f"{len(low_conf)} finding(s) under {settings.tau_review:.2f}",
                weight=0.12,
                evidence_count=len(low_conf),
            )
        )

    if case.claim_value and float(case.claim_value) >= 50_000:
        drivers.append(
            Driver(
                "financial_exposure",
                "High financial exposure",
                f"Claim value {float(case.claim_value):,.0f} {case.currency}",
                weight=0.10,
            )
        )

    accepted = [f for f in findings if f.status == "ACCEPTED"]
    if accepted and not high and not gaps:
        drivers.append(
            Driver(
                "corroborated",
                "Core facts corroborated",
                f"{len(accepted)} accepted finding(s) with citations",
                weight=-0.25,
                evidence_count=len(accepted),
            )
        )

    score = sum(d.weight for d in drivers)

    # Action selection is a small, readable ladder rather than a threshold on a
    # single opaque number — the reviewer can see which rung was hit and why.
    if failed or gaps:
        action = "REQUEST_EVIDENCE"
    elif high:
        action = "REFER" if score >= 0.6 else "DENY"
    elif score >= 0.35:
        action = "PARTIALLY_APPROVE"
    elif score <= 0.0 and accepted:
        action = "APPROVE"
    else:
        action = "REQUEST_EVIDENCE"

    evidence = _evidence_for(db, case, drivers, findings)
    confidence = _confidence(case, findings, drivers)

    headline = ACTIONS[action]
    if action == "REQUEST_EVIDENCE" and gaps:
        headline = f"Request {', '.join(g.label.lower() for g in gaps)} before deciding"

    rationale = _rationale(action, drivers, case)

    recommendation = Recommendation(
        org_id=case.org_id,
        case_id=case.id,
        review_item_id=review_item.id if review_item else None,
        action=action,
        headline=headline[:400],
        rationale=rationale,
        confidence=confidence,
        drivers=[d.as_dict() for d in drivers],
        evidence=evidence,
        suggested_value=_suggested_value(case, action),
        model_id="recommend-v1",
        prompt_version="2025.1",
        status="OPEN",
        generated_at=datetime.now(timezone.utc),
    )
    db.add(recommendation)
    db.flush()
    return recommendation


def _evidence_for(
    db: Session, case: Case, drivers: list[Driver], findings: list[Finding]
) -> list[dict]:
    """The citations a reviewer should read first, ordered by relevance."""
    finding_ids = [f.id for f in findings]
    if not finding_ids:
        return []
    rows = db.scalars(
        select(Citation)
        .where(Citation.finding_id.in_(finding_ids))
        .order_by(Citation.relevance.desc())
        .limit(8)
    ).all()
    seen: set[str] = set()
    out: list[dict] = []
    for c in rows:
        key = f"{c.document_id}:{c.page}"
        if key in seen:
            continue
        seen.add(key)
        out.append(
            {
                "citationId": c.id,
                "chunkId": c.chunk_id,
                "documentId": c.document_id,
                "documentName": c.document_name,
                "page": c.page,
                "quote": c.quote[:400],
                "relevance": float(c.relevance),
            }
        )
    return out


def _confidence(case: Case, findings: list[Finding], drivers: list[Driver]) -> float:
    """Composed from the same inputs as the case confidence, discounted when the
    recommendation rests on few signals."""
    if not findings:
        return 0.0
    base = float(case.confidence or 0.5)
    breadth = min(1.0, len(drivers) / 3.0)
    return round(max(0.0, min(1.0, 0.7 * base + 0.3 * breadth)), 3)


def _rationale(action: str, drivers: list[Driver], case: Case) -> str:
    if not drivers:
        return (
            "No risk signal is present on this case: no open contradictions, no "
            "outstanding evidence and no failed ingestion. There is, however, "
            "insufficient accepted evidence to support approval outright."
        )
    positive = [d for d in drivers if d.weight > 0]
    negative = [d for d in drivers if d.weight < 0]

    parts = [f"Recommended action: {ACTIONS[action].lower()}."]
    if positive:
        parts.append(
            "Escalating signals — "
            + "; ".join(f"{d.label.lower()} ({d.detail})" for d in positive)
            + "."
        )
    if negative:
        parts.append(
            "Mitigating signals — "
            + "; ".join(f"{d.label.lower()} ({d.detail})" for d in negative)
            + "."
        )
    parts.append(
        "This is a proposal derived from case signals, not a decision. Every "
        "driver above links to the evidence it was computed from."
    )
    return " ".join(parts)


def _suggested_value(case: Case, action: str) -> float | None:
    value = float(case.claim_value or 0)
    if not value:
        return None
    if action == "APPROVE":
        return value
    if action == "PARTIALLY_APPROVE":
        return round(value * 0.75, 2)
    if action == "DENY":
        return 0.0
    return None


def current(db: Session, case_id: str) -> Recommendation | None:
    return db.scalar(
        select(Recommendation)
        .where(Recommendation.case_id == case_id, Recommendation.status == "OPEN")
        .order_by(Recommendation.generated_at.desc())
    )


def ensure(db: Session, case: Case, *, review_item: ReviewItem | None = None) -> Recommendation:
    """Return the open recommendation, generating one if none exists."""
    existing = current(db, case.id)
    if existing:
        return existing
    return build(db, case, review_item=review_item)

"""Case service - numbering, coverage, risk recomputation, escalation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import (
    Case,
    Contradiction,
    Document,
    EvidenceGap,
    Finding,
    ReviewItem,
    User,
)
from app.domain.risk import RiskSignals, evaluate_escalation, score
from app.services import events

#: Required evidence manifest per case type (docs/03 §4). Each entry maps a
#: requirement to the document classes that satisfy it.
EVIDENCE_MANIFEST: dict[str, list[tuple[str, str, list[str]]]] = {
    "AUTO_CLAIM": [
        ("CLAIM_FORM", "Claim form", ["CLAIM_FORM"]),
        ("INCIDENT_REPORT", "Incident report", ["POLICE_REPORT", "WITNESS_STATEMENT"]),
        ("DAMAGE_EVIDENCE", "Damage evidence", ["REPAIR_INVOICE", "ASSESSOR_REPORT", "PHOTO"]),
        ("POLICY_DOCUMENT", "Policy document", ["POLICY_SCHEDULE"]),
        ("PROOF_OF_OWNERSHIP", "Proof of ownership (V5C)", ["REGISTRATION"]),
    ],
    "PROPERTY_CLAIM": [
        ("CLAIM_FORM", "Claim form", ["CLAIM_FORM"]),
        ("DAMAGE_EVIDENCE", "Damage evidence", ["ASSESSOR_REPORT", "REPAIR_INVOICE", "PHOTO"]),
        ("POLICY_DOCUMENT", "Policy document", ["POLICY_SCHEDULE"]),
    ],
    "LIABILITY": [
        ("CLAIM_FORM", "Claim form", ["CLAIM_FORM"]),
        ("INCIDENT_REPORT", "Incident report", ["POLICE_REPORT", "WITNESS_STATEMENT"]),
        ("POLICY_DOCUMENT", "Policy document", ["POLICY_SCHEDULE"]),
    ],
}
DEFAULT_MANIFEST = EVIDENCE_MANIFEST["AUTO_CLAIM"]


def next_case_number(db: Session, org_id: str) -> str:
    year = datetime.now(timezone.utc).year
    prefix = f"CLM-{year}-"
    count = db.scalar(
        select(func.count(Case.id)).where(
            Case.org_id == org_id, Case.case_number.like(f"{prefix}%")
        )
    ) or 0
    for offset in range(1, 500):
        candidate = f"{prefix}{80000 + count + offset}"
        exists = db.scalar(
            select(Case.id).where(Case.org_id == org_id, Case.case_number == candidate)
        )
        if not exists:
            return candidate
    raise RuntimeError("Unable to allocate a case number")


def refresh_coverage(db: Session, case: Case) -> list[EvidenceGap]:
    """Resolve the manifest against classified documents and reconcile gaps."""
    manifest = EVIDENCE_MANIFEST.get(case.case_type, DEFAULT_MANIFEST)
    present = {
        d.doc_class
        for d in db.scalars(
            select(Document).where(
                Document.case_id == case.id,
                Document.deleted_at.is_(None),
                Document.status == "READY",
            )
        ).all()
    }

    existing = {
        g.required_type: g
        for g in db.scalars(
            select(EvidenceGap).where(EvidenceGap.case_id == case.id)
        ).all()
    }

    for required_type, label, satisfied_by in manifest:
        satisfied = bool(present.intersection(satisfied_by))
        gap = existing.get(required_type)
        if satisfied:
            if gap and gap.status == "OPEN":
                gap.status = "SATISFIED"
                events.emit(
                    db,
                    case=case,
                    event_type="GAP.SATISFIED",
                    summary=f"Evidence gap satisfied: {label}",
                    subject_type="gap",
                    subject_id=gap.id,
                    actor_label="Coverage engine",
                )
            continue
        if gap is None:
            gap = EvidenceGap(
                case_id=case.id,
                required_type=required_type,
                label=label,
                rationale=(
                    f"The {case.case_type.replace('_', ' ').lower()} evidence manifest "
                    f"requires {label.lower()}. No document classified as "
                    f"{' or '.join(satisfied_by)} has been indexed for this case."
                ),
                status="OPEN",
            )
            db.add(gap)
            db.flush()
            events.emit(
                db,
                case=case,
                event_type="GAP.DETECTED",
                summary=f"Missing required evidence: {label}",
                subject_type="gap",
                subject_id=gap.id,
                actor_label="Coverage engine",
            )
        elif gap.status == "SATISFIED":
            gap.status = "OPEN"

    db.flush()
    return list(
        db.scalars(
            select(EvidenceGap).where(
                EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
            )
        ).all()
    )


def collect_signals(db: Session, case: Case) -> RiskSignals:
    documents = db.scalars(
        select(Document).where(
            Document.case_id == case.id, Document.deleted_at.is_(None)
        )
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

    total_pages = sum(d.page_count or 0 for d in documents)
    low_quality = sum(
        d.page_count or 0
        for d in documents
        if d.ocr_used and d.ocr_confidence is not None and float(d.ocr_confidence) < 0.85
    )
    confidences = [float(f.confidence) for f in findings]
    authority = 25000.0
    if case.assignee_id:
        assignee = db.get(User, case.assignee_id)
        if assignee:
            authority = float(assignee.authority_limit)

    days_to_report = None
    if case.incident_date and case.reported_date:
        days_to_report = max(0, (case.reported_date - case.incident_date).days)

    return RiskSignals(
        document_count=len(documents),
        failed_documents=sum(1 for d in documents if d.status == "FAILED"),
        superseded_documents=sum(1 for d in documents if d.status == "SUPERSEDED"),
        low_quality_ocr_pages=low_quality,
        total_pages=total_pages,
        open_contradictions=len(contradictions),
        high_contradictions=sum(1 for c in contradictions if c.severity == "HIGH"),
        open_gaps=len(gaps),
        low_confidence_findings=sum(
            1 for f in findings if float(f.confidence) < settings.tau_review
        ),
        total_findings=len(findings),
        mean_confidence=sum(confidences) / len(confidences) if confidences else 1.0,
        claim_value=float(case.claim_value or 0),
        authority_limit=authority,
        policy_conflicts=sum(1 for c in contradictions if c.kind == "POLICY_CONFLICT"),
        days_to_report=days_to_report,
    )


def recompute_case_intelligence(db: Session, case: Case) -> Case:
    """Refresh coverage, risk and escalation after any evidence change."""
    refresh_coverage(db, case)
    signals = collect_signals(db, case)
    previous = case.risk_score

    value, band, components = score(signals)
    case.risk_score = value
    case.risk_band = band.value
    case.risk_components = components
    case.confidence = round(signals.mean_confidence, 3)

    if previous != value:
        events.emit(
            db,
            case=case,
            event_type="CASE.RISK_SCORED",
            summary=(
                f"Risk rescored {previous} → {value} ({band.value})"
                if previous is not None
                else f"Risk scored {value} ({band.value})"
            ),
            actor_label="Risk engine",
            payload={"from": previous, "to": value, "band": band.value, **components},
        )

    if case.state == "DRAFT" and signals.document_count > 0:
        case.state = "INTAKE"
    if case.state == "INTAKE" and signals.document_count > 0 and not signals.failed_documents:
        case.state = "ANALYSIS"

    escalation = evaluate_escalation(signals, value, tau_review=settings.tau_review)
    _sync_review_item(db, case, escalation)
    db.flush()
    return case


def _sync_review_item(db: Session, case: Case, escalation) -> None:
    item = db.scalar(
        select(ReviewItem).where(
            ReviewItem.case_id == case.id,
            ReviewItem.status.in_(["PENDING", "IN_PROGRESS"]),
        )
    )
    if escalation.should_escalate:
        if item is None:
            item = ReviewItem(
                org_id=case.org_id,
                case_id=case.id,
                reason_codes=escalation.reasons,
                headline=escalation.headline,
                status="PENDING",
                sla_due_at=case.sla_due_at
                or datetime.now(timezone.utc) + timedelta(days=3),
            )
            db.add(item)
            db.flush()
            events.emit(
                db,
                case=case,
                event_type="CASE.ESCALATED",
                summary=f"Escalated on {len(escalation.reasons)} rule(s)",
                detail=escalation.headline,
                subject_type="review",
                subject_id=item.id,
                actor_label="Escalation rules",
                payload={"reasons": escalation.reasons},
            )
        else:
            item.reason_codes = escalation.reasons
            item.headline = escalation.headline
    elif item is not None and item.status == "PENDING":
        item.status = "RETURNED"
        item.decision_note = "Escalation conditions no longer met"
        item.decided_at = datetime.now(timezone.utc)


def counts_for(db: Session, case: Case) -> dict:
    documents = db.scalars(
        select(Document).where(
            Document.case_id == case.id, Document.deleted_at.is_(None)
        )
    ).all()
    findings = db.scalars(select(Finding).where(Finding.case_id == case.id)).all()
    contradictions = db.scalars(
        select(Contradiction).where(Contradiction.case_id == case.id)
    ).all()

    from app.db.models import CaseNote, Entity

    processing = {
        "QUEUED", "VALIDATING", "EXTRACTING", "OCR", "PARSING",
        "CHUNKING", "EMBEDDING", "INDEXING", "ANALYSING", "UPLOADED",
    }
    return {
        "documents": len(documents),
        "documentsReady": sum(1 for d in documents if d.status == "READY"),
        "documentsProcessing": sum(1 for d in documents if d.status in processing),
        "documentsFailed": sum(1 for d in documents if d.status == "FAILED"),
        "entities": db.scalar(
            select(func.count(Entity.id)).where(Entity.case_id == case.id)
        ) or 0,
        "findings": len(findings),
        "findingsPending": sum(1 for f in findings if f.status == "PROPOSED"),
        "contradictions": len(contradictions),
        "contradictionsOpen": sum(1 for c in contradictions if c.status == "OPEN"),
        "gaps": db.scalar(
            select(func.count(EvidenceGap.id)).where(
                EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
            )
        ) or 0,
        "notes": db.scalar(
            select(func.count(CaseNote.id)).where(CaseNote.case_id == case.id)
        ) or 0,
        "chunks": sum(d.chunk_count for d in documents),
        "pages": sum(d.page_count or 0 for d in documents),
    }

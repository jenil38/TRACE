"""The case brief — one assembled view of where an investigation stands.

Every line is derived from stored rows. Nothing here calls a generator, and
nothing is phrased as a conclusion the data does not support: the brief reports
what is on the case, and where a section has nothing in it, it says so rather
than filling the space.

The rule that shapes the whole module: **a statement that cannot carry its
source does not belong in a brief.** Key facts, conflicts and policy references
all travel with the citation they came from, so the reviewer can open the page
behind any line. Sections that are counts rather than claims (evidence
collected, review status) carry the rows they counted instead.

This is deliberately *not* an LLM summary. A generated paragraph would read
better and would be unciteable — and the one document a reviewer must be able
to defend line by line is the one summarising why a decision was made.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import (
    Case,
    Citation,
    Contradiction,
    Document,
    EvidenceGap,
    Finding,
    PolicySource,
    Recommendation,
    ReviewDecision,
)

#: Finding categories that answer "what is this case actually about".
#: Ordered, because a brief that lists facts in extraction order reads as noise.
KEY_FACT_ORDER = [
    "claim.amount",
    "policy.number",
    "claim.reference",
    "claimant.identity",
    "vehicle.identity",
    "incident.date",
    "incident.location",
    "vehicle.odometer",
    "repair.total",
    "invoice.number",
]


@dataclass
class BriefCitation:
    documentId: str
    documentName: str
    page: int
    quote: str


@dataclass
class BriefFact:
    label: str
    value: str
    confidence: float
    citations: list[BriefCitation] = field(default_factory=list)


@dataclass
class BriefConflict:
    title: str
    severity: str
    status: str
    sides: list[dict] = field(default_factory=list)


@dataclass
class BriefSection:
    key: str
    title: str
    #: Rendered when the section has nothing in it. An empty section still
    #: carries information — "no conflicts were detected" is a finding.
    empty: str
    items: list = field(default_factory=list)


def build(db: Session, case: Case) -> dict:
    """Assemble the brief for one case."""
    return {
        "caseId": case.id,
        "caseNumber": case.case_number,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "overview": _overview(db, case),
        "sections": [asdict(s) for s in _sections(db, case)],
        "provenance": (
            "Assembled from stored case records. No part of this brief is "
            "model-generated; every fact carries the citation it was extracted "
            "from."
        ),
    }


def _overview(db: Session, case: Case) -> dict:
    documents = db.scalars(
        select(Document).where(
            Document.case_id == case.id, Document.deleted_at.is_(None)
        )
    ).all()
    ready = [d for d in documents if d.status == "READY"]
    failed = [d for d in documents if d.status == "FAILED"]

    return {
        "title": case.title,
        "caseType": case.case_type,
        "state": case.state,
        "priority": case.priority,
        "claimant": case.claimant,
        "claimValue": float(case.claim_value) if case.claim_value is not None else None,
        "currency": case.currency,
        "policyNumber": case.policy_number,
        "openedAt": case.opened_at.isoformat() if case.opened_at else None,
        "documentsTotal": len(documents),
        "documentsReady": len(ready),
        "documentsFailed": len(failed),
        "riskScore": case.risk_score,
        "riskBand": case.risk_band,
    }


def _sections(db: Session, case: Case) -> list[BriefSection]:
    return [
        _key_facts(db, case),
        _evidence(db, case),
        _conflicts(db, case),
        _missing(db, case),
        _risk(db, case),
        _policy(db, case),
        _questions(db, case),
        _review(db, case),
        _decision(db, case),
    ]


def _citations_for(db: Session, finding_id: str, limit: int = 2) -> list[BriefCitation]:
    rows = db.scalars(
        select(Citation).where(Citation.finding_id == finding_id).limit(limit)
    ).all()
    return [
        BriefCitation(
            documentId=c.document_id,
            documentName=c.document_name,
            page=c.page,
            quote=(c.quote or "")[:280],
        )
        for c in rows
    ]


def _key_facts(db: Session, case: Case) -> BriefSection:
    """Accepted findings only.

    A proposed finding is a suggestion nobody has confirmed; putting it in a
    brief as a key fact would launder it into a settled one.
    """
    findings = db.scalars(
        select(Finding).where(
            Finding.case_id == case.id, Finding.status == "ACCEPTED"
        )
    ).all()

    rank = {c: i for i, c in enumerate(KEY_FACT_ORDER)}
    best: dict[str, Finding] = {}
    for f in findings:
        if f.category not in rank:
            continue
        current = best.get(f.category)
        if current is None or float(f.confidence) > float(current.confidence):
            best[f.category] = f

    ordered = sorted(best.values(), key=lambda f: rank[f.category])
    return BriefSection(
        key="key_facts",
        title="Key facts",
        empty="No finding has been accepted yet, so there is nothing established to report.",
        items=[
            asdict(
                BriefFact(
                    label=f.label.split(":")[0].strip(),
                    value=f.value or f.normalised_value or "",
                    confidence=round(float(f.confidence), 3),
                    citations=_citations_for(db, f.id),
                )
            )
            for f in ordered
        ],
    )


def _evidence(db: Session, case: Case) -> BriefSection:
    documents = db.scalars(
        select(Document)
        .where(Document.case_id == case.id, Document.deleted_at.is_(None))
        .order_by(Document.created_at)
    ).all()
    return BriefSection(
        key="evidence",
        title="Evidence collected",
        empty="No document has been added to this case.",
        items=[
            {
                "documentId": d.id,
                "filename": d.filename,
                "docClass": d.doc_class,
                "status": d.status,
                "pageCount": d.page_count,
                "ocrUsed": bool(d.ocr_used),
                "ocrConfidence": (
                    round(float(d.ocr_confidence), 3)
                    if d.ocr_confidence is not None
                    else None
                ),
                # Surfaced rather than hidden: a document that failed to process
                # is a hole in the evidence base, and the brief is where that
                # has to be visible.
                "failureCode": d.failure_code,
                "failureMessage": d.failure_message,
            }
            for d in documents
        ],
    )


def _conflicts(db: Session, case: Case) -> BriefSection:
    rows = db.scalars(
        select(Contradiction).where(Contradiction.case_id == case.id)
    ).all()
    ordered = sorted(
        rows,
        key=lambda c: {"HIGH": 0, "MEDIUM": 1, "LOW": 2}.get(c.severity, 3),
    )
    return BriefSection(
        key="conflicts",
        title="Conflicting evidence",
        empty="No conflict was detected between the extracted facts on this case.",
        items=[
            asdict(
                BriefConflict(
                    title=c.title,
                    severity=c.severity,
                    status=c.status,
                    sides=c.sides or [],
                )
            )
            for c in ordered
        ],
    )


def _missing(db: Session, case: Case) -> BriefSection:
    gaps = db.scalars(select(EvidenceGap).where(EvidenceGap.case_id == case.id)).all()
    open_first = sorted(gaps, key=lambda g: 0 if g.status == "OPEN" else 1)
    return BriefSection(
        key="missing",
        title="Missing evidence",
        empty="The evidence manifest for this case type is satisfied.",
        items=[
            {
                "label": g.label,
                "status": g.status,
                "rationale": g.rationale,
                # Whether the absence actually stops a decision, rather than
                # leaving the reviewer to infer it.
                "blocksDecision": g.status == "OPEN",
            }
            for g in open_first
        ],
    )


def _risk(db: Session, case: Case) -> BriefSection:
    """Risk as its components, never as a bare number.

    `risk_score` alone is exactly the "fraud probability: 83.7%" pattern the
    product exists to avoid. The composite is only meaningful next to the
    signals it was computed from.
    """
    components = case.risk_components or {}
    return BriefSection(
        key="risk",
        title="Risk signals",
        empty="Risk has not been computed for this case yet.",
        items=[
            {
                "component": name,
                "score": round(float(value), 1) if value is not None else None,
            }
            for name, value in sorted(
                components.items(), key=lambda kv: -(kv[1] or 0)
            )
        ],
    )


def _policy(db: Session, case: Case) -> BriefSection:
    active = db.scalars(
        select(PolicySource).where(
            PolicySource.org_id == case.org_id, PolicySource.is_active.is_(True)
        )
    ).all()
    return BriefSection(
        key="policy",
        title="Relevant policy",
        empty="No policy document is indexed for this organisation.",
        items=[
            {
                "policyKey": p.policy_key,
                "title": p.title,
                "version": p.version,
                "jurisdiction": p.jurisdiction,
            }
            for p in active
        ],
    )


def _questions(db: Session, case: Case) -> BriefSection:
    """What a reviewer still has to resolve, derived rather than invented."""
    items: list[dict] = []

    for c in db.scalars(
        select(Contradiction).where(
            Contradiction.case_id == case.id, Contradiction.status == "OPEN"
        )
    ).all():
        items.append({
            "question": f"Which source is correct: {c.title}?",
            "origin": "contradiction",
            "severity": c.severity,
        })

    for g in db.scalars(
        select(EvidenceGap).where(
            EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
        )
    ).all():
        items.append({
            "question": f"Can {g.label} be obtained?",
            "origin": "evidence gap",
            "severity": "MEDIUM",
        })

    proposed = db.scalars(
        select(Finding).where(
            Finding.case_id == case.id, Finding.status == "PROPOSED"
        )
    ).all()
    if proposed:
        items.append({
            "question": (
                f"{len(proposed)} extracted finding(s) are below the auto-accept "
                "threshold and need a decision."
            ),
            "origin": "unreviewed findings",
            "severity": "LOW",
        })

    return BriefSection(
        key="questions",
        title="Outstanding questions",
        empty="Nothing on this case is currently awaiting resolution.",
        items=items,
    )


def _review(db: Session, case: Case) -> BriefSection:
    recommendation = db.scalar(
        select(Recommendation)
        .where(Recommendation.case_id == case.id)
        .order_by(Recommendation.created_at.desc())
    )
    items: list[dict] = []
    if recommendation:
        items.append({
            "kind": "recommendation",
            "action": recommendation.action,
            "headline": recommendation.headline,
            "confidence": round(float(recommendation.confidence), 3),
            "drivers": recommendation.drivers or [],
            "note": (
                "A system proposal derived from case signals. It is not a "
                "decision and carries no authority."
            ),
        })
    return BriefSection(
        key="review",
        title="Human review status",
        empty="This case has not been put forward for review.",
        items=items,
    )


def _decision(db: Session, case: Case) -> BriefSection:
    decisions = db.scalars(
        select(ReviewDecision)
        .where(ReviewDecision.case_id == case.id)
        .order_by(ReviewDecision.created_at.desc())
    ).all()
    return BriefSection(
        key="decision",
        title="Final decision",
        empty="No decision has been recorded. The case remains open.",
        items=[
            {
                "decision": d.decision,
                "finalAction": d.final_action,
                "agreement": d.agreement,
                "note": d.note,
                "decidedAt": d.decided_at.isoformat() if d.decided_at else None,
                "citationsInspected": len(d.inspected_citations or []),
            }
            for d in decisions
        ],
    )

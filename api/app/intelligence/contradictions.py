"""Contradiction detection.

Three complementary detectors, because they catch different failures:
  structured  — the same extracted field disagrees across documents
  temporal    — the ordering of dated events is impossible
  semantic    — two assertions about the same attribute conflict lexically

Each contradiction stores both sides with their own citation. The product never
decides which side is right; it makes the disagreement legible so a human can.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import Contradiction, ContradictionFinding, Document, Finding

log = logging.getLogger(__name__)

#: category -> (severity when conflicting, human label)
MATERIAL_FIELDS: dict[str, tuple[str, str]] = {
    "incident.date": ("HIGH", "Incident date"),
    "report.date": ("LOW", "Report date"),
    "statement.date": ("LOW", "Statement date"),
    "policy.date": ("MEDIUM", "Policy date"),
    "claim.amount": ("HIGH", "Claimed amount"),
    "vehicle.odometer": ("HIGH", "Odometer reading"),
    "policy.number": ("HIGH", "Policy number"),
    "vehicle.identity": ("HIGH", "Vehicle identity"),
    "claimant.identity": ("MEDIUM", "Claimant identity"),
    "incident.location": ("MEDIUM", "Incident location"),
    "repair.total": ("MEDIUM", "Repair total"),
    "invoice.number": ("MEDIUM", "Invoice number"),
    "incident.conditions": ("MEDIUM", "Conditions at the scene"),
    "contact.email": ("LOW", "Contact email"),
    "contact.phone": ("LOW", "Contact phone"),
}

OPPOSING_TERMS = [
    ({"dry", "clear", "fine", "sunny"}, {"rain", "raining", "wet", "storm", "snow", "ice"}),
    ({"daylight", "daytime", "bright"}, {"dark", "night", "unlit"}),
    ({"stationary", "parked", "stopped"}, {"moving", "travelling", "driving"}),
    ({"no", "none", "nil", "absent"}, {"yes", "present", "confirmed"}),
    ({"uninjured", "unharmed"}, {"injured", "hospitalised", "casualty"}),
]


@dataclass
class DetectedContradiction:
    kind: str
    severity: str
    title: str
    description: str
    category: str | None
    signature: str
    detected_by: str
    sides: list[dict] = field(default_factory=list)
    finding_ids: list[str] = field(default_factory=list)


def detect(db: Session, case_id: str) -> list[DetectedContradiction]:
    findings = db.scalars(
        select(Finding).where(
            Finding.case_id == case_id,
            Finding.status.in_(["PROPOSED", "ACCEPTED", "DISPUTED"]),
        )
    ).all()
    if len(findings) < 2:
        return []

    doc_names = {
        d.id: d.filename
        for d in db.scalars(select(Document).where(Document.case_id == case_id)).all()
    }

    out: list[DetectedContradiction] = []
    out.extend(_structured(findings, doc_names))
    out.extend(_temporal(findings, doc_names))
    out.extend(_semantic(findings, doc_names))

    unique: dict[str, DetectedContradiction] = {}
    for c in out:
        unique.setdefault(c.signature, c)
    return list(unique.values())


def _side(finding: Finding, doc_names: dict[str, str]) -> dict:
    citation = finding.citations[0] if finding.citations else None
    return {
        "findingId": finding.id,
        "label": doc_names.get(finding.source_document_id or "", "Unknown document"),
        "value": finding.value or finding.label,
        "documentId": finding.source_document_id,
        "confidence": float(finding.confidence),
        "citation": (
            {
                "id": citation.id,
                "documentId": citation.document_id,
                "documentName": citation.document_name,
                "page": citation.page,
                "bbox": citation.bbox,
                "quote": citation.quote,
                "relevance": float(citation.relevance),
            }
            if citation
            else None
        ),
    }


def _signature(category: str, values: list[str]) -> str:
    """Dedupe key for a contradiction.

    Keyed on the *field*, not on the set of conflicting values. Detection re-runs
    after every document, so a value-based key would mint a brand-new
    contradiction the moment a third document added a third location — leaving
    the reviewer with two rows describing one disagreement. One field in
    conflict is one issue; the sides are updated in place as evidence arrives.
    """
    return f"{category}|conflict"


def _pair_signature(category: str, values: list[str]) -> str:
    """Semantic conflicts are genuinely per-pair, so they keep a value key."""
    return f"{category}|" + "|".join(sorted(v.lower().strip() for v in values))[:150]


# ------------------------------------------------------------ structured ---

#: A contradiction asserts two extractions genuinely disagree. Below this, the
#: honest reading is "the extractor is unsure", not "the documents conflict".
#: Set at the review threshold rather than higher: the incident-location
#: extraction is a heuristic that scores ~0.58, and it is a *real* conflict —
#: a stricter gate suppressed exactly the finding the feature exists to catch.
MIN_SIDE_CONFIDENCE = 0.55

#: Identifier-like fields must look like identifiers on both sides before a
#: mismatch means anything.
IDENTIFIER_CATEGORIES = {
    "policy.number", "invoice.number", "claim.reference", "vehicle.identity",
}

#: Categories describing ONE real-world fact that every document must agree on.
#: This is the crux: two witness statements legitimately carry different
#: statement dates, and two invoices different invoice dates. Comparing those
#: across documents produces confident nonsense, so only shared facts qualify.
SHARED_FACT_CATEGORIES = {
    "incident.date",
    "incident.location",
    "incident.conditions",
    "vehicle.odometer",
    "vehicle.identity",
    "policy.number",
    "claim.reference",
    "claim.amount",
}


def _well_formed(category: str, value: str) -> bool:
    if category in IDENTIFIER_CATEGORIES:
        return bool(re.search(r"\d", value)) and len(value.strip()) >= 4
    return len(value.strip()) >= 2


def _structured(findings: list[Finding], doc_names: dict[str, str]) -> list[DetectedContradiction]:
    by_category: dict[str, list[Finding]] = {}
    for f in findings:
        if f.category not in MATERIAL_FIELDS or not f.normalised_value:
            continue
        if f.category not in SHARED_FACT_CATEGORIES:
            continue
        if float(f.confidence) < MIN_SIDE_CONFIDENCE:
            continue
        if not _well_formed(f.category, f.value or f.normalised_value):
            continue
        by_category.setdefault(f.category, []).append(f)

    out: list[DetectedContradiction] = []
    for category, group in by_category.items():
        distinct: dict[str, Finding] = {}
        for f in group:
            distinct.setdefault(f.normalised_value, f)
        if len(distinct) < 2:
            continue

        severity, label = MATERIAL_FIELDS[category]
        values = list(distinct.keys())
        members = list(distinct.values())

        # different documents disagreeing is materially worse than one document
        # containing two values (which is often a form restating itself)
        docs = {f.source_document_id for f in members}
        if len(docs) < 2:
            continue

        delta = _numeric_delta(values)
        description = (
            f"{label} differs across documents: "
            + " vs ".join(f.value or f.label for f in members[:3])
            + "."
        )
        if delta:
            description += f" Difference of {delta}."

        out.append(
            DetectedContradiction(
                kind="VALUE_MISMATCH",
                severity=severity,
                title=f"{label} disagrees across {len(docs)} documents",
                description=description,
                category=category,
                signature=_signature(category, values),
                detected_by="structured-compare-v1",
                sides=[_side(f, doc_names) for f in members[:4]],
                finding_ids=[f.id for f in members],
            )
        )
    return out


def _numeric_delta(values: list[str]) -> str | None:
    numbers: list[float] = []
    for v in values:
        m = re.search(r"-?\d+(?:\.\d+)?", v.replace(",", ""))
        if m:
            numbers.append(float(m.group(0)))
    if len(numbers) < 2:
        return None
    spread = max(numbers) - min(numbers)
    if spread == 0:
        return None
    return f"{spread:,.0f}" if spread >= 1 else f"{spread:.2f}"


# -------------------------------------------------------------- temporal ---

def _temporal(findings: list[Finding], doc_names: dict[str, str]) -> list[DetectedContradiction]:
    dated: list[tuple[date, Finding]] = []
    for f in findings:
        parsed = _as_date(f.normalised_value or f.value or "")
        if parsed:
            dated.append((parsed, f))
    if len(dated) < 2:
        return []

    out: list[DetectedContradiction] = []

    incidents = [(d, f) for d, f in dated if f.category == "incident.date"]
    if incidents:
        incident_date = min(d for d, _ in incidents)
        for d, f in dated:
            if f.category in {"repair.date", "invoice.date", "assessment.date"} and d < incident_date:
                out.append(
                    DetectedContradiction(
                        kind="TIMELINE_CONFLICT",
                        severity="HIGH",
                        title=f"{f.category.split('.')[0].title()} dated before the incident",
                        description=(
                            f"A document dated {d.isoformat()} precedes the recorded "
                            f"incident date {incident_date.isoformat()}, which is not "
                            "physically possible."
                        ),
                        category=f.category,
                        signature=_signature("timeline", [d.isoformat(), incident_date.isoformat()]),
                        detected_by="temporal-v1",
                        sides=[_side(f, doc_names), _side(incidents[0][1], doc_names)],
                        finding_ids=[f.id, incidents[0][1].id],
                    )
                )

    # the same field carrying dates more than a day apart across documents
    by_category: dict[str, list[tuple[date, Finding]]] = {}
    for d, f in dated:
        by_category.setdefault(f.category, []).append((d, f))

    for category, group in by_category.items():
        if category not in MATERIAL_FIELDS or len(group) < 2:
            continue
        if category not in SHARED_FACT_CATEGORIES:
            continue
        # Compare only across documents: two dates inside one document are
        # usually different *kinds* of date (loss vs signature), not a conflict.
        by_document: dict[str, tuple] = {}
        for d, f in group:
            key = f.source_document_id or ""
            if key not in by_document or d < by_document[key][0]:
                by_document[key] = (d, f)
        if len(by_document) < 2:
            continue
        group = sorted(by_document.values(), key=lambda row: row[0])
        earliest, latest = group[0], group[-1]
        gap = (latest[0] - earliest[0]).days
        if gap < 1:
            continue
        severity = "HIGH" if gap >= 2 else "MEDIUM"
        out.append(
            DetectedContradiction(
                kind="TIMELINE_CONFLICT",
                severity=severity,
                title=f"{MATERIAL_FIELDS[category][1]} differs by {gap} day(s)",
                description=(
                    f"{MATERIAL_FIELDS[category][1]} is recorded as "
                    f"{earliest[0].isoformat()} in one document and "
                    f"{latest[0].isoformat()} in another — a {gap}-day discrepancy."
                ),
                category=category,
                signature=_signature(category, [earliest[0].isoformat(), latest[0].isoformat()]),
                detected_by="temporal-v1",
                sides=[_side(earliest[1], doc_names), _side(latest[1], doc_names)],
                finding_ids=[earliest[1].id, latest[1].id],
            )
        )
    return out


def _as_date(value: str) -> date | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.strip()[:10]).date()
    except ValueError:
        from app.ingestion.entities import parse_date

        return parse_date(value)


# -------------------------------------------------------------- semantic ---

def _semantic(findings: list[Finding], doc_names: dict[str, str]) -> list[DetectedContradiction]:
    """Lexical polarity check over assertions about the same attribute.

    A transformer NLI model would generalise further; this catches the concrete,
    high-frequency conflicts (weather, light, motion, presence) without adding a
    500 MB dependency, and reports MEDIUM rather than HIGH to reflect that.
    """
    out: list[DetectedContradiction] = []
    by_category: dict[str, list[Finding]] = {}
    for f in findings:
        if f.finding_type in {"EXTRACTION", "TIMELINE_EVENT"} and f.value:
            by_category.setdefault(f.category, []).append(f)

    for category, group in by_category.items():
        if len(group) < 2:
            continue
        for i, a in enumerate(group):
            for b in group[i + 1 :]:
                if a.source_document_id == b.source_document_id:
                    continue
                if not _opposes(a.value or "", b.value or ""):
                    continue
                out.append(
                    DetectedContradiction(
                        kind="SEMANTIC",
                        severity="MEDIUM",
                        title=f"Conflicting statements about {category.replace('.', ' ')}",
                        description=(
                            f"One document states \"{a.value}\" while another states "
                            f"\"{b.value}\". Both cannot hold."
                        ),
                        category=category,
                        signature=_pair_signature(category, [a.value or "", b.value or ""]),
                        detected_by="lexical-nli-v1",
                        sides=[_side(a, doc_names), _side(b, doc_names)],
                        finding_ids=[a.id, b.id],
                    )
                )
    return out


def _opposes(a: str, b: str) -> bool:
    ta = set(re.findall(r"[a-z]+", a.lower()))
    tb = set(re.findall(r"[a-z]+", b.lower()))
    if not ta or not tb:
        return False
    for left, right in OPPOSING_TERMS:
        if (ta & left and tb & right) or (ta & right and tb & left):
            return True
    return False


# --------------------------------------------------------------- persist ---

def persist(db: Session, case_id: str, org_id: str, detected: list[DetectedContradiction]) -> int:
    """Upsert by signature so re-running detection never duplicates."""
    existing = {
        c.signature: c
        for c in db.scalars(
            select(Contradiction).where(Contradiction.case_id == case_id)
        ).all()
    }
    created = 0
    for item in detected:
        if item.signature in existing:
            # The row is long-lived and gains sides as documents arrive, so the
            # rendered title and severity must track the current evidence.
            row = existing[item.signature]
            row.sides = item.sides
            row.title = item.title
            row.description = item.description
            row.severity = item.severity
            continue
        row = Contradiction(
            org_id=org_id,
            case_id=case_id,
            kind=item.kind,
            severity=item.severity,
            title=item.title,
            description=item.description,
            category=item.category,
            signature=item.signature,
            status="OPEN",
            detected_by=item.detected_by,
            detected_at=datetime.now(timezone.utc),
            sides=item.sides,
        )
        db.add(row)
        db.flush()
        for fid in item.finding_ids:
            db.add(ContradictionFinding(contradiction_id=row.id, finding_id=fid))
        finding_rows = db.scalars(
            select(Finding).where(Finding.id.in_(item.finding_ids))
        ).all()
        for f in finding_rows:
            if f.status == "PROPOSED":
                f.status = "DISPUTED"
        created += 1
    db.flush()
    return created

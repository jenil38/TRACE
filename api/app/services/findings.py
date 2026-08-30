"""Findings — AI proposals derived from extracted entities and structure.

Every finding carries a confidence and at least one citation. Extraction
confidence is capped by the OCR confidence of its source region, which prevents
a confident extractor laundering a bad scan into a trusted fact (docs/09 §4).
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import Chunk, Citation, Document, Finding
from app.ingestion import entities as ner

#: entity type + document class -> (finding category, human label)
CATEGORY_MAP: dict[str, tuple[str, str]] = {
    "POLICY_NUMBER": ("policy.number", "Policy number"),
    "CLAIM_ID": ("claim.reference", "Claim reference"),
    "INVOICE_NUMBER": ("invoice.number", "Invoice number"),
    "MONEY": ("claim.amount", "Monetary amount"),
    "DATE": ("incident.date", "Date"),
    "VEHICLE": ("vehicle.identity", "Vehicle identity"),
    "MEASURE": ("vehicle.odometer", "Measurement"),
    "PERSON": ("claimant.identity", "Person"),
    "ORG": ("vendor.identity", "Organisation"),
    "LOCATION": ("incident.location", "Location"),
    "EMAIL": ("contact.email", "Contact email"),
    "PHONE": ("contact.phone", "Contact phone"),
}

#: Types worth proposing as findings. Contact details are extracted as entities
#: but are not decision-relevant enough to occupy the findings queue.
PROMOTE = {
    "POLICY_NUMBER", "CLAIM_ID", "INVOICE_NUMBER", "MONEY",
    "DATE", "VEHICLE", "MEASURE", "PERSON", "ORG", "LOCATION",
}


def derive_from_document(db: Session, document: Document, extraction) -> int:
    """Rebuild this document's findings. Idempotent per document."""
    db.execute(
        delete(Finding).where(
            Finding.case_id == document.case_id,
            Finding.source_document_id == document.id,
        )
    )
    db.flush()

    chunks = db.scalars(select(Chunk).where(Chunk.document_id == document.id)).all()
    chunk_by_page: dict[int, list[Chunk]] = {}
    for c in chunks:
        chunk_by_page.setdefault(c.page_number or 1, []).append(c)

    # source quality cap — an extraction can never be more trustworthy than the
    # page it was read from
    quality_cap = 1.0
    if document.ocr_used and document.ocr_confidence is not None:
        quality_cap = float(document.ocr_confidence)

    best_by_key: dict[tuple[str, str], dict] = {}

    for page in extraction.pages:
        for hit in ner.extract_entities(page.text, page_number=page.page_number):
            if hit.entity_type not in PROMOTE:
                continue
            category, label = CATEGORY_MAP.get(
                hit.entity_type, (f"entity.{hit.entity_type.lower()}", hit.entity_type)
            )
            category = _refine_category(category, document.doc_class, hit)
            confidence = round(min(hit.confidence, quality_cap), 3)
            key = (category, hit.normalised)
            previous = best_by_key.get(key)
            if previous and previous["confidence"] >= confidence:
                previous["occurrences"] += 1
                continue
            best_by_key[key] = {
                "category": category,
                "label": label,
                "hit": hit,
                "confidence": confidence,
                "page": page.page_number,
                "occurrences": (previous or {}).get("occurrences", 0) + 1,
            }

    created = 0
    now = datetime.now(timezone.utc)

    for item in best_by_key.values():
        hit = item["hit"]
        confidence = item["confidence"]
        auto = confidence >= settings.tau_auto

        finding = Finding(
            org_id=document.org_id,
            case_id=document.case_id,
            finding_type="EXTRACTION",
            category=item["category"],
            label=f"{item['label']}: {hit.value}",
            detail=(
                f"Extracted from {document.filename} page {item['page']}"
                + (
                    f"; source read by OCR at {float(document.ocr_confidence):.2f}, "
                    "so extraction confidence is capped by page quality"
                    if document.ocr_used and document.ocr_confidence is not None
                    else ""
                )
                + f". Seen {item['occurrences']} time(s) in this document."
            ),
            value=hit.value,
            normalised_value=hit.attributes.get("iso") or hit.normalised,
            confidence=confidence,
            status="ACCEPTED" if auto else "PROPOSED",
            auto_accepted=auto,
            model_id="eci-rule-extract-v1",
            prompt_version="2025.1",
            source_document_id=document.id,
            decided_at=now if auto else None,
        )
        db.add(finding)
        db.flush()

        candidates = chunk_by_page.get(item["page"], [])
        chunk = next(
            (c for c in candidates if hit.surface_form in c.content), None
        ) or (candidates[0] if candidates else None)

        db.add(
            Citation(
                finding_id=finding.id,
                chunk_id=chunk.id if chunk else None,
                document_id=document.id,
                document_name=document.filename,
                page=item["page"],
                bbox=chunk.bbox if chunk else None,
                quote=(hit.context or hit.surface_form)[:1000],
                relevance=confidence,
                rank=1,
            )
        )
        created += 1

    db.flush()
    return created


#: Words that, near a date, identify which date it is. Without this every date
#: in a document becomes "the incident date", so a claim form's signature date
#: manufactures a contradiction against its own date of loss.
DATE_CONTEXT: list[tuple[str, tuple[str, ...]]] = [
    ("incident.date", ("loss occurred", "date of loss", "date of incident",
                       "incident date", "occurred on", "collision", "accident")),
    ("report.date", ("date of report", "reported", "notification", "notified")),
    ("statement.date", ("date of statement", "statement of", "signed", "declaration")),
    ("invoice.date", ("invoice date", "date of invoice", "billed")),
    ("assessment.date", ("inspection", "assessed", "date of inspection")),
    ("policy.date", ("effective", "period of insurance", "renewal", "inception")),
]


def _date_category(hit, doc_class: str | None) -> str:
    """Classify a date from the words around it, falling back to a neutral
    bucket rather than assuming it is the incident date."""
    context = (hit.context or "").lower()
    for category, markers in DATE_CONTEXT:
        if any(m in context for m in markers):
            return category
    # Document class is a weaker signal than local context, but better than
    # nothing when the surrounding words say only "20/11/2024".
    return {
        "REPAIR_INVOICE": "invoice.date",
        "ASSESSOR_REPORT": "assessment.date",
        "WITNESS_STATEMENT": "statement.date",
        "POLICE_REPORT": "report.date",
    }.get(doc_class or "", "document.date")


def _refine_category(category: str, doc_class: str | None, hit) -> str:
    """Use local context and document class to disambiguate generic types."""
    if category == "incident.date":
        return _date_category(hit, doc_class)
    if category == "claim.amount" and doc_class in {"REPAIR_INVOICE", "RECEIPT"}:
        return "repair.total"
    if category == "vehicle.odometer":
        # Only distance readings are odometers; the MEASURE pattern also
        # matches "48 hours" and "18:40 hrs".
        text = f"{hit.value} {hit.normalised}".lower()
        if not any(u in text for u in ("mile", "km", "kilometre")):
            return "measure.other"
    if category == "claimant.identity" and doc_class == "WITNESS_STATEMENT":
        return "witness.identity"
    if category == "claimant.identity" and doc_class == "POLICE_REPORT":
        return "party.identity"
    return category


def decide(
    db: Session, finding: Finding, *, accept: bool, user_id: str, note: str | None = None
) -> Finding:
    finding.status = "ACCEPTED" if accept else "REJECTED"
    finding.auto_accepted = False
    finding.decided_by_id = user_id
    finding.decided_at = datetime.now(timezone.utc)
    finding.decision_note = note
    db.flush()
    return finding

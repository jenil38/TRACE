"""The document processing pipeline.

    upload -> validation -> OCR -> parsing -> chunking -> embeddings
           -> retrieval(index) -> AI analysis -> review

Each stage advances `document.status` and `document.stage_index` and writes a
DOCUMENT.STAGE_COMPLETED event, which is exactly what the frontend pipeline
visual renders. There is no generic "processing" state - every stage is named,
because a named stage is diagnosable and a spinner is not.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import Chunk, Document, Entity, EntityMention, Page, Relationship
from app.domain.case_state import PIPELINE_STAGES, DocumentStatus, stage_index
from app.ingestion import entities as ner
from app.ingestion.chunking import chunk_pages
from app.ingestion.extract import ExtractionError, extract
from app.intelligence import contradictions as contra
from app.intelligence.embeddings import get_embedder
from app.services import events, findings as findings_service
from app.services.cases import recompute_case_intelligence

log = logging.getLogger(__name__)


class StageFailure(Exception):
    def __init__(self, stage: str, code: str, message: str, *, retryable: bool = False):
        self.stage = stage
        self.code = code
        self.retryable = retryable
        super().__init__(message)


def _advance(db: Session, document: Document, stage: str, status: DocumentStatus) -> None:
    document.stage_index = stage_index(stage)
    document.status = status.value
    db.flush()


def process_document(db: Session, document_id: str, *, on_progress=None) -> Document:
    """Run the whole pipeline for one document. Idempotent: re-running deletes
    and rewrites this document's derived rows rather than duplicating them."""
    document = db.get(Document, document_id)
    if document is None:
        raise ValueError(f"Document {document_id} not found")

    case = document.case
    document.failure_stage = None
    document.failure_code = None
    document.failure_message = None

    def report(stage: str, percent: int) -> None:
        if on_progress:
            on_progress(stage, percent)

    try:
        # ---------------------------------------------------- 1 validation --
        _advance(db, document, "VALIDATION", DocumentStatus.VALIDATING)
        report("VALIDATION", 5)
        data = _read_bytes(document)
        family = _family_for(document.mime_type)

        # ------------------------------------------- 2/3 extraction + OCR --
        _advance(db, document, "OCR", DocumentStatus.EXTRACTING)
        report("OCR", 15)
        try:
            extraction = extract(data, family, document.filename)
        except ExtractionError as exc:
            raise StageFailure(
                "OCR" if "OCR" in exc.code else "VALIDATION",
                exc.code,
                str(exc),
                retryable=exc.code in {"EMBED_TIMEOUT", "OCR_LOW_QUALITY"},
            ) from exc

        document.extraction_method = extraction.method
        document.page_count = len(extraction.pages)
        document.requires_ocr = extraction.requires_ocr
        document.ocr_used = extraction.ocr_used
        document.ocr_confidence = extraction.ocr_confidence
        document.text_layer_coverage = extraction.text_layer_coverage
        document.language = extraction.language
        document.has_tables = extraction.has_tables
        document.char_count = extraction.char_count
        document.doc_metadata = {
            **(extraction.metadata or {}),
            "warnings": extraction.warnings,
        }

        # -------------------------------------------------------- 4 parsing --
        _advance(db, document, "PARSING", DocumentStatus.PARSING)
        report("PARSING", 35)
        db.execute(delete(Page).where(Page.document_id == document.id))
        for page in extraction.pages:
            db.add(
                Page(
                    document_id=document.id,
                    page_number=page.page_number,
                    width_pt=page.width_pt,
                    height_pt=page.height_pt,
                    text=page.text,
                    char_count=len(page.text),
                    ocr_used=page.ocr_used,
                    ocr_confidence=page.ocr_confidence,
                    text_layer_coverage=page.text_layer_coverage,
                    has_tables=page.has_tables,
                    regions=page.regions,
                )
            )
        db.flush()

        document.doc_class, document.doc_class_confidence = classify(
            document.filename, extraction.text
        )
        document.is_policy = document.doc_class == "POLICY_SCHEDULE"

        # ------------------------------------------------------- 5 chunking --
        _advance(db, document, "CHUNKING", DocumentStatus.CHUNKING)
        report("CHUNKING", 50)
        db.execute(delete(Chunk).where(Chunk.document_id == document.id))
        drafts = chunk_pages(extraction.pages)
        if not drafts:
            raise StageFailure(
                "CHUNKING", "NO_CHUNKS", "No retrievable text segments were produced."
            )

        chunk_rows: list[Chunk] = []
        for draft in drafts:
            row = Chunk(
                org_id=document.org_id,
                case_id=document.case_id,
                document_id=document.id,
                page_number=draft.page_number,
                ordinal=draft.ordinal,
                content=draft.content,
                token_count=draft.token_count,
                char_count=draft.char_count,
                section_path=draft.section_path,
                heading=draft.heading,
                bbox=draft.bbox,
                strategy=draft.strategy,
                checksum=draft.checksum,
                is_policy=document.is_policy,
                doc_class=document.doc_class,
                language=document.language,
            )
            db.add(row)
            chunk_rows.append(row)
        db.flush()
        document.chunk_count = len(chunk_rows)
        document.chunk_strategy = drafts[0].strategy

        # ----------------------------------------------------- 6 embeddings --
        _advance(db, document, "EMBEDDINGS", DocumentStatus.EMBEDDING)
        report("EMBEDDINGS", 65)
        embedder = get_embedder()
        try:
            batch = 64
            for i in range(0, len(chunk_rows), batch):
                window = chunk_rows[i : i + batch]
                vectors = embedder.embed([c.content for c in window])
                for chunk, vector in zip(window, vectors, strict=False):
                    chunk.embedding = vector
                    chunk.embedding_model = embedder.name
                db.flush()
        except Exception as exc:
            raise StageFailure(
                "EMBEDDINGS", "EMBED_FAILED", f"Embedding failed: {exc}", retryable=True
            ) from exc

        # ------------------------------------------------------ 7 retrieval --
        _advance(db, document, "RETRIEVAL", DocumentStatus.INDEXING)
        report("RETRIEVAL", 78)
        db.flush()  # vectors are the index on both dialects

        # ------------------------------------------------------- 8 analysis --
        _advance(db, document, "ANALYSIS", DocumentStatus.ANALYSING)
        report("ANALYSIS", 88)
        entity_count = _extract_entities(db, document, extraction)
        finding_count = findings_service.derive_from_document(db, document, extraction)

        detected = contra.detect(db, document.case_id)
        contra.persist(db, document.case_id, document.org_id, detected)

        # ---------------------------------------------------------- 9 ready --
        _advance(db, document, "REVIEW", DocumentStatus.READY)
        document.ingested_at = datetime.now(timezone.utc)
        report("REVIEW", 100)

        events.emit(
            db,
            case=case,
            event_type="DOCUMENT.READY",
            summary=f"{document.filename} indexed and retrievable",
            subject_type="document",
            subject_id=document.id,
            actor_label="Ingestion worker",
            payload={
                "pages": document.page_count,
                "chunks": document.chunk_count,
                "entities": entity_count,
                "findings": finding_count,
                "method": document.extraction_method,
                "ocrUsed": document.ocr_used,
                "language": document.language,
            },
        )
        recompute_case_intelligence(db, case)
        db.flush()
        return document

    except StageFailure as failure:
        _mark_failed(db, document, failure)
        raise
    except Exception as exc:  # pragma: no cover - defensive
        log.exception("Unexpected pipeline error for %s", document_id)
        _mark_failed(
            db,
            document,
            StageFailure(
                PIPELINE_STAGES[max(0, document.stage_index)],
                "PIPELINE_ERROR",
                str(exc),
                retryable=True,
            ),
        )
        raise


def _mark_failed(db: Session, document: Document, failure: StageFailure) -> None:
    document.status = DocumentStatus.FAILED.value
    document.failure_stage = failure.stage
    document.failure_code = failure.code
    document.failure_message = str(failure)
    db.flush()
    if document.case:
        events.emit(
            db,
            case=document.case,
            event_type="DOCUMENT.FAILED",
            summary=f"{document.filename} failed at {failure.stage} - {failure.code}",
            detail=str(failure),
            subject_type="document",
            subject_id=document.id,
            actor_label="Ingestion worker",
            payload={"stage": failure.stage, "code": failure.code},
        )
        recompute_case_intelligence(db, document.case)


def _read_bytes(document: Document) -> bytes:
    from pathlib import Path

    path = Path(document.storage_key)
    if not path.is_absolute():
        path = settings.storage_dir / document.storage_key
    if not path.exists():
        raise StageFailure(
            "VALIDATION", "FILE_MISSING", "The stored file could not be found."
        )
    return path.read_bytes()


def _family_for(mime_type: str) -> str:
    from app.ingestion.detect import SUPPORTED

    family = SUPPORTED.get(mime_type)
    if not family:
        raise StageFailure(
            "VALIDATION", "UNSUPPORTED_TYPE", f"Unsupported file type: {mime_type}"
        )
    return family


# ------------------------------------------------------------- classify ---

CLASS_RULES: list[tuple[str, tuple[str, ...], tuple[str, ...]]] = [
    ("CLAIM_FORM", ("claim form", "notification of loss", "fnol", "first notification"), ("claim",)),
    ("POLICE_REPORT", ("police", "constabulary", "collision report", "incident report", "officer"), ("report",)),
    ("REPAIR_INVOICE", ("invoice", "labour", "parts", "vat", "amount due"), ("invoice", "repair")),
    ("POLICY_SCHEDULE", ("policy schedule", "policy wording", "terms and conditions", "exclusions", "insured shall"), ("policy",)),
    ("WITNESS_STATEMENT", ("witness statement", "i saw", "statement of", "i witnessed"), ("witness", "statement")),
    ("ASSESSOR_REPORT", ("assessor", "inspection", "salvage", "engineer's report", "loss adjuster"), ("assessor",)),
    ("RECEIPT", ("receipt", "total paid", "payment received", "thank you for your custom"), ("receipt",)),
    ("REGISTRATION", ("v5c", "registration certificate", "registered keeper", "vehicle registration document"), ("registration",)),
    ("EMAIL_THREAD", ("from:", "subject:", "sent:", "wrote:"), ("email", "thread")),
]


def classify(filename: str, text: str) -> tuple[str, float]:
    """Keyword-scored classification over the first 6k characters.

    Deliberately transparent: a misclassification is inspectable and correctable
    from the UI, and the confidence is honest about how it was reached.
    """
    haystack = f"{filename.lower()} {text[:6000].lower()}"
    best, best_score = "UNKNOWN", 0.0

    for doc_class, body_terms, name_terms in CLASS_RULES:
        score = sum(2.0 for term in body_terms if term in haystack)
        score += sum(3.0 for term in name_terms if term in filename.lower())
        if score > best_score:
            best, best_score = doc_class, score

    if best_score == 0:
        return "UNKNOWN", 0.30
    confidence = min(0.97, 0.55 + best_score * 0.06)
    return best, round(confidence, 3)


# ------------------------------------------------------------- entities ---

def _extract_entities(db: Session, document: Document, extraction) -> int:
    """Rebuild this document's mentions, then merge into case-level entities."""
    db.execute(delete(EntityMention).where(EntityMention.document_id == document.id))
    db.flush()

    chunks = db.scalars(
        select(Chunk).where(Chunk.document_id == document.id)
    ).all()
    chunk_by_page: dict[int, list[Chunk]] = {}
    for c in chunks:
        chunk_by_page.setdefault(c.page_number or 1, []).append(c)

    existing = {
        (e.entity_type, e.normalised_value): e
        for e in db.scalars(
            select(Entity).where(Entity.case_id == document.case_id)
        ).all()
    }

    touched: set[str] = set()
    created = 0
    now = datetime.now(timezone.utc)

    for page in extraction.pages:
        hits = ner.extract_entities(page.text, page_number=page.page_number)
        for hit in hits:
            key = (hit.entity_type, hit.normalised)
            entity = existing.get(key)
            if entity is None:
                entity = Entity(
                    org_id=document.org_id,
                    case_id=document.case_id,
                    entity_type=hit.entity_type,
                    value=hit.value,
                    normalised_value=hit.normalised,
                    role=None,
                    mention_count=0,
                    confidence=hit.confidence,
                    first_seen_at=now,
                    last_seen_at=now,
                    attributes=hit.attributes,
                )
                db.add(entity)
                db.flush()
                existing[key] = entity
                created += 1

            # `mention_count` is *not* incremented here. This function deletes
            # the document's mentions and rebuilds them, so incrementing added
            # to a total that still included the rows just removed - every
            # reprocess inflated the count. It is recalculated from the stored
            # mentions below instead.
            entity.last_seen_at = now
            entity.confidence = max(float(entity.confidence), hit.confidence)
            touched.add(entity.id)

            candidates = chunk_by_page.get(hit.page_number or 1, [])
            chunk = next(
                (c for c in candidates if hit.surface_form in c.content), None
            ) or (candidates[0] if candidates else None)

            db.add(
                EntityMention(
                    entity_id=entity.id,
                    chunk_id=chunk.id if chunk else None,
                    document_id=document.id,
                    page_number=hit.page_number,
                    span_start=hit.span_start,
                    span_end=hit.span_end,
                    surface_form=hit.surface_form[:400],
                    context=hit.context,
                    confidence=hit.confidence,
                )
            )
    db.flush()
    _reconcile_entity_counts(db, document.case_id)
    _rebuild_relationships(db, document.case_id)
    return created


def _reconcile_entity_counts(db: Session, case_id: str) -> None:
    """Make the case's entities agree with the mentions that actually exist.

    Reprocessing a document has to be idempotent: running it twice must leave
    the same state as running it once. Two things previously prevented that.

    Counts were incremented per hit while the document's own mentions had just
    been deleted, so the total drifted upward on every reprocess. And an entity
    whose *only* evidence came from a document that no longer mentions it
    survived as an orphan - a name in the sidebar with nothing behind it, which
    is worse than useless in a product whose whole claim is provenance.

    Recalculating from `entity_mention` and dropping entities with none left
    fixes both, and is self-correcting for rows already skewed by earlier runs.
    """
    counts = dict(
        db.execute(
            select(EntityMention.entity_id, func.count(EntityMention.id))
            .join(Entity, Entity.id == EntityMention.entity_id)
            .where(Entity.case_id == case_id)
            .group_by(EntityMention.entity_id)
        ).all()
    )

    for entity in db.scalars(select(Entity).where(Entity.case_id == case_id)).all():
        remaining = counts.get(entity.id, 0)
        if remaining == 0:
            db.delete(entity)
        else:
            entity.mention_count = remaining
    db.flush()


def _rebuild_relationships(db: Session, case_id: str) -> None:
    """Co-occurrence edges: entities appearing on the same page are related.

    Cheap, explainable, and enough to make the 3D graph carry real signal.
    """
    db.execute(delete(Relationship).where(Relationship.case_id == case_id))
    db.flush()

    rows = db.execute(
        select(EntityMention.entity_id, EntityMention.document_id, EntityMention.page_number)
        .join(Entity, Entity.id == EntityMention.entity_id)
        .where(Entity.case_id == case_id)
    ).all()

    by_page: dict[tuple[str, int], set[str]] = {}
    for entity_id, document_id, page_number in rows:
        by_page.setdefault((document_id, page_number or 1), set()).add(entity_id)

    pair_counts: dict[tuple[str, str], int] = {}
    for members in by_page.values():
        ordered = sorted(members)
        for i, a in enumerate(ordered):
            for b in ordered[i + 1 :]:
                pair_counts[(a, b)] = pair_counts.get((a, b), 0) + 1

    if not pair_counts:
        return
    top = sorted(pair_counts.items(), key=lambda kv: -kv[1])[:400]
    max_count = top[0][1] if top else 1
    for (source, target), count in top:
        db.add(
            Relationship(
                case_id=case_id,
                source_id=source,
                target_id=target,
                kind="CO_OCCURS",
                strength=round(min(1.0, count / max_count), 3),
                evidence_count=count,
            )
        )
    db.flush()

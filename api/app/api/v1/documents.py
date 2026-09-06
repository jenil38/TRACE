from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse
from sqlalchemy import delete, select

from app.api.deps import (
    CurrentUser,
    DbSession,
    Principal,
    assert_can_mutate_case,
    assert_case_mutable,
    get_case_or_404,
    require,
)
from app.core.config import settings
from app.core.permissions import Permission
from app.db.models import Chunk, Document, EntityMention, Finding, Page
from app.ingestion.detect import UnsupportedFileType, validate_upload
from app.schemas import ChunkOut, DocumentDetailOut, DocumentOut, PageOut, UserRef
from app.services import events
from app.services import jobs
from app.services.pipeline import _reconcile_entity_counts
from app.services.cases import recompute_case_intelligence

router = APIRouter(tags=["documents"])

#: 64 KiB — large enough that the loop is not the bottleneck, small enough that
#: an oversized upload is refused after reading a trivial amount of it.
_READ_CHUNK = 64 * 1024


async def _read_capped(upload, max_bytes: int, filename: str) -> bytes:
    """Read an upload, refusing it the moment it exceeds the limit.

    The previous `await upload.read()` buffered the **entire** body first and
    only then asked `validate_upload` whether it was too big — so the size limit
    was enforced after the damage it exists to prevent. A handful of concurrent
    multi-gigabyte posts could exhaust memory before a single one was rejected.

    Reading in bounded chunks caps peak usage at roughly the configured limit
    regardless of what the client sends, and the rejection happens as soon as
    the threshold is crossed rather than after the last byte arrives.
    """
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await upload.read(_READ_CHUNK)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=(
                    f"{filename}: exceeds the "
                    f"{max_bytes // (1024 * 1024)} MB upload limit."
                ),
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _user_ref(user) -> UserRef | None:
    if user is None:
        return None
    return UserRef(id=user.id, name=user.display_name, initials=user.initials, role=user.role)


def _out(document: Document) -> DocumentOut:
    data = DocumentOut.model_validate(document).model_dump(by_alias=False)
    data["uploaded_by"] = _user_ref(document.uploaded_by)
    return DocumentOut(**data)


def _get_document(db, principal, document_id: str) -> Document:
    document = db.get(Document, document_id)
    if document is None or document.org_id != principal.org_id or document.deleted_at:
        raise HTTPException(status_code=404, detail="Document not found")
    return document


@router.get("/cases/{case_id}/documents", response_model=list[DocumentOut])
def list_documents(
    case_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
):
    case = get_case_or_404(db, principal, case_id)
    rows = db.scalars(
        select(Document)
        .where(Document.case_id == case.id, Document.deleted_at.is_(None))
        .order_by(Document.created_at)
    ).all()
    return [_out(d) for d in rows]


@router.post("/cases/{case_id}/documents", response_model=list[DocumentOut], status_code=202)
async def upload_documents(
    case_id: str,
    db: DbSession,
    files: list[UploadFile] = File(...),
    principal: Principal = Depends(require(Permission.DOCUMENT_UPLOAD)),
):
    """Accepts the bytes, stores them, enqueues ingestion and returns 202.

    The UI never blocks on processing — it renders named pipeline stages driven
    by the document's status.
    """
    case = get_case_or_404(db, principal, case_id)
    assert_case_mutable(case)
    assert_can_mutate_case(principal, case)

    max_bytes = settings.max_upload_mb * 1024 * 1024
    created: list[Document] = []

    for upload in files:
        data = await _read_capped(upload, max_bytes, upload.filename or "upload")
        try:
            detected = validate_upload(data, upload.filename or "upload", max_bytes)
        except UnsupportedFileType as exc:
            raise HTTPException(
                status_code=415,
                detail=(
                    f"{upload.filename}: unsupported file type ({exc.detected}). "
                    "Supported: PDF, PNG/JPEG/TIFF/BMP/WebP, TXT/CSV, EML, DOCX."
                ),
            ) from exc
        except ValueError as exc:
            raise HTTPException(status_code=413, detail=f"{upload.filename}: {exc}") from exc

        digest = hashlib.sha256(data).hexdigest()
        existing = db.scalar(
            select(Document).where(
                Document.case_id == case.id,
                Document.sha256 == digest,
                Document.deleted_at.is_(None),
            )
        )
        if existing:
            # identical bytes in the same case is a no-op, not a duplicate
            created.append(existing)
            continue

        storage_name = f"{case.id}_{digest[:16]}_{Path(upload.filename or 'file').name}"
        path = settings.storage_dir / storage_name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

        document = Document(
            org_id=case.org_id,
            case_id=case.id,
            filename=(upload.filename or "upload")[:400],
            mime_type=detected.mime_type,
            byte_size=len(data),
            sha256=digest,
            storage_key=storage_name,
            status="QUEUED",
            stage_index=0,
            uploaded_by_id=principal.id,
        )
        db.add(document)
        db.flush()

        events.emit(
            db,
            case=case,
            event_type="DOCUMENT.UPLOADED",
            summary=f"{document.filename} uploaded",
            actor_type="USER",
            actor_id=principal.id,
            actor_label=principal.label,
            subject_type="document",
            subject_id=document.id,
            payload={
                "bytes": len(data),
                "mimeType": detected.mime_type,
                "detectedFrom": detected.detected_from,
            },
        )
        jobs.enqueue(
            db,
            task="process_document",
            target_type="document",
            target_id=document.id,
            org_id=case.org_id,
            payload={"caseId": case.id},
        )
        created.append(document)

    db.commit()
    for d in created:
        db.refresh(d)
    return [_out(d) for d in created]


@router.get("/documents/{document_id}", response_model=DocumentDetailOut)
def get_document(
    document_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
    include_text: bool = Query(default=False, alias="includeText"),
):
    document = _get_document(db, principal, document_id)
    base = DocumentOut.model_validate(document).model_dump(by_alias=False)
    base["uploaded_by"] = _user_ref(document.uploaded_by)
    pages = [
        PageOut(
            page_number=p.page_number,
            width_pt=float(p.width_pt) if p.width_pt is not None else None,
            height_pt=float(p.height_pt) if p.height_pt is not None else None,
            char_count=p.char_count,
            ocr_used=p.ocr_used,
            ocr_confidence=float(p.ocr_confidence) if p.ocr_confidence is not None else None,
            text_layer_coverage=(
                float(p.text_layer_coverage) if p.text_layer_coverage is not None else None
            ),
            has_tables=p.has_tables,
            regions=p.regions or [],
            text=p.text if include_text else "",
        )
        for p in document.pages
    ]
    return DocumentDetailOut(**base, pages=pages)


@router.get("/documents/{document_id}/pages/{page_number}", response_model=PageOut)
def get_page(
    document_id: str,
    page_number: int,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
):
    document = _get_document(db, principal, document_id)
    page = db.scalar(
        select(Page).where(Page.document_id == document.id, Page.page_number == page_number)
    )
    if page is None:
        raise HTTPException(status_code=404, detail="Page not found")
    return PageOut(
        page_number=page.page_number,
        width_pt=float(page.width_pt) if page.width_pt is not None else None,
        height_pt=float(page.height_pt) if page.height_pt is not None else None,
        char_count=page.char_count,
        ocr_used=page.ocr_used,
        ocr_confidence=float(page.ocr_confidence) if page.ocr_confidence is not None else None,
        text_layer_coverage=(
            float(page.text_layer_coverage) if page.text_layer_coverage is not None else None
        ),
        has_tables=page.has_tables,
        regions=page.regions or [],
        text=page.text,
    )


@router.get("/documents/{document_id}/chunks", response_model=list[ChunkOut])
def list_chunks(
    document_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
    page: int | None = None,
):
    document = _get_document(db, principal, document_id)
    stmt = select(Chunk).where(Chunk.document_id == document.id)
    if page is not None:
        stmt = stmt.where(Chunk.page_number == page)
    rows = db.scalars(stmt.order_by(Chunk.ordinal)).all()
    return [ChunkOut.model_validate(c) for c in rows]


@router.get("/documents/{document_id}/content")
def download(
    document_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
):
    """Serves the original bytes for the viewer (PDF.js, <img>, text)."""
    document = _get_document(db, principal, document_id)
    path = settings.storage_dir / document.storage_key
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stored file is missing")
    ascii_name = document.filename.encode("ascii", "replace").decode()
    safe_ascii = ascii_name.replace('"', "_").replace("\\", "_")
    utf8_name = quote(document.filename, safe="")
    return FileResponse(
        path,
        media_type=document.mime_type,
        filename=document.filename,
        headers={
            "Content-Disposition": (
                f'inline; filename="{safe_ascii}"; '
                f"filename*=UTF-8''{utf8_name}"
            )
        },
    )


@router.get("/documents/{document_id}/text", response_class=PlainTextResponse)
def full_text(
    document_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_READ)),
):
    document = _get_document(db, principal, document_id)
    return "\n\n".join(p.text for p in document.pages)


@router.post("/documents/{document_id}/retry", response_model=DocumentOut, status_code=202)
def retry(
    document_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_RETRY)),
):
    document = _get_document(db, principal, document_id)
    if document.status not in {"FAILED", "READY"}:
        raise HTTPException(
            status_code=409, detail=f"Document is currently {document.status}"
        )
    document.status = "QUEUED"
    document.stage_index = 0
    document.retry_count += 1
    document.failure_code = None
    document.failure_message = None
    document.failure_stage = None

    events.emit(
        db,
        case=document.case,
        event_type="DOCUMENT.RETRIED",
        summary=f"Reprocessing {document.filename} (attempt {document.retry_count + 1})",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="document",
        subject_id=document.id,
    )
    jobs.enqueue(
        db,
        task="process_document",
        target_type="document",
        target_id=document.id,
        org_id=document.org_id,
        payload={"retry": document.retry_count},
    )
    db.commit()
    db.refresh(document)
    return _out(document)


@router.post("/documents/{document_id}/reclassify", response_model=DocumentOut)
def reclassify(
    document_id: str,
    doc_class: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_UPDATE)),
):
    document = _get_document(db, principal, document_id)
    before = document.doc_class
    document.doc_class = doc_class
    document.doc_class_confidence = 1.0  # a human override is certain
    document.is_policy = doc_class == "POLICY_SCHEDULE"
    db.execute(
        select(Chunk).where(Chunk.document_id == document.id)
    )  # keep chunks; only the class label changes
    for chunk in document.chunks:
        chunk.doc_class = doc_class
        chunk.is_policy = document.is_policy

    events.emit(
        db,
        case=document.case,
        event_type="DOCUMENT.RECLASSIFIED",
        summary=f"{document.filename} reclassified {before} → {doc_class}",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="document",
        subject_id=document.id,
        payload={"before": before, "after": doc_class},
    )
    recompute_case_intelligence(db, document.case)
    db.commit()
    db.refresh(document)
    return _out(document)


@router.delete("/documents/{document_id}", status_code=204)
def delete_document(
    document_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.DOCUMENT_DELETE)),
):
    """Soft delete: the file and its ledger entry survive, retrieval drops it."""
    document = _get_document(db, principal, document_id)
    assert_case_mutable(document.case)
    document.deleted_at = datetime.now(timezone.utc)
    for chunk in document.chunks:
        db.delete(chunk)

    # Derived intelligence has to go with it. Removing only the chunks left the
    # entities and findings this document produced standing — so the sidebar
    # kept showing a claimant extracted from a document that is no longer in the
    # case, with a citation pointing at nothing. In a product whose entire claim
    # is provenance, a fact that outlives its evidence is the worst kind of bug.
    db.execute(delete(EntityMention).where(EntityMention.document_id == document.id))
    db.execute(delete(Finding).where(Finding.source_document_id == document.id))
    db.flush()
    _reconcile_entity_counts(db, document.case_id)

    events.emit(
        db,
        case=document.case,
        event_type="DOCUMENT.DELETED",
        summary=f"{document.filename} removed from the case",
        actor_type="USER",
        actor_id=principal.id,
        actor_label=principal.label,
        subject_type="document",
        subject_id=document.id,
    )
    recompute_case_intelligence(db, document.case)
    db.commit()

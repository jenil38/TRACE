from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.config import settings
from app.db.models.base import Base, TimestampMixin
from app.db.types import GUID, Embedding, JSONDict, new_id


class Document(Base, TimestampMixin):
    __tablename__ = "document"
    __table_args__ = (
        # re-uploading identical bytes into the same case is a no-op, not a dup
        UniqueConstraint("case_id", "sha256", name="uq_document_case_sha256"),
        Index("ix_document_case_status", "case_id", "status"),
        Index("ix_document_org_status", "org_id", "status"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )

    filename: Mapped[str] = mapped_column(String(400), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(120), nullable=False)
    byte_size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    storage_key: Mapped[str] = mapped_column(String(500), nullable=False)

    doc_class: Mapped[str] = mapped_column(String(32), default="UNKNOWN", nullable=False)
    doc_class_confidence: Mapped[float | None] = mapped_column(Numeric(4, 3))

    status: Mapped[str] = mapped_column(String(20), default="UPLOADED", nullable=False)
    stage_index: Mapped[int] = mapped_column(Integer, default=-1, nullable=False)
    failure_stage: Mapped[str | None] = mapped_column(String(24))
    failure_code: Mapped[str | None] = mapped_column(String(48))
    failure_message: Mapped[str | None] = mapped_column(Text)
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    # --- extraction telemetry (docs/09) ---
    extraction_method: Mapped[str | None] = mapped_column(String(32))
    page_count: Mapped[int | None] = mapped_column(Integer)
    requires_ocr: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ocr_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ocr_confidence: Mapped[float | None] = mapped_column(Numeric(4, 3))
    text_layer_coverage: Mapped[float | None] = mapped_column(Numeric(4, 3))
    language: Mapped[str | None] = mapped_column(String(16))
    has_tables: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    char_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    chunk_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    chunk_strategy: Mapped[str | None] = mapped_column(String(24))
    doc_metadata: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)

    is_policy: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    supersedes_id: Mapped[str | None] = mapped_column(GUID)
    uploaded_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    ingested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)

    case: Mapped["Case"] = relationship(back_populates="documents")
    uploaded_by: Mapped["User | None"] = relationship()
    pages: Mapped[list["Page"]] = relationship(
        back_populates="document",
        cascade="all, delete-orphan",
        order_by="Page.page_number",
    )
    chunks: Mapped[list["Chunk"]] = relationship(
        back_populates="document", cascade="all, delete-orphan"
    )


class Page(Base):
    __tablename__ = "document_page"
    __table_args__ = (
        UniqueConstraint("document_id", "page_number", name="uq_document_page_number"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    document_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    page_number: Mapped[int] = mapped_column(Integer, nullable=False)
    width_pt: Mapped[float | None] = mapped_column(Numeric(9, 2))
    height_pt: Mapped[float | None] = mapped_column(Numeric(9, 2))
    text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    char_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    ocr_used: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    ocr_confidence: Mapped[float | None] = mapped_column(Numeric(4, 3))
    text_layer_coverage: Mapped[float | None] = mapped_column(Numeric(4, 3))
    has_tables: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # extracted layout regions: [{id,label,kind,bbox:{x,y,w,h},confidence}]
    regions: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)

    document: Mapped[Document] = relationship(back_populates="pages")


class Chunk(Base):
    """The retrieval unit. `bbox` is what makes a citation clickable."""

    __tablename__ = "chunk"
    __table_args__ = (
        UniqueConstraint("document_id", "ordinal", name="uq_chunk_document_ordinal"),
        Index("ix_chunk_case_doc", "case_id", "document_id"),
        Index("ix_chunk_case_policy", "case_id", "is_policy"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    page_number: Mapped[int | None] = mapped_column(Integer, index=True)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)

    content: Mapped[str] = mapped_column(Text, nullable=False)
    token_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    char_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    section_path: Mapped[str | None] = mapped_column(String(400))
    heading: Mapped[str | None] = mapped_column(String(240))
    bbox: Mapped[dict | None] = mapped_column(JSONDict)
    strategy: Mapped[str] = mapped_column(String(24), default="structure", nullable=False)
    checksum: Mapped[str] = mapped_column(String(64), nullable=False)

    is_policy: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    doc_class: Mapped[str | None] = mapped_column(String(32))
    language: Mapped[str | None] = mapped_column(String(16))

    embedding: Mapped[list | None] = mapped_column(Embedding(settings.embedding_dim))
    embedding_model: Mapped[str | None] = mapped_column(String(64))

    document: Mapped[Document] = relationship(back_populates="chunks")

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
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

from app.db.models.base import Base, TimestampMixin
from app.db.types import GUID, JSONDict, new_id


class Entity(Base, TimestampMixin):
    __tablename__ = "entity"
    __table_args__ = (
        UniqueConstraint(
            "case_id", "entity_type", "normalised_value", name="uq_entity_case_type_value"
        ),
        Index("ix_entity_case_type", "case_id", "entity_type"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    entity_type: Mapped[str] = mapped_column(String(24), nullable=False)
    value: Mapped[str] = mapped_column(String(400), nullable=False)
    # blocking key used for de-duplication; also what cross-case links match on
    normalised_value: Mapped[str] = mapped_column(String(400), nullable=False, index=True)
    role: Mapped[str | None] = mapped_column(String(80))
    mention_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    confidence: Mapped[float] = mapped_column(Numeric(4, 3), default=0.5, nullable=False)
    first_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attributes: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)

    mentions: Mapped[list["EntityMention"]] = relationship(
        back_populates="entity", cascade="all, delete-orphan"
    )


class EntityMention(Base):
    __tablename__ = "entity_mention"
    __table_args__ = (
        Index("ix_entity_mention_doc_page", "document_id", "page_number"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    entity_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("entity.id", ondelete="CASCADE"), nullable=False, index=True
    )
    chunk_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("chunk.id", ondelete="CASCADE"), index=True
    )
    document_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("document.id", ondelete="CASCADE"), nullable=False, index=True
    )
    page_number: Mapped[int | None] = mapped_column(Integer)
    span_start: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    span_end: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    surface_form: Mapped[str] = mapped_column(String(400), nullable=False)
    context: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[float] = mapped_column(Numeric(4, 3), default=0.5, nullable=False)

    entity: Mapped[Entity] = relationship(back_populates="mentions")


class Relationship(Base, TimestampMixin):
    """Entity-to-entity edges, powering the 3D graph."""

    __tablename__ = "entity_relationship"
    __table_args__ = (
        UniqueConstraint(
            "case_id", "source_id", "target_id", "kind", name="uq_relationship_edge"
        ),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("entity.id", ondelete="CASCADE"), nullable=False, index=True
    )
    target_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("entity.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(32), default="CO_OCCURS", nullable=False)
    strength: Mapped[float] = mapped_column(Numeric(4, 3), default=0.5, nullable=False)
    evidence_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class Finding(Base, TimestampMixin):
    """An AI proposal. Never case state until accepted (docs/01 §6)."""

    __tablename__ = "finding"
    __table_args__ = (
        Index("ix_finding_case_status", "case_id", "status"),
        Index("ix_finding_case_category", "case_id", "category"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    finding_type: Mapped[str] = mapped_column(String(24), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(400), nullable=False)
    detail: Mapped[str | None] = mapped_column(Text)
    value: Mapped[str | None] = mapped_column(String(400))
    normalised_value: Mapped[str | None] = mapped_column(String(400), index=True)

    confidence: Mapped[float] = mapped_column(Numeric(4, 3), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="PROPOSED", nullable=False)
    auto_accepted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    model_id: Mapped[str] = mapped_column(String(64), default="extract-v1", nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(32), default="2025.1", nullable=False)
    source_document_id: Mapped[str | None] = mapped_column(GUID, index=True)

    decided_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_note: Mapped[str | None] = mapped_column(Text)

    citations: Mapped[list["Citation"]] = relationship(
        back_populates="finding", cascade="all, delete-orphan"
    )
    decided_by: Mapped["User | None"] = relationship()


class Citation(Base):
    """Binds a finding to the exact source span that supports it."""

    __tablename__ = "citation"

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    finding_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("finding.id", ondelete="CASCADE"), index=True
    )
    ai_response_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("ai_response.id", ondelete="CASCADE"), index=True
    )
    chunk_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("chunk.id", ondelete="SET NULL"), index=True
    )
    document_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    document_name: Mapped[str] = mapped_column(String(400), nullable=False)
    page: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    bbox: Mapped[dict | None] = mapped_column(JSONDict)
    quote: Mapped[str] = mapped_column(Text, nullable=False)
    relevance: Mapped[float] = mapped_column(Numeric(4, 3), default=0.5, nullable=False)
    rank: Mapped[int | None] = mapped_column(Integer)

    finding: Mapped["Finding | None"] = relationship(back_populates="citations")
    ai_response: Mapped["AIResponse | None"] = relationship(back_populates="citations")


class Contradiction(Base, TimestampMixin):
    __tablename__ = "contradiction"
    __table_args__ = (
        UniqueConstraint("case_id", "signature", name="uq_contradiction_case_signature"),
        Index("ix_contradiction_case_status", "case_id", "status"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    severity: Mapped[str] = mapped_column(String(8), nullable=False)
    title: Mapped[str] = mapped_column(String(400), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    category: Mapped[str | None] = mapped_column(String(64), index=True)
    # stable dedupe key so re-running detection never duplicates
    signature: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="OPEN", nullable=False)
    detected_by: Mapped[str] = mapped_column(String(48), nullable=False)
    detected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    resolution: Mapped[str | None] = mapped_column(String(24))
    resolution_note: Mapped[str | None] = mapped_column(Text)
    resolved_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # denormalised two-sided payload for rendering without N+1 joins
    sides: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)

    links: Mapped[list["ContradictionFinding"]] = relationship(
        back_populates="contradiction", cascade="all, delete-orphan"
    )


class ContradictionFinding(Base):
    __tablename__ = "contradiction_finding"
    __table_args__ = (
        UniqueConstraint(
            "contradiction_id", "finding_id", name="uq_contradiction_finding"
        ),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    contradiction_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("contradiction.id", ondelete="CASCADE"), nullable=False, index=True
    )
    finding_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("finding.id", ondelete="CASCADE"), nullable=False, index=True
    )

    contradiction: Mapped[Contradiction] = relationship(back_populates="links")


class PolicyReference(Base, TimestampMixin):
    __tablename__ = "policy_reference"

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    chunk_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("chunk.id", ondelete="SET NULL")
    )
    document_id: Mapped[str] = mapped_column(GUID, nullable=False)
    clause_ref: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    effect: Mapped[str] = mapped_column(String(16), default="COVERS", nullable=False)
    relevance: Mapped[float] = mapped_column(Numeric(4, 3), default=0.5, nullable=False)
    excerpt: Mapped[str] = mapped_column(Text, nullable=False)
    page: Mapped[int] = mapped_column(Integer, default=1, nullable=False)


class RetrievalRecord(Base):
    """One retrieval execution - the audit trail behind 'Why this answer?'."""

    __tablename__ = "retrieval_record"

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), index=True
    )
    ai_response_id: Mapped[str | None] = mapped_column(GUID, index=True)
    query: Mapped[str] = mapped_column(Text, nullable=False)
    mode: Mapped[str] = mapped_column(String(24), default="hybrid", nullable=False)
    filters: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    top_k: Mapped[int] = mapped_column(Integer, default=8, nullable=False)
    candidate_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    returned_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    threshold: Mapped[float] = mapped_column(Numeric(4, 3), default=0.35, nullable=False)
    embedding_model: Mapped[str | None] = mapped_column(String(64))
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    # full ranked trace: [{chunkId, documentId, page, dense, lexical, fused, rank}]
    results: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )


class AIResponse(Base):
    """A grounded answer, stored with everything needed to reconstruct it."""

    __tablename__ = "ai_response"
    __table_args__ = (Index("ix_ai_response_case_created", "case_id", "created_at"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    mode: Mapped[str] = mapped_column(String(32), nullable=False)
    question: Mapped[str] = mapped_column(Text, nullable=False)
    answer: Mapped[str] = mapped_column(Text, nullable=False)
    answer_type: Mapped[str] = mapped_column(
        String(24), default="grounded", nullable=False
    )  # grounded | insufficient_evidence | refused
    confidence: Mapped[float] = mapped_column(Numeric(4, 3), default=0.0, nullable=False)
    sections: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    generator: Mapped[str] = mapped_column(String(32), default="extractive", nullable=False)
    model_id: Mapped[str] = mapped_column(String(64), default="eci-extractive-v1", nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(32), default="2025.1", nullable=False)
    retrieval_record_id: Mapped[str | None] = mapped_column(GUID)
    safety: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

    citations: Mapped[list[Citation]] = relationship(
        back_populates="ai_response", cascade="all, delete-orphan"
    )

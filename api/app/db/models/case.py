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

from app.db.models.base import Base, TimestampMixin
from app.db.types import GUID, JSONDict, new_id


class Case(Base, TimestampMixin):
    __tablename__ = "case_file"
    __table_args__ = (
        UniqueConstraint("org_id", "case_number", name="uq_case_file_org_case_number"),
        Index("ix_case_file_org_state", "org_id", "state"),
        Index("ix_case_file_org_assignee", "org_id", "assignee_id", "state"),
        Index("ix_case_file_org_risk", "org_id", "risk_band"),
        Index("ix_case_file_org_sla", "org_id", "sla_due_at"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("organisation.id", ondelete="CASCADE"), nullable=False, index=True
    )
    case_number: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    case_type: Mapped[str] = mapped_column(String(32), default="AUTO_CLAIM", nullable=False)

    state: Mapped[str] = mapped_column(String(24), default="DRAFT", nullable=False)
    priority: Mapped[str] = mapped_column(String(12), default="NORMAL", nullable=False)

    risk_score: Mapped[int | None] = mapped_column(Integer)
    risk_band: Mapped[str | None] = mapped_column(String(12), index=True)
    risk_components: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    confidence: Mapped[float | None] = mapped_column(Numeric(4, 3))

    claim_value: Mapped[float] = mapped_column(Numeric(14, 2), default=0, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="GBP", nullable=False)
    policy_number: Mapped[str | None] = mapped_column(String(64), index=True)
    claimant: Mapped[str | None] = mapped_column(String(160))
    incident_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reported_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    assignee_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL"), index=True
    )
    created_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    team_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("team.id", ondelete="SET NULL")
    )

    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    outcome: Mapped[str | None] = mapped_column(String(24))
    outcome_rationale: Mapped[str | None] = mapped_column(Text)

    archived: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    event_seq: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)

    assignee: Mapped["User | None"] = relationship(foreign_keys=[assignee_id])
    created_by: Mapped["User | None"] = relationship(foreign_keys=[created_by_id])
    documents: Mapped[list["Document"]] = relationship(
        back_populates="case", cascade="all, delete-orphan"
    )
    notes: Mapped[list["CaseNote"]] = relationship(
        back_populates="case", cascade="all, delete-orphan"
    )
    tags: Mapped[list["CaseTag"]] = relationship(
        back_populates="case", cascade="all, delete-orphan"
    )
    events: Mapped[list["CaseEvent"]] = relationship(
        back_populates="case", cascade="all, delete-orphan"
    )


class CaseTag(Base, TimestampMixin):
    __tablename__ = "case_tag"
    __table_args__ = (
        UniqueConstraint("case_id", "label", name="uq_case_tag_case_label"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    label: Mapped[str] = mapped_column(String(48), nullable=False)
    colour: Mapped[str | None] = mapped_column(String(16))

    case: Mapped[Case] = relationship(back_populates="tags")


class CaseNote(Base, TimestampMixin):
    __tablename__ = "case_note"

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    author_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    body: Mapped[str] = mapped_column(Text, nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # optional provenance anchor: {documentId, documentName, page}
    anchor: Mapped[dict | None] = mapped_column(JSONDict)

    case: Mapped[Case] = relationship(back_populates="notes")
    author: Mapped["User | None"] = relationship()


class CaseEvent(Base):
    """Append-only ledger.

    On PostgreSQL a BEFORE UPDATE OR DELETE trigger installed by the migration
    rejects any mutation outright. On SQLite there is no such guard, so the
    append-only property rests on `services.events` being the only writer.
    """

    __tablename__ = "case_event"
    __table_args__ = (
        UniqueConstraint("case_id", "seq", name="uq_case_event_case_seq"),
        Index("ix_case_event_case_occurred", "case_id", "occurred_at"),
        Index("ix_case_event_org_type", "org_id", "event_type"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    seq: Mapped[int] = mapped_column(BigInteger, nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    actor_id: Mapped[str | None] = mapped_column(GUID)
    # denormalised on purpose: a later rename must not rewrite history
    actor_label: Mapped[str] = mapped_column(String(120), nullable=False)
    subject_type: Mapped[str | None] = mapped_column(String(32))
    subject_id: Mapped[str | None] = mapped_column(GUID)
    summary: Mapped[str] = mapped_column(String(400), nullable=False)
    detail: Mapped[str | None] = mapped_column(Text)
    payload: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    request_id: Mapped[str | None] = mapped_column(String(64))
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

    case: Mapped[Case] = relationship(back_populates="events")


class EvidenceGap(Base, TimestampMixin):
    __tablename__ = "evidence_gap"
    __table_args__ = (
        UniqueConstraint("case_id", "required_type", name="uq_evidence_gap_case_type"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    required_type: Mapped[str] = mapped_column(String(48), nullable=False)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="OPEN", nullable=False)
    requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    satisfied_by_document_id: Mapped[str | None] = mapped_column(GUID)


class ReviewItem(Base, TimestampMixin):
    __tablename__ = "review_item"
    __table_args__ = (Index("ix_review_item_org_status", "org_id", "status"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reason_codes: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    headline: Mapped[str] = mapped_column(String(400), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="PENDING", nullable=False)
    assigned_to_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    decision_note: Mapped[str | None] = mapped_column(Text)
    decided_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sla_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    case: Mapped[Case] = relationship()
    assigned_to: Mapped["User | None"] = relationship(foreign_keys=[assigned_to_id])

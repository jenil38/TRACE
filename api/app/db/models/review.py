"""Human review: AI recommendation vs human decision.

The product's core claim is that a model *proposes* and a human *decides*. That
only means something if both sides are recorded separately and comparably — so a
recommendation is a first-class row with its own evidence and rationale, and the
reviewer's decision records what they did to it (accepted it, changed it, threw
it out, or asked for more evidence) rather than just an outcome.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models.base import Base, TimestampMixin
from app.db.types import GUID, JSONDict, new_id


class Recommendation(Base, TimestampMixin):
    """What the system would do, and why — generated before a human looks."""

    __tablename__ = "recommendation"
    __table_args__ = (Index("ix_recommendation_case_status", "case_id", "status"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    review_item_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("review_item.id", ondelete="CASCADE"), index=True
    )

    #: APPROVE | PARTIALLY_APPROVE | DENY | REQUEST_EVIDENCE | REFER
    action: Mapped[str] = mapped_column(String(24), nullable=False)
    headline: Mapped[str] = mapped_column(String(400), nullable=False)
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float] = mapped_column(Numeric(4, 3), default=0.0, nullable=False)
    #: the ordered signals that produced it — never a bare score
    drivers: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    #: [{documentId, documentName, page, quote, chunkId, relevance}]
    evidence: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    suggested_value: Mapped[float | None] = mapped_column(Numeric(14, 2))

    model_id: Mapped[str] = mapped_column(String(64), default="recommend-v1", nullable=False)
    prompt_version: Mapped[str] = mapped_column(String(32), default="2025.1", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="OPEN", nullable=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    decisions: Mapped[list["ReviewDecision"]] = relationship(
        back_populates="recommendation", cascade="all, delete-orphan"
    )


class ReviewDecision(Base, TimestampMixin):
    """The human's verdict, recorded *against* the recommendation it responds to.

    `agreement` is the field that makes the pair analysable: it is what an
    override-rate metric is computed from, and what tells a model owner whether
    the recommendation is actually trusted.
    """

    __tablename__ = "review_decision"
    __table_args__ = (
        Index("ix_review_decision_case_created", "case_id", "created_at"),
        Index("ix_review_decision_agreement", "org_id", "agreement"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    case_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), nullable=False, index=True
    )
    review_item_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("review_item.id", ondelete="SET NULL"), index=True
    )
    recommendation_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("recommendation.id", ondelete="SET NULL"), index=True
    )

    #: APPROVE | MODIFY | REJECT | REQUEST_EVIDENCE
    decision: Mapped[str] = mapped_column(String(24), nullable=False)
    #: the action actually taken, which may differ from the recommended one
    final_action: Mapped[str] = mapped_column(String(24), nullable=False)
    #: ACCEPTED | MODIFIED | OVERTURNED — derived, stored for cheap aggregation
    agreement: Mapped[str] = mapped_column(String(16), nullable=False, default="ACCEPTED")
    final_value: Mapped[float | None] = mapped_column(Numeric(14, 2))
    note: Mapped[str] = mapped_column(Text, nullable=False)
    #: for REQUEST_EVIDENCE: which manifest entries were asked for
    requested_evidence: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    #: citations the reviewer actually opened — evidence that review was real
    inspected_citations: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)

    reviewer_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    decided_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_seconds: Mapped[int | None] = mapped_column(Integer)

    recommendation: Mapped["Recommendation | None"] = relationship(back_populates="decisions")
    reviewer: Mapped["User | None"] = relationship()

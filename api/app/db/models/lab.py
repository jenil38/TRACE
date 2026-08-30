"""Evaluation lab and observability.

Two rules govern everything here:

1. **Nothing is fabricated.** A metric is either computed from rows in this
   database or reported as unavailable with the reason. `MetricValue.available`
   exists precisely so an absent number can be shown honestly rather than
   defaulted to zero, which would read as "perfect".
2. **An experiment is a configuration, a fixed question set, and a result.**
   Comparing two chunking strategies means re-running the same gold set under
   both, not eyeballing two different cases.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models.base import Base, TimestampMixin
from app.db.types import GUID, JSONDict, new_id


class EvalSet(Base, TimestampMixin):
    """A named, fixed set of questions with known-correct source documents."""

    __tablename__ = "eval_set"

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    case_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("case_file.id", ondelete="CASCADE"), index=True
    )
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    items: Mapped[list["EvalItem"]] = relationship(
        back_populates="eval_set", cascade="all, delete-orphan"
    )


class EvalItem(Base):
    """One graded question.

    Gold labels are recorded as *document* ids rather than chunk ids on purpose:
    chunk ids change whenever the chunking strategy changes, which would make the
    gold set unusable for the exact comparison it exists to support.
    """

    __tablename__ = "eval_item"
    __table_args__ = (Index("ix_eval_item_set", "eval_set_id"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    eval_set_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("eval_set.id", ondelete="CASCADE"), nullable=False
    )
    question: Mapped[str] = mapped_column(Text, nullable=False)
    #: filenames of the documents that genuinely answer it
    gold_documents: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    #: substrings that must appear in a faithful answer
    gold_phrases: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    #: True when the correct behaviour is to refuse
    expect_refusal: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    category: Mapped[str | None] = mapped_column(String(48))
    notes: Mapped[str | None] = mapped_column(Text)

    eval_set: Mapped[EvalSet] = relationship(back_populates="items")


class Experiment(Base, TimestampMixin):
    """One evaluation run under one configuration."""

    __tablename__ = "experiment"
    __table_args__ = (Index("ix_experiment_org_created", "org_id", "created_at"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    eval_set_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("eval_set.id", ondelete="SET NULL")
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    #: {chunkStrategy, embeddingProvider, topK, rerank, promptVersion, retrievalMode, threshold}
    config: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="RUNNING", nullable=False)
    #: {metricKey: {value, available, reason, sampleSize}}
    metrics: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    #: per-question detail, so a bad aggregate can be traced to the question
    results: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    item_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error: Mapped[str | None] = mapped_column(Text)
    started_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RequestMetric(Base):
    """One served request. Latency percentiles and error rate are computed from
    these rows, so the observability dashboard reports measurement rather than
    an estimate."""

    __tablename__ = "request_metric"
    __table_args__ = (
        Index("ix_request_metric_created", "created_at"),
        Index("ix_request_metric_route", "route", "created_at"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str | None] = mapped_column(GUID, index=True)
    route: Mapped[str] = mapped_column(String(160), nullable=False)
    method: Mapped[str] = mapped_column(String(8), nullable=False)
    status_code: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    duration_ms: Mapped[float] = mapped_column(Float, nullable=False)
    #: coarse bucket so dashboards can group without parsing the path
    kind: Mapped[str] = mapped_column(String(24), default="api", nullable=False, index=True)
    request_id: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class TokenUsage(Base):
    """Model call accounting.

    Tokens are *counted*, not estimated, for the local providers. For a hosted
    model the provider's reported usage is stored; when neither is available the
    row is still written with `estimated=True` so cost can never be presented as
    measured when it is not.
    """

    __tablename__ = "token_usage"
    __table_args__ = (Index("ix_token_usage_org_created", "org_id", "created_at"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str | None] = mapped_column(GUID, index=True)
    case_id: Mapped[str | None] = mapped_column(GUID, index=True)
    operation: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model_id: Mapped[str] = mapped_column(String(64), nullable=False)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    calls: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    estimated: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    cost_usd: Mapped[float | None] = mapped_column(Float)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class PromptVersion(Base, TimestampMixin):
    """Versioned prompt/config bundle, so an old decision stays explainable."""

    __tablename__ = "prompt_version"
    __table_args__ = (
        Index("ix_prompt_version_org_key", "org_id", "key", "version", unique=True),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    key: Mapped[str] = mapped_column(String(48), nullable=False)
    version: Mapped[str] = mapped_column(String(32), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )


class PolicySource(Base, TimestampMixin):
    """A knowledge-base policy document, versioned and dated.

    Kept separate from case evidence: a policy is org-scoped, has an effective
    window, and is retrieved across cases — whereas case evidence must never
    leave its case.
    """

    __tablename__ = "policy_source"
    __table_args__ = (
        Index("ix_policy_source_org_active", "org_id", "is_active"),
        Index("ix_policy_source_key_version", "org_id", "policy_key", "version"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(GUID, nullable=False, index=True)
    document_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("document.id", ondelete="SET NULL"), index=True
    )
    #: stable identity across versions, e.g. "MOTOR-STANDARD"
    policy_key: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(240), nullable=False)
    version: Mapped[str] = mapped_column(String(32), default="1.0", nullable=False)
    effective_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    effective_to: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tags: Mapped[list] = mapped_column(JSONDict, default=list, nullable=False)
    jurisdiction: Mapped[str | None] = mapped_column(String(32))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    uploaded_by_id: Mapped[str | None] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="SET NULL")
    )

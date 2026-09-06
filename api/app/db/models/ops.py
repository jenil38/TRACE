from __future__ import annotations

from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.models.base import Base
from app.db.types import GUID, JSONDict, new_id


class AuditEvent(Base):
    """Org-wide access/security log.

    Kept separate from `case_event` on purpose: different readers (security vs
    investigator), different volumes, different retention. Conflating them
    produces a case timeline drowned in page views (docs/12 §1).

    Append-only under the same guarantee as `case_event`: on PostgreSQL a
    BEFORE UPDATE OR DELETE trigger rejects mutation; on SQLite the property
    rests on `services.events` being the only writer.
    """

    __tablename__ = "audit_event"
    __table_args__ = (
        Index("ix_audit_event_org_created", "org_id", "created_at"),
        Index("ix_audit_event_actor", "actor_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str | None] = mapped_column(GUID, index=True)
    actor_id: Mapped[str | None] = mapped_column(GUID)
    actor_label: Mapped[str] = mapped_column(String(160), default="anonymous", nullable=False)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    resource_type: Mapped[str | None] = mapped_column(String(48))
    resource_id: Mapped[str | None] = mapped_column(GUID)
    outcome: Mapped[str] = mapped_column(String(16), default="SUCCESS", nullable=False)
    ip_address: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(400))
    request_id: Mapped[str | None] = mapped_column(String(64))
    detail: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )


class Job(Base):
    """Database-backed job queue.

    A broker-less queue keeps the local stack to two processes (api + worker)
    with no Redis dependency, while still giving real async processing, retries,
    attempt tracking and a visible failure state. Claiming is done with a
    conditional UPDATE so multiple workers cannot take the same job.
    """

    __tablename__ = "job"
    __table_args__ = (
        Index("ix_job_status_queue", "status", "queue", "run_after"),
        Index("ix_job_target", "target_type", "target_id"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str | None] = mapped_column(GUID, index=True)
    queue: Mapped[str] = mapped_column(String(24), default="ingest", nullable=False)
    task: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    target_type: Mapped[str | None] = mapped_column(String(32))
    target_id: Mapped[str | None] = mapped_column(GUID)
    payload: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)

    status: Mapped[str] = mapped_column(String(16), default="QUEUED", nullable=False, index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    max_attempts: Mapped[int] = mapped_column(Integer, default=3, nullable=False)
    progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage: Mapped[str | None] = mapped_column(String(32))
    error: Mapped[str | None] = mapped_column(Text)
    locked_by: Mapped[str | None] = mapped_column(String(64))
    locked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    run_after: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

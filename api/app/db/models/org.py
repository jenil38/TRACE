from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models.base import Base, TimestampMixin
from app.db.types import GUID, JSONDict, new_id


class Organisation(Base, TimestampMixin):
    __tablename__ = "organisation"

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    region: Mapped[str] = mapped_column(String(16), default="eu-west", nullable=False)
    settings: Mapped[dict] = mapped_column(JSONDict, default=dict, nullable=False)

    users: Mapped[list["User"]] = relationship(back_populates="org")
    teams: Mapped[list["Team"]] = relationship(back_populates="org")


class Team(Base, TimestampMixin):
    __tablename__ = "team"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_team_org_name"),)

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("organisation.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(String(400))

    org: Mapped[Organisation] = relationship(back_populates="teams")
    members: Mapped[list["TeamMember"]] = relationship(
        back_populates="team", cascade="all, delete-orphan"
    )


class TeamMember(Base, TimestampMixin):
    __tablename__ = "team_member"
    __table_args__ = (
        UniqueConstraint("team_id", "user_id", name="uq_team_member_team_user"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    team_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("team.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("user_account.id", ondelete="CASCADE"), nullable=False, index=True
    )
    team_role: Mapped[str] = mapped_column(String(32), default="MEMBER", nullable=False)

    team: Mapped[Team] = relationship(back_populates="members")
    user: Mapped["User"] = relationship(back_populates="team_links")


class User(Base, TimestampMixin):
    """`user` is reserved in PostgreSQL, hence `user_account`."""

    __tablename__ = "user_account"
    __table_args__ = (
        # Global rather than per-organisation: `login` resolves an account by
        # email alone, so a per-org constraint permitted two rows that the
        # lookup could not distinguish between.
        UniqueConstraint("email", name="uq_user_account_email"),
        Index("ix_user_account_org_role", "org_id", "role"),
    )

    id: Mapped[str] = mapped_column(GUID, primary_key=True, default=new_id)
    org_id: Mapped[str] = mapped_column(
        GUID, ForeignKey("organisation.id", ondelete="CASCADE"), nullable=False, index=True
    )
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(120), nullable=False)
    initials: Mapped[str] = mapped_column(String(4), default="??", nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(24), default="ANALYST", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="ACTIVE", nullable=False)
    authority_limit: Mapped[float] = mapped_column(
        Numeric(14, 2), default=25000, nullable=False
    )
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    refresh_family: Mapped[str | None] = mapped_column(String(64))

    org: Mapped[Organisation] = relationship(back_populates="users")
    team_links: Mapped[list[TeamMember]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )

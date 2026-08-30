"""Administration: users, roles, teams, model configuration, prompts, retention.

Every mutation here is high-consequence and low-frequency, so all of it is
audited and none of it is available below ADMIN.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field
from sqlalchemy import func, select

from app.api.deps import DbSession, Principal, require
from app.core.config import settings
from app.core.permissions import ROLE_PERMISSIONS, Permission, Role, permissions_for
from app.core.security import hash_password
from app.db.models import (
    AuditEvent,
    Case,
    Document,
    Organisation,
    PromptVersion,
    Team,
    TeamMember,
    User,
)
from app.domain.risk import DEFAULT_WEIGHTS, normalise_weights
from app.schemas import Schema, UserRef
from app.services import events

router = APIRouter(prefix="/admin", tags=["admin"])


# ----------------------------------------------------------------- schemas --

class AdminUserOut(Schema):
    id: str
    email: str
    name: str
    initials: str
    role: str
    status: str
    is_active: bool
    authority_limit: float
    last_login_at: datetime | None
    created_at: datetime
    teams: list[str] = Field(default_factory=list)


class UserCreate(Schema):
    email: str
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=10, max_length=200)
    role: str = "ANALYST"
    authority_limit: float = 25000


class UserUpdate(Schema):
    role: str | None = None
    authority_limit: float | None = None
    is_active: bool | None = None
    status: str | None = None
    display_name: str | None = None


class TeamOut(Schema):
    id: str
    name: str
    description: str | None
    member_count: int
    members: list[UserRef] = Field(default_factory=list)


class TeamCreate(Schema):
    name: str = Field(min_length=2, max_length=120)
    description: str | None = None


class PromptOut(Schema):
    id: str
    key: str
    version: str
    body: str
    notes: str | None
    is_active: bool
    created_at: datetime


class PromptCreate(Schema):
    key: str = Field(min_length=2, max_length=48)
    version: str = Field(min_length=1, max_length=32)
    body: str = Field(min_length=1)
    notes: str | None = None
    activate: bool = False


class SettingsUpdate(Schema):
    risk_weights: dict[str, float] | None = None
    tau_auto: float | None = Field(default=None, ge=0, le=1)
    tau_review: float | None = Field(default=None, ge=0, le=1)
    tau_retrieval: float | None = Field(default=None, ge=0, le=1)
    retention_days: int | None = Field(default=None, ge=30, le=3650)
    chunk_strategy: str | None = None
    chunk_target_tokens: int | None = Field(default=None, ge=64, le=2000)
    retrieval_top_k: int | None = Field(default=None, ge=1, le=25)


def _user_out(db, u: User) -> AdminUserOut:
    teams = db.scalars(
        select(Team.name)
        .join(TeamMember, TeamMember.team_id == Team.id)
        .where(TeamMember.user_id == u.id)
    ).all()
    return AdminUserOut(
        id=u.id, email=u.email, name=u.display_name, initials=u.initials,
        role=u.role, status=u.status, is_active=u.is_active,
        authority_limit=float(u.authority_limit), last_login_at=u.last_login_at,
        created_at=u.created_at, teams=list(teams),
    )


# ------------------------------------------------------------------ users --

@router.get("/users", response_model=list[AdminUserOut])
def list_users(
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    rows = db.scalars(
        select(User).where(User.org_id == principal.org_id).order_by(User.created_at)
    ).all()
    return [_user_out(db, u) for u in rows]


@router.post("/users", response_model=AdminUserOut, status_code=201)
def create_user(
    payload: UserCreate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    email = payload.email.strip().lower()
    # Global: email is the login identifier across every tenant.
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=409, detail="That email already exists in this organisation")
    try:
        role = Role(payload.role)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Unknown role: {payload.role}") from exc

    parts = [p for p in payload.display_name.replace(".", " ").split() if p]
    initials = (
        (parts[0][0] + parts[-1][0]).upper() if len(parts) > 1
        else (parts[0][:2].upper() if parts else "??")
    )
    user = User(
        org_id=principal.org_id, email=email, display_name=payload.display_name,
        initials=initials, password_hash=hash_password(payload.password),
        role=role.value, status="ACTIVE", authority_limit=payload.authority_limit,
    )
    db.add(user)
    db.flush()
    events.audit(
        db, action="ADMIN.USER_CREATED", org_id=principal.org_id,
        actor_id=principal.id, actor_label=principal.label,
        resource_type="user", resource_id=user.id,
        detail={"email": email, "role": role.value},
    )
    db.commit()
    db.refresh(user)
    return _user_out(db, user)


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user(
    user_id: str,
    payload: UserUpdate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    user = db.get(User, user_id)
    if user is None or user.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="User not found")

    # An admin locking themselves out is unrecoverable without DB access.
    if user.id == principal.id and (
        payload.is_active is False or (payload.role and payload.role != "ADMIN")
    ):
        raise HTTPException(
            status_code=409,
            detail="You cannot remove your own administrator access or deactivate yourself.",
        )
    if payload.role and payload.role != user.role:
        remaining = db.scalar(
            select(func.count(User.id)).where(
                User.org_id == principal.org_id, User.role == "ADMIN",
                User.is_active.is_(True), User.id != user.id,
            )
        ) or 0
        if user.role == "ADMIN" and remaining == 0:
            raise HTTPException(
                status_code=409,
                detail="An organisation must retain at least one active administrator.",
            )

    changes: dict[str, list] = {}
    for field, value in payload.model_dump(exclude_unset=True, by_alias=False).items():
        before = getattr(user, field, None)
        if field == "authority_limit" and value is not None:
            value = float(value)
            before = float(before) if before is not None else None
        if before != value:
            setattr(user, field, value)
            changes[field] = [before, value]

    if changes:
        events.audit(
            db, action="ADMIN.USER_UPDATED", org_id=principal.org_id,
            actor_id=principal.id, actor_label=principal.label,
            resource_type="user", resource_id=user.id, detail={"changes": changes},
        )
    db.commit()
    db.refresh(user)
    return _user_out(db, user)


@router.get("/roles")
def list_roles(
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    """The role → permission matrix, served from the same source the guards use.

    Rendering this from a hand-maintained list would let the documentation drift
    away from what is actually enforced.
    """
    return [
        {
            "role": role.value,
            "permissions": sorted(p.value for p in perms),
            "count": len(perms),
        }
        for role, perms in sorted(ROLE_PERMISSIONS.items(), key=lambda kv: len(kv[1]))
    ]


@router.get("/permissions")
def list_permissions(
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    grouped: dict[str, list[str]] = {}
    for p in Permission:
        domain = p.value.split(":")[0]
        grouped.setdefault(domain, []).append(p.value)
    return {"domains": {k: sorted(v) for k, v in sorted(grouped.items())}}


# ------------------------------------------------------------------ teams --

@router.get("/teams", response_model=list[TeamOut])
def list_teams(
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    rows = db.scalars(select(Team).where(Team.org_id == principal.org_id)).all()
    out = []
    for t in rows:
        members = db.scalars(
            select(User).join(TeamMember, TeamMember.user_id == User.id)
            .where(TeamMember.team_id == t.id)
        ).all()
        out.append(TeamOut(
            id=t.id, name=t.name, description=t.description,
            member_count=len(members),
            members=[
                UserRef(id=m.id, name=m.display_name, initials=m.initials, role=m.role)
                for m in members
            ],
        ))
    return out


@router.post("/teams", response_model=TeamOut, status_code=201)
def create_team(
    payload: TeamCreate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    if db.scalar(select(Team).where(Team.org_id == principal.org_id, Team.name == payload.name)):
        raise HTTPException(status_code=409, detail="A team with that name already exists")
    team = Team(org_id=principal.org_id, name=payload.name, description=payload.description)
    db.add(team)
    db.flush()
    events.audit(
        db, action="ADMIN.TEAM_CREATED", org_id=principal.org_id,
        actor_id=principal.id, actor_label=principal.label,
        resource_type="team", resource_id=team.id, detail={"name": team.name},
    )
    db.commit()
    db.refresh(team)
    return TeamOut(id=team.id, name=team.name, description=team.description, member_count=0)


@router.post("/teams/{team_id}/members/{user_id}", status_code=204)
def add_member(
    team_id: str,
    user_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_USERS)),
):
    team = db.get(Team, team_id)
    user = db.get(User, user_id)
    if team is None or team.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Team not found")
    if user is None or user.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="User not found")
    if db.scalar(
        select(TeamMember).where(TeamMember.team_id == team_id, TeamMember.user_id == user_id)
    ):
        db.commit()
        return
    db.add(TeamMember(team_id=team_id, user_id=user_id))
    events.audit(
        db, action="ADMIN.TEAM_MEMBER_ADDED", org_id=principal.org_id,
        actor_id=principal.id, actor_label=principal.label,
        resource_type="team", resource_id=team_id, detail={"userId": user_id},
    )
    db.commit()


# ---------------------------------------------------------------- prompts --

@router.get("/prompts", response_model=list[PromptOut])
def list_prompts(
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    rows = db.scalars(
        select(PromptVersion)
        .where(PromptVersion.org_id == principal.org_id)
        .order_by(PromptVersion.key, PromptVersion.created_at.desc())
    ).all()
    return [PromptOut.model_validate(p) for p in rows]


@router.post("/prompts", response_model=PromptOut, status_code=201)
def create_prompt(
    payload: PromptCreate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    """Prompts are versioned and never edited in place.

    A decision made eight months ago must still be explainable with the exact
    configuration that produced it, so a new wording is always a new row.
    """
    duplicate = db.scalar(
        select(PromptVersion).where(
            PromptVersion.org_id == principal.org_id,
            PromptVersion.key == payload.key,
            PromptVersion.version == payload.version,
        )
    )
    if duplicate:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Version '{payload.version}' of '{payload.key}' already exists. "
                "Prompt versions are immutable — publish a new version instead."
            ),
        )

    row = PromptVersion(
        org_id=principal.org_id, key=payload.key, version=payload.version,
        body=payload.body, notes=payload.notes, is_active=payload.activate,
        created_by_id=principal.id,
    )
    db.add(row)
    db.flush()
    if payload.activate:
        for other in db.scalars(
            select(PromptVersion).where(
                PromptVersion.org_id == principal.org_id,
                PromptVersion.key == payload.key,
                PromptVersion.id != row.id,
            )
        ).all():
            other.is_active = False

    events.audit(
        db, action="ADMIN.PROMPT_PUBLISHED", org_id=principal.org_id,
        actor_id=principal.id, actor_label=principal.label,
        resource_type="prompt", resource_id=row.id,
        detail={"key": row.key, "version": row.version, "activated": payload.activate},
    )
    db.commit()
    db.refresh(row)
    return PromptOut.model_validate(row)


@router.post("/prompts/{prompt_id}/activate", response_model=PromptOut)
def activate_prompt(
    prompt_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    row = db.get(PromptVersion, prompt_id)
    if row is None or row.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Prompt version not found")
    for other in db.scalars(
        select(PromptVersion).where(
            PromptVersion.org_id == principal.org_id, PromptVersion.key == row.key
        )
    ).all():
        other.is_active = other.id == row.id
    events.audit(
        db, action="ADMIN.PROMPT_ACTIVATED", org_id=principal.org_id,
        actor_id=principal.id, actor_label=principal.label,
        resource_type="prompt", resource_id=row.id,
        detail={"key": row.key, "version": row.version},
    )
    db.commit()
    db.refresh(row)
    return PromptOut.model_validate(row)


# --------------------------------------------------------------- settings --

@router.get("/settings")
def get_settings_(
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    org = db.get(Organisation, principal.org_id)
    stored = dict(org.settings or {}) if org else {}
    return {
        "organisation": {"id": org.id, "name": org.name, "region": org.region} if org else None,
        "riskWeights": normalise_weights(stored.get("riskWeights")),
        "riskWeightDefaults": DEFAULT_WEIGHTS,
        "thresholds": {
            "tauAuto": stored.get("tauAuto", settings.tau_auto),
            "tauReview": stored.get("tauReview", settings.tau_review),
            "tauRetrieval": stored.get("tauRetrieval", settings.tau_retrieval),
        },
        "retentionDays": stored.get("retentionDays", 2555),
        "ingestion": {
            "chunkStrategy": stored.get("chunkStrategy", settings.chunk_strategy),
            "chunkTargetTokens": stored.get("chunkTargetTokens", settings.chunk_target_tokens),
            "chunkMaxTokens": settings.chunk_max_tokens,
            "chunkOverlapTokens": settings.chunk_overlap_tokens,
            "textLayerFloor": settings.text_layer_floor,
            "ocrConfidenceFloor": settings.ocr_confidence_floor,
            "ocrEngine": settings.ocr_engine,
        },
        "models": {
            "embeddingProvider": settings.embedding_provider,
            "embeddingModel": settings.embedding_model,
            "embeddingDim": settings.embedding_dim,
            "generatorProvider": settings.generator_provider,
            "generatorModel": settings.generator_model,
            "retrievalTopK": stored.get("retrievalTopK", settings.retrieval_top_k),
            "maxContextChars": settings.max_context_chars,
        },
        "note": (
            "Model provider and dimension are process-level environment settings: "
            "changing them requires a redeploy and a reindex, so they are shown "
            "read-only here rather than offered as an edit that would silently "
            "invalidate every stored embedding."
        ),
    }


@router.patch("/settings")
def update_settings(
    payload: SettingsUpdate,
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
):
    org = db.get(Organisation, principal.org_id)
    if org is None:
        raise HTTPException(status_code=404, detail="Organisation not found")

    stored = dict(org.settings or {})
    before = dict(stored)
    data = payload.model_dump(exclude_unset=True, by_alias=False)

    if "risk_weights" in data and data["risk_weights"] is not None:
        stored["riskWeights"] = normalise_weights(data["risk_weights"])
    for src, dst in [
        ("tau_auto", "tauAuto"), ("tau_review", "tauReview"),
        ("tau_retrieval", "tauRetrieval"), ("retention_days", "retentionDays"),
        ("chunk_strategy", "chunkStrategy"),
        ("chunk_target_tokens", "chunkTargetTokens"),
        ("retrieval_top_k", "retrievalTopK"),
    ]:
        if src in data and data[src] is not None:
            stored[dst] = data[src]

    org.settings = stored
    events.audit(
        db, action="ADMIN.SETTINGS_UPDATED", org_id=principal.org_id,
        actor_id=principal.id, actor_label=principal.label,
        resource_type="organisation", resource_id=org.id,
        detail={"before": before, "after": stored},
    )
    db.commit()
    return get_settings_(db, principal)


@router.get("/retention/preview")
def retention_preview(
    db: DbSession,
    principal: Principal = Depends(require(Permission.ORG_MANAGE_SETTINGS)),
    days: int = Query(default=2555, ge=30, le=3650),
):
    """What a retention run would delete — always previewed, never surprised.

    Ledger rows survive: the fact that a decision happened must outlive the
    evidence the law requires you to destroy.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    cases = db.scalars(
        select(Case).where(
            Case.org_id == principal.org_id,
            Case.state.in_(["DECIDED", "CLOSED"]),
            Case.decided_at.isnot(None),
            Case.decided_at < cutoff,
        )
    ).all()
    document_count = 0
    if cases:
        document_count = db.scalar(
            select(func.count(Document.id)).where(
                Document.case_id.in_([c.id for c in cases])
            )
        ) or 0
    return {
        "retentionDays": days,
        "cutoff": cutoff.isoformat(),
        "eligibleCases": [
            {"id": c.id, "caseNumber": c.case_number, "decidedAt": c.decided_at}
            for c in cases[:50]
        ],
        "eligibleCaseCount": len(cases),
        "documentCount": document_count,
        "policy": (
            "Originals and chunk text are hard-deleted at expiry; case_event rows "
            "are retained with content fields nulled."
        ),
        "executed": False,
    }


@router.get("/audit")
def admin_audit(
    db: DbSession,
    principal: Principal = Depends(require(Permission.AUDIT_READ)),
    limit: int = Query(default=100, ge=1, le=500),
):
    rows = db.scalars(
        select(AuditEvent)
        .where(
            AuditEvent.org_id == principal.org_id,
            AuditEvent.action.like("ADMIN.%"),
        )
        .order_by(AuditEvent.created_at.desc())
        .limit(limit)
    ).all()
    return [
        {
            "id": r.id, "action": r.action, "actorLabel": r.actor_label,
            "resourceType": r.resource_type, "resourceId": r.resource_id,
            "detail": r.detail, "createdAt": r.created_at,
        }
        for r in rows
    ]

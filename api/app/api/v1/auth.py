from __future__ import annotations

import re
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import func, select

from app.api.deps import CurrentUser, DbSession
from app.core.config import settings
from app.core.permissions import Role, permissions_for
from app.core.security import (
    TokenError,
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.db.models import Organisation, User
from app.schemas import (
    LoginRequest,
    MeResponse,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
    UserOut,
)
from app.services import events

router = APIRouter(prefix="/auth", tags=["auth"])


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"[\s.]+", name.strip()) if p]
    if not parts:
        return "??"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[-1][0]).upper()


def _slug(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")[:60] or "org"


def _revoke_refresh_family(user: User) -> None:
    """Invalidate every outstanding refresh token for this user.

    Rotates the family to a fresh random value rather than clearing it to NULL.
    That distinction is the whole fix: the reuse check reads
    `if user.refresh_family and claims["fam"] != user.refresh_family`, so a NULL
    family made the condition falsy and **skipped verification entirely** — a
    refresh token presented after logout was accepted and minted a brand new
    session. Logout and reuse-detection both used NULL, so both "revocations"
    actually re-enabled every token they were meant to kill.

    A random sentinel can never equal the `fam` claim in any issued token, so
    every outstanding token now fails the comparison and is rejected.
    """
    user.refresh_family = secrets.token_hex(32)


def _issue(db, user: User) -> TokenResponse:
    permissions = permissions_for(user.role)
    refresh, family = create_refresh_token(user_id=user.id)
    user.refresh_family = family
    user.last_login_at = datetime.now(timezone.utc)
    db.flush()
    return TokenResponse(
        access_token=create_access_token(
            user_id=user.id, org_id=user.org_id, role=user.role, permissions=permissions
        ),
        refresh_token=refresh,
        expires_in=settings.access_token_minutes * 60,
        user=UserOut.model_validate(user),
        permissions=permissions,
    )


@router.post("/register", response_model=TokenResponse, status_code=201)
def register(payload: RegisterRequest, db: DbSession, request: Request):
    """Public registration.

    Two rules, both security boundaries:

    1. **The requested role is ignored.** Previously `Role(payload.role)` was
       honoured for anyone who was not the first user, and only ADMIN was
       downgraded — so any stranger could self-register as REVIEWER and obtain
       `review:act`, `case:decide` and `audit:read`. A public endpoint cannot be
       a source of privilege. Whoever creates an organisation is its ADMIN
       (there is nobody else to grant it); everyone else joins at the minimum
       role and is promoted by an existing admin.

    2. **An existing organisation cannot be joined from here.** The org was
       resolved by slug from an attacker-controlled string, so posting
       `organisation: "Northgate Assurance"` attached the new account to that
       tenant. Joining now requires an admin to add the user, which is the
       narrowest change that closes it without inventing an invite subsystem
       this codebase has no other use for.
    """
    org_name = payload.organisation or payload.email.split("@")[-1]
    slug = _slug(org_name)

    org = db.scalar(select(Organisation).where(Organisation.slug == slug))
    is_first_user = False
    if org is None:
        org = Organisation(name=org_name, slug=slug, settings={})
        db.add(org)
        db.flush()
        is_first_user = True
    else:
        existing_count = db.scalar(
            select(func.count(User.id)).where(User.org_id == org.id)
        ) or 0
        is_first_user = not existing_count
        if existing_count:
            # Deliberately not 404: the organisation's existence is not a
            # secret (it is derived from a public email domain), but membership
            # is not self-service.
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "That organisation already exists. An administrator must "
                    "create your account from the admin area."
                ),
            )

    # Global, not org-scoped. Login resolves an account by email alone, so two
    # accounts sharing an address in different tenants made authentication
    # non-deterministic — `scalar()` returns whichever row the planner produced
    # first, so you could be refused with the correct password, or matched
    # against the wrong tenant's record entirely.
    duplicate = db.scalar(select(User).where(User.email == payload.email))
    if duplicate:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email already exists.",
        )

    # `payload.role` is never consulted. The schema still accepts the field so
    # existing clients do not break, but it cannot influence the outcome.
    role = Role.ADMIN if is_first_user else Role.READ_ONLY

    user = User(
        org_id=org.id,
        email=payload.email,
        display_name=payload.display_name,
        initials=_initials(payload.display_name),
        password_hash=hash_password(payload.password),
        role=role.value,
        status="ACTIVE",
        authority_limit=25000 if role != Role.REVIEWER else 100000,
    )
    db.add(user)
    db.flush()

    events.audit(
        db,
        action="AUTH.REGISTER",
        org_id=org.id,
        actor_id=user.id,
        actor_label=user.display_name,
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        detail={"role": role.value, "firstUser": is_first_user},
    )
    token = _issue(db, user)
    db.commit()
    return token


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: DbSession, request: Request):
    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))

    # Uniform failure: never reveal whether the address exists.
    if user is None or not verify_password(payload.password, user.password_hash):
        events.audit(
            db,
            action="AUTH.LOGIN_FAILED",
            org_id=user.org_id if user else None,
            actor_id=user.id if user else None,
            actor_label=email,
            outcome="FAILURE",
            ip_address=request.client.host if request.client else None,
            user_agent=request.headers.get("user-agent"),
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
        )

    if not user.is_active or user.status != "ACTIVE":
        raise HTTPException(status_code=403, detail="Account is suspended")

    events.audit(
        db,
        action="AUTH.LOGIN",
        org_id=user.org_id,
        actor_id=user.id,
        actor_label=user.display_name,
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    token = _issue(db, user)
    db.commit()
    return token


@router.post("/refresh", response_model=TokenResponse)
def refresh(payload: RefreshRequest, db: DbSession):
    try:
        claims = decode_token(payload.refresh_token, expect="refresh")
    except TokenError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc

    user = db.get(User, claims.get("sub"))
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="Account is not active")

    # Rotation with reuse detection: a replayed token revokes the whole family.
    # A user with no family has been logged out (or never issued one) — that is
    # a rejection, not a bypass.
    if not user.refresh_family or claims.get("fam") != user.refresh_family:
        _revoke_refresh_family(user)
        events.audit(
            db,
            action="SECURITY.TOKEN_REUSE",
            org_id=user.org_id,
            actor_id=user.id,
            actor_label=user.display_name,
            outcome="FAILURE",
        )
        db.commit()
        raise HTTPException(
            status_code=401,
            detail="Refresh token reuse detected; all sessions have been revoked.",
        )

    token = _issue(db, user)
    db.commit()
    return token


@router.post("/logout", status_code=204)
def logout(principal: CurrentUser, db: DbSession):
    _revoke_refresh_family(principal.user)
    events.audit(
        db,
        action="AUTH.LOGOUT",
        org_id=principal.org_id,
        actor_id=principal.id,
        actor_label=principal.label,
    )
    db.commit()


@router.get("/me", response_model=MeResponse)
def me(principal: CurrentUser):
    return MeResponse(
        user=UserOut.model_validate(principal.user), permissions=principal.permissions
    )

"""Request dependencies: principal resolution and RBAC guards."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.permissions import Permission, has_permission, permissions_for
from app.core.security import TokenError, decode_token
from app.db.models import Case, User
from app.db.session import get_db

bearer = HTTPBearer(auto_error=False)


@dataclass
class Principal:
    user: User
    permissions: list[str]

    @property
    def id(self) -> str:
        return self.user.id

    @property
    def org_id(self) -> str:
        return self.user.org_id

    @property
    def role(self) -> str:
        return self.user.role

    @property
    def label(self) -> str:
        return self.user.display_name

    def can(self, permission: Permission) -> bool:
        return permission.value in self.permissions


def get_current_principal(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    db: Annotated[Session, Depends(get_db)],
) -> Principal:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_token(credentials.credentials, expect="access")
    except TokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    user = db.get(User, payload.get("sub"))
    if user is None or not user.is_active or user.status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Account is not active"
        )

    # Permissions are re-derived from the current role on every request. The
    # token's `perms` claim is a UI hint only and is never trusted for access.
    principal = Principal(user=user, permissions=permissions_for(user.role))
    request.state.principal = principal
    return principal


CurrentUser = Annotated[Principal, Depends(get_current_principal)]
DbSession = Annotated[Session, Depends(get_db)]


def require(*permissions: Permission):
    """Route guard. Every listed permission must be held."""

    def guard(principal: CurrentUser) -> Principal:
        missing = [
            p.value for p in permissions if not has_permission(principal.role, p)
        ]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Role {principal.role} lacks required permission(s): "
                    f"{', '.join(missing)}"
                ),
            )
        return principal

    return guard


def get_case_or_404(db: Session, principal: Principal, case_id: str) -> Case:
    """Tenant isolation is enforced here, not in the handler: a case belonging
    to another organisation is indistinguishable from one that does not exist."""
    case = db.get(Case, case_id)
    if case is None or case.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Case not found")
    return case


def assert_case_mutable(case: Case) -> None:
    if case.state == "CLOSED":
        raise HTTPException(
            status_code=409, detail="Closed cases are immutable; reads and exports only."
        )
    if case.archived:
        raise HTTPException(
            status_code=409, detail="Archived cases must be restored before editing."
        )


def assert_can_mutate_case(principal: Principal, case: Case) -> None:
    """Resource-level rule: an ANALYST may only mutate cases assigned to them or
    unassigned. Reviewers and admins are unrestricted."""
    if principal.role in {"ADMIN", "REVIEWER"}:
        return
    if case.assignee_id and case.assignee_id != principal.id:
        raise HTTPException(
            status_code=403,
            detail="This case is assigned to another analyst.",
        )

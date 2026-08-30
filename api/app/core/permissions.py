"""Roles and the permission catalogue (docs/11)."""

from __future__ import annotations

from enum import StrEnum


class Role(StrEnum):
    ADMIN = "ADMIN"
    ANALYST = "ANALYST"
    REVIEWER = "REVIEWER"
    READ_ONLY = "READ_ONLY"


class Permission(StrEnum):
    CASE_READ = "case:read"
    CASE_CREATE = "case:create"
    CASE_UPDATE = "case:update"
    CASE_ASSIGN = "case:assign"
    CASE_ESCALATE = "case:escalate"
    CASE_DECIDE = "case:decide"
    CASE_DELETE = "case:delete"

    DOCUMENT_READ = "document:read"
    DOCUMENT_UPLOAD = "document:upload"
    DOCUMENT_UPDATE = "document:update"
    DOCUMENT_DELETE = "document:delete"
    DOCUMENT_RETRY = "document:retry"

    FINDING_READ = "finding:read"
    FINDING_DECIDE = "finding:decide"

    REVIEW_READ = "review:read"
    REVIEW_ACT = "review:act"

    AI_INVOKE = "ai:invoke"
    AUDIT_READ = "audit:read"
    OPS_READ = "ops:read"

    ORG_MANAGE_USERS = "org:manage_users"
    ORG_MANAGE_SETTINGS = "org:manage_settings"


_READ_ONLY: set[Permission] = {
    Permission.CASE_READ,
    Permission.DOCUMENT_READ,
    Permission.FINDING_READ,
}

_ANALYST: set[Permission] = _READ_ONLY | {
    Permission.CASE_CREATE,
    Permission.CASE_UPDATE,
    Permission.CASE_ESCALATE,
    Permission.DOCUMENT_UPLOAD,
    Permission.DOCUMENT_UPDATE,
    Permission.DOCUMENT_DELETE,
    Permission.DOCUMENT_RETRY,
    Permission.FINDING_DECIDE,
    Permission.AI_INVOKE,
    Permission.REVIEW_READ,
}

_REVIEWER: set[Permission] = _ANALYST | {
    Permission.CASE_ASSIGN,
    Permission.CASE_DECIDE,
    Permission.REVIEW_ACT,
    Permission.AUDIT_READ,
    Permission.OPS_READ,
}

_ADMIN: set[Permission] = set(Permission)

ROLE_PERMISSIONS: dict[Role, set[Permission]] = {
    Role.READ_ONLY: _READ_ONLY,
    Role.ANALYST: _ANALYST,
    Role.REVIEWER: _REVIEWER,
    Role.ADMIN: _ADMIN,
}


def permissions_for(role: str | Role) -> list[str]:
    try:
        r = Role(role)
    except ValueError:
        return []
    return sorted(p.value for p in ROLE_PERMISSIONS[r])


def has_permission(role: str | Role, permission: Permission) -> bool:
    try:
        r = Role(role)
    except ValueError:
        return False
    return permission in ROLE_PERMISSIONS[r]

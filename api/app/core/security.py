"""Password hashing and JWT issue/verify."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from app.core.config import settings

_hasher = PasswordHasher(time_cost=3, memory_cost=64 * 1024, parallelism=4)


def hash_password(raw: str) -> str:
    return _hasher.hash(raw)


def verify_password(raw: str, hashed: str) -> bool:
    try:
        return _hasher.verify(hashed, raw)
    except (VerifyMismatchError, InvalidHashError, ValueError):
        return False


def _encode(payload: dict[str, Any], expires: timedelta, token_type: str) -> str:
    now = datetime.now(timezone.utc)
    body = {
        **payload,
        "iat": int(now.timestamp()),
        "exp": int((now + expires).timestamp()),
        "jti": uuid.uuid4().hex,
        "typ": token_type,
    }
    return jwt.encode(body, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def create_access_token(
    *, user_id: str, org_id: str, role: str, permissions: list[str]
) -> str:
    """Access token carries a flattened permission list so the UI can gate
    affordances without a round trip. It is a UX optimisation only - the server
    re-checks every permission on every request."""
    return _encode(
        {
            "sub": user_id,
            "org": org_id,
            "role": role,
            "perms": permissions,
        },
        timedelta(minutes=settings.access_token_minutes),
        "access",
    )


def create_stream_token(*, user_id: str, org_id: str, case_id: str) -> str:
    """A short-lived credential for one SSE connection.

    `EventSource` cannot set request headers, so whatever authenticates a stream
    has to travel in the URL - where it lands in access logs, browser history
    and `Referer`. Putting the *access* token there published a
    fully-privileged, minutes-long API credential in all three.

    This is deliberately almost worthless if it leaks: it authorises exactly one
    case's event stream, expires in 60 seconds, and carries `typ="stream"` so
    `decode_token(expect="access")` rejects it everywhere else in the API.
    """
    return _encode(
        {"sub": user_id, "org": org_id, "case": case_id},
        timedelta(seconds=60),
        "stream",
    )


def create_refresh_token(*, user_id: str, family: str | None = None) -> tuple[str, str]:
    fam = family or uuid.uuid4().hex
    return (
        _encode({"sub": user_id, "fam": fam}, timedelta(days=settings.refresh_token_days), "refresh"),
        fam,
    )


class TokenError(Exception):
    pass


def decode_token(token: str, *, expect: str = "access") -> dict[str, Any]:
    try:
        payload = jwt.decode(
            token, settings.jwt_secret, algorithms=[settings.jwt_algorithm]
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("Token has expired") from exc
    except jwt.PyJWTError as exc:
        raise TokenError("Token is invalid") from exc

    if payload.get("typ") != expect:
        raise TokenError(f"Expected a {expect} token")
    return payload

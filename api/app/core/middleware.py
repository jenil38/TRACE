"""Security headers, rate limiting and request measurement.

Ordering matters: rate limiting runs before anything expensive, measurement
wraps the handler, and headers are applied to every response including errors.
"""

from __future__ import annotations

import logging
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timezone

from fastapi import Request, status
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings
from app.core.security import TokenError, decode_token

log = logging.getLogger("eci.http")


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Defence-in-depth headers.

    The API serves JSON and user-uploaded files, never HTML, so the CSP is
    maximally restrictive: `default-src 'none'` means a document smuggled
    through the upload endpoint cannot execute or phone home if a browser is
    ever tricked into rendering it inline.
    """

    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        headers = {
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Cross-Origin-Resource-Policy": "same-site",
            "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
            "Content-Security-Policy": (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
                "form-action 'none'; sandbox"
            ),
        }
        # Docs pages need to load their own assets, so they get a narrower set.
        if request.url.path.startswith(("/docs", "/redoc", "/openapi.json")):
            headers.pop("Content-Security-Policy", None)
            headers["X-Frame-Options"] = "SAMEORIGIN"

        if settings.environment not in {"development", "test"}:
            headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )

        for key, value in headers.items():
            response.headers.setdefault(key, value)
        return response


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Fixed-window limiter, tightest on the endpoints worth abusing.

    In-process and therefore per-replica: with N replicas the effective limit is
    N× the configured value. That is an accepted trade for having no Redis
    dependency; a distributed limiter belongs at the ingress in production, and
    this exists so a single deployment is not trivially brute-forceable.
    """

    #: path prefix → (requests, window seconds)
    RULES: list[tuple[str, int, int]] = [
        ("/api/v1/auth/login", 10, 60),
        ("/api/v1/auth/register", 5, 300),
        ("/api/v1/auth/refresh", 30, 60),
        ("/api/v1/search", 60, 60),
        ("/api/v1/experiments", 10, 60),
    ]
    DEFAULT = (300, 60)

    def __init__(self, app):
        super().__init__(app)
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def _rule(self, path: str) -> tuple[int, int]:
        for prefix, limit, window in self.RULES:
            if path.startswith(prefix):
                return limit, window
        if path.endswith("/ask"):
            return 30, 60
        if path.endswith("/documents"):
            return 60, 60
        return self.DEFAULT

    async def dispatch(self, request: Request, call_next):
        if request.method == "OPTIONS" or not settings.rate_limit_enabled:
            return await call_next(request)

        path = request.url.path
        limit, window = self._rule(path)
        client = request.client.host if request.client else "unknown"
        identity = self._identity(request, path, client)
        key = f"{identity}:{self._rule_key(path)}"

        now = time.monotonic()
        bucket = self._hits[key]
        while bucket and now - bucket[0] > window:
            bucket.popleft()

        if len(bucket) >= limit:
            retry_after = int(window - (now - bucket[0])) + 1
            log.warning("rate limit hit path=%s identity=%s", path, identity[:8])
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(retry_after)},
                content={
                    "type": "/errors/rate-limited",
                    "title": "Too many requests",
                    "status": 429,
                    "detail": (
                        f"Rate limit of {limit} requests per {window}s exceeded "
                        f"for this endpoint. Retry in {retry_after}s."
                    ),
                    "instance": path,
                },
            )

        bucket.append(now)
        # Bound memory: drop buckets that have fully expired.
        if len(self._hits) > 4096:
            for k in [k for k, v in self._hits.items() if not v]:
                del self._hits[k]
        return await call_next(request)

    #: Paths reached *before* the caller has an identity. A bearer header on one
    #: of these is meaningless by definition, so it is never consulted.
    PRE_AUTH_PREFIXES = (
        "/api/v1/auth/login",
        "/api/v1/auth/register",
        "/api/v1/auth/refresh",
    )

    @staticmethod
    def _identity(request: Request, path: str, client: str) -> str:
        """Who this request is limited as.

        Previously this was `auth[-24:]` - the *unvalidated* tail of whatever
        the client put in the Authorization header. Anyone brute-forcing the
        login endpoint could send a different random bearer string per attempt
        and land in a fresh bucket every time, so the 10-per-minute rule counted
        to one and never fired.

        Now: pre-auth routes always key on the network peer, and everywhere else
        keys on a *cryptographically verified* subject. An unverifiable token
        falls back to the peer rather than minting its own bucket, so forged
        credentials share one limit instead of escaping it.
        """
        if path.startswith(RateLimitMiddleware.PRE_AUTH_PREFIXES):
            return f"ip:{client}"

        header = request.headers.get("authorization", "")
        if header.startswith("Bearer "):
            try:
                claims = decode_token(header[7:].strip(), expect="access")
            except TokenError:
                return f"ip:{client}"
            subject = claims.get("sub")
            if subject:
                return f"user:{subject}"
        return f"ip:{client}"

    @staticmethod
    def _rule_key(path: str) -> str:
        for prefix, _l, _w in RateLimitMiddleware.RULES:
            if path.startswith(prefix):
                return prefix
        if path.endswith("/ask"):
            return "ask"
        # `_rule` gives this path its own limit, so it needs its own bucket. In
        # the shared "default" bucket every other request (entities, findings,
        # events...) counted against the documents allowance, and two page loads
        # inside a minute made /documents answer 429 while everything else worked.
        if path.endswith("/documents"):
            return "documents"
        return "default"


class MetricsMiddleware(BaseHTTPMiddleware):
    """Records every served request so latency and error rate are measured.

    Uses its own short-lived session: reusing the request's session would tie
    the metric write to the handler's transaction, and a rolled-back handler
    would erase the record of its own failure - exactly the case worth keeping.
    """

    SKIP = ("/api/v1/health", "/docs", "/redoc", "/openapi.json", "/metrics")

    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("X-Request-Id") or uuid.uuid4().hex[:16]
        request.state.request_id = request_id
        started = time.perf_counter()

        try:
            response = await call_next(request)
            status_code = response.status_code
        except Exception:
            self._record(request, 500, (time.perf_counter() - started) * 1000, request_id)
            raise

        duration_ms = (time.perf_counter() - started) * 1000
        response.headers["X-Request-Id"] = request_id
        response.headers["X-Response-Time-Ms"] = str(int(duration_ms))

        if not request.url.path.startswith(self.SKIP):
            self._record(request, status_code, duration_ms, request_id)

        if status_code >= 500 or duration_ms > 3000:
            log.warning(
                "slow_or_error method=%s path=%s status=%s duration_ms=%d request_id=%s",
                request.method, request.url.path, status_code, duration_ms, request_id,
            )
        return response

    @staticmethod
    def _record(request: Request, status_code: int, duration_ms: float, request_id: str):
        from app.db.session import SessionLocal
        from app.services import telemetry

        principal = getattr(request.state, "principal", None)
        db = SessionLocal()
        try:
            telemetry.record_request(
                db,
                path=request.url.path,
                method=request.method,
                status_code=status_code,
                duration_ms=duration_ms,
                org_id=getattr(principal, "org_id", None),
                request_id=request_id,
            )
        finally:
            db.close()

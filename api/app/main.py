"""FastAPI application factory."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1 import (
    admin,
    auth,
    cases,
    documents,
    intelligence,
    lab,
    observability,
    policy,
    review,
    system,
)
from app.core.config import settings
from app.core.middleware import (
    MetricsMiddleware,
    RateLimitMiddleware,
    SecurityHeadersMiddleware,
)
from app.db.models import Base
from app.db.session import engine, ensure_extensions

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)-7s %(name)s | %(message)s",
)
log = logging.getLogger("eci")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_extensions()
    # Alembic owns the schema everywhere it matters.
    #
    # `create_all` is confined to development and test. Running it in a deployed
    # environment silently creates whatever the models describe, which means a
    # model change that nobody wrote a migration for *works on boot* - and the
    # drift is then invisible until a fresh database is built from migrations
    # alone and comes up missing tables. Failing to start is the correct
    # behaviour there; the deploy runs `alembic upgrade head` first.
    if settings.environment in {"development", "test"}:
        Base.metadata.create_all(bind=engine)
    stop_worker = None
    if settings.embedded_worker:
        from app.workers.worker import start_embedded

        stop_worker = start_embedded()
    log.info("TRACE API ready (db=%s)", "postgres" if settings.is_postgres else "sqlite")
    yield
    if stop_worker is not None:
        stop_worker()


app = FastAPI(
    title=settings.app_name,
    version="2.0.0",
    description=(
        "Evidence processing and decision support for regulated investigations. "
        "Every AI statement carries a citation; nothing becomes case state "
        "without an actor in the ledger."
    ),
    lifespan=lifespan,
    docs_url="/docs",
    openapi_url="/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-Id"],
)


# Order is outermost-first: headers wrap everything (including error
# responses), then measurement, then rate limiting closest to the handler so a
# throttled request is still counted.
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(MetricsMiddleware)
app.add_middleware(RateLimitMiddleware)


def _problem(request: Request, status_code: int, title: str, detail: str, type_: str):
    """RFC 9457 problem+json - every error carries a traceable request id."""
    return JSONResponse(
        status_code=status_code,
        content={
            "type": type_,
            "title": title,
            "status": status_code,
            "detail": detail,
            "instance": str(request.url.path),
            "traceId": getattr(request.state, "request_id", None),
        },
    )


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
    return _problem(
        request,
        exc.status_code,
        {
            400: "Bad request", 401: "Unauthorized", 403: "Forbidden",
            404: "Not found", 409: "Conflict", 413: "Payload too large",
            415: "Unsupported media type", 422: "Unprocessable",
        }.get(exc.status_code, "Error"),
        str(exc.detail),
        f"/errors/{exc.status_code}",
    )


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    first = exc.errors()[0] if exc.errors() else {}
    field = ".".join(str(p) for p in first.get("loc", [])[1:]) or "body"
    return _problem(
        request, 422, "Validation failed",
        f"{field}: {first.get('msg', 'invalid value')}",
        "/errors/validation",
    )


@app.exception_handler(Exception)
async def unhandled_handler(request: Request, exc: Exception):  # pragma: no cover
    log.exception("Unhandled error on %s", request.url.path)
    return _problem(
        request, 500, "Internal server error",
        "An unexpected error occurred. Quote the trace id when reporting this.",
        "/errors/internal",
    )


for router in (
    auth.router,
    cases.router,
    documents.router,
    intelligence.router,
    review.router,
    lab.router,
    policy.router,
    admin.router,
    observability.router,
    system.router,
):
    app.include_router(router, prefix=settings.api_prefix)


@app.get("/", include_in_schema=False)
def root():
    return {
        "name": settings.app_name,
        "version": "2.0.0",
        "docs": "/docs",
        "api": settings.api_prefix,
    }

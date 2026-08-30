"""Test fixtures.

Every test runs against a real database (file-backed SQLite in a tmp dir) and a
real ingestion pipeline. Nothing in the stack is mocked out — a passing test
means the actual code path works.
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest

# Configure before any app module imports settings.
_TMP = Path(tempfile.mkdtemp(prefix="eci-tests-"))
os.environ["ECI_DATABASE_URL"] = f"sqlite:///{(_TMP / 'test.db').as_posix()}"
os.environ["ECI_STORAGE_DIR"] = str(_TMP / "documents")
# 48 bytes. PyJWT warns below the RFC 7518 minimum of 32 for HMAC-SHA256,
# and the old 30-byte value tripped it on every token the suite issued.
os.environ["ECI_JWT_SECRET"] = "test-secret-not-for-production-0123456789abcdef"
os.environ["ECI_ACCESS_TOKEN_MINUTES"] = "30"
os.environ["ECI_ENVIRONMENT"] = "test"
# The suite registers dozens of accounts; the limiter is exercised by its
# own test file, which re-enables it deliberately.
os.environ["ECI_RATE_LIMIT_ENABLED"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.db.models import Base  # noqa: E402
from app.db.session import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _schema():
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture(autouse=True)
def _clean_tables():
    """Truncate between tests so each starts from a known empty state."""
    yield
    with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.exec_driver_sql(f"DELETE FROM {table.name}")


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


# ------------------------------------------------------------- accounts ---

PASSWORD = "TestPassword123"


def _register(client: TestClient, email: str, name: str, role: str = "ANALYST") -> dict:
    """Create the organisation's first account. Only valid once per org."""
    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": PASSWORD,
            "displayName": name,
            "organisation": "Test Org",
            "role": role,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _provision(client: TestClient, admin_token: dict, email: str, name: str, role: str) -> dict:
    """Add a colleague to an existing organisation, then sign in as them.

    Public registration deliberately cannot do this any more: it ignored the
    requested role (so anyone could self-register as REVIEWER) and attached the
    account to any organisation named by slug. Colleagues are created by an
    admin, which is the path the product actually offers.
    """
    created = client.post(
        "/api/v1/admin/users",
        headers=auth(admin_token),
        json={
            "email": email,
            "displayName": name,
            "password": PASSWORD,
            "role": role,
            "authorityLimit": 100000 if role == "REVIEWER" else 25000,
        },
    )
    assert created.status_code == 201, created.text

    signed_in = client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD}
    )
    assert signed_in.status_code == 200, signed_in.text
    return signed_in.json()


@pytest.fixture
def admin(client) -> dict:
    """First registration in an organisation becomes its ADMIN."""
    return _register(client, "admin@test.example", "A. Admin", "ADMIN")


@pytest.fixture
def analyst(client, admin) -> dict:
    return _provision(client, admin, "analyst@test.example", "P. Analyst", "ANALYST")


@pytest.fixture
def reviewer(client, admin) -> dict:
    return _provision(client, admin, "reviewer@test.example", "R. Reviewer", "REVIEWER")


@pytest.fixture
def viewer(client, admin) -> dict:
    return _provision(client, admin, "viewer@test.example", "V. Viewer", "READ_ONLY")


def auth(token: dict) -> dict:
    return {"Authorization": f"Bearer {token['accessToken']}"}


@pytest.fixture
def analyst_headers(analyst) -> dict:
    return auth(analyst)


@pytest.fixture
def case(client, analyst_headers) -> dict:
    response = client.post(
        "/api/v1/cases",
        headers=analyst_headers,
        json={
            "title": "Vehicle total-loss claim — test",
            "caseType": "AUTO_CLAIM",
            "claimValue": 18400,
            "policyNumber": "MV-771254",
            "claimant": "Rachel Whitfield",
            "incidentDate": "2024-11-08T18:40:00Z",
            "reportedDate": "2024-11-14T09:02:00Z",
            "tags": ["motor", "total-loss"],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


# ------------------------------------------------------------- documents ---

@pytest.fixture
def pdf_bytes():
    """A born-digital PDF with a real text layer and headings."""
    from app.scripts.seed import CLAIM_FORM, make_pdf

    return make_pdf(CLAIM_FORM, "Claim form")


@pytest.fixture
def scanned_pdf_bytes():
    """A PDF with no text layer at all — forces the OCR decision."""
    from app.scripts.seed import POLICE_REPORT, make_scanned_pdf

    return make_scanned_pdf(POLICE_REPORT, "Police report")


@pytest.fixture
def policy_pdf_bytes():
    from app.scripts.seed import POLICY, make_pdf

    return make_pdf(POLICY, "Policy schedule")


def upload(client, headers, case_id: str, files: list[tuple[str, bytes, str]]) -> list[dict]:
    response = client.post(
        f"/api/v1/cases/{case_id}/documents",
        headers=headers,
        files=[("files", (name, data, mime)) for name, data, mime in files],
    )
    assert response.status_code == 202, response.text
    return response.json()


def process_all(db, case_id: str) -> None:
    """Run the pipeline synchronously — the worker does the same thing."""
    from sqlalchemy import select

    from app.db.models import Document
    from app.services.pipeline import process_document

    documents = db.scalars(select(Document).where(Document.case_id == case_id)).all()
    for document in documents:
        try:
            process_document(db, document.id)
        except Exception:
            pass  # failure states are asserted by the tests that care
        db.commit()

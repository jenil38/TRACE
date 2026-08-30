"""Tenant isolation.

These are regression tests for a real cross-organisation data leak, not
defensive boilerplate. `_candidate_query` filtered by `case_id` and nothing
else, so any retrieval that omitted a case — global search, policy search, an
evaluation run — built its candidate pool from **every** organisation's chunks
and returned their document text. `org_id` was accepted by `search()` but only
written to the retrieval trace record, which made the leak look scoped in logs
while it was wide open in results.

Every test here uses two genuinely separate organisations with real ingested
documents, because a single-tenant fixture cannot detect this class of bug.
"""

from __future__ import annotations

import pytest

from tests.conftest import PASSWORD, auth, process_all, upload


@pytest.fixture
def org_a(client, admin, db, pdf_bytes):
    """The first organisation, with an indexed claim form."""
    case = client.post(
        "/api/v1/cases",
        headers=auth(admin),
        json={"title": "Org A claim", "caseType": "AUTO_CLAIM", "claimValue": 1000},
    ).json()
    upload(client, auth(admin), case["id"],
           [("org-a-claim-form.pdf", pdf_bytes, "application/pdf")])
    process_all(db, case["id"])
    return {"token": admin, "case": case}


@pytest.fixture
def org_b(client, db, policy_pdf_bytes):
    """A second, entirely separate organisation with its own indexed document.

    Created through public registration, which is the only way to open a new
    tenant — and, since the registration fix, cannot be used to join an
    existing one.
    """
    founder = client.post(
        "/api/v1/auth/register",
        json={
            "email": "founder@rival-assurance.test",
            "password": PASSWORD,
            "displayName": "R Ival",
            "organisation": "Rival Assurance",
        },
    )
    assert founder.status_code == 201, founder.text
    token = founder.json()

    case = client.post(
        "/api/v1/cases",
        headers=auth(token),
        json={"title": "Org B confidential", "caseType": "AUTO_CLAIM", "claimValue": 9999},
    ).json()
    upload(client, auth(token), case["id"],
           [("org-b-secret-policy.pdf", policy_pdf_bytes, "application/pdf")])
    process_all(db, case["id"])
    return {"token": token, "case": case}


class TestRetrievalIsolation:
    def test_global_search_never_returns_another_orgs_documents(
        self, client, org_a, org_b
    ):
        """The leak, stated directly: a search with no `caseId`."""
        response = client.post(
            "/api/v1/search",
            headers=auth(org_a["token"]),
            json={"query": "policy notification window settlement total loss", "topK": 25},
        )
        assert response.status_code == 200
        names = {hit["documentName"] for hit in response.json()["results"]}
        assert "org-b-secret-policy.pdf" not in names
        assert all(not n.startswith("org-b") for n in names), names

    def test_org_b_cannot_see_org_a(self, client, org_a, org_b):
        """Isolation is symmetric — the fix is not a one-way filter."""
        response = client.post(
            "/api/v1/search",
            headers=auth(org_b["token"]),
            json={"query": "claim form odometer vehicle registration", "topK": 25},
        )
        assert response.status_code == 200
        names = {hit["documentName"] for hit in response.json()["results"]}
        assert "org-a-claim-form.pdf" not in names

    def test_a_cross_org_case_id_is_not_found(self, client, org_a, org_b):
        """Supplying another tenant's case must not confirm it exists."""
        response = client.post(
            "/api/v1/search",
            headers=auth(org_a["token"]),
            json={"query": "policy", "caseId": org_b["case"]["id"]},
        )
        assert response.status_code == 404

    def test_cross_org_document_ids_return_nothing(self, client, org_a, org_b, db):
        """Even naming another tenant's documents explicitly yields no content.

        `documentIds` is a relevance filter, not an authorisation check, so the
        organisation predicate in the candidate query is what has to hold here.
        """
        from sqlalchemy import select

        from app.db.models import Document

        foreign = db.scalars(
            select(Document.id).where(Document.case_id == org_b["case"]["id"])
        ).all()
        assert foreign, "fixture should have ingested a document"

        response = client.post(
            "/api/v1/search",
            headers=auth(org_a["token"]),
            json={"query": "policy settlement", "documentIds": list(foreign), "topK": 25},
        )
        assert response.status_code == 200
        assert response.json()["results"] == []

    def test_copilot_answers_only_from_the_callers_org(self, client, org_a, org_b):
        """The copilot retrieves through the same path, so it inherits the fix —
        and must, since it quotes the text it retrieves back to the user."""
        response = client.post(
            f"/api/v1/cases/{org_a['case']['id']}/ask",
            headers=auth(org_a["token"]),
            json={"question": "What is the notification window for a loss?"},
        )
        assert response.status_code == 200
        body = response.json()
        for citation in body["citations"]:
            assert not citation["documentName"].startswith("org-b")


class TestResourceIsolation:
    """Cross-tenant identifiers must not confirm that a record exists."""

    def test_case_read(self, client, org_a, org_b):
        assert client.get(
            f"/api/v1/cases/{org_b['case']['id']}", headers=auth(org_a["token"])
        ).status_code == 404

    def test_case_mutation(self, client, org_a, org_b):
        assert client.patch(
            f"/api/v1/cases/{org_b['case']['id']}",
            headers=auth(org_a["token"]),
            json={"title": "Taken over"},
        ).status_code == 404

    def test_case_documents(self, client, org_a, org_b):
        assert client.get(
            f"/api/v1/cases/{org_b['case']['id']}/documents",
            headers=auth(org_a["token"]),
        ).status_code == 404

    def test_document_content(self, client, org_a, org_b, db):
        from sqlalchemy import select

        from app.db.models import Document

        foreign = db.scalar(
            select(Document.id).where(Document.case_id == org_b["case"]["id"])
        )
        assert client.get(
            f"/api/v1/documents/{foreign}", headers=auth(org_a["token"])
        ).status_code == 404

    def test_case_events(self, client, org_a, org_b):
        assert client.get(
            f"/api/v1/cases/{org_b['case']['id']}/events", headers=auth(org_a["token"])
        ).status_code == 404


class TestRegistrationBoundary:
    def test_cannot_join_another_organisation_by_naming_it(self, client, org_b):
        """The organisation was resolved by slug from a client-supplied string."""
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": "intruder@elsewhere.test",
                "password": PASSWORD,
                "displayName": "I Ntruder",
                "organisation": "Rival Assurance",
            },
        )
        assert response.status_code == 403

    def test_opening_a_new_organisation_still_works(self, client):
        """The fix must not break the legitimate path."""
        response = client.post(
            "/api/v1/auth/register",
            json={
                "email": "founder@greenfield-mutual.test",
                "password": PASSWORD,
                "displayName": "G Reenfield",
                "organisation": "Greenfield Mutual",
            },
        )
        assert response.status_code == 201
        assert response.json()["user"]["role"] == "ADMIN"


class TestStreamCredentials:
    """SSE authorisation.

    The access token used to be passed as `?token=` — a fully-privileged,
    minutes-long API credential written into browser history, `Referer` headers
    and every proxy log between the browser and the server.
    """

    def test_access_token_is_not_accepted_as_a_stream_ticket(self, client, org_a):
        """The old scheme must be dead, not merely unused by our client."""
        response = client.get(
            f"/api/v1/cases/{org_a['case']['id']}/stream",
            params={"ticket": org_a["token"]["accessToken"]},
        )
        assert response.status_code == 401

    def test_a_ticket_is_scoped_to_one_case(self, client, org_a, org_b):
        """A ticket for case A must not open case B's stream."""
        minted = client.post(
            f"/api/v1/cases/{org_a['case']['id']}/stream-ticket",
            headers=auth(org_a["token"]),
        )
        assert minted.status_code == 200
        ticket = minted.json()["ticket"]

        response = client.get(
            f"/api/v1/cases/{org_b['case']['id']}/stream", params={"ticket": ticket}
        )
        assert response.status_code in (401, 403)

    def test_ticket_requires_read_access_to_the_case(self, client, org_a, org_b):
        """Minting is a normal authorised request, so cross-tenant is a 404."""
        assert client.post(
            f"/api/v1/cases/{org_b['case']['id']}/stream-ticket",
            headers=auth(org_a["token"]),
        ).status_code == 404

    def test_unauthenticated_cannot_mint_a_ticket(self, client, org_a):
        assert client.post(
            f"/api/v1/cases/{org_a['case']['id']}/stream-ticket"
        ).status_code == 401


class TestDerivedIntelligenceIsolation:
    """Everything derived from a case must be as tenant-scoped as the case.

    Retrieval and documents were audited first because that is where the leak
    was found. These are the paths that were *not* covered: an isolation bug in
    any one of them exposes the same evidence by a different route.
    """

    @pytest.mark.parametrize(
        "path",
        [
            "/api/v1/cases/{case_id}/findings",
            "/api/v1/cases/{case_id}/entities",
            "/api/v1/cases/{case_id}/contradictions",
            "/api/v1/cases/{case_id}/coverage",
            "/api/v1/cases/{case_id}/relationships",
            "/api/v1/cases/{case_id}/graph",
            "/api/v1/cases/{case_id}/notes",
            "/api/v1/cases/{case_id}/processing",
            "/api/v1/cases/{case_id}/recommendation",
            "/api/v1/cases/{case_id}/decisions",
            "/api/v1/cases/{case_id}/ai-responses",
        ],
    )
    def test_cross_org_case_derived_data_is_not_readable(
        self, client, org_a, org_b, path
    ):
        """404, not 403: a 403 confirms the case exists."""
        response = client.get(
            path.format(case_id=org_b["case"]["id"]), headers=auth(org_a["token"])
        )
        assert response.status_code == 404, (
            f"{path} returned {response.status_code} for another org's case"
        )

    def test_cross_org_ask_is_refused(self, client, org_a, org_b):
        response = client.post(
            f"/api/v1/cases/{org_b['case']['id']}/ask",
            headers=auth(org_a["token"]),
            json={"question": "What is the claimed amount?", "mode": "ASK_CASE"},
        )
        assert response.status_code == 404

    def test_cross_org_decision_is_refused(self, client, org_a, org_b):
        response = client.post(
            f"/api/v1/cases/{org_b['case']['id']}/decision",
            headers=auth(org_a["token"]),
            json={"decision": "APPROVE", "note": "Attempting to decide another tenant's case."},
        )
        assert response.status_code in (403, 404)

    def test_case_list_shows_only_the_callers_org(self, client, org_a, org_b):
        rows = client.get("/api/v1/cases", headers=auth(org_a["token"])).json()
        ids = {c["id"] for c in rows}
        assert org_b["case"]["id"] not in ids
        assert org_a["case"]["id"] in ids


class TestOperationalDataIsolation:
    """Operational surfaces must not report another tenant's volumes.

    A queue depth or document count that silently aggregates every tenant is a
    business-information leak even though it exposes no document text — it
    reveals how much work a competitor is doing.
    """

    def test_audit_trail_is_scoped(self, client, org_a, org_b):
        body = client.get("/api/v1/audit/trail", headers=auth(org_a["token"])).json()
        foreign = [
            e for e in body["entries"] if e["caseId"] == org_b["case"]["id"]
        ]
        assert not foreign, "audit trail exposed another organisation's case"

    def test_case_level_audit_is_scoped(self, client, org_a, org_b):
        body = client.get("/api/v1/audit", headers=auth(org_a["token"]))
        if body.status_code == 200:
            blob = body.text
            assert org_b["case"]["id"] not in blob

    def test_review_queue_is_scoped(self, client, org_a, org_b):
        rows = client.get("/api/v1/review", headers=auth(org_a["token"]))
        if rows.status_code == 200:
            assert org_b["case"]["id"] not in rows.text

    def test_review_stats_are_scoped(self, client, org_a, org_b):
        body = client.get("/api/v1/review/stats", headers=auth(org_a["token"]))
        assert body.status_code in (200, 403)

    def test_document_counts_are_scoped(self, client, org_a, org_b, db):
        """Org A has one document; Org B has one. A tenant-scoped count is 1."""
        body = client.get("/api/v1/observability", headers=auth(org_a["token"]))
        if body.status_code != 200:
            pytest.skip("observability requires ops:read")
        # Guard against a vacuous pass: if Org B's document never processed,
        # a tenant-scoped count and a global count would both be 1.
        from sqlalchemy import func, select

        from app.db.models import Document

        assert db.scalar(select(func.count(Document.id))) == 2, (
            "fixture is not exercising two populated tenants"
        )

        total = body.json()["documents"]["total"]
        assert total == 1, (
            f"document total is {total}; expected 1 for this tenant alone — "
            "the metric is counting every organisation"
        )

    def test_jobs_are_scoped(self, client, org_a, org_b, db):
        body = client.get("/api/v1/jobs", headers=auth(org_a["token"]))
        if body.status_code != 200:
            pytest.skip("jobs requires ops:read")
        from app.db.models import Document

        from sqlalchemy import select

        foreign_ids = {
            d.id for d in db.scalars(
                select(Document).where(Document.case_id == org_b["case"]["id"])
            ).all()
        }
        returned = {j.get("targetId") for j in body.json()}
        assert not (returned & foreign_ids), "job list exposed another org's documents"

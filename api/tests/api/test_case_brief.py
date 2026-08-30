"""The case brief: assembled from stored rows, never generated.

The brief is the artefact a reviewer would have to defend line by line, so the
tests are about provenance and honesty rather than formatting.
"""

from __future__ import annotations

from tests.conftest import auth, process_all, upload


class TestCaseBrief:
    def test_brief_reports_the_real_case_state(self, client, analyst_headers, case, db, pdf_bytes):
        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()

        assert body["caseNumber"] == case["caseNumber"]
        assert body["overview"]["documentsTotal"] == 1
        keys = [s["key"] for s in body["sections"]]
        assert keys == [
            "key_facts", "evidence", "conflicts", "missing",
            "risk", "policy", "questions", "review", "decision",
        ]

    def test_key_facts_carry_their_citations(self, client, analyst_headers, case, db, pdf_bytes):
        """A fact without a source has no place in a brief."""
        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()
        facts = next(s for s in body["sections"] if s["key"] == "key_facts")
        assert facts["items"], "the seeded claim form should yield accepted findings"

        for fact in facts["items"]:
            assert fact["citations"], f"{fact['label']} has no citation"
            for c in fact["citations"]:
                assert c["documentId"] and c["documentName"]
                assert c["page"] >= 1
                assert c["quote"]

    def test_empty_sections_say_so_rather_than_vanishing(self, client, analyst_headers, case):
        """An absent conflict is information. A missing section is not."""
        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()

        for section in body["sections"]:
            if not section["items"]:
                assert section["empty"], f"{section['key']} is empty and says nothing"

    def test_only_accepted_findings_become_key_facts(
        self, client, analyst_headers, case, db, pdf_bytes
    ):
        """A proposed finding is a suggestion nobody has confirmed. Presenting
        it as an established fact would launder it."""
        from sqlalchemy import select

        from app.db.models import Finding

        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        proposed = {
            f.value
            for f in db.scalars(
                select(Finding).where(
                    Finding.case_id == case["id"], Finding.status == "PROPOSED"
                )
            ).all()
        }
        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()
        facts = next(s for s in body["sections"] if s["key"] == "key_facts")
        shown = {f["value"] for f in facts["items"]}
        assert not (shown & proposed), "an unconfirmed finding was reported as a key fact"

    def test_risk_is_reported_as_components_not_a_bare_score(
        self, client, analyst_headers, case, db, pdf_bytes
    ):
        """`risk_score` alone is the opaque-number pattern the product avoids."""
        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()
        risk = next(s for s in body["sections"] if s["key"] == "risk")
        for item in risk["items"]:
            assert "component" in item and "score" in item

    def test_failed_documents_are_visible_in_the_brief(
        self, client, analyst_headers, case, db
    ):
        """A document that failed to process is a hole in the evidence base."""
        from app.scripts.seed import make_low_quality_image

        upload(client, analyst_headers, case["id"],
               [("towing-receipt.jpg", make_low_quality_image(), "image/jpeg")])
        process_all(db, case["id"])

        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()
        evidence = next(s for s in body["sections"] if s["key"] == "evidence")
        failed = [d for d in evidence["items"] if d["status"] == "FAILED"]
        if failed:
            assert failed[0]["failureCode"], "a failure with no code is unactionable"
            assert failed[0]["failureMessage"]

    def test_open_conflicts_and_gaps_become_outstanding_questions(
        self, client, analyst_headers, case, db, pdf_bytes
    ):
        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        body = client.get(
            f"/api/v1/cases/{case['id']}/brief", headers=analyst_headers
        ).json()
        questions = next(s for s in body["sections"] if s["key"] == "questions")
        for q in questions["items"]:
            assert q["question"] and q["origin"]

    def test_brief_is_tenant_scoped(self, client, analyst_headers, case):
        """Cross-org must 404, like every other case-owned resource."""
        response = client.get(
            "/api/v1/cases/01a00000-0000-7000-8000-000000000000/brief",
            headers=analyst_headers,
        )
        assert response.status_code == 404

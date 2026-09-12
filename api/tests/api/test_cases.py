"""Case management, permissions, state machine and the audit ledger."""

from __future__ import annotations

from tests.conftest import _provision, auth


class TestCaseCrud:
    def test_create_allocates_number_and_opens_ledger(self, client, analyst_headers):
        response = client.post(
            "/api/v1/cases",
            headers=analyst_headers,
            json={"title": "Escape of water - Bellhaven", "caseType": "PROPERTY_CLAIM",
                  "claimValue": 61200, "priority": "HIGH", "tags": ["property"]},
        )
        assert response.status_code == 201
        body = response.json()
        assert body["caseNumber"].startswith("CLM-")
        assert body["state"] == "DRAFT"
        assert body["tags"] == ["property"]

        events = client.get(
            f"/api/v1/cases/{body['id']}/events", headers=analyst_headers
        ).json()
        assert any(e["type"] == "CASE.CREATED" for e in events)

    def test_case_numbers_are_unique(self, client, analyst_headers):
        numbers = {
            client.post(
                "/api/v1/cases", headers=analyst_headers,
                json={"title": f"Case number {i}"},
            ).json()["caseNumber"]
            for i in range(5)
        }
        assert len(numbers) == 5

    def test_get_returns_counts_and_risk(self, client, analyst_headers, case):
        body = client.get(f"/api/v1/cases/{case['id']}", headers=analyst_headers).json()
        assert body["counts"]["documents"] == 0
        assert body["riskScore"] is not None
        assert body["riskBand"] in {"LOW", "GUARDED", "ELEVATED", "HIGH", "CRITICAL"}
        assert set(body["riskComponents"]) == {
            "evidenceIntegrity", "behavioural", "financial", "policyAlignment"
        }

    def test_update_records_a_diff_in_the_ledger(self, client, analyst_headers, case):
        response = client.patch(
            f"/api/v1/cases/{case['id']}",
            headers=analyst_headers,
            json={"priority": "URGENT", "claimValue": 25000},
        )
        assert response.status_code == 200
        assert response.json()["priority"] == "URGENT"

        events = client.get(
            f"/api/v1/cases/{case['id']}/events", headers=analyst_headers
        ).json()
        update = next(e for e in events if e["type"] == "CASE.UPDATED")
        assert "priority" in update["meta"]["changes"]
        assert update["meta"]["changes"]["priority"] == ["NORMAL", "URGENT"]

    def test_unchanged_update_writes_no_event(self, client, analyst_headers, case):
        before = len(
            client.get(f"/api/v1/cases/{case['id']}/events", headers=analyst_headers).json()
        )
        client.patch(
            f"/api/v1/cases/{case['id']}", headers=analyst_headers,
            json={"priority": case["priority"]},
        )
        after = len(
            client.get(f"/api/v1/cases/{case['id']}/events", headers=analyst_headers).json()
        )
        assert after == before

    def test_archive_and_restore(self, client, analyst_headers, case):
        archived = client.post(
            f"/api/v1/cases/{case['id']}/archive", headers=analyst_headers
        ).json()
        assert archived["archived"] is True

        assert case["id"] not in [
            c["id"] for c in client.get("/api/v1/cases", headers=analyst_headers).json()
        ]
        assert case["id"] in [
            c["id"]
            for c in client.get(
                "/api/v1/cases?archived=true", headers=analyst_headers
            ).json()
        ]

        restored = client.post(
            f"/api/v1/cases/{case['id']}/archive?restore=true", headers=analyst_headers
        ).json()
        assert restored["archived"] is False

    def test_archived_case_rejects_edits(self, client, analyst_headers, case):
        client.post(f"/api/v1/cases/{case['id']}/archive", headers=analyst_headers)
        response = client.patch(
            f"/api/v1/cases/{case['id']}", headers=analyst_headers, json={"title": "New title"}
        )
        assert response.status_code == 409

    def test_filters(self, client, analyst_headers, case):
        assert client.get(
            "/api/v1/cases?state=DRAFT", headers=analyst_headers
        ).json()
        assert client.get(
            "/api/v1/cases?q=whitfield", headers=analyst_headers
        ).json()
        assert client.get(
            "/api/v1/cases?q=nonexistentxyz", headers=analyst_headers
        ).json() == []


class TestTenantIsolation:
    def test_other_org_case_is_404_not_403(self, client, analyst_headers, case):
        """Cross-tenant reads must be indistinguishable from a missing record."""
        other = client.post(
            "/api/v1/auth/register",
            json={"email": "outsider@rival.test", "password": "TestPassword123",
                  "displayName": "Out Sider", "organisation": "Rival Corp"},
        ).json()
        response = client.get(f"/api/v1/cases/{case['id']}", headers=auth(other))
        assert response.status_code == 404

    def test_case_list_is_scoped_to_org(self, client, analyst_headers, case):
        other = client.post(
            "/api/v1/auth/register",
            json={"email": "outsider2@rival2.test", "password": "TestPassword123",
                  "displayName": "Out Sider", "organisation": "Rival Two"},
        ).json()
        assert client.get("/api/v1/cases", headers=auth(other)).json() == []


class TestCasePermissions:
    def test_read_only_cannot_create(self, client, viewer):
        response = client.post(
            "/api/v1/cases", headers=auth(viewer), json={"title": "Should not work"}
        )
        assert response.status_code == 403
        assert "case:create" in response.json()["detail"]

    def test_read_only_can_read(self, client, viewer, case):
        assert client.get("/api/v1/cases", headers=auth(viewer)).status_code == 200

    def test_analyst_cannot_decide(self, client, analyst_headers, case):
        response = client.post(
            f"/api/v1/cases/{case['id']}/decide",
            headers=analyst_headers,
            json={"outcome": "APPROVED", "rationale": "Looks fine to me overall."},
        )
        assert response.status_code == 403

    def test_analyst_cannot_delete(self, client, analyst_headers, case):
        assert client.delete(
            f"/api/v1/cases/{case['id']}", headers=analyst_headers
        ).status_code == 403

    def test_admin_can_delete(self, client, admin, analyst_headers, case):
        assert client.delete(
            f"/api/v1/cases/{case['id']}", headers=auth(admin)
        ).status_code == 204
        assert client.get(
            f"/api/v1/cases/{case['id']}", headers=analyst_headers
        ).status_code == 404

    def test_analyst_cannot_mutate_another_analysts_case(self, client, analyst_headers, case, admin):
        # Colleagues are provisioned by an admin now - public registration
        # cannot join an existing organisation.
        other = _provision(
            client, admin, "second@test.example", "S Econd", "ANALYST"
        )
        response = client.patch(
            f"/api/v1/cases/{case['id']}", headers=auth(other), json={"title": "Hijacked"}
        )
        assert response.status_code == 403
        assert "another analyst" in response.json()["detail"]

    def test_reviewer_may_mutate_any_case(self, client, reviewer, case):
        response = client.patch(
            f"/api/v1/cases/{case['id']}", headers=auth(reviewer),
            json={"priority": "URGENT"},
        )
        assert response.status_code == 200


class TestStateMachine:
    def test_illegal_transition_is_409(self, client, analyst_headers, case):
        response = client.post(
            f"/api/v1/cases/{case['id']}/transition",
            headers=analyst_headers, json={"to": "DECIDED"},
        )
        assert response.status_code == 409

    def test_legal_transition_writes_event(self, client, analyst_headers, case):
        response = client.post(
            f"/api/v1/cases/{case['id']}/transition",
            headers=analyst_headers, json={"to": "INTAKE", "reason": "Evidence arriving"},
        )
        assert response.status_code == 200
        assert response.json()["state"] == "INTAKE"

        events = client.get(
            f"/api/v1/cases/{case['id']}/events", headers=analyst_headers
        ).json()
        assert any(e["type"] == "CASE.STATE_CHANGED" for e in events)

    def test_decision_requires_accepted_cited_finding(self, client, reviewer, case):
        for target in ("INTAKE", "ANALYSIS", "READY_FOR_DECISION"):
            client.post(
                f"/api/v1/cases/{case['id']}/transition",
                headers=auth(reviewer), json={"to": target},
            )
        response = client.post(
            f"/api/v1/cases/{case['id']}/decide",
            headers=auth(reviewer),
            json={"outcome": "APPROVED", "rationale": "No evidence at all here yet."},
        )
        assert response.status_code == 409
        assert "citation" in response.json()["detail"].lower()

    def test_authority_limit_blocks_decision(self, client, admin, analyst, case):
        """Analyst limit is 25,000; the fixture case is worth 18,400 - raise it."""
        client.patch(
            f"/api/v1/cases/{case['id']}", headers=auth(analyst), json={"claimValue": 500000}
        )
        # Provisioned by an admin: self-registration can no longer grant
        # REVIEWER, which is what this test used to rely on.
        senior = _provision(
            client, admin, "limited@test.example", "L Imited", "REVIEWER"
        )
        response = client.post(
            f"/api/v1/cases/{case['id']}/decide",
            headers=auth(senior),
            json={"outcome": "APPROVED", "rationale": "Well above my limit here."},
        )
        assert response.status_code == 403
        assert "authority limit" in response.json()["detail"]


class TestNotesAndLedger:
    def test_create_and_list_notes(self, client, analyst_headers, case):
        created = client.post(
            f"/api/v1/cases/{case['id']}/notes",
            headers=analyst_headers,
            json={"body": "Requested the V5C from the claimant.", "pinned": True},
        )
        assert created.status_code == 201
        notes = client.get(
            f"/api/v1/cases/{case['id']}/notes", headers=analyst_headers
        ).json()
        assert len(notes) == 1
        assert notes[0]["pinned"] is True
        assert notes[0]["author"]["role"] == "ANALYST"

    def test_note_can_anchor_to_a_page(self, client, analyst_headers, case):
        created = client.post(
            f"/api/v1/cases/{case['id']}/notes",
            headers=analyst_headers,
            json={"body": "Odometer looks wrong.",
                  "anchor": {"documentId": "d1", "documentName": "claim.pdf", "page": 2}},
        ).json()
        assert created["anchor"]["page"] == 2

    def test_ledger_sequence_is_contiguous(self, client, analyst_headers, case):
        for i in range(4):
            client.post(
                f"/api/v1/cases/{case['id']}/notes",
                headers=analyst_headers, json={"body": f"Note {i}"},
            )
        events = client.get(
            f"/api/v1/cases/{case['id']}/events", headers=analyst_headers
        ).json()
        seqs = sorted(e["seq"] for e in events)
        assert seqs == list(range(1, len(seqs) + 1))

    def test_events_carry_actor_attribution(self, client, analyst_headers, case):
        events = client.get(
            f"/api/v1/cases/{case['id']}/events", headers=analyst_headers
        ).json()
        created = next(e for e in events if e["type"] == "CASE.CREATED")
        assert created["actorType"] == "USER"
        assert created["actorLabel"] == "P. Analyst"

    def test_events_filter_by_actor_type(self, client, analyst_headers, case):
        events = client.get(
            f"/api/v1/cases/{case['id']}/events?actorType=SYSTEM", headers=analyst_headers
        ).json()
        assert all(e["actorType"] == "SYSTEM" for e in events)


class TestCoverage:
    def test_manifest_produces_gaps_for_an_empty_case(self, client, analyst_headers, case):
        gaps = client.get(
            f"/api/v1/cases/{case['id']}/coverage", headers=analyst_headers
        ).json()
        assert len(gaps) == 5  # AUTO_CLAIM manifest
        assert all(g["status"] == "OPEN" for g in gaps)
        assert any("ownership" in g["label"].lower() for g in gaps)

    def test_gap_detection_is_recorded_in_the_ledger(self, client, analyst_headers, case):
        client.get(f"/api/v1/cases/{case['id']}/coverage", headers=analyst_headers)
        events = client.get(
            f"/api/v1/cases/{case['id']}/events", headers=analyst_headers
        ).json()
        assert any(e["type"] == "GAP.DETECTED" for e in events)

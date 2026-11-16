"""Phase 3: human review, evaluation lab, admin, policy library, security."""

from __future__ import annotations

import pytest

from tests.conftest import auth, process_all, upload


@pytest.fixture
def ingested(client, analyst_headers, case, db, pdf_bytes, policy_pdf_bytes):
    from app.scripts.seed import ASSESSOR, make_pdf

    upload(
        client, analyst_headers, case["id"],
        [
            ("FNOL-88431-claim-form.pdf", pdf_bytes, "application/pdf"),
            ("policy-MV-771254-schedule.pdf", policy_pdf_bytes, "application/pdf"),
            ("assessor-report-vh-8821.pdf", make_pdf(ASSESSOR, "Assessor"), "application/pdf"),
        ],
    )
    process_all(db, case["id"])
    return case


# ------------------------------------------------------------ human review --

class TestRecommendation:
    def test_recommendation_is_derived_from_case_signals(self, client, analyst_headers, ingested):
        body = client.get(
            f"/api/v1/cases/{ingested['id']}/recommendation", headers=analyst_headers
        ).json()

        assert body["action"] in {
            "APPROVE", "PARTIALLY_APPROVE", "DENY", "REQUEST_EVIDENCE", "REFER"
        }
        assert body["rationale"]
        assert 0 <= body["confidence"] <= 1
        # Never a bare verdict: each driver names the signal it came from.
        assert body["drivers"]
        for d in body["drivers"]:
            assert d["key"] and d["label"] and d["detail"]
            assert isinstance(d["weight"], (int, float))

    def test_recommendation_carries_inspectable_evidence(self, client, analyst_headers, ingested):
        body = client.get(
            f"/api/v1/cases/{ingested['id']}/recommendation", headers=analyst_headers
        ).json()
        assert body["evidence"]
        for e in body["evidence"]:
            assert e["documentId"] and e["page"] >= 1 and e["quote"]

    def test_recommendation_is_stable_until_refreshed(self, client, analyst_headers, ingested):
        first = client.get(
            f"/api/v1/cases/{ingested['id']}/recommendation", headers=analyst_headers
        ).json()
        again = client.get(
            f"/api/v1/cases/{ingested['id']}/recommendation", headers=analyst_headers
        ).json()
        assert first["id"] == again["id"]

        refreshed = client.get(
            f"/api/v1/cases/{ingested['id']}/recommendation?refresh=true",
            headers=analyst_headers,
        ).json()
        assert refreshed["id"] != first["id"]


class TestReviewDecision:
    def _recommend(self, client, headers, case_id):
        return client.get(
            f"/api/v1/cases/{case_id}/recommendation", headers=headers
        ).json()

    def test_approving_records_agreement(self, client, reviewer, ingested):
        rec = self._recommend(client, auth(reviewer), ingested["id"])
        response = client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={
                "decision": "APPROVE",
                "note": "Reviewed the citations; the recommendation stands.",
                "inspectedCitations": [e["citationId"] for e in rec["evidence"][:2]],
            },
        )
        assert response.status_code == 201
        body = response.json()
        assert body["agreement"] == "ACCEPTED"
        assert body["finalAction"] == rec["action"]
        assert body["reviewer"]["role"] == "REVIEWER"

    def test_overriding_the_action_is_recorded_as_overturned(self, client, reviewer, ingested):
        rec = self._recommend(client, auth(reviewer), ingested["id"])
        other = "REFER" if rec["action"] != "REFER" else "DENY"
        body = client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={
                "decision": "REJECT",
                "finalAction": other,
                "note": "The odometer gap is material; referring instead.",
            },
        ).json()
        assert body["agreement"] == "OVERTURNED"
        assert body["finalAction"] == other

    def test_agreement_is_derived_not_trusted_from_the_client(self, client, reviewer, ingested):
        """A reviewer must not be able to file an override as an agreement."""
        rec = self._recommend(client, auth(reviewer), ingested["id"])
        other = "DENY" if rec["action"] != "DENY" else "REFER"
        body = client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={
                "decision": "MODIFY",
                "finalAction": other,
                "note": "Changing the action but claiming agreement.",
                # even if a client sent agreement=ACCEPTED it is not a field
            },
        ).json()
        assert body["agreement"] == "OVERTURNED"

    def test_request_evidence_blocks_the_case(self, client, reviewer, ingested):
        client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={
                "decision": "REQUEST_EVIDENCE",
                "note": "Proof of ownership is required before any decision.",
                "requestedEvidence": ["PROOF_OF_OWNERSHIP"],
            },
        )
        state = client.get(
            f"/api/v1/cases/{ingested['id']}", headers=auth(reviewer)
        ).json()["state"]
        assert state == "BLOCKED"

    def test_decision_requires_a_substantive_note(self, client, reviewer, ingested):
        response = client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={"decision": "APPROVE", "note": "ok"},
        )
        assert response.status_code == 422

    def test_analyst_cannot_decide_a_review(self, client, analyst_headers, ingested):
        response = client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=analyst_headers,
            json={"decision": "APPROVE", "note": "Trying to approve my own case."},
        )
        assert response.status_code == 403

    def test_authority_limit_is_checked_against_the_committed_value(
        self, client, admin, reviewer, ingested
    ):
        client.patch(
            f"/api/v1/cases/{ingested['id']}",
            headers=auth(admin), json={"claimValue": 90000},
        )
        response = client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={
                "decision": "MODIFY",
                "finalAction": "APPROVE",
                "finalValue": 500000,
                "note": "Attempting to settle far above my authority limit.",
            },
        )
        assert response.status_code == 403
        assert "authority limit" in response.json()["detail"]

    def test_decision_is_written_to_the_ledger(self, client, reviewer, ingested):
        client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={"decision": "APPROVE", "note": "Citations check out on review."},
        )
        events = client.get(
            f"/api/v1/cases/{ingested['id']}/events", headers=auth(reviewer)
        ).json()
        entry = next(e for e in events if e["type"].startswith("REVIEW."))
        assert entry["actorType"] == "USER"
        assert "recommendedAction" in entry["meta"]
        assert "agreement" in entry["meta"]

    def test_override_rate_is_reported(self, client, reviewer, ingested):
        rec = client.get(
            f"/api/v1/cases/{ingested['id']}/recommendation", headers=auth(reviewer)
        ).json()
        client.post(
            f"/api/v1/cases/{ingested['id']}/decision",
            headers=auth(reviewer),
            json={
                "decision": "REJECT",
                "finalAction": "REFER" if rec["action"] != "REFER" else "DENY",
                "note": "Overriding for the purposes of this measurement.",
            },
        )
        stats = client.get("/api/v1/review/stats", headers=auth(reviewer)).json()
        assert stats["available"] is True
        assert stats["total"] >= 1
        assert stats["overrideRate"] > 0


# --------------------------------------------------------- evaluation lab --

class TestEvaluationLab:
    def test_metrics_report_availability_not_zero(self, client, reviewer):
        """An unmeasured metric must say so rather than score zero."""
        body = client.get("/api/v1/lab/metrics", headers=auth(reviewer)).json()
        assert "groups" in body
        for group in body["groups"].values():
            for metric in group:
                assert "available" in metric
                if not metric["available"]:
                    assert metric["value"] is None
                    assert metric["reason"]

    def test_document_metrics_are_computed_from_real_rows(self, client, reviewer, ingested):
        body = client.get("/api/v1/lab/metrics", headers=auth(reviewer)).json()
        docs = {m["key"]: m for m in body["groups"]["document"]}
        assert docs["extraction_success"]["available"] is True
        assert docs["extraction_success"]["sampleSize"] >= 3
        assert 0 <= docs["extraction_success"]["value"] <= 1

    def test_a_copilot_call_records_its_token_usage(self, client, reviewer, db, ingested):
        """Cost metrics are only honest if every model call is actually counted."""
        from sqlalchemy import select

        from app.db.models import TokenUsage

        client.post(
            f"/api/v1/cases/{ingested['id']}/ask",
            headers=auth(reviewer),
            json={"question": "What is the policy excess?", "mode": "ASK_CASE"},
        )
        rows = db.scalars(select(TokenUsage).where(TokenUsage.operation == "ai")).all()
        assert rows, "the copilot answered without recording a model call"
        row = rows[-1]
        assert row.input_tokens > 0
        assert row.calls == 1
        # The offline generator has no tokenizer, so the count is derived from
        # characters - and the row has to say so.
        assert row.estimated is True
        assert row.cost_usd is None

    def test_cost_is_unavailable_rather_than_zero_offline(self, client, reviewer, ingested):
        client.post(
            f"/api/v1/cases/{ingested['id']}/ask",
            headers=auth(reviewer),
            json={"question": "What is the claimed amount?", "mode": "ASK_CASE"},
        )
        body = client.get("/api/v1/lab/metrics", headers=auth(reviewer)).json()
        cost = {m["key"]: m for m in body["groups"]["cost"]}
        if "estimated_cost" in cost:
            metric = cost["estimated_cost"]
            assert metric["available"] is False
            assert "price" in metric["reason"] or "no per-token" in metric["reason"]

    def test_analyst_cannot_read_the_lab(self, client, analyst_headers):
        assert client.get("/api/v1/lab/metrics", headers=analyst_headers).status_code == 403


class TestExperiments:
    @pytest.fixture
    def gold_set(self, db, ingested, admin):
        from app.db.models import EvalItem, EvalSet, User
        from sqlalchemy import select

        user = db.scalar(select(User).where(User.email == "admin@test.example"))
        eval_set = EvalSet(
            org_id=user.org_id, name="Test gold set", case_id=ingested["id"], is_default=True
        )
        db.add(eval_set)
        db.flush()
        db.add(EvalItem(
            eval_set_id=eval_set.id,
            question="What is the notification window for a loss?",
            gold_documents=["policy-MV-771254-schedule.pdf"],
            gold_phrases=["48 hours"], expect_refusal=False, category="policy",
        ))
        db.add(EvalItem(
            eval_set_id=eval_set.id,
            question="Who won the 1966 world cup final?",
            gold_documents=[], gold_phrases=[], expect_refusal=True, category="refusal",
        ))
        db.commit()
        return eval_set.id

    def test_experiment_produces_graded_metrics(self, client, admin, gold_set, ingested):
        response = client.post(
            "/api/v1/experiments",
            headers=auth(admin),
            json={
                "name": "baseline",
                "evalSetId": gold_set,
                "caseId": ingested["id"],
                "config": {"topK": 8, "rerank": True, "retrievalMode": "hybrid"},
            },
        )
        assert response.status_code == 201, response.text
        body = response.json()
        assert body["status"] == "SUCCEEDED"
        assert body["itemCount"] == 2

        metrics = body["metrics"]
        for key in ("recall_at_k", "mrr", "hit_rate", "faithfulness", "citation_correctness"):
            assert key in metrics
        assert metrics["recall_at_k"]["available"] is True
        assert 0 <= metrics["recall_at_k"]["value"] <= 1

    def test_refusal_question_is_graded_as_correct_when_declined(
        self, client, admin, gold_set, ingested
    ):
        body = client.post(
            "/api/v1/experiments",
            headers=auth(admin),
            json={"name": "refusal check", "evalSetId": gold_set, "caseId": ingested["id"]},
        ).json()
        refusal = next(r for r in body["results"] if r["expectedRefusal"])
        assert refusal["behavedCorrectly"] is True
        assert refusal["answerType"] == "insufficient_evidence"

    def test_two_configurations_are_comparable(self, client, admin, gold_set, ingested):
        ids = []
        for name, rerank in [("rerank on", True), ("rerank off", False)]:
            body = client.post(
                "/api/v1/experiments",
                headers=auth(admin),
                json={
                    "name": name, "evalSetId": gold_set, "caseId": ingested["id"],
                    "config": {"topK": 5, "rerank": rerank},
                },
            ).json()
            ids.append(body["id"])

        comparison = client.post(
            "/api/v1/experiments/compare", headers=auth(admin), json=ids
        )
        assert comparison.status_code == 200
        body = comparison.json()
        assert len(body["experiments"]) == 2
        assert body["comparable"]
        for row in body["comparable"]:
            assert set(row["values"]) == set(ids)

    def test_the_stored_config_is_what_actually_ran(self, client, admin, gold_set, ingested):
        body = client.post(
            "/api/v1/experiments",
            headers=auth(admin),
            json={
                "name": "explicit config", "evalSetId": gold_set, "caseId": ingested["id"],
                "config": {"topK": 4, "rerank": False, "retrievalMode": "semantic"},
            },
        ).json()
        assert body["config"]["topK"] == 4
        assert body["config"]["rerank"] is False
        assert body["config"]["retrievalMode"] == "semantic"
        # The metric label carries the parameter the run was executed at.
        assert body["metrics"]["recall_at_k"]["label"] == "Recall@4"

    def test_an_unknown_config_key_is_refused(self, db, gold_set, ingested, admin):
        """A dropped key used to mean a run requested at k=3 executed at k=8 and
        was labelled Recall@8 - a number that looks measured and is not."""
        from sqlalchemy import func, select

        from app.db.models import Case, EvalSet, Experiment
        from app.intelligence.evaluation import run_experiment

        eval_set = db.get(EvalSet, gold_set)
        case = db.get(Case, ingested["id"])
        before = db.scalar(select(func.count(Experiment.id)))

        with pytest.raises(ValueError) as excinfo:
            run_experiment(
                db, eval_set=eval_set, case=case, org_id=eval_set.org_id,
                name="typo", config={"top_kk": 3},
            )
        assert "top_kk" in str(excinfo.value)
        # No half-finished RUNNING row is left behind.
        assert db.scalar(select(func.count(Experiment.id))) == before

    def test_snake_case_config_keys_are_accepted(self, db, gold_set, ingested):
        """The Python callers (demo script, tests) naturally write snake_case;
        the HTTP layer speaks camelCase. Both must mean the same run."""
        from app.db.models import Case, EvalSet
        from app.intelligence.evaluation import run_experiment

        experiment = run_experiment(
            db,
            eval_set=db.get(EvalSet, gold_set),
            case=db.get(Case, ingested["id"]),
            org_id=db.get(EvalSet, gold_set).org_id,
            name="snake case",
            config={"top_k": 3, "rerank": False},
        )
        assert experiment.config["topK"] == 3
        assert experiment.metrics["recall_at_k"]["label"] == "Recall@3"

    def test_differing_top_k_is_labelled_per_run(self, client, admin, gold_set, ingested):
        """Recall@8 and Recall@3 are the same metric key measured at different
        parameters. Printing one run's label over both columns would attribute a
        value to a K it was never measured at."""
        ids = []
        for name, k in [("k8", 8), ("k3", 3)]:
            ids.append(
                client.post(
                    "/api/v1/experiments",
                    headers=auth(admin),
                    json={
                        "name": name, "evalSetId": gold_set, "caseId": ingested["id"],
                        "config": {"topK": k},
                    },
                ).json()["id"]
            )

        body = client.post(
            "/api/v1/experiments/compare", headers=auth(admin), json=ids
        ).json()
        recall = next(r for r in body["comparable"] if r["key"] == "recall_at_k")
        assert recall["label"] == "Recall@K"
        assert recall["labels"] == {ids[0]: "Recall@8", ids[1]: "Recall@3"}

        # A metric with no parameter keeps its own name and reports no per-run
        # labels, so the UI shows nothing extra.
        mrr = next(r for r in body["comparable"] if r["key"] == "mrr")
        assert mrr["label"] == "MRR"
        assert mrr["labels"] is None

    def test_compare_requires_two(self, client, admin, gold_set):
        assert client.post(
            "/api/v1/experiments/compare", headers=auth(admin), json=["only-one"]
        ).status_code == 422


# ------------------------------------------------------------------ admin --

class TestAdmin:
    def test_role_matrix_comes_from_the_enforced_source(self, client, admin):
        roles = client.get("/api/v1/admin/roles", headers=auth(admin)).json()
        by_role = {r["role"]: set(r["permissions"]) for r in roles}
        assert "case:read" in by_role["READ_ONLY"]
        assert "case:create" not in by_role["READ_ONLY"]
        assert by_role["READ_ONLY"] < by_role["ANALYST"] < by_role["REVIEWER"] < by_role["ADMIN"]

    def test_create_and_update_user(self, client, admin):
        created = client.post(
            "/api/v1/admin/users",
            headers=auth(admin),
            json={
                "email": "new.analyst@test.example", "displayName": "New Analyst",
                "password": "NewPassword123", "role": "ANALYST", "authorityLimit": 10000,
            },
        )
        assert created.status_code == 201
        user = created.json()
        assert user["initials"] == "NA"

        updated = client.patch(
            f"/api/v1/admin/users/{user['id']}",
            headers=auth(admin), json={"authorityLimit": 50000},
        ).json()
        assert updated["authorityLimit"] == 50000

    def test_admin_cannot_lock_themselves_out(self, client, admin):
        me = client.get("/api/v1/auth/me", headers=auth(admin)).json()["user"]
        response = client.patch(
            f"/api/v1/admin/users/{me['id']}", headers=auth(admin), json={"isActive": False}
        )
        assert response.status_code == 409

    def test_non_admin_is_refused(self, client, analyst_headers):
        assert client.get("/api/v1/admin/users", headers=analyst_headers).status_code == 403

    def test_prompt_versions_are_immutable(self, client, admin):
        payload = {
            "key": "copilot-system", "version": "1.0",
            "body": "Answer only from the evidence.", "activate": True,
        }
        assert client.post("/api/v1/admin/prompts", headers=auth(admin), json=payload).status_code == 201
        duplicate = client.post("/api/v1/admin/prompts", headers=auth(admin), json=payload)
        assert duplicate.status_code == 409
        assert "immutable" in duplicate.json()["detail"]

    def test_risk_weights_are_renormalised(self, client, admin):
        body = client.patch(
            "/api/v1/admin/settings",
            headers=auth(admin),
            json={"riskWeights": {
                "evidenceIntegrity": 1, "behavioural": 1, "financial": 1, "policyAlignment": 1,
            }},
        ).json()
        assert abs(sum(body["riskWeights"].values()) - 1.0) < 1e-6

    def test_retention_preview_does_not_execute(self, client, admin):
        body = client.get("/api/v1/admin/retention/preview", headers=auth(admin)).json()
        assert body["executed"] is False
        assert "retentionDays" in body

    def test_settings_change_is_audited(self, client, admin):
        client.patch(
            "/api/v1/admin/settings", headers=auth(admin), json={"tauReview": 0.65}
        )
        entries = client.get("/api/v1/admin/audit", headers=auth(admin)).json()
        assert any(e["action"] == "ADMIN.SETTINGS_UPDATED" for e in entries)


# ------------------------------------------------------------ audit trail --

class TestAuditTrail:
    def test_trail_merges_case_and_security_origins(self, client, admin, reviewer, ingested):
        body = client.get("/api/v1/audit/trail", headers=auth(admin)).json()
        assert body["entries"]
        origins = {e["origin"] for e in body["entries"]}
        assert "CASE" in origins
        assert "SECURITY" in origins

    def test_entries_carry_actor_action_time_and_case(self, client, admin, ingested):
        entries = client.get("/api/v1/audit/trail", headers=auth(admin)).json()["entries"]
        case_entry = next(e for e in entries if e["origin"] == "CASE")
        for key in ("actorLabel", "actorType", "action", "at", "caseId", "caseNumber"):
            assert case_entry[key] is not None

    def test_before_and_after_are_present_on_changes(self, client, admin, analyst_headers, case):
        client.patch(
            f"/api/v1/cases/{case['id']}", headers=analyst_headers, json={"priority": "URGENT"}
        )
        entries = client.get(
            f"/api/v1/audit/trail?action=CASE.UPDATED", headers=auth(admin)
        ).json()["entries"]
        assert entries
        assert entries[0]["after"]

    def test_filters_narrow_the_trail(self, client, admin, ingested):
        by_action = client.get(
            "/api/v1/audit/trail?action=DOCUMENT.", headers=auth(admin)
        ).json()
        assert all(e["action"].startswith("DOCUMENT.") for e in by_action["entries"])

        by_case = client.get(
            f"/api/v1/audit/trail?caseId={ingested['id']}", headers=auth(admin)
        ).json()
        assert all(
            e["caseId"] in (ingested["id"], None) for e in by_case["entries"]
        )

        by_source = client.get(
            "/api/v1/audit/trail?sourceType=SYSTEM", headers=auth(admin)
        ).json()
        assert all(e["actorType"] == "SYSTEM" for e in by_source["entries"])

    def test_analyst_cannot_read_the_trail(self, client, analyst_headers):
        assert client.get("/api/v1/audit/trail", headers=analyst_headers).status_code == 403


# --------------------------------------------------------- observability --

class TestObservability:
    def test_dashboard_reports_measured_values(self, client, reviewer, ingested):
        body = client.get("/api/v1/observability", headers=auth(reviewer)).json()
        assert body["database"]["reachable"] is True
        assert body["embeddings"]["model"]
        assert "byStatus" in body["documents"]
        assert body["storage"]["available"] in (True, False)
        for metric in body["system"]:
            assert "available" in metric

    def test_latency_is_recorded_per_route(self, client, reviewer, ingested):
        for _ in range(3):
            client.get("/api/v1/cases", headers=auth(reviewer))
        body = client.get("/api/v1/observability", headers=auth(reviewer)).json()
        assert body["routes"]
        assert all("avgMs" in r for r in body["routes"])


# -------------------------------------------------------------- security --

class TestSecurityHeaders:
    def test_hardening_headers_are_present(self, client):
        response = client.get("/api/v1/health")
        assert response.headers["X-Content-Type-Options"] == "nosniff"
        assert response.headers["X-Frame-Options"] == "DENY"
        assert "Content-Security-Policy" in response.headers
        assert response.headers["Referrer-Policy"] == "no-referrer"

    def test_error_responses_are_also_hardened(self, client):
        response = client.get("/api/v1/cases")
        assert response.status_code == 401
        assert response.headers["X-Content-Type-Options"] == "nosniff"

    def test_every_response_carries_a_trace_id(self, client, analyst_headers):
        response = client.get("/api/v1/cases", headers=analyst_headers)
        assert response.headers["X-Request-Id"]
        assert response.headers["X-Response-Time-Ms"]


class TestStartupGuards:
    """The guard that stops a deployment signing tokens with the repo's default
    key. It is only meaningful if it actually fires, so it is tested directly
    rather than trusted."""

    def _settings(self, monkeypatch, **env):
        from app.core import config

        for key, value in env.items():
            monkeypatch.setenv(key, value)
        config.get_settings.cache_clear()
        try:
            return config.get_settings()
        finally:
            config.get_settings.cache_clear()

    def test_default_secret_is_refused_outside_development(self, monkeypatch):
        with pytest.raises(RuntimeError) as excinfo:
            self._settings(
                monkeypatch,
                ECI_ENVIRONMENT="production",
                ECI_JWT_SECRET="dev-secret-change-me-in-production",
            )
        assert "ECI_JWT_SECRET" in str(excinfo.value)
        assert "production" in str(excinfo.value)

    def test_short_secret_is_refused(self, monkeypatch):
        with pytest.raises(RuntimeError):
            self._settings(
                monkeypatch, ECI_ENVIRONMENT="staging", ECI_JWT_SECRET="too-short"
            )

    def test_a_real_secret_starts(self, monkeypatch):
        settings = self._settings(
            monkeypatch,
            ECI_ENVIRONMENT="production",
            ECI_JWT_SECRET="a" * 48,
        )
        assert settings.environment == "production"

    def test_development_may_use_the_default(self, monkeypatch):
        """Otherwise `docker compose up` and a fresh clone would both fail on
        their first run, which teaches people to weaken the guard."""
        settings = self._settings(
            monkeypatch,
            ECI_ENVIRONMENT="development",
            ECI_JWT_SECRET="dev-secret-change-me-in-production",
        )
        assert settings.environment == "development"


class TestUploadSecurity:
    def test_executable_disguised_as_pdf_is_refused(self, client, analyst_headers, case):
        response = client.post(
            f"/api/v1/cases/{case['id']}/documents",
            headers=analyst_headers,
            files=[("files", ("invoice.pdf", b"MZ\x90\x00" + b"\x00" * 400, "application/pdf"))],
        )
        assert response.status_code == 415

    def test_declared_mime_type_is_not_trusted(self, client, analyst_headers, case, pdf_bytes):
        """A PDF declared as an image must still be handled as a PDF."""
        documents = upload(
            client, analyst_headers, case["id"],
            [("thing.png", pdf_bytes, "image/png")],
        )
        assert documents[0]["mimeType"] == "application/pdf"


class TestUploadSizeLimit:
    def test_oversized_upload_is_refused(self, client, analyst_headers, case, monkeypatch):
        """Refused by streaming, not after buffering the whole body.

        The handler used to `await upload.read()` in full and only then check
        the size, so the limit was enforced after the memory had already been
        committed.
        """
        from app.core.config import settings

        monkeypatch.setattr(settings, "max_upload_mb", 1)
        oversized = b"%PDF-1.4 " + b"A" * (2 * 1024 * 1024)

        response = client.post(
            f"/api/v1/cases/{case['id']}/documents",
            headers=analyst_headers,
            files=[("files", ("huge.pdf", oversized, "application/pdf"))],
        )
        assert response.status_code == 413
        assert "upload limit" in response.json()["detail"]

    def test_a_file_within_the_limit_still_uploads(self, client, analyst_headers, case, pdf_bytes):
        """The cap must not reject legitimate documents."""
        response = client.post(
            f"/api/v1/cases/{case['id']}/documents",
            headers=analyst_headers,
            files=[("files", ("fine.pdf", pdf_bytes, "application/pdf"))],
        )
        assert response.status_code == 202


class TestRateLimit:
    """The limiter is disabled for the suite; this file re-enables it so the
    behaviour is still verified rather than assumed."""

    def test_a_forged_bearer_cannot_mint_a_fresh_bucket(self, client, admin, monkeypatch):
        """The bypass: rate-limit identity was the unvalidated tail of the
        Authorization header, so a different random bearer per attempt landed
        in a different bucket and the login limit never fired."""
        from app.core.config import settings

        monkeypatch.setattr(settings, "rate_limit_enabled", True)
        codes = []
        for i in range(14):
            codes.append(
                client.post(
                    "/api/v1/auth/login",
                    headers={"Authorization": f"Bearer forged-unique-value-{i}"},
                    json={"email": "admin@test.example", "password": "wrong-password"},
                ).status_code
            )
        assert 429 in codes, "a rotating forged bearer still bypassed the limiter"

    def test_repeated_logins_are_throttled(self, client, admin, monkeypatch):
        from app.core.config import settings

        monkeypatch.setattr(settings, "rate_limit_enabled", True)
        codes = [
            client.post(
                "/api/v1/auth/login",
                json={"email": "admin@test.example", "password": "wrong-password-1"},
            ).status_code
            for _ in range(14)
        ]
        assert 429 in codes, "brute-force attempts were never throttled"
        limited = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@test.example", "password": "wrong-password-1"},
        )
        assert limited.status_code == 429
        assert limited.headers.get("Retry-After")

    def test_other_endpoints_do_not_spend_the_documents_allowance(
        self, client, analyst_headers, case, monkeypatch
    ):
        """The documents rule shared a bucket with every other unlisted path, so
        a page load (dozens of requests) used up its 60 per minute and the
        evidence rail silently emptied on the next navigation."""
        from app.core.config import settings

        monkeypatch.setattr(settings, "rate_limit_enabled", True)
        for _ in range(70):
            assert client.get("/api/v1/cases", headers=analyst_headers).status_code == 200

        response = client.get(
            f"/api/v1/cases/{case['id']}/documents", headers=analyst_headers
        )
        assert response.status_code == 200

    def test_the_documents_limit_still_applies_on_its_own(
        self, client, analyst_headers, case, monkeypatch
    ):
        from app.core.config import settings

        monkeypatch.setattr(settings, "rate_limit_enabled", True)
        codes = [
            client.get(
                f"/api/v1/cases/{case['id']}/documents", headers=analyst_headers
            ).status_code
            for _ in range(65)
        ]
        assert codes[:60] == [200] * 60
        assert 429 in codes[60:]

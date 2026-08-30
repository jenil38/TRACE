"""Backend correctness: ledger sequencing, reprocessing idempotency, immutability.

These cover bugs that only appear on the second run or under concurrency — the
kind a single happy-path test never reaches.
"""

from __future__ import annotations

import pytest
from sqlalchemy import func, select

from tests.conftest import auth, process_all, upload


# --------------------------------------------------------- event sequence --

class TestEventSequence:
    def test_sequence_is_contiguous_and_unique(self, client, analyst_headers, case, db):
        """An append-only ledger with a gap or a duplicate cannot be reasoned
        about, so the invariant is asserted directly rather than assumed."""
        from app.db.models import CaseEvent

        for i in range(12):
            client.patch(
                f"/api/v1/cases/{case['id']}",
                headers=analyst_headers,
                json={"title": f"Retitled {i}"},
            )

        seqs = db.scalars(
            select(CaseEvent.seq).where(CaseEvent.case_id == case["id"]).order_by(CaseEvent.seq)
        ).all()
        assert seqs == list(range(1, len(seqs) + 1)), seqs
        assert len(seqs) == len(set(seqs))

    def test_a_stale_case_object_cannot_reuse_a_sequence(self, client, analyst_headers, case):
        """The sequence must be computed by the database, not by the caller.

        This is the concurrency bug in a form that does not need true
        concurrency to expose. Two sessions load the same case; one appends and
        commits; the second still holds `event_seq` as it was *before* that
        commit. The old code did `case.event_seq = (case.event_seq or 0) + 1` in
        Python, so the second session computed a number that was already taken
        and the unique constraint failed a legitimate request. Two real workers
        hit this the same way, just by racing rather than by holding stale
        state.

        `UPDATE ... SET event_seq = event_seq + 1 RETURNING event_seq` reads the
        committed value at write time, so the stale object is irrelevant.
        """
        from app.db.models import Case as CaseModel, CaseEvent
        from app.db.session import SessionLocal
        from app.services import events

        first, second = SessionLocal(), SessionLocal()
        try:
            case_first = first.get(CaseModel, case["id"])
            case_second = second.get(CaseModel, case["id"])  # loaded before the append
            stale_seq = case_second.event_seq

            events.emit(first, case=case_first, event_type="TEST.FIRST", summary="first")
            first.commit()

            # `case_second.event_seq` is now out of date by construction.
            assert case_second.event_seq == stale_seq
            events.emit(second, case=case_second, event_type="TEST.SECOND", summary="second")
            second.commit()

            seqs = second.scalars(
                select(CaseEvent.seq).where(CaseEvent.case_id == case["id"])
            ).all()
        finally:
            first.close()
            second.close()

        assert len(seqs) == len(set(seqs)), f"duplicate ledger positions: {sorted(seqs)}"


# ------------------------------------------------- reprocessing idempotency --

class TestReprocessingIdempotency:
    def _counts(self, db, case_id):
        from app.db.models import Entity, EntityMention

        entities = db.scalars(select(Entity).where(Entity.case_id == case_id)).all()
        mentions = db.scalar(
            select(func.count(EntityMention.id))
            .join(Entity, Entity.id == EntityMention.entity_id)
            .where(Entity.case_id == case_id)
        )
        return {
            "entities": len(entities),
            "mentions": mentions,
            "counts": {e.normalised_value: e.mention_count for e in entities},
        }

    def test_reprocessing_is_stable(self, client, analyst_headers, case, db, pdf_bytes):
        """Running the pipeline twice must leave the same state as once.

        `mention_count` was incremented per hit while the document's own
        mentions had just been deleted, so every reprocess inflated it.
        """
        from app.db.models import Document
        from app.services.pipeline import process_document

        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])
        first = self._counts(db, case["id"])
        assert first["entities"] > 0, "fixture should have extracted entities"

        document = db.scalar(select(Document).where(Document.case_id == case["id"]))
        process_document(db, document.id)
        db.commit()

        second = self._counts(db, case["id"])
        assert second == first, (
            f"reprocessing changed the case state\nbefore={first}\nafter={second}"
        )

    def test_mention_count_matches_stored_mentions(
        self, client, analyst_headers, case, db, pdf_bytes
    ):
        """The denormalised counter must agree with the rows it summarises."""
        from app.db.models import Entity, EntityMention

        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        for entity in db.scalars(select(Entity).where(Entity.case_id == case["id"])).all():
            actual = db.scalar(
                select(func.count(EntityMention.id)).where(
                    EntityMention.entity_id == entity.id
                )
            )
            assert entity.mention_count == actual, (
                f"{entity.normalised_value}: counter={entity.mention_count} actual={actual}"
            )

    def test_entities_do_not_outlive_their_evidence(
        self, client, analyst_headers, case, db, pdf_bytes
    ):
        """Deleting the only document that mentioned an entity must not leave
        the entity behind — a name with nothing behind it is worse than absent
        in a product whose claim is provenance."""
        from app.db.models import Document, Entity

        upload(client, analyst_headers, case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])
        assert db.scalar(
            select(func.count(Entity.id)).where(Entity.case_id == case["id"])
        ) > 0

        document = db.scalar(select(Document).where(Document.case_id == case["id"]))
        client.delete(f"/api/v1/documents/{document.id}", headers=analyst_headers)

        # Every surviving entity must still have at least one mention.
        from app.db.models import EntityMention

        for entity in db.scalars(select(Entity).where(Entity.case_id == case["id"])).all():
            remaining = db.scalar(
                select(func.count(EntityMention.id)).where(
                    EntityMention.entity_id == entity.id
                )
            )
            assert remaining > 0, f"{entity.normalised_value} outlived its evidence"


# ------------------------------------------------------------ immutability --

class TestCaseImmutability:
    @pytest.fixture
    def closed_case(self, client, admin, case, db, pdf_bytes):
        """Walk the real state machine to CLOSED.

        There is no shortcut: DRAFT only reaches CLOSED via
        INTAKE → ANALYSIS → READY_FOR_DECISION → DECIDED → CLOSED, the decision
        itself is what moves the case into DECIDED, and a decision is refused
        without at least one accepted finding carrying a citation — so the case
        needs real ingested evidence first.
        """
        upload(client, auth(admin), case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        # Ingesting evidence advances the case on its own, so drive toward
        # READY_FOR_DECISION from wherever it actually is rather than assuming
        # it is still in DRAFT.
        for target in ("INTAKE", "ANALYSIS", "READY_FOR_DECISION"):
            state = client.get(
                f"/api/v1/cases/{case['id']}", headers=auth(admin)
            ).json()["state"]
            if state == target or state == "READY_FOR_DECISION":
                continue
            client.post(
                f"/api/v1/cases/{case['id']}/transition",
                headers=auth(admin),
                json={"to": target, "reason": "Immutability fixture"},
            )

        state = client.get(
            f"/api/v1/cases/{case['id']}", headers=auth(admin)
        ).json()["state"]
        assert state == "READY_FOR_DECISION", f"fixture stalled in {state}"

        decided = client.post(
            f"/api/v1/cases/{case['id']}/decide",
            headers=auth(admin),
            json={"outcome": "APPROVED", "rationale": "Closing for the immutability test."},
        )
        assert decided.status_code == 200, decided.text

        moved = client.post(
            f"/api/v1/cases/{case['id']}/transition",
            headers=auth(admin),
            json={"to": "CLOSED", "reason": "Test"},
        )
        assert moved.status_code == 200, moved.text
        assert moved.json()["state"] == "CLOSED"
        return case

    def test_closed_case_rejects_edits(self, client, admin, closed_case):
        response = client.patch(
            f"/api/v1/cases/{closed_case['id']}",
            headers=auth(admin),
            json={"title": "Edited after closing"},
        )
        assert response.status_code in (403, 409)

    def test_closed_case_rejects_uploads(self, client, admin, closed_case, pdf_bytes):
        response = client.post(
            f"/api/v1/cases/{closed_case['id']}/documents",
            headers=auth(admin),
            files=[("files", ("late.pdf", pdf_bytes, "application/pdf"))],
        )
        assert response.status_code in (403, 409)

    def test_closed_case_rejects_notes(self, client, admin, closed_case):
        response = client.post(
            f"/api/v1/cases/{closed_case['id']}/notes",
            headers=auth(admin),
            json={"body": "A note added after the case closed."},
        )
        assert response.status_code in (403, 409)


# ------------------------------------------------------ evaluation isolation --

class TestEvaluationIsolation:
    def test_a_run_does_not_reconfigure_the_process(self, client, admin, case, db, pdf_bytes):
        """An experiment must not change settings for everyone else.

        `run_experiment` used to assign `settings.retrieval_top_k` and
        `settings.tau_retrieval` for the duration of a run. `settings` is a
        single process-wide object, so every concurrent user request retrieved
        with the experiment's parameters — and a run that raised between the
        assignment and the restore left the server misconfigured until restart.
        """
        from app.core.config import settings
        from app.db.models import EvalItem, EvalSet
        from app.intelligence.evaluation import run_experiment

        upload(client, auth(admin), case["id"],
               [("claim.pdf", pdf_bytes, "application/pdf")])
        process_all(db, case["id"])

        from app.db.models import Case as CaseModel

        case_row = db.get(CaseModel, case["id"])
        eval_set = EvalSet(org_id=case_row.org_id, name="Isolation set", case_id=case["id"])
        db.add(eval_set)
        db.flush()
        db.add(EvalItem(
            eval_set_id=eval_set.id,
            question="What is the claimed amount?",
            gold_documents=["claim.pdf"], gold_phrases=["18,400"],
            expect_refusal=False, category="extraction",
        ))
        db.commit()

        before = (settings.retrieval_top_k, settings.tau_retrieval)

        run_experiment(
            db, eval_set=eval_set, case=case_row,
            config={"topK": 3, "threshold": 0.9},
            org_id=case_row.org_id, name="isolation",
        )
        db.commit()

        assert (settings.retrieval_top_k, settings.tau_retrieval) == before, (
            "the experiment mutated process-wide retrieval settings"
        )

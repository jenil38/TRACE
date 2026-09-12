"""Retrieval quality: the threshold must actually separate signal from noise.

This is the test that protects the refusal behaviour. If relevant and irrelevant
queries stop being separable by `tau_retrieval`, the copilot either starts
answering questions the evidence cannot support, or refuses ones it can.
"""

from __future__ import annotations

from sqlalchemy import select

import pytest

from app.core.config import settings
from app.intelligence.retrieval import RetrievalFilters, normalise_query, search
from tests.conftest import process_all, upload


@pytest.fixture
def corpus(client, analyst_headers, case, db, pdf_bytes, policy_pdf_bytes):
    from app.scripts.seed import ASSESSOR, WITNESS_TEXT, make_pdf

    upload(
        client, analyst_headers, case["id"],
        [
            ("FNOL-88431-claim-form.pdf", pdf_bytes, "application/pdf"),
            ("policy-MV-771254-schedule.pdf", policy_pdf_bytes, "application/pdf"),
            ("assessor-report-vh-8821.pdf", make_pdf(ASSESSOR, "Assessor"), "application/pdf"),
            ("witness-statement.txt", WITNESS_TEXT.encode(), "text/plain"),
        ],
    )
    process_all(db, case["id"])
    return case


RELEVANT = [
    "What is the notification window for a loss?",
    "What is the claimed amount?",
    "What was the odometer reading at inspection?",
    "Which company recovered the vehicle?",
    "What were the road conditions?",
]

IRRELEVANT = [
    "Who won the 1966 world cup final?",
    "What is the recipe for sourdough bread?",
    "Explain quantum chromodynamics",
    "What is the capital of Peru?",
]


class TestQueryNormalisation:
    @pytest.mark.parametrize(
        "question,expected_terms",
        [
            ("What is the notification window?", ["notification", "window"]),
            ("Which garage recovered the vehicle?", ["garage", "recovered", "vehicle"]),
            ("How much was claimed?", ["claimed"]),
            ("Tell me about the odometer", ["odometer"]),
        ],
    )
    def test_interrogative_framing_is_stripped(self, question, expected_terms):
        normalised = normalise_query(question).lower()
        for term in expected_terms:
            assert term in normalised

    def test_never_returns_empty(self):
        for q in ("What?", "How", "is", "?"):
            assert normalise_query(q).strip()

    def test_keyword_query_is_left_alone(self):
        assert normalise_query("odometer 41,200 miles") == "odometer 41,200 miles"


def _org(db) -> str:
    """The organisation under test.

    `search()` takes `org_id` as a required argument rather than an optional
    one, so a caller that forgets it fails loudly instead of silently building
    its candidate pool from every tenant's chunks.
    """
    from app.db.models import Case as CaseModel

    return db.scalars(select(CaseModel.org_id)).first()


class TestThresholdSeparation:
    def _top_score(self, db, case_id, query):
        result = search(
            db, query, filters=RetrievalFilters(case_id=case_id),
            mode="hybrid", persist=False, org_id=_org(db), threshold=0.0, top_k=1,
        )
        return result.results[0].score if result.results else 0.0

    def test_relevant_queries_clear_the_threshold(self, db, corpus):
        for query in RELEVANT:
            score = self._top_score(db, corpus["id"], query)
            assert score >= settings.tau_retrieval, f"{query!r} scored {score:.3f}"

    def test_irrelevant_queries_fall_below_the_threshold(self, db, corpus):
        for query in IRRELEVANT:
            score = self._top_score(db, corpus["id"], query)
            assert score < settings.tau_retrieval, f"{query!r} scored {score:.3f}"

    def test_populations_are_separated_with_margin(self, db, corpus):
        """The weakest relevant result must beat the strongest irrelevant one."""
        worst_relevant = min(self._top_score(db, corpus["id"], q) for q in RELEVANT)
        best_irrelevant = max(self._top_score(db, corpus["id"], q) for q in IRRELEVANT)
        assert worst_relevant > best_irrelevant * 2, (
            f"weakest relevant {worst_relevant:.3f} vs "
            f"strongest irrelevant {best_irrelevant:.3f}"
        )


class TestRankingQuality:
    def test_exact_clause_query_ranks_the_clause_first(self, db, corpus):
        result = search(
            db, "notification of loss within 48 hours",
            filters=RetrievalFilters(case_id=corpus["id"]),
            mode="hybrid", persist=False, org_id=_org(db),
        )
        assert result.results
        assert "48 hours" in result.results[0].chunk.content

    def test_identifier_query_finds_the_right_document(self, db, corpus):
        result = search(
            db, "MV-771254", filters=RetrievalFilters(case_id=corpus["id"]),
            mode="hybrid", persist=False, org_id=_org(db),
        )
        assert result.results
        assert "MV-771254" in result.results[0].chunk.content

    def test_hybrid_beats_dense_alone_on_identifiers(self, db, corpus):
        """The reason retrieval is hybrid: dense alone is weak on exact tokens.

        The identifier must be one that actually appears in this corpus -
        querying an absent token would compare two junk results and prove nothing.
        """
        identifier = "MV-771254"
        hybrid = search(
            db, identifier, filters=RetrievalFilters(case_id=corpus["id"]),
            mode="hybrid", persist=False, org_id=_org(db), threshold=0.0, top_k=1,
        )
        dense = search(
            db, identifier, filters=RetrievalFilters(case_id=corpus["id"]),
            mode="semantic", persist=False, org_id=_org(db), threshold=0.0, top_k=1,
        )
        assert hybrid.results and dense.results
        assert identifier in hybrid.results[0].chunk.content
        assert hybrid.results[0].score > dense.results[0].score

    def test_ranks_are_dense_and_ordered(self, db, corpus):
        result = search(
            db, "odometer vehicle registration",
            filters=RetrievalFilters(case_id=corpus["id"]),
            mode="hybrid", persist=False, org_id=_org(db),
        )
        assert [s.rank for s in result.results] == list(range(1, len(result.results) + 1))
        scores = [s.score for s in result.results]
        assert scores == sorted(scores, reverse=True) or len(scores) <= 1


class TestRetrievalTrace:
    def test_record_captures_everything_needed_to_explain(self, db, corpus):
        result = search(
            db, "what is the claimed amount",
            filters=RetrievalFilters(case_id=corpus["id"]),
            mode="hybrid", org_id=_org(db),
        )
        db.commit()
        assert result.record_id

        from app.db.models import RetrievalRecord

        record = db.get(RetrievalRecord, result.record_id)
        assert record.candidate_count > 0
        assert record.embedding_model
        assert record.results
        for row in record.results:
            assert {"chunkId", "documentId", "dense", "lexical", "fused", "score"} <= set(row)

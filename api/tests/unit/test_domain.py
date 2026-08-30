"""Pure domain logic: state machines, risk, escalation."""

from __future__ import annotations

import pytest

from app.domain.case_state import (
    PIPELINE_STAGES,
    TransitionError,
    assert_decision_invariants,
    assert_transition,
    can_transition,
    is_mutable,
    stage_index,
)
from app.domain.risk import (
    RiskSignals,
    band_for,
    composite,
    compute_components,
    evaluate_escalation,
    score,
)


class TestCaseStateMachine:
    def test_legal_transitions(self):
        assert can_transition("DRAFT", "INTAKE")
        assert can_transition("ANALYSIS", "IN_REVIEW")
        assert can_transition("IN_REVIEW", "READY_FOR_DECISION")
        assert can_transition("READY_FOR_DECISION", "DECIDED")
        assert can_transition("DECIDED", "CLOSED")

    def test_illegal_transitions_raise(self):
        with pytest.raises(TransitionError):
            assert_transition("DRAFT", "DECIDED")
        with pytest.raises(TransitionError):
            assert_transition("CLOSED", "ANALYSIS")
        with pytest.raises(TransitionError):
            assert_transition("DECIDED", "ANALYSIS")

    def test_same_state_is_rejected(self):
        with pytest.raises(TransitionError, match="already in state"):
            assert_transition("ANALYSIS", "ANALYSIS")

    def test_unknown_state_is_not_transitionable(self):
        assert not can_transition("NONSENSE", "ANALYSIS")
        assert not can_transition("ANALYSIS", "NONSENSE")

    def test_backwards_to_analysis_is_always_allowed(self):
        for state in ("BLOCKED", "IN_REVIEW", "READY_FOR_DECISION"):
            assert can_transition(state, "ANALYSIS")

    def test_closed_is_immutable(self):
        assert not is_mutable("CLOSED")
        assert is_mutable("ANALYSIS")

    def test_terminal_states_have_no_exits(self):
        assert not can_transition("CLOSED", "DECIDED")
        assert not can_transition("WITHDRAWN", "ANALYSIS")


class TestDecisionInvariants:
    def test_high_contradiction_blocks_decision(self):
        with pytest.raises(TransitionError, match="HIGH-severity"):
            assert_decision_invariants(
                open_high_contradictions=1, accepted_findings_with_citations=5
            )

    def test_uncited_case_blocks_decision(self):
        with pytest.raises(TransitionError, match="citation"):
            assert_decision_invariants(
                open_high_contradictions=0, accepted_findings_with_citations=0
            )

    def test_clean_case_passes(self):
        assert_decision_invariants(
            open_high_contradictions=0, accepted_findings_with_citations=3
        )


class TestPipelineStages:
    def test_nine_named_stages(self):
        assert len(PIPELINE_STAGES) == 9
        assert PIPELINE_STAGES[0] == "UPLOAD"
        assert PIPELINE_STAGES[-1] == "REVIEW"

    def test_stage_index_roundtrip(self):
        for i, stage in enumerate(PIPELINE_STAGES):
            assert stage_index(stage) == i

    def test_unknown_stage_is_minus_one(self):
        assert stage_index("NOPE") == -1


class TestRiskScoring:
    def test_bands_are_ordinal(self):
        assert band_for(10) == "LOW"
        assert band_for(40) == "GUARDED"
        assert band_for(60) == "ELEVATED"
        assert band_for(75) == "HIGH"
        assert band_for(90) == "CRITICAL"

    def test_band_boundaries(self):
        assert band_for(29) == "LOW"
        assert band_for(30) == "GUARDED"
        assert band_for(69) == "ELEVATED"
        assert band_for(70) == "HIGH"
        assert band_for(84) == "HIGH"
        assert band_for(85) == "CRITICAL"

    def test_clean_case_scores_low(self):
        value, band, _ = score(
            RiskSignals(document_count=5, total_pages=20, mean_confidence=0.95,
                        claim_value=1000, authority_limit=25000)
        )
        assert value < 30
        assert band == "LOW"

    def test_contradictions_raise_evidence_integrity(self):
        clean = compute_components(RiskSignals(document_count=5))
        dirty = compute_components(
            RiskSignals(document_count=5, open_contradictions=2, high_contradictions=1)
        )
        assert dirty["evidenceIntegrity"] > clean["evidenceIntegrity"]

    def test_risk_is_monotonic_in_each_component(self):
        """Adding a risk signal must never lower the composite."""
        base = RiskSignals(document_count=5, total_pages=10, mean_confidence=0.9)
        base_score = composite(compute_components(base))

        for field, value in [
            ("high_contradictions", 2),
            ("failed_documents", 3),
            ("open_gaps", 2),
            ("low_confidence_findings", 4),
            ("policy_conflicts", 1),
        ]:
            worse = RiskSignals(**{**base.__dict__, field: value})
            assert composite(compute_components(worse)) >= base_score, field

    def test_late_notification_drives_behavioural_and_policy(self):
        components = compute_components(
            RiskSignals(document_count=5, days_to_report=6, notification_window_days=2)
        )
        assert components["behavioural"] > 0
        assert components["policyAlignment"] > 0

    def test_components_are_bounded(self):
        extreme = RiskSignals(
            document_count=1, failed_documents=50, high_contradictions=50,
            open_contradictions=50, open_gaps=50, low_confidence_findings=50,
            claim_value=10_000_000, authority_limit=1, policy_conflicts=50,
            days_to_report=400, mean_confidence=0.0, total_pages=10,
            low_quality_ocr_pages=10,
        )
        for value in compute_components(extreme).values():
            assert 0 <= value <= 100
        assert 0 <= composite(compute_components(extreme)) <= 100

    def test_weights_sum_to_one(self):
        from app.domain.risk import WEIGHTS

        assert abs(sum(WEIGHTS.values()) - 1.0) < 1e-9


class TestEscalation:
    def test_clean_case_does_not_escalate(self):
        result = evaluate_escalation(RiskSignals(document_count=3, mean_confidence=0.98), 20)
        assert not result.should_escalate
        assert result.reasons == []

    def test_each_rule_fires_independently(self):
        cases = [
            (RiskSignals(low_confidence_findings=1), 10, "LOW_CONFIDENCE"),
            (RiskSignals(open_contradictions=1), 10, "CONTRADICTION"),
            (RiskSignals(), 75, "HIGH_RISK"),
            (RiskSignals(claim_value=50000, authority_limit=25000), 10, "AUTHORITY_LIMIT"),
            (RiskSignals(open_gaps=1), 10, "EVIDENCE_GAP"),
            (RiskSignals(policy_conflicts=1), 10, "POLICY_CONFLICT"),
            (RiskSignals(failed_documents=1), 10, "INGESTION_FAILURE"),
        ]
        for signals, risk, expected in cases:
            result = evaluate_escalation(signals, risk)
            assert expected in result.reasons, expected

    def test_headline_explains_why(self):
        result = evaluate_escalation(
            RiskSignals(open_contradictions=2, high_contradictions=1), 80
        )
        assert result.headline
        assert "contradiction" in result.headline.lower()

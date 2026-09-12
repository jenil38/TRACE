"""Risk scoring and escalation rules - pure, deterministic (docs/03 §5, §"Escalation")."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum

#: Default component weights. An organisation may override these in
#: `organisation.settings["riskWeights"]`; `normalise_weights` guarantees the
#: overrides still sum to 1.0 so the composite stays on a 0-100 scale.
DEFAULT_WEIGHTS: dict[str, float] = {
    "evidenceIntegrity": 0.30,
    "behavioural": 0.25,
    "financial": 0.25,
    "policyAlignment": 0.20,
}

#: Kept as the module-level default for callers that do not carry org settings.
WEIGHTS = DEFAULT_WEIGHTS


def normalise_weights(overrides: dict[str, float] | None) -> dict[str, float]:
    """Merge overrides over the defaults and renormalise to sum to 1.

    Without renormalisation an admin who sets every weight to 1.0 would produce
    composites above 100, silently breaking every band threshold downstream.
    """
    weights = dict(DEFAULT_WEIGHTS)
    for key, value in (overrides or {}).items():
        if key in weights:
            try:
                weights[key] = max(0.0, float(value))
            except (TypeError, ValueError):
                continue
    total = sum(weights.values())
    if total <= 0:
        return dict(DEFAULT_WEIGHTS)
    return {k: v / total for k, v in weights.items()}


class RiskBand(StrEnum):
    LOW = "LOW"
    GUARDED = "GUARDED"
    ELEVATED = "ELEVATED"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


def band_for(score: int | float) -> RiskBand:
    if score >= 85:
        return RiskBand.CRITICAL
    if score >= 70:
        return RiskBand.HIGH
    if score >= 55:
        return RiskBand.ELEVATED
    if score >= 30:
        return RiskBand.GUARDED
    return RiskBand.LOW


def _clamp(v: float) -> float:
    return max(0.0, min(100.0, v))


@dataclass
class RiskSignals:
    """Everything the score is computed from, kept explicit so the number is
    never a black box."""

    document_count: int = 0
    failed_documents: int = 0
    superseded_documents: int = 0
    low_quality_ocr_pages: int = 0
    total_pages: int = 0
    open_contradictions: int = 0
    high_contradictions: int = 0
    open_gaps: int = 0
    low_confidence_findings: int = 0
    total_findings: int = 0
    mean_confidence: float = 1.0
    claim_value: float = 0.0
    authority_limit: float = 25000.0
    policy_conflicts: int = 0
    #: retrieval that returned nothing above threshold - the case has
    #: questions the evidence cannot currently answer
    unresolved_questions: int = 0
    #: mean relevance of retrieved evidence across this case's answers
    mean_retrieval_confidence: float = 1.0
    in_review: bool = False
    days_to_report: int | None = None
    notification_window_days: int = 2


def compute_components(s: RiskSignals) -> dict[str, float]:
    """Each component is 0-100 and independently displayable."""
    # --- evidence integrity: can we trust what we read? ---
    evidence = 0.0
    evidence += min(45.0, s.high_contradictions * 30.0)
    evidence += min(25.0, max(0, s.open_contradictions - s.high_contradictions) * 12.0)
    evidence += min(20.0, s.failed_documents * 12.0)
    if s.total_pages:
        evidence += min(20.0, (s.low_quality_ocr_pages / s.total_pages) * 40.0)
    evidence += min(10.0, s.superseded_documents * 5.0)
    if s.document_count == 0:
        evidence = max(evidence, 35.0)  # no evidence is itself a risk

    # --- behavioural: does the claimant's conduct look ordinary? ---
    behavioural = 0.0
    if s.days_to_report is not None:
        overdue = max(0, s.days_to_report - s.notification_window_days)
        behavioural += min(55.0, overdue * 8.0)
    behavioural += min(25.0, s.open_gaps * 12.0)
    behavioural += min(20.0, s.low_confidence_findings * 6.0)

    # --- financial exposure: size relative to authority ---
    financial = 0.0
    if s.authority_limit > 0:
        ratio = s.claim_value / s.authority_limit
        financial = min(85.0, ratio * 55.0)
    if s.claim_value >= 50_000:
        financial = max(financial, 70.0)

    # --- policy alignment: does the file sit badly against the wording? ---
    policy = min(70.0, s.policy_conflicts * 28.0)
    if s.days_to_report is not None and s.days_to_report > s.notification_window_days:
        policy += 30.0
    policy += min(20.0, s.open_gaps * 10.0)

    # Unanswerable questions are an evidence-integrity problem: the file does
    # not contain what the investigation needs.
    evidence += min(18.0, s.unresolved_questions * 6.0)
    retrieval_gap = 1.0 - max(0.0, min(1.0, s.mean_retrieval_confidence))
    evidence += retrieval_gap * 12.0

    # low aggregate model confidence raises every component slightly
    uncertainty = (1.0 - max(0.0, min(1.0, s.mean_confidence))) * 18.0

    return {
        "evidenceIntegrity": round(_clamp(evidence + uncertainty), 1),
        "behavioural": round(_clamp(behavioural + uncertainty * 0.5), 1),
        "financial": round(_clamp(financial), 1),
        "policyAlignment": round(_clamp(policy + uncertainty * 0.5), 1),
    }


def composite(
    components: dict[str, float], weights: dict[str, float] | None = None
) -> int:
    resolved = weights or DEFAULT_WEIGHTS
    total = sum(components.get(k, 0.0) * w for k, w in resolved.items())
    return int(round(_clamp(total)))


def score(
    signals: RiskSignals, weights: dict[str, float] | None = None
) -> tuple[int, RiskBand, dict[str, float]]:
    components = compute_components(signals)
    value = composite(components, weights)
    return value, band_for(value), components


# ------------------------------------------------------------- escalation --

class EscalationReason(StrEnum):
    LOW_CONFIDENCE = "LOW_CONFIDENCE"
    CONTRADICTION = "CONTRADICTION"
    HIGH_RISK = "HIGH_RISK"
    AUTHORITY_LIMIT = "AUTHORITY_LIMIT"
    EVIDENCE_GAP = "EVIDENCE_GAP"
    POLICY_CONFLICT = "POLICY_CONFLICT"
    INGESTION_FAILURE = "INGESTION_FAILURE"


@dataclass
class EscalationResult:
    reasons: list[str] = field(default_factory=list)
    headline: str = ""

    @property
    def should_escalate(self) -> bool:
        return bool(self.reasons)


def evaluate_escalation(
    signals: RiskSignals, risk_score: int, *, tau_review: float = 0.70
) -> EscalationResult:
    """Rules R1-R7. The reason code is what the review queue renders - an
    analyst never has to guess why a case landed there."""
    reasons: list[str] = []
    headlines: list[str] = []

    if signals.low_confidence_findings > 0:
        reasons.append(EscalationReason.LOW_CONFIDENCE)
        headlines.append(
            f"{signals.low_confidence_findings} finding(s) below the "
            f"{tau_review:.2f} review threshold"
        )
    if signals.open_contradictions > 0:
        reasons.append(EscalationReason.CONTRADICTION)
        headlines.append(
            f"{signals.open_contradictions} open contradiction(s)"
            + (f", {signals.high_contradictions} high severity" if signals.high_contradictions else "")
        )
    if risk_score >= 70:
        reasons.append(EscalationReason.HIGH_RISK)
        headlines.append(f"composite risk {risk_score}")
    if signals.claim_value > signals.authority_limit > 0:
        reasons.append(EscalationReason.AUTHORITY_LIMIT)
        headlines.append("claim value exceeds the assignee's authority limit")
    if signals.open_gaps > 0:
        reasons.append(EscalationReason.EVIDENCE_GAP)
        headlines.append(f"{signals.open_gaps} required evidence type(s) missing")
    if signals.policy_conflicts > 0:
        reasons.append(EscalationReason.POLICY_CONFLICT)
        headlines.append(f"{signals.policy_conflicts} policy clause conflict(s)")
    if signals.failed_documents > 0:
        reasons.append(EscalationReason.INGESTION_FAILURE)
        headlines.append(f"{signals.failed_documents} document(s) failed ingestion")
    if signals.unresolved_questions >= 2:
        reasons.append(EscalationReason.LOW_CONFIDENCE)
        headlines.append(
            f"{signals.unresolved_questions} question(s) the evidence could not answer"
        )

    return EscalationResult(
        reasons=[str(r) for r in reasons],
        headline="; ".join(headlines[:3]).capitalize() if headlines else "",
    )

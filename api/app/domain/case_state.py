"""Case and document state machines - pure functions over plain values.

`domain/` may not import from `services/`, `db/` or `api/`. That is what keeps
these rules cheap to unit-test and identical to their documentation (docs/03).
"""

from __future__ import annotations

from enum import StrEnum


class CaseState(StrEnum):
    DRAFT = "DRAFT"
    INTAKE = "INTAKE"
    ANALYSIS = "ANALYSIS"
    BLOCKED = "BLOCKED"
    IN_REVIEW = "IN_REVIEW"
    READY_FOR_DECISION = "READY_FOR_DECISION"
    DECIDED = "DECIDED"
    CLOSED = "CLOSED"
    WITHDRAWN = "WITHDRAWN"


TERMINAL = {CaseState.CLOSED, CaseState.WITHDRAWN}

#: from -> allowed destinations
TRANSITIONS: dict[CaseState, set[CaseState]] = {
    CaseState.DRAFT: {CaseState.INTAKE, CaseState.WITHDRAWN},
    CaseState.INTAKE: {CaseState.ANALYSIS, CaseState.BLOCKED, CaseState.WITHDRAWN},
    CaseState.ANALYSIS: {
        CaseState.BLOCKED,
        CaseState.IN_REVIEW,
        CaseState.READY_FOR_DECISION,
        CaseState.WITHDRAWN,
    },
    CaseState.BLOCKED: {CaseState.ANALYSIS, CaseState.WITHDRAWN},
    CaseState.IN_REVIEW: {
        CaseState.ANALYSIS,
        CaseState.READY_FOR_DECISION,
        CaseState.WITHDRAWN,
    },
    CaseState.READY_FOR_DECISION: {
        CaseState.ANALYSIS,
        CaseState.DECIDED,
        CaseState.WITHDRAWN,
    },
    CaseState.DECIDED: {CaseState.CLOSED},
    CaseState.CLOSED: set(),
    CaseState.WITHDRAWN: set(),
}


class TransitionError(ValueError):
    """Raised when a transition is not permitted by the table above."""


def can_transition(current: str, target: str) -> bool:
    try:
        return CaseState(target) in TRANSITIONS[CaseState(current)]
    except (ValueError, KeyError):
        return False


def assert_transition(current: str, target: str) -> None:
    if current == target:
        raise TransitionError(f"Case is already in state {target}")
    if not can_transition(current, target):
        raise TransitionError(
            f"Cannot move a case from {current} to {target}. "
            f"Allowed: {sorted(s.value for s in TRANSITIONS.get(CaseState(current), set()))}"
        )


def assert_decision_invariants(
    *, open_high_contradictions: int, accepted_findings_with_citations: int
) -> None:
    """Invariants 1 and 2 from docs/03.

    A case can never reach DECIDED with an unresolved HIGH-severity
    contradiction, nor without at least one accepted, cited finding.
    """
    if open_high_contradictions > 0:
        raise TransitionError(
            f"{open_high_contradictions} unresolved HIGH-severity contradiction(s) "
            "must be resolved or dismissed before a decision can be recorded."
        )
    if accepted_findings_with_citations < 1:
        raise TransitionError(
            "A decision requires at least one accepted finding carrying a citation."
        )


def is_mutable(state: str) -> bool:
    """CLOSED is immutable - reads and exports only."""
    return state != CaseState.CLOSED


# --------------------------------------------------------------- documents --

class DocumentStatus(StrEnum):
    UPLOADED = "UPLOADED"
    QUEUED = "QUEUED"
    VALIDATING = "VALIDATING"
    EXTRACTING = "EXTRACTING"
    OCR = "OCR"
    PARSING = "PARSING"
    CHUNKING = "CHUNKING"
    EMBEDDING = "EMBEDDING"
    INDEXING = "INDEXING"
    ANALYSING = "ANALYSING"
    READY = "READY"
    FAILED = "FAILED"
    SUPERSEDED = "SUPERSEDED"
    QUARANTINED = "QUARANTINED"


#: The pipeline the UI renders. Nine visible stages + terminal review state,
#: matching the Phase 1 processing visual.
PIPELINE_STAGES: tuple[str, ...] = (
    "UPLOAD",
    "VALIDATION",
    "OCR",
    "PARSING",
    "CHUNKING",
    "EMBEDDINGS",
    "RETRIEVAL",
    "ANALYSIS",
    "REVIEW",
)

STAGE_TO_STATUS: dict[str, DocumentStatus] = {
    "UPLOAD": DocumentStatus.QUEUED,
    "VALIDATION": DocumentStatus.VALIDATING,
    "OCR": DocumentStatus.OCR,
    "PARSING": DocumentStatus.PARSING,
    "CHUNKING": DocumentStatus.CHUNKING,
    "EMBEDDINGS": DocumentStatus.EMBEDDING,
    "RETRIEVAL": DocumentStatus.INDEXING,
    "ANALYSIS": DocumentStatus.ANALYSING,
    "REVIEW": DocumentStatus.READY,
}

TERMINAL_DOCUMENT_STATUSES = {
    DocumentStatus.READY,
    DocumentStatus.FAILED,
    DocumentStatus.SUPERSEDED,
    DocumentStatus.QUARANTINED,
}


def stage_index(stage: str) -> int:
    try:
        return PIPELINE_STAGES.index(stage)
    except ValueError:
        return -1

"""API schemas.

Serialised in camelCase so the payloads match the TypeScript contract the
frontend already has in `web/src/types` — Phase 2 changes transport, not shapes.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator


def to_camel(s: str) -> str:
    head, *rest = s.split("_")
    return head + "".join(w.capitalize() for w in rest)


class Schema(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, from_attributes=True
    )


# ------------------------------------------------------------------ auth ---

class RegisterRequest(Schema):
    email: str
    password: str = Field(min_length=10, max_length=200)
    display_name: str = Field(min_length=1, max_length=120)
    organisation: str | None = Field(default=None, max_length=160)
    role: Literal["ADMIN", "ANALYST", "REVIEWER", "READ_ONLY"] = "ANALYST"

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip().lower()
        if "@" not in v or "." not in v.split("@")[-1]:
            raise ValueError("A valid email address is required")
        return v

    @field_validator("password")
    @classmethod
    def _strength(cls, v: str) -> str:
        if v.lower() in {"password12", "passsword123", "1234567890"}:
            raise ValueError("Password is too common")
        if not any(c.isalpha() for c in v) or not any(c.isdigit() for c in v):
            raise ValueError("Password must contain letters and digits")
        return v


class LoginRequest(Schema):
    email: str
    password: str


class UserOut(Schema):
    id: str
    email: str
    name: str = Field(validation_alias=AliasChoices("name", "display_name"))
    initials: str
    role: str
    status: str
    authority_limit: float
    org_id: str
    last_login_at: datetime | None = None


class TokenResponse(Schema):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut
    permissions: list[str]


class RefreshRequest(Schema):
    refresh_token: str


class MeResponse(Schema):
    user: UserOut
    permissions: list[str]


# ------------------------------------------------------------------ case ---

class CaseCreate(Schema):
    title: str = Field(min_length=3, max_length=240)
    case_type: str = "AUTO_CLAIM"
    description: str | None = None
    priority: Literal["LOW", "NORMAL", "HIGH", "URGENT"] = "NORMAL"
    claim_value: float = 0
    currency: str = "GBP"
    policy_number: str | None = None
    claimant: str | None = None
    incident_date: datetime | None = None
    reported_date: datetime | None = None
    assignee_id: str | None = None
    sla_due_at: datetime | None = None
    tags: list[str] = Field(default_factory=list)


class CaseUpdate(Schema):
    title: str | None = Field(default=None, min_length=3, max_length=240)
    description: str | None = None
    priority: Literal["LOW", "NORMAL", "HIGH", "URGENT"] | None = None
    case_type: str | None = None
    claim_value: float | None = None
    policy_number: str | None = None
    claimant: str | None = None
    incident_date: datetime | None = None
    reported_date: datetime | None = None
    sla_due_at: datetime | None = None
    tags: list[str] | None = None


class CaseTransition(Schema):
    to: str
    reason: str | None = None


class CaseDecision(Schema):
    outcome: Literal["APPROVED", "PARTIALLY_APPROVED", "DENIED", "WITHDRAWN", "REFERRED"]
    rationale: str = Field(min_length=10)


class AssignRequest(Schema):
    assignee_id: str | None = None


class UserRef(Schema):
    id: str
    name: str = Field(
        validation_alias=AliasChoices("name", "display_name")
    )
    initials: str
    role: str


class CaseSummaryOut(Schema):
    id: str
    case_number: str
    title: str
    case_type: str
    state: str
    priority: str
    risk_score: int | None
    risk_band: str | None
    risk_components: dict[str, float]
    confidence: float | None
    claim_value: float
    currency: str
    assignee: UserRef | None
    archived: bool
    opened_at: datetime | None
    updated_at: datetime
    sla_due_at: datetime | None
    decided_at: datetime | None = None
    outcome: str | None = None
    tags: list[str] = Field(default_factory=list)
    counts: dict[str, int] = Field(default_factory=dict)
    escalation_reasons: list[str] = Field(default_factory=list)
    linked_case_ids: list[str] = Field(default_factory=list)


class CaseDetailOut(CaseSummaryOut):
    description: str | None = None
    policy_number: str | None = None
    claimant: str | None = None
    incident_date: datetime | None = None
    reported_date: datetime | None = None
    outcome_rationale: str | None = None
    created_by: UserRef | None = None


class NoteCreate(Schema):
    body: str = Field(min_length=1, max_length=8000)
    pinned: bool = False
    anchor: dict | None = None


class NoteOut(Schema):
    id: str
    case_id: str
    body: str
    pinned: bool
    author: UserRef | None
    anchor: dict | None
    created_at: datetime


class EventOut(Schema):
    id: str
    case_id: str
    seq: int
    type: str = Field(validation_alias=AliasChoices("type", "event_type"))
    actor_type: str
    actor_label: str
    subject_type: str | None
    subject_id: str | None
    summary: str
    detail: str | None
    meta: dict[str, Any] = Field(
        default_factory=dict, validation_alias=AliasChoices("meta", "payload")
    )
    occurred_at: datetime


# -------------------------------------------------------------- document ---

class DocumentOut(Schema):
    id: str
    case_id: str
    filename: str
    mime_type: str
    byte_size: int
    doc_class: str
    doc_class_confidence: float | None
    status: str
    stage_index: int
    failure_stage: str | None
    failure_code: str | None
    failure_message: str | None
    retry_count: int
    extraction_method: str | None
    page_count: int | None
    requires_ocr: bool
    ocr_used: bool
    ocr_confidence: float | None
    text_layer_coverage: float | None
    language: str | None
    has_tables: bool
    char_count: int
    chunk_count: int
    chunk_strategy: str | None
    is_policy: bool
    doc_metadata: dict = Field(default_factory=dict)
    uploaded_by: UserRef | None = None
    uploaded_at: datetime = Field(
        validation_alias=AliasChoices("uploadedAt", "uploaded_at", "created_at")
    )
    ingested_at: datetime | None = None


class PageOut(Schema):
    page_number: int
    width_pt: float | None
    height_pt: float | None
    char_count: int
    ocr_used: bool
    ocr_confidence: float | None
    text_layer_coverage: float | None
    has_tables: bool
    regions: list[dict] = Field(default_factory=list)
    text: str = ""


class DocumentDetailOut(DocumentOut):
    pages: list[PageOut] = Field(default_factory=list)


class ChunkOut(Schema):
    id: str
    document_id: str
    page_number: int | None
    ordinal: int
    content: str
    token_count: int
    section_path: str | None
    heading: str | None
    bbox: dict | None
    strategy: str


# --------------------------------------------------------------- entities --

class EntityOut(Schema):
    id: str
    case_id: str
    entity_type: str
    value: str
    normalised_value: str
    role: str | None
    mention_count: int
    confidence: float
    first_seen_at: datetime | None
    last_seen_at: datetime | None
    document_ids: list[str] = Field(default_factory=list)
    cross_case_ids: list[str] = Field(default_factory=list)


class EntityMentionOut(Schema):
    id: str
    document_id: str
    document_name: str | None = None
    chunk_id: str | None
    page_number: int | None
    surface_form: str
    context: str | None
    confidence: float


class RelationshipOut(Schema):
    id: str
    source_id: str
    target_id: str
    kind: str
    strength: float
    evidence_count: int


# --------------------------------------------------------------- findings --

class CitationOut(Schema):
    id: str
    document_id: str
    document_name: str
    page: int
    bbox: dict | None
    quote: str
    relevance: float
    chunk_id: str | None = None
    rank: int | None = None


class FindingOut(Schema):
    id: str
    case_id: str
    finding_type: str
    category: str
    label: str
    detail: str | None
    value: str | None
    confidence: float
    status: str
    auto_accepted: bool
    model_id: str
    prompt_version: str
    source_document_id: str | None
    decided_by: UserRef | None = None
    decided_at: datetime | None
    created_at: datetime
    citations: list[CitationOut] = Field(default_factory=list)


class FindingDecision(Schema):
    note: str | None = None


class ContradictionOut(Schema):
    id: str
    case_id: str
    kind: str
    severity: str
    title: str
    description: str
    category: str | None
    status: str
    detected_by: str
    detected_at: datetime
    resolution: str | None
    resolution_note: str | None
    resolved_at: datetime | None
    sides: list[dict] = Field(default_factory=list)


class ContradictionResolve(Schema):
    resolution: Literal["RESOLVED", "EXPECTED", "DISMISSED", "ESCALATED"]
    note: str = Field(min_length=3, max_length=2000)


class GapOut(Schema):
    id: str
    case_id: str
    required_type: str
    label: str
    rationale: str
    status: str
    requested_at: datetime | None


# ------------------------------------------------------------ search/rag ---

class SearchRequest(Schema):
    query: str = Field(min_length=1, max_length=1000)
    mode: Literal["hybrid", "semantic", "lexical"] = "hybrid"
    top_k: int = Field(default=10, ge=1, le=50)
    case_id: str | None = None
    document_ids: list[str] = Field(default_factory=list)
    policy_only: bool = False
    include_policy: bool = True
    doc_class: str | None = None
    language: str | None = None
    threshold: float | None = Field(default=None, ge=0, le=1)


class SearchHit(Schema):
    chunk_id: str
    document_id: str
    document_name: str
    page: int | None
    section_path: str | None
    content: str
    score: float
    dense: float
    lexical: float
    rank: int
    bbox: dict | None = None


class SearchResponse(Schema):
    query: str
    mode: str
    threshold: float
    candidate_count: int
    returned_count: int
    duration_ms: int
    embedding_model: str
    results: list[SearchHit]


class AskRequest(Schema):
    question: str = Field(min_length=1, max_length=2000)
    mode: Literal[
        "ASK_CASE", "ASK_DOCUMENT", "ASK_POLICY", "COMPARE_DOCUMENTS",
        "FIND_CONTRADICTIONS", "FIND_MISSING_EVIDENCE", "SUMMARIZE_TIMELINE",
    ] = "ASK_CASE"
    document_ids: list[str] = Field(default_factory=list)
    top_k: int | None = Field(default=None, ge=1, le=25)
    retrieval_mode: Literal["hybrid", "semantic", "lexical"] = "hybrid"


class AskResponse(Schema):
    id: str
    mode: str
    question: str
    answer: str
    answer_type: str
    confidence: float
    sections: list[dict]
    citations: list[dict]
    retrieval: dict
    safety: dict
    generator: str
    model_id: str
    duration_ms: int


# ------------------------------------------------------------------ misc ---

class ReviewItemOut(Schema):
    id: str
    case_id: str
    case_number: str | None = None
    case_title: str | None = None
    reason_codes: list[str]
    headline: str
    status: str
    assigned_to: UserRef | None = None
    sla_due_at: datetime | None
    created_at: datetime


class JobOut(Schema):
    id: str
    task: str
    queue: str
    target_type: str | None
    target_id: str | None
    status: str
    attempts: int
    max_attempts: int
    progress: int
    stage: str | None
    error: str | None
    created_at: datetime
    finished_at: datetime | None


class Page_(Schema):
    """Generic cursor-free pagination envelope."""

    items: list[Any]
    total: int
    limit: int
    offset: int

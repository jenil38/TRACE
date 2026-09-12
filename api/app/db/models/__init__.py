"""SQLAlchemy models - the schema from docs/07, made real.

Import order matters only for relationship resolution; everything is re-exported
here so `from app.db.models import X` always works.
"""

from app.db.models.base import Base, TimestampMixin
from app.db.models.org import Organisation, Team, TeamMember, User
from app.db.models.case import (
    Case,
    CaseEvent,
    CaseNote,
    CaseTag,
    EvidenceGap,
    ReviewItem,
)
from app.db.models.document import Chunk, Document, Page
from app.db.models.intel import (
    AIResponse,
    Citation,
    Contradiction,
    ContradictionFinding,
    Entity,
    EntityMention,
    Finding,
    PolicyReference,
    Relationship,
    RetrievalRecord,
)
from app.db.models.ops import AuditEvent, Job
from app.db.models.review import Recommendation, ReviewDecision
from app.db.models.lab import (
    EvalItem,
    EvalSet,
    Experiment,
    PolicySource,
    PromptVersion,
    RequestMetric,
    TokenUsage,
)

__all__ = [
    "Base",
    "TimestampMixin",
    "Organisation",
    "Team",
    "TeamMember",
    "User",
    "Case",
    "CaseEvent",
    "CaseNote",
    "CaseTag",
    "EvidenceGap",
    "ReviewItem",
    "Document",
    "Page",
    "Chunk",
    "Entity",
    "EntityMention",
    "Relationship",
    "Finding",
    "Citation",
    "Contradiction",
    "ContradictionFinding",
    "PolicyReference",
    "RetrievalRecord",
    "AIResponse",
    "AuditEvent",
    "Job",
    "Recommendation",
    "ReviewDecision",
    "EvalSet",
    "EvalItem",
    "Experiment",
    "RequestMetric",
    "TokenUsage",
    "PromptVersion",
    "PolicySource",
]

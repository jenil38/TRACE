"""Hybrid retrieval: dense + lexical, fused by reciprocal rank, then reranked.

Dense-only retrieval fails on the exact tokens that decide these cases — policy
numbers, VINs, invoice refs, clause references — so lexical is not optional
(docs/10 §1). Retrieval is always scoped to a case (plus its policy corpus);
cross-case retrieval would leak evidence between claimants.
"""

from __future__ import annotations

import logging
import math
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import Chunk, Document, RetrievalRecord
from app.intelligence.embeddings import cosine, get_embedder

log = logging.getLogger(__name__)

TOKEN_RE = re.compile(r"[a-z0-9]+(?:[.\-/][a-z0-9]+)*")
STOP = {
    "the", "a", "an", "and", "or", "of", "to", "in", "on", "at", "for", "is",
    "are", "was", "were", "be", "what", "which", "who", "when", "where", "how",
    "does", "do", "did", "this", "that", "with", "as", "by", "from", "any",
}
RRF_K = 60
#: BM25-lite score treated as a strong lexical match. Used to map the
#: unbounded lexical score into 0..1 without reference to the candidate pool.
LEXICAL_REFERENCE = 8.0

#: Interrogative framing carries no retrieval signal but dilutes both channels,
#: because a question is phrased nothing like the passage that answers it.
#: Stripping it is standard query rewriting, and it matters more here than with a
#: trained dense model, which learns query/passage asymmetry during training.
QUESTION_PREFIX_RE = re.compile(
    r"^\s*(?:please\s+)?(?:can\s+you\s+|could\s+you\s+)?"
    r"(?:what|which|who|whom|whose|when|where|why|how|does|do|did|is|are|was|were"
    r"|can|could|should|would|will|tell\s+me|show\s+me|find|list|explain"
    r"|summarise|summarize)"
    r"\b[\s,]*"
    r"(?:is|are|was|were|the|a|an|any|there|it|this|that|much|many|long|far|about|me)?"
    r"\b[\s,]*",
    re.IGNORECASE,
)


def normalise_query(query: str) -> str:
    """Reduce a question to its content terms. Never returns an empty string —
    an over-eager strip must not silently turn a real query into nothing."""
    stripped = QUESTION_PREFIX_RE.sub("", query or "").strip(" ?.!,;:")
    return stripped if len(stripped) >= 3 else (query or "").strip()


@dataclass
class RetrievalFilters:
    case_id: str | None = None
    document_ids: list[str] = field(default_factory=list)
    exclude_document_ids: list[str] = field(default_factory=list)
    policy_only: bool = False
    include_policy: bool = True
    page: int | None = None
    doc_class: str | None = None
    language: str | None = None

    def as_dict(self) -> dict:
        return {
            "caseId": self.case_id,
            "documentIds": self.document_ids,
            "policyOnly": self.policy_only,
            "includePolicy": self.include_policy,
            "docClass": self.doc_class,
            "language": self.language,
        }


@dataclass
class ScoredChunk:
    chunk: Chunk
    document_name: str
    dense: float = 0.0
    lexical: float = 0.0
    fused: float = 0.0
    score: float = 0.0
    rank: int = 0

    def as_trace(self) -> dict:
        return {
            "chunkId": self.chunk.id,
            "documentId": self.chunk.document_id,
            "documentName": self.document_name,
            "page": self.chunk.page_number,
            "sectionPath": self.chunk.section_path,
            "dense": round(self.dense, 4),
            "lexical": round(self.lexical, 4),
            "fused": round(self.fused, 4),
            "score": round(self.score, 4),
            "rank": self.rank,
            "tokens": self.chunk.token_count,
            "preview": self.chunk.content[:240],
        }


@dataclass
class RetrievalResult:
    query: str
    #: what was actually searched after question-framing was stripped
    normalised_query: str
    mode: str
    results: list[ScoredChunk]
    candidate_count: int
    threshold: float
    duration_ms: int
    embedding_model: str
    record_id: str | None = None

    @property
    def is_empty(self) -> bool:
        return not self.results


def _candidate_query(db: Session, filters: RetrievalFilters, org_id: str):
    """Build the candidate pool.

    `org_id` is applied unconditionally and first. It is deliberately a separate
    required argument rather than another optional field on `RetrievalFilters`:
    every other filter here narrows a result set for relevance, and mixing a
    security boundary in with them invites it being forgotten or overridden.

    Before this, tenant scoping was implied by `filters.case_id` — so any search
    that omitted a case (global search, policy search, an evaluation run) built
    its candidate pool from *every organisation's* chunks. `org_id` was accepted
    by `search()` but only ever written to the retrieval trace record, which
    made the leak look scoped in logs while returning cross-tenant text.
    """
    stmt = select(Chunk, Document.filename, Document.doc_class).join(
        Document, Chunk.document_id == Document.id
    )
    # Both sides are constrained: a chunk mis-stamped at ingest cannot escape
    # through the join, and a document cannot pull in another tenant's chunks.
    stmt = stmt.where(Chunk.org_id == org_id)
    stmt = stmt.where(Document.org_id == org_id)
    stmt = stmt.where(Document.deleted_at.is_(None))
    stmt = stmt.where(Document.status == "READY")

    if filters.case_id:
        stmt = stmt.where(Chunk.case_id == filters.case_id)
    if filters.document_ids:
        stmt = stmt.where(Chunk.document_id.in_(filters.document_ids))
    if filters.exclude_document_ids:
        stmt = stmt.where(Chunk.document_id.notin_(filters.exclude_document_ids))
    if filters.policy_only:
        stmt = stmt.where(Chunk.is_policy.is_(True))
    elif not filters.include_policy:
        stmt = stmt.where(Chunk.is_policy.is_(False))
    if filters.page is not None:
        stmt = stmt.where(Chunk.page_number == filters.page)
    if filters.doc_class:
        stmt = stmt.where(Document.doc_class == filters.doc_class)
    if filters.language:
        stmt = stmt.where(Chunk.language == filters.language)
    return stmt


def lexical_score(query_tokens: list[str], text: str, df: dict[str, int], n_docs: int) -> float:
    """BM25-lite. Full BM25 needs a term index; this keeps IDF and length
    normalisation, which is where most of the ranking value is."""
    if not query_tokens:
        return 0.0
    tokens = TOKEN_RE.findall(text.lower())
    if not tokens:
        return 0.0
    length = len(tokens)
    counts: dict[str, int] = {}
    for t in tokens:
        counts[t] = counts.get(t, 0) + 1

    k1, b, avg_len = 1.4, 0.72, 220.0
    score = 0.0
    for qt in query_tokens:
        tf = counts.get(qt, 0)
        if not tf:
            # substring credit catches MV771254 inside a longer identifier
            if len(qt) >= 6 and qt in text.lower():
                tf = 1
            else:
                continue
        idf = math.log(1 + (n_docs - df.get(qt, 0) + 0.5) / (df.get(qt, 0) + 0.5))
        denom = tf + k1 * (1 - b + b * length / avg_len)
        score += idf * (tf * (k1 + 1)) / max(denom, 1e-6)
    return score


def search(
    db: Session,
    query: str,
    *,
    filters: RetrievalFilters,
    top_k: int | None = None,
    mode: str = "hybrid",
    threshold: float | None = None,
    persist: bool = True,
    org_id: str,
    rerank: bool = True,
) -> RetrievalResult:
    started = time.perf_counter()
    top_k = top_k or settings.retrieval_top_k
    threshold = settings.tau_retrieval if threshold is None else threshold
    embedder = get_embedder()

    rows = db.execute(_candidate_query(db, filters, org_id)).all()
    candidates = [(row[0], row[1]) for row in rows]
    if not candidates:
        return RetrievalResult(
            query=query, normalised_query=normalise_query(query), mode=mode,
            results=[], candidate_count=0, threshold=threshold, duration_ms=0,
            embedding_model=embedder.name,
        )

    content_query = normalise_query(query)
    query_tokens = [
        t for t in TOKEN_RE.findall(content_query.lower()) if t not in STOP and len(t) > 1
    ]

    # document frequency across the candidate pool, for IDF
    df: dict[str, int] = {}
    for chunk, _ in candidates:
        seen = set(TOKEN_RE.findall(chunk.content.lower()))
        for t in query_tokens:
            if t in seen:
                df[t] = df.get(t, 0) + 1
    n_docs = len(candidates)

    scored: list[ScoredChunk] = []
    query_vec = (
        embedder.embed_one(content_query) if mode in {"hybrid", "semantic"} else None
    )

    for chunk, filename in candidates:
        item = ScoredChunk(chunk=chunk, document_name=filename)
        if query_vec is not None and chunk.embedding:
            item.dense = max(0.0, cosine(query_vec, chunk.embedding))
        if mode in {"hybrid", "lexical"}:
            item.lexical = lexical_score(query_tokens, chunk.content, df, n_docs)
        scored.append(item)

    if mode == "semantic":
        for s in scored:
            s.score = round(s.dense, 6)
        ranked = sorted(scored, key=lambda s: -s.score)
    elif mode == "lexical":
        # Absolute, not pool-normalised: dividing by the pool maximum would hand
        # the best-of-a-bad-pool candidate a 1.0 and defeat the threshold.
        for s in scored:
            s.score = round(min(1.0, s.lexical / LEXICAL_REFERENCE), 6)
        ranked = sorted(scored, key=lambda s: -s.score)
    else:
        ranked = _fuse(scored)

    ranked = ranked[: settings.retrieval_candidates]
    if rerank:
        ranked = _rerank(query_tokens, ranked)

    kept = [s for s in ranked if s.score >= threshold][:top_k]
    for i, s in enumerate(kept):
        s.rank = i + 1

    duration_ms = int((time.perf_counter() - started) * 1000)
    result = RetrievalResult(
        query=query, normalised_query=content_query, mode=mode, results=kept,
        candidate_count=len(candidates), threshold=threshold,
        duration_ms=duration_ms, embedding_model=embedder.name,
    )

    if persist:
        record = RetrievalRecord(
            org_id=org_id,
            case_id=filters.case_id,
            query=query,
            mode=mode,
            filters={
                **filters.as_dict(),
                "normalisedQuery": content_query,
                "rerank": rerank,
            },
            top_k=top_k,
            candidate_count=len(candidates),
            returned_count=len(kept),
            threshold=threshold,
            embedding_model=embedder.name,
            duration_ms=duration_ms,
            results=[s.as_trace() for s in ranked[:20]],
            created_at=datetime.now(timezone.utc),
        )
        db.add(record)
        db.flush()
        result.record_id = record.id

    return result


def _fuse(scored: list[ScoredChunk]) -> list[ScoredChunk]:
    """Reciprocal rank fusion — scale-free, so a dense cosine and a BM25 score
    never have to be calibrated against each other."""
    by_dense = sorted(scored, key=lambda s: -s.dense)
    by_lex = sorted(scored, key=lambda s: -s.lexical)

    dense_rank = {id(s): i + 1 for i, s in enumerate(by_dense)}
    lex_rank = {id(s): i + 1 for i, s in enumerate(by_lex)}

    for s in scored:
        fused = 0.0
        if s.dense > 0:
            fused += 1.0 / (RRF_K + dense_rank[id(s)])
        if s.lexical > 0:
            fused += 1.0 / (RRF_K + lex_rank[id(s)])
        s.fused = fused

    # RRF decides the ORDER. It must not decide the SCORE: normalising by the
    # pool maximum would hand the best-of-a-bad-pool candidate ~0.65 and make
    # tau_retrieval meaningless, so a case with no relevant evidence would still
    # produce a confident answer. The emitted score is therefore *absolute*,
    # calibrated independently of the pool, and the threshold applies to that.
    #
    # The two channels combine as a probabilistic union, not a weighted average.
    # An average is wrong here: each channel is independent evidence of
    # relevance, so a moderate lexical hit must be able to *reinforce* a moderate
    # dense hit. Averaging would instead make hybrid score strictly below
    # dense-alone whenever the lexical channel is the weaker of the two.
    for s in scored:
        lexical_scaled = min(1.0, s.lexical / LEXICAL_REFERENCE)
        s.score = round(1.0 - (1.0 - s.dense) * (1.0 - lexical_scaled), 6)
    return sorted(scored, key=lambda s: (-s.fused, -s.score))


def _rerank(query_tokens: list[str], ranked: list[ScoredChunk]) -> list[ScoredChunk]:
    """Lightweight cross-encoder stand-in: reward exact phrase proximity and
    coverage of query terms within the chunk."""
    if not query_tokens:
        return ranked
    for s in ranked:
        lowered = s.chunk.content.lower()
        covered = sum(1 for t in query_tokens if t in lowered)
        coverage = covered / len(query_tokens)
        boost = 1.0 + 0.18 * coverage
        if s.chunk.heading and any(t in s.chunk.heading.lower() for t in query_tokens):
            boost += 0.08
        s.score = round(min(1.0, s.score * boost), 6)
    return sorted(ranked, key=lambda s: -s.score)

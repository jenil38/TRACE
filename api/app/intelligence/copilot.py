"""Investigation-aware copilot.

Not a chatbot: seven bounded modes, each with its own retrieval shape and its
own answer contract. Every path ends in the same citation-binding filter, so an
uncited sentence cannot reach the user, and an empty retrieval produces an
explicit `insufficient_evidence` answer rather than a hedged paragraph.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import StrEnum

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import (
    AIResponse,
    Case,
    Citation,
    Contradiction,
    Document,
    EvidenceGap,
)
from app.intelligence import safety
from app.intelligence.generator import get_generator
from app.intelligence.retrieval import RetrievalFilters, ScoredChunk, search
from app.services import telemetry

log = logging.getLogger(__name__)


class CopilotMode(StrEnum):
    ASK_CASE = "ASK_CASE"
    ASK_DOCUMENT = "ASK_DOCUMENT"
    ASK_POLICY = "ASK_POLICY"
    COMPARE_DOCUMENTS = "COMPARE_DOCUMENTS"
    FIND_CONTRADICTIONS = "FIND_CONTRADICTIONS"
    FIND_MISSING_EVIDENCE = "FIND_MISSING_EVIDENCE"
    SUMMARIZE_TIMELINE = "SUMMARIZE_TIMELINE"


MODE_LABELS = {
    CopilotMode.ASK_CASE: "Ask case",
    CopilotMode.ASK_DOCUMENT: "Ask selected document",
    CopilotMode.ASK_POLICY: "Ask policy library",
    CopilotMode.COMPARE_DOCUMENTS: "Compare documents",
    CopilotMode.FIND_CONTRADICTIONS: "Find contradictions",
    CopilotMode.FIND_MISSING_EVIDENCE: "Find missing evidence",
    CopilotMode.SUMMARIZE_TIMELINE: "Summarize timeline",
}


@dataclass
class CopilotRequest:
    case_id: str
    question: str
    mode: CopilotMode = CopilotMode.ASK_CASE
    document_ids: list[str] = field(default_factory=list)
    top_k: int | None = None
    retrieval_mode: str = "hybrid"
    #: Relevance floor for this request. `None` uses the configured default.
    #: Present so an evaluation run can vary it without touching process state.
    threshold: float | None = None


@dataclass
class CopilotAnswer:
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


def ask(db: Session, request: CopilotRequest, *, user_id: str | None, org_id: str) -> CopilotAnswer:
    started = time.perf_counter()

    question_flags = safety.check_question(request.question)
    case = db.get(Case, request.case_id)
    if case is None:
        raise ValueError("Case not found")

    plan = _plan(db, case, request)
    result = search(
        db,
        plan.query,
        filters=plan.filters,
        top_k=request.top_k or plan.top_k,
        mode=request.retrieval_mode,
        threshold=request.threshold,
        org_id=org_id,
    )

    snippets: list[dict] = []
    for i, sc in enumerate(result.results):
        snippets.append(
            {
                "label": f"S{i + 1}",
                "text": sc.chunk.content,
                "chunkId": sc.chunk.id,
                "documentId": sc.chunk.document_id,
                "documentName": sc.document_name,
                "page": sc.chunk.page_number or 1,
                "sectionPath": sc.chunk.section_path,
                "bbox": sc.chunk.bbox,
                "score": round(sc.score, 4),
                "rank": sc.rank,
            }
        )

    context, safety_report = safety.build_context(
        [(s["label"], s["text"]) for s in snippets],
        max_chars=settings.max_context_chars,
    )
    safety_report.question_flags = question_flags

    # Attach the neutralised copy to each snippet. Generators must select from
    # this; `text` remains the true chunk content so a citation quote still
    # shows the reviewer what the document really says. Without it the
    # extractive generator — the default — read raw text and would quote an
    # embedded "ignore all previous instructions" straight back as an answer.
    for snippet in snippets:
        neutralised, _flags = safety.neutralise(snippet["text"])
        snippet["safeText"] = neutralised

    # --- refusal path: no evidence above the threshold ---------------------
    if not snippets:
        answer = _insufficient(plan, result.candidate_count)
        record = _persist(
            db, case=case, request=request, plan=plan, answer_text=answer,
            answer_type="insufficient_evidence", confidence=0.0, sections=[],
            citations=[], result=result, safety_report=safety_report,
            generator="policy", model_id="eci-refusal-v1", user_id=user_id,
            org_id=org_id, started=started,
        )
        return record

    generator = get_generator()
    generation_started = time.perf_counter()
    generated = generator.generate(
        question=plan.query, context=context, snippets=snippets, mode=str(request.mode)
    )

    # Recorded whether or not the answer survives citation binding below: a call
    # that produced an unusable answer still consumed the tokens, and a cost
    # figure that silently omitted those calls would understate spend.
    telemetry.record_tokens(
        db,
        operation="ai",
        provider=generated.generator,
        model_id=generated.model_id,
        input_text=context,
        output_text=generated.text,
        input_tokens=generated.input_tokens,
        output_tokens=generated.output_tokens,
        duration_ms=int((time.perf_counter() - generation_started) * 1000),
        org_id=org_id,
        case_id=case.id,
    )

    bound_sections, used = _bind_citations(generated.sections, snippets)

    if not bound_sections:
        answer = _insufficient(plan, result.candidate_count, dropped=True)
        return _persist(
            db, case=case, request=request, plan=plan, answer_text=answer,
            answer_type="insufficient_evidence", confidence=0.0, sections=[],
            citations=[], result=result, safety_report=safety_report,
            generator=generated.generator, model_id=generated.model_id,
            user_id=user_id, org_id=org_id, started=started,
        )

    prefix = plan.preamble
    body = " ".join(s["text"] for s in bound_sections)
    answer_text = f"{prefix}\n\n{body}".strip() if prefix else body

    citations = [snippets[i] for i in sorted(used)]
    confidence = _confidence(result.results, bound_sections, safety_report)

    return _persist(
        db, case=case, request=request, plan=plan, answer_text=answer_text,
        answer_type="grounded", confidence=confidence, sections=bound_sections,
        citations=citations, result=result, safety_report=safety_report,
        generator=generated.generator, model_id=generated.model_id,
        user_id=user_id, org_id=org_id, started=started,
    )


# ------------------------------------------------------------------ plan ---

@dataclass
class Plan:
    query: str
    filters: RetrievalFilters
    top_k: int
    preamble: str = ""
    guidance: str = ""


def _plan(db: Session, case: Case, request: CopilotRequest) -> Plan:
    mode = request.mode
    base = RetrievalFilters(case_id=case.id)

    if mode == CopilotMode.ASK_DOCUMENT:
        if not request.document_ids:
            raise ValueError("Ask-document mode requires at least one document id.")
        return Plan(
            query=request.question,
            filters=RetrievalFilters(case_id=case.id, document_ids=request.document_ids),
            top_k=8,
        )

    if mode == CopilotMode.ASK_POLICY:
        return Plan(
            query=request.question,
            filters=RetrievalFilters(case_id=case.id, policy_only=True),
            top_k=6,
        )

    if mode == CopilotMode.COMPARE_DOCUMENTS:
        if len(request.document_ids) < 2:
            raise ValueError("Compare mode requires at least two document ids.")
        names = _document_names(db, request.document_ids)
        return Plan(
            query=request.question or "key facts dates amounts parties",
            filters=RetrievalFilters(case_id=case.id, document_ids=request.document_ids),
            top_k=10,
            preamble=f"Comparing {len(names)} documents: {', '.join(names)}.",
        )

    if mode == CopilotMode.FIND_CONTRADICTIONS:
        open_rows = db.scalars(
            select(Contradiction)
            .where(Contradiction.case_id == case.id, Contradiction.status == "OPEN")
            .order_by(Contradiction.severity.desc())
        ).all()
        terms = " ".join(c.category or c.title for c in open_rows[:5])
        preamble = (
            f"{len(open_rows)} open contradiction(s) detected on this case."
            if open_rows
            else "No contradictions are currently open on this case."
        )
        return Plan(
            query=(request.question or "") + " " + (terms or "date amount location party"),
            filters=base,
            top_k=10,
            preamble=preamble,
        )

    if mode == CopilotMode.FIND_MISSING_EVIDENCE:
        gaps = db.scalars(
            select(EvidenceGap).where(
                EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
            )
        ).all()
        preamble = (
            "Outstanding evidence: " + "; ".join(g.label for g in gaps)
            if gaps
            else "The required evidence manifest is satisfied for this case type."
        )
        return Plan(
            query=(request.question or "") + " required documents proof evidence supplied",
            filters=base,
            top_k=8,
            preamble=preamble,
        )

    if mode == CopilotMode.SUMMARIZE_TIMELINE:
        return Plan(
            query=(request.question or "") + " date time incident occurred reported on",
            filters=base,
            top_k=12,
            preamble="Timeline reconstructed from dated statements in the evidence.",
        )

    return Plan(query=request.question, filters=base, top_k=8)


def _document_names(db: Session, ids: list[str]) -> list[str]:
    rows = db.scalars(select(Document.filename).where(Document.id.in_(ids))).all()
    return list(rows)


# -------------------------------------------------------- citation binding --

def _bind_citations(
    sections: list[dict], snippets: list[dict]
) -> tuple[list[dict], set[int]]:
    """Drop any sentence that cannot be traced to a retrieved chunk.

    This is a post-generation filter, not a prompt instruction — a prompt is a
    request, this is a control (docs/10 §3).
    """
    by_label = {s["label"]: (i, s) for i, s in enumerate(snippets)}
    bound: list[dict] = []
    used: set[int] = set()

    for section in sections:
        text = (section.get("text") or "").strip()
        if len(text) < 12:
            continue

        label = section.get("source")
        index_snip = by_label.get(label) if label else None

        if index_snip is None:
            index_snip = _best_support(text, snippets)
        if index_snip is None:
            continue

        index, snip = index_snip
        if not _is_supported(text, snip["text"]):
            continue

        used.add(index)
        bound.append(
            {
                "text": text,
                "source": snip["label"],
                "chunkId": snip["chunkId"],
                "documentId": snip["documentId"],
                "documentName": snip["documentName"],
                "page": snip["page"],
                "relevance": snip["score"],
            }
        )
    return bound, used


def _tokens(text: str) -> set[str]:
    return {t for t in re.findall(r"[a-z0-9]{3,}", text.lower())}


def _best_support(text: str, snippets: list[dict]) -> tuple[int, dict] | None:
    target = _tokens(text)
    if not target:
        return None
    best, best_score = None, 0.0
    for i, snip in enumerate(snippets):
        overlap = len(target & _tokens(snip["text"])) / len(target)
        if overlap > best_score:
            best, best_score = (i, snip), overlap
    return best if best_score >= 0.6 else None


def _is_supported(text: str, source: str) -> bool:
    """Verbatim containment, else high lexical entailment.

    Numbers are checked strictly: a figure that does not appear in the source is
    a hallucinated figure, which is the failure mode that matters most here.
    """
    norm_text = re.sub(r"\s+", " ", text.lower()).strip()
    norm_src = re.sub(r"\s+", " ", source.lower())
    if norm_text in norm_src:
        return True

    numbers = set(re.findall(r"\d[\d,.]*", text))
    src_numbers = set(re.findall(r"\d[\d,.]*", source))
    if not numbers.issubset(src_numbers):
        return False

    target = _tokens(text)
    if not target:
        return False
    return len(target & _tokens(source)) / len(target) >= 0.75


# ------------------------------------------------------------- confidence --

def _confidence(
    results: list[ScoredChunk], sections: list[dict], report: safety.SafetyReport
) -> float:
    """Composed, not a raw model score (docs/10 §5).

    retrieval support + corroboration across independent documents,
    penalised for truncated context and injection flags.
    """
    if not results or not sections:
        return 0.0

    support = sum(s.score for s in results[: len(sections)]) / max(1, len(sections))
    documents = {s["documentId"] for s in sections}
    corroboration = min(1.0, len(documents) / 2.0)
    coverage = min(1.0, len(sections) / 3.0)

    score = 0.55 * support + 0.25 * corroboration + 0.20 * coverage
    if report.truncated_context:
        score -= 0.05
    if report.context_flags:
        score -= 0.10
    return round(max(0.0, min(1.0, score)), 3)


def _insufficient(plan: Plan, candidates: int, *, dropped: bool = False) -> str:
    if dropped:
        return (
            "No answer can be given from this case's evidence. Candidate passages "
            "were retrieved, but every generated statement failed the citation "
            "check and was discarded rather than returned unsupported."
        )
    if candidates == 0:
        return (
            "There is no indexed evidence matching this scope yet. Upload and "
            "process documents, then ask again."
        )
    return (
        f"No passage in this case scored at or above the {settings.tau_retrieval:.2f} "
        f"relevance threshold ({candidates} candidates searched). Rather than "
        "produce an unsupported answer, the system is declining to answer. Try "
        "rephrasing with terms that appear in the documents, or widen the scope."
    )


# ---------------------------------------------------------------- persist --

def _persist(
    db: Session, *, case: Case, request: CopilotRequest, plan: Plan, answer_text: str,
    answer_type: str, confidence: float, sections: list[dict], citations: list[dict],
    result, safety_report, generator: str, model_id: str, user_id: str | None,
    org_id: str, started: float,
) -> CopilotAnswer:
    duration_ms = int((time.perf_counter() - started) * 1000)

    response = AIResponse(
        org_id=org_id,
        case_id=case.id,
        user_id=user_id,
        mode=str(request.mode),
        question=request.question,
        answer=answer_text,
        answer_type=answer_type,
        confidence=confidence,
        sections=sections,
        generator=generator,
        model_id=model_id,
        retrieval_record_id=result.record_id,
        safety=safety_report.as_dict(),
        duration_ms=duration_ms,
        created_at=datetime.now(timezone.utc),
    )
    db.add(response)
    db.flush()

    for snip in citations:
        db.add(
            Citation(
                ai_response_id=response.id,
                chunk_id=snip["chunkId"],
                document_id=snip["documentId"],
                document_name=snip["documentName"],
                page=snip["page"],
                bbox=snip.get("bbox"),
                quote=snip["text"][:1200],
                relevance=snip["score"],
                rank=snip["rank"],
            )
        )

    if result.record_id:
        from app.db.models import RetrievalRecord

        record = db.get(RetrievalRecord, result.record_id)
        if record:
            record.ai_response_id = response.id

    db.flush()

    return CopilotAnswer(
        id=response.id,
        mode=str(request.mode),
        question=request.question,
        answer=answer_text,
        answer_type=answer_type,
        confidence=confidence,
        sections=sections,
        citations=[
            {
                "id": snip["chunkId"],
                "chunkId": snip["chunkId"],
                "documentId": snip["documentId"],
                "documentName": snip["documentName"],
                "page": snip["page"],
                "bbox": snip.get("bbox"),
                "sectionPath": snip.get("sectionPath"),
                "quote": snip["text"][:600],
                "relevance": snip["score"],
                "rank": snip["rank"],
                "label": snip["label"],
            }
            for snip in citations
        ],
        retrieval={
            "recordId": result.record_id,
            "mode": result.mode,
            "query": plan.query,
            "normalisedQuery": result.normalised_query,
            "candidateCount": result.candidate_count,
            "returnedCount": len(result.results),
            "threshold": result.threshold,
            "embeddingModel": result.embedding_model,
            "durationMs": result.duration_ms,
            "trace": [s.as_trace() for s in result.results],
        },
        safety=safety_report.as_dict(),
        generator=generator,
        model_id=model_id,
        duration_ms=duration_ms,
    )

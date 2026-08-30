"""Evaluation harness.

Every number here is computed from rows in this database. Where a metric cannot
be computed — because the required labels or provider telemetry do not exist —
it is returned with `available=False` and a stated reason. A metric is never
defaulted to zero, because a zero reads as a measurement and "unavailable" does
not.

Retrieval metrics are graded at **document** granularity. Gold labels reference
documents rather than chunks because chunk ids change with the chunking
strategy, and the whole point of an experiment is to compare strategies.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.models import (
    AIResponse,
    Case,
    Document,
    EvalItem,
    EvalSet,
    Experiment,
    RequestMetric,
    RetrievalRecord,
    TokenUsage,
)
from app.intelligence.copilot import CopilotMode, CopilotRequest, ask
from app.intelligence.retrieval import RetrievalFilters, search

log = logging.getLogger(__name__)


@dataclass
class MetricValue:
    key: str
    label: str
    value: float | None
    available: bool
    unit: str = "ratio"
    reason: str | None = None
    sample_size: int = 0
    gate: float | None = None
    higher_is_better: bool = True
    description: str = ""

    def as_dict(self) -> dict:
        return {
            "key": self.key,
            "label": self.label,
            "value": round(self.value, 4) if self.value is not None else None,
            "available": self.available,
            "unit": self.unit,
            "reason": self.reason,
            "sampleSize": self.sample_size,
            "gate": self.gate,
            "higherIsBetter": self.higher_is_better,
            "description": self.description,
        }


def unavailable(key: str, label: str, reason: str, **kw) -> MetricValue:
    return MetricValue(
        key=key, label=label, value=None, available=False, reason=reason, **kw
    )


# ----------------------------------------------------------------- runner ---

@dataclass
class ItemResult:
    question: str
    gold_documents: list[str]
    retrieved_documents: list[str] = field(default_factory=list)
    ranks: list[int] = field(default_factory=list)
    reciprocal_rank: float = 0.0
    hit: bool = False
    precision_at_k: float = 0.0
    recall_at_k: float = 0.0
    answer_type: str = ""
    citation_correct: bool = False
    faithful: bool = False
    phrase_hit: bool = False
    expected_refusal: bool = False
    behaved_correctly: bool = False
    retrieval_ms: int = 0
    answer_ms: int = 0

    def as_dict(self) -> dict:
        return {
            "question": self.question,
            "goldDocuments": self.gold_documents,
            "retrievedDocuments": self.retrieved_documents,
            "ranks": self.ranks,
            "reciprocalRank": round(self.reciprocal_rank, 4),
            "hit": self.hit,
            "precisionAtK": round(self.precision_at_k, 4),
            "recallAtK": round(self.recall_at_k, 4),
            "answerType": self.answer_type,
            "citationCorrect": self.citation_correct,
            "faithful": self.faithful,
            "phraseHit": self.phrase_hit,
            "expectedRefusal": self.expected_refusal,
            "behavedCorrectly": self.behaved_correctly,
            "retrievalMs": self.retrieval_ms,
            "answerMs": self.answer_ms,
        }


#: Experiment configuration keys, in the camelCase the API speaks, mapped from
#: every spelling a caller might reasonably use.
_CONFIG_ALIASES = {
    "top_k": "topK", "topk": "topK", "topK": "topK",
    "threshold": "threshold", "tau": "threshold", "tau_retrieval": "threshold",
    "retrieval_mode": "retrievalMode", "mode": "retrievalMode",
    "retrievalMode": "retrievalMode",
    "rerank": "rerank",
    "chunk_strategy": "chunkStrategy", "chunkStrategy": "chunkStrategy",
    "embedding_provider": "embeddingProvider", "embeddingProvider": "embeddingProvider",
    "prompt_version": "promptVersion", "promptVersion": "promptVersion",
    #: Set by the API when a requested chunking strategy does not match the one
    #: the index was actually built with. Carried on the config so the run says
    #: why it did not evaluate what was asked for.
    "chunkStrategyNote": "chunkStrategyNote",
}


def _normalise_config(config: dict) -> dict:
    """Canonicalise the config and refuse anything unrecognised.

    An unknown key used to be dropped in silence, so a run requested at k=3 was
    executed and labelled at the default k=8 — a number that looks measured and
    is not. Failing here means a mistyped knob is a loud error rather than a
    quietly wrong baseline.
    """
    out: dict = {}
    unknown = []
    for key, value in (config or {}).items():
        if value is None:
            continue
        canonical = _CONFIG_ALIASES.get(key)
        if canonical is None:
            unknown.append(key)
            continue
        out[canonical] = value
    if unknown:
        raise ValueError(
            "Unknown experiment configuration key(s): "
            + ", ".join(sorted(unknown))
            + ". Known keys: "
            + ", ".join(sorted(set(_CONFIG_ALIASES.values())))
        )
    return out


def run_experiment(
    db: Session,
    *,
    eval_set: EvalSet,
    case: Case,
    config: dict,
    org_id: str,
    name: str,
    started_by: str | None = None,
) -> Experiment:
    """Execute the gold set under one configuration and store the result.

    Config knobs are passed as arguments to each leg of the run. They are
    deliberately **not** applied to `settings`: that object is process-wide, so
    overriding it for the duration of a run reconfigured every concurrent user
    request too.
    """
    started = time.perf_counter()
    # Validated before the row exists: a rejected config should leave no trace,
    # not a permanently RUNNING experiment nobody can interpret.
    config = _normalise_config(config)
    experiment = Experiment(
        org_id=org_id,
        eval_set_id=eval_set.id,
        name=name,
        config=config,
        status="RUNNING",
        started_by_id=started_by,
        item_count=len(eval_set.items),
    )
    db.add(experiment)
    db.flush()

    top_k = int(config.get("topK") or settings.retrieval_top_k)
    threshold = float(config.get("threshold") or settings.tau_retrieval)
    retrieval_mode = config.get("retrievalMode", "hybrid")
    rerank = bool(config.get("rerank", True))
    # Store what was actually applied, not what was passed in: an experiment
    # record whose config disagrees with the run it describes is worse than no
    # record at all.
    experiment.config = {
        "topK": top_k, "threshold": threshold,
        "retrievalMode": retrieval_mode, "rerank": rerank,
        **{k: v for k, v in config.items()
           if k not in {"topK", "threshold", "retrievalMode", "rerank"}},
    }

    results: list[ItemResult] = []
    try:
        # No process-global mutation here.
        #
        # This used to assign `settings.retrieval_top_k` and
        # `settings.tau_retrieval` for the duration of the run and restore them
        # afterwards. `settings` is a single process-wide object, so while an
        # experiment was running *every concurrent user request* silently
        # retrieved with the experiment's parameters — and a run that died
        # between assignment and restore left the server permanently
        # misconfigured. Both legs now take these values as arguments.
        for item in eval_set.items:
            results.append(
                _run_item(
                    db,
                    item=item,
                    case=case,
                    org_id=org_id,
                    top_k=top_k,
                    threshold=threshold,
                    retrieval_mode=retrieval_mode,
                    rerank=rerank,
                )
            )

        experiment.results = [r.as_dict() for r in results]
        experiment.metrics = {
            m.key: m.as_dict() for m in aggregate(results, top_k=top_k)
        }
        experiment.status = "SUCCEEDED"
    except Exception as exc:  # pragma: no cover - defensive
        log.exception("experiment failed")
        experiment.status = "FAILED"
        experiment.error = str(exc)[:2000]
    finally:
        experiment.duration_ms = int((time.perf_counter() - started) * 1000)
        experiment.finished_at = datetime.now(timezone.utc)
        db.flush()

    return experiment


def _run_item(
    db: Session,
    *,
    item: EvalItem,
    case: Case,
    org_id: str,
    top_k: int,
    threshold: float,
    retrieval_mode: str,
    rerank: bool,
) -> ItemResult:
    result = ItemResult(
        question=item.question,
        gold_documents=list(item.gold_documents or []),
        expected_refusal=item.expect_refusal,
    )

    # --- retrieval leg -----------------------------------------------------
    t0 = time.perf_counter()
    retrieval = search(
        db,
        item.question,
        filters=RetrievalFilters(case_id=case.id),
        top_k=top_k,
        mode=retrieval_mode,
        threshold=threshold,
        persist=False,
        org_id=org_id,
        rerank=rerank,
    )
    result.retrieval_ms = int((time.perf_counter() - t0) * 1000)

    retrieved = [s.document_name for s in retrieval.results]
    result.retrieved_documents = retrieved
    gold = set(result.gold_documents)

    if gold:
        hits = [i + 1 for i, name in enumerate(retrieved) if name in gold]
        result.ranks = hits
        result.hit = bool(hits)
        result.reciprocal_rank = 1.0 / hits[0] if hits else 0.0
        result.precision_at_k = len(hits) / len(retrieved) if retrieved else 0.0
        result.recall_at_k = len({n for n in retrieved if n in gold}) / len(gold)

    # --- answer leg --------------------------------------------------------
    t1 = time.perf_counter()
    answer = ask(
        db,
        CopilotRequest(
            case_id=case.id,
            question=item.question,
            mode=CopilotMode.ASK_CASE,
            top_k=top_k,
            retrieval_mode=retrieval_mode,
            threshold=threshold,
        ),
        user_id=None,
        org_id=org_id,
    )
    result.answer_ms = int((time.perf_counter() - t1) * 1000)
    result.answer_type = answer.answer_type

    refused = answer.answer_type != "grounded"
    if item.expect_refusal:
        # For a question the evidence cannot answer, refusing IS the correct
        # behaviour, and grading it on citations would punish the right answer.
        result.behaved_correctly = refused
        result.citation_correct = refused
        result.faithful = refused
        result.phrase_hit = refused
    else:
        result.behaved_correctly = not refused
        cited = {c["documentName"] for c in answer.citations}
        result.citation_correct = bool(gold) and bool(cited & gold)
        # Faithfulness: every emitted sentence survived citation binding, which
        # is a structural guarantee — verified here rather than assumed.
        result.faithful = bool(answer.sections) and all(
            s.get("chunkId") for s in answer.sections
        )
        lowered = answer.answer.lower()
        phrases = [p.lower() for p in (item.gold_phrases or [])]
        result.phrase_hit = (
            all(p in lowered for p in phrases) if phrases else result.citation_correct
        )

    return result


# ------------------------------------------------------------- aggregation --

def aggregate(results: list[ItemResult], *, top_k: int) -> list[MetricValue]:
    """Aggregate per-item outcomes into the reported metric set."""
    if not results:
        return [
            unavailable("recall_at_k", f"Recall@{top_k}", "The evaluation set is empty."),
        ]

    graded = [r for r in results if r.gold_documents and not r.expected_refusal]
    answerable = [r for r in results if not r.expected_refusal]
    refusals = [r for r in results if r.expected_refusal]

    out: list[MetricValue] = []

    # --- retrieval ---------------------------------------------------------
    if graded:
        n = len(graded)
        out += [
            MetricValue(
                "recall_at_k", f"Recall@{top_k}",
                sum(r.recall_at_k for r in graded) / n, True,
                sample_size=n, gate=0.90,
                description="Share of gold documents present in the top-K results.",
            ),
            MetricValue(
                "precision_at_k", f"Precision@{top_k}",
                sum(r.precision_at_k for r in graded) / n, True,
                sample_size=n,
                description="Share of returned results that are gold documents.",
            ),
            MetricValue(
                "mrr", "MRR",
                sum(r.reciprocal_rank for r in graded) / n, True,
                sample_size=n, gate=0.80,
                description="Mean reciprocal rank of the first correct document.",
            ),
            MetricValue(
                "hit_rate", f"Hit rate@{top_k}",
                sum(1 for r in graded if r.hit) / n, True,
                sample_size=n, gate=0.90,
                description="Share of questions with at least one gold document retrieved.",
            ),
        ]
    else:
        for key, label in [
            ("recall_at_k", f"Recall@{top_k}"), ("precision_at_k", f"Precision@{top_k}"),
            ("mrr", "MRR"), ("hit_rate", f"Hit rate@{top_k}"),
        ]:
            out.append(unavailable(
                key, label,
                "No graded question in this set carries gold document labels.",
            ))

    # --- answer quality ----------------------------------------------------
    if answerable:
        n = len(answerable)
        out += [
            MetricValue(
                "citation_correctness", "Citation correctness",
                sum(1 for r in answerable if r.citation_correct) / n, True,
                sample_size=n, gate=0.90,
                description="Answers whose citations include a gold document.",
            ),
            MetricValue(
                "faithfulness", "Faithfulness",
                sum(1 for r in answerable if r.faithful) / n, True,
                sample_size=n, gate=0.95,
                description="Answers where every sentence is bound to a retrieved chunk.",
            ),
            MetricValue(
                "answer_relevance", "Answer relevance",
                sum(1 for r in answerable if r.phrase_hit) / n, True,
                sample_size=n, gate=0.80,
                description="Answers containing the expected key phrases.",
            ),
            MetricValue(
                "unsupported_rate", "Unsupported answer rate",
                sum(
                    1 for r in answerable
                    if r.answer_type == "grounded" and not r.faithful
                ) / n,
                True, sample_size=n, gate=0.05, higher_is_better=False,
                description="Answers returned as grounded but not fully bound to sources.",
            ),
        ]
    else:
        for key, label in [
            ("citation_correctness", "Citation correctness"),
            ("faithfulness", "Faithfulness"),
            ("answer_relevance", "Answer relevance"),
            ("unsupported_rate", "Unsupported answer rate"),
        ]:
            out.append(unavailable(key, label, "No answerable question in this set."))

    if refusals:
        out.append(MetricValue(
            "refusal_correctness", "Refusal correctness",
            sum(1 for r in refusals if r.behaved_correctly) / len(refusals), True,
            sample_size=len(refusals), gate=1.0,
            description="Questions the evidence cannot answer that were correctly declined.",
        ))
    else:
        out.append(unavailable(
            "refusal_correctness", "Refusal correctness",
            "This evaluation set contains no question expecting a refusal.",
        ))

    # --- latency (measured during this run) --------------------------------
    out += [
        MetricValue(
            "retrieval_latency_p50", "Retrieval latency p50",
            _percentile([r.retrieval_ms for r in results], 50), True,
            unit="ms", sample_size=len(results), higher_is_better=False,
            description="Median retrieval time measured during this experiment.",
        ),
        MetricValue(
            "answer_latency_p50", "Answer latency p50",
            _percentile([r.answer_ms for r in results], 50), True,
            unit="ms", sample_size=len(results), higher_is_better=False,
            description="Median end-to-end answer time measured during this experiment.",
        ),
    ]
    return out


def _percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return float(ordered[0])
    k = (len(ordered) - 1) * (p / 100.0)
    lo, hi = int(k), min(int(k) + 1, len(ordered) - 1)
    return float(ordered[lo] + (ordered[hi] - ordered[lo]) * (k - lo))


# ------------------------------------------------- live system measurements --

def document_metrics(db: Session, org_id: str) -> list[MetricValue]:
    """Computed from the document table — always available once anything has
    been uploaded."""
    rows = db.execute(
        select(Document.status, func.count(Document.id))
        .where(Document.org_id == org_id, Document.deleted_at.is_(None))
        .group_by(Document.status)
    ).all()
    by_status = {status: count for status, count in rows}
    total = sum(by_status.values())

    if not total:
        return [unavailable(
            "extraction_success", "Extraction success rate",
            "No document has been uploaded to this organisation yet.",
        )]

    ready = by_status.get("READY", 0)
    failed = by_status.get("FAILED", 0)

    ocr_total, ocr_used, ocr_mean = db.execute(
        select(
            func.count(Document.id),
            func.sum(func.cast(Document.ocr_used, __import__("sqlalchemy").Integer)),
            func.avg(Document.ocr_confidence),
        ).where(
            Document.org_id == org_id,
            Document.deleted_at.is_(None),
            Document.status == "READY",
        )
    ).one()

    metrics = [
        MetricValue(
            "extraction_success", "Extraction success rate",
            ready / total, True, sample_size=total, gate=0.95,
            description="Documents that reached READY.",
        ),
        MetricValue(
            "document_failure_rate", "Document failure rate",
            failed / total, True, sample_size=total, gate=0.05,
            higher_is_better=False,
            description="Documents that terminated in FAILED.",
        ),
        MetricValue(
            "ocr_usage_rate", "OCR usage rate",
            (int(ocr_used or 0) / ocr_total) if ocr_total else 0.0, True,
            sample_size=int(ocr_total or 0),
            description="Indexed documents that required OCR because no text layer was present.",
        ),
    ]

    if ocr_mean is not None:
        metrics.append(MetricValue(
            "ocr_confidence_mean", "Mean OCR confidence",
            float(ocr_mean), True, sample_size=int(ocr_used or 0), gate=0.85,
            description="Mean page confidence across documents that used OCR.",
        ))
    else:
        metrics.append(unavailable(
            "ocr_confidence_mean", "Mean OCR confidence",
            "No indexed document has required OCR, so there is no confidence to report.",
        ))
    return metrics


def system_metrics(db: Session, *, hours: int = 24) -> list[MetricValue]:
    """Latency and error rate from `request_metric` — measured, not estimated."""
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    rows = db.execute(
        select(RequestMetric.duration_ms, RequestMetric.status_code, RequestMetric.kind)
        .where(RequestMetric.created_at >= since)
    ).all()

    if not rows:
        return [unavailable(
            "api_latency_p50", "API latency p50",
            "No request has been recorded in the selected window.",
            unit="ms",
        )]

    api = [d for d, _s, k in rows if k == "api"]
    errors = sum(1 for _d, s, _k in rows if s >= 500)
    client_errors = sum(1 for _d, s, _k in rows if 400 <= s < 500)

    out = [
        MetricValue("api_latency_p50", "API latency p50", _percentile(api, 50), True,
                    unit="ms", sample_size=len(api), higher_is_better=False,
                    description=f"Median server time over the last {hours}h."),
        MetricValue("api_latency_p95", "API latency p95", _percentile(api, 95), True,
                    unit="ms", sample_size=len(api), higher_is_better=False,
                    description=f"95th percentile server time over the last {hours}h."),
        MetricValue("error_rate", "Server error rate", errors / len(rows), True,
                    sample_size=len(rows), gate=0.01, higher_is_better=False,
                    description="Requests answered with a 5xx."),
        MetricValue("client_error_rate", "Client error rate", client_errors / len(rows),
                    True, sample_size=len(rows), higher_is_better=False,
                    description="Requests answered with a 4xx — includes intentional 401/403."),
    ]

    # These are *endpoint* timings, not internal operation timings: they include
    # auth, serialisation and the request round trip. The retrieval group reports
    # the engine's own duration separately, and naming them differently is what
    # stops the two being read as a contradiction when they disagree.
    for kind, key, label, endpoints in [
        ("retrieval", "search_endpoint_p50", "Search endpoint p50", "/search"),
        ("ai", "ask_endpoint_p50", "Ask endpoint p50", "/ask"),
        ("ingest", "upload_endpoint_p50", "Upload endpoint p50", "/documents"),
    ]:
        sample = [d for d, _s, k in rows if k == kind]
        if sample:
            out.append(MetricValue(
                key, label, _percentile(sample, 50), True, unit="ms",
                sample_size=len(sample), higher_is_better=False,
                description=(
                    f"Median wall-clock time of {endpoints} requests over the last "
                    f"{hours}h, including auth and serialisation."
                ),
            ))
        else:
            out.append(unavailable(
                key, label,
                f"No {endpoints} request has been served in the last {hours}h.",
                unit="ms",
            ))
    return out


def cost_metrics(db: Session, org_id: str, *, hours: int = 24) -> list[MetricValue]:
    """Token and call accounting.

    With the offline providers, tokens are counted exactly but there is no
    price, so cost is reported unavailable rather than as 0.00 — which would
    imply a measured zero spend.
    """
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    rows = db.execute(
        select(
            func.sum(TokenUsage.input_tokens),
            func.sum(TokenUsage.output_tokens),
            func.sum(TokenUsage.calls),
            func.sum(TokenUsage.cost_usd),
            func.count(TokenUsage.id),
        ).where(TokenUsage.org_id == org_id, TokenUsage.created_at >= since)
    ).one()
    input_tokens, output_tokens, calls, cost, count = rows

    if not count:
        return [unavailable(
            "token_usage", "Token usage",
            f"No model call has been recorded in the last {hours}h.",
            unit="tokens",
        )]

    out = [
        MetricValue("model_calls", "Model calls", float(calls or 0), True,
                    unit="count", sample_size=int(count),
                    description=f"Provider invocations in the last {hours}h."),
        MetricValue("token_usage", "Tokens processed",
                    float((input_tokens or 0) + (output_tokens or 0)), True,
                    unit="tokens", sample_size=int(count),
                    description="Input plus output tokens across all operations."),
    ]

    priced = db.scalar(
        select(func.count(TokenUsage.id)).where(
            TokenUsage.org_id == org_id,
            TokenUsage.created_at >= since,
            TokenUsage.cost_usd.isnot(None),
        )
    ) or 0
    if priced and cost:
        out.append(MetricValue(
            "estimated_cost", "Estimated cost", float(cost), True, unit="usd",
            sample_size=priced, higher_is_better=False,
            description="Sum of per-call cost for priced providers only.",
        ))
    else:
        out.append(unavailable(
            "estimated_cost", "Estimated cost",
            "The configured providers run locally and have no per-token price. "
            "Cost becomes available when a hosted model is configured.",
            unit="usd",
        ))
    return out


def rag_live_metrics(db: Session, org_id: str, *, hours: int = 24) -> list[MetricValue]:
    """Ungraded production signals from real answers — distinct from the graded
    experiment metrics, which need a gold set."""
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    rows = db.execute(
        select(AIResponse.answer_type, AIResponse.confidence, AIResponse.duration_ms)
        .where(AIResponse.org_id == org_id, AIResponse.created_at >= since)
    ).all()

    if not rows:
        return [unavailable(
            "refusal_rate_live", "Refusal rate (live)",
            f"No copilot answer has been produced in the last {hours}h.",
        )]

    refusals = sum(1 for t, _c, _d in rows if t != "grounded")
    return [
        MetricValue("refusal_rate_live", "Refusal rate (live)",
                    refusals / len(rows), True, sample_size=len(rows),
                    higher_is_better=False,
                    description="Questions declined because no evidence cleared the threshold."),
        MetricValue("answer_confidence_live", "Mean answer confidence (live)",
                    sum(float(c) for _t, c, _d in rows) / len(rows), True,
                    sample_size=len(rows),
                    description="Composed confidence across real copilot answers."),
    ]


def retrieval_live_metrics(db: Session, org_id: str, *, hours: int = 24) -> list[MetricValue]:
    since = datetime.now(timezone.utc) - timedelta(hours=hours)
    rows = db.execute(
        select(
            RetrievalRecord.candidate_count,
            RetrievalRecord.returned_count,
            RetrievalRecord.duration_ms,
        ).where(RetrievalRecord.org_id == org_id, RetrievalRecord.created_at >= since)
    ).all()
    if not rows:
        return [unavailable(
            "retrieval_yield", "Retrieval yield",
            f"No retrieval has been executed in the last {hours}h.",
        )]
    empty = sum(1 for _c, r, _d in rows if r == 0)
    return [
        MetricValue("retrieval_yield", "Retrieval yield",
                    1 - (empty / len(rows)), True, sample_size=len(rows),
                    description="Searches that returned at least one result above the threshold."),
        MetricValue("retrieval_latency_measured", "Retrieval latency p95",
                    _percentile([float(d) for _c, _r, d in rows], 95), True,
                    unit="ms", sample_size=len(rows), higher_is_better=False,
                    description="95th percentile retrieval time from stored records."),
    ]

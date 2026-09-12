"""Evaluation lab: metrics, gold sets and experiment comparison."""

from __future__ import annotations

import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import Field
from sqlalchemy import select

from app.api.deps import DbSession, Principal, require
from app.core.config import settings
from app.core.permissions import Permission
from app.db.models import Case, EvalItem, EvalSet, Experiment
from app.intelligence import evaluation
from app.schemas import Schema, UserRef
from app.services import events

router = APIRouter(tags=["evaluation"])


class EvalItemOut(Schema):
    id: str
    question: str
    gold_documents: list[str]
    gold_phrases: list[str]
    expect_refusal: bool
    category: str | None
    notes: str | None


class EvalSetOut(Schema):
    id: str
    name: str
    description: str | None
    case_id: str | None
    is_default: bool
    item_count: int
    items: list[EvalItemOut] = Field(default_factory=list)


class ExperimentConfig(Schema):
    chunk_strategy: str | None = None
    embedding_provider: str | None = None
    retrieval_mode: str = "hybrid"
    top_k: int = Field(default=8, ge=1, le=25)
    rerank: bool = True
    threshold: float | None = Field(default=None, ge=0, le=1)
    prompt_version: str | None = None


class ExperimentRequest(Schema):
    name: str = Field(min_length=2, max_length=160)
    eval_set_id: str | None = None
    case_id: str | None = None
    config: ExperimentConfig = Field(default_factory=ExperimentConfig)


class ExperimentOut(Schema):
    id: str
    name: str
    eval_set_id: str | None
    config: dict
    status: str
    metrics: dict
    results: list[dict]
    item_count: int
    duration_ms: int
    error: str | None
    created_at: datetime
    finished_at: datetime | None


def _set_out(s: EvalSet, *, with_items: bool = False) -> EvalSetOut:
    return EvalSetOut(
        id=s.id, name=s.name, description=s.description, case_id=s.case_id,
        is_default=s.is_default, item_count=len(s.items),
        items=[EvalItemOut.model_validate(i) for i in s.items] if with_items else [],
    )


# ---------------------------------------------------------------- metrics --

@router.get("/lab/metrics")
def lab_metrics(
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
    hours: int = Query(default=24, ge=1, le=720),
):
    """Live, measured metrics grouped by family.

    Nothing here is estimated. A metric that cannot be computed is returned with
    `available: false` and the reason it is missing, so an empty system reads as
    "not measured yet" rather than "scored zero".
    """
    groups = {
        "document": evaluation.document_metrics(db, principal.org_id),
        "retrieval": evaluation.retrieval_live_metrics(db, principal.org_id, hours=hours),
        "rag": evaluation.rag_live_metrics(db, principal.org_id, hours=hours),
        "system": evaluation.system_metrics(db, hours=hours),
        "cost": evaluation.cost_metrics(db, principal.org_id, hours=hours),
    }
    return {
        "windowHours": hours,
        "generatedAt": datetime.now().isoformat(),
        "groups": {k: [m.as_dict() for m in v] for k, v in groups.items()},
        "note": (
            "Graded retrieval and answer-quality metrics (Recall@K, MRR, "
            "faithfulness) require a labelled evaluation set and are produced by "
            "running an experiment."
        ),
    }


# -------------------------------------------------------------- eval sets --

@router.get("/lab/eval-sets", response_model=list[EvalSetOut])
def list_eval_sets(
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
):
    rows = db.scalars(select(EvalSet).where(EvalSet.org_id == principal.org_id)).all()
    return [_set_out(s) for s in rows]


@router.get("/lab/eval-sets/{set_id}", response_model=EvalSetOut)
def get_eval_set(
    set_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
):
    row = db.get(EvalSet, set_id)
    if row is None or row.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Evaluation set not found")
    return _set_out(row, with_items=True)


# ------------------------------------------------------------ experiments --

@router.get("/experiments", response_model=list[ExperimentOut])
def list_experiments(
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
    limit: int = Query(default=25, ge=1, le=100),
):
    rows = db.scalars(
        select(Experiment)
        .where(Experiment.org_id == principal.org_id)
        .order_by(Experiment.created_at.desc())
        .limit(limit)
    ).all()
    # The per-question detail is large; the list view carries metrics only.
    return [
        ExperimentOut(
            id=e.id, name=e.name, eval_set_id=e.eval_set_id, config=e.config,
            status=e.status, metrics=e.metrics, results=[], item_count=e.item_count,
            duration_ms=e.duration_ms, error=e.error, created_at=e.created_at,
            finished_at=e.finished_at,
        )
        for e in rows
    ]


@router.get("/experiments/{experiment_id}", response_model=ExperimentOut)
def get_experiment(
    experiment_id: str,
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
):
    row = db.get(Experiment, experiment_id)
    if row is None or row.org_id != principal.org_id:
        raise HTTPException(status_code=404, detail="Experiment not found")
    return ExperimentOut.model_validate(row)


@router.post("/experiments", response_model=ExperimentOut, status_code=201)
def run_experiment(
    payload: ExperimentRequest,
    db: DbSession,
    principal: Principal = Depends(require(Permission.AI_INVOKE)),
):
    """Run the gold set under one configuration.

    Runs synchronously: an evaluation set is small (tens of questions) and a
    caller comparing two configurations wants the answer now, not a job id.
    Re-chunking is *not* triggered here - changing `chunkStrategy` requires a
    reindex, so the endpoint reports that rather than silently evaluating the
    existing index under a label it does not match.
    """
    eval_set = _resolve_eval_set(db, principal, payload.eval_set_id)
    case = _resolve_case(db, principal, payload.case_id or eval_set.case_id)

    config = payload.config.model_dump(by_alias=True, exclude_none=True)
    config.setdefault("topK", settings.eval_default_top_k)

    requested_strategy = config.get("chunkStrategy")
    if requested_strategy and requested_strategy != settings.chunk_strategy:
        config["chunkStrategyNote"] = (
            f"Index was built with '{settings.chunk_strategy}'. Reindex the case "
            f"with ECI_CHUNK_STRATEGY={requested_strategy} to evaluate it."
        )
        config["chunkStrategy"] = settings.chunk_strategy

    try:
        experiment = evaluation.run_experiment(
            db,
            eval_set=eval_set,
            case=case,
            config=config,
            org_id=principal.org_id,
            name=payload.name,
            started_by=principal.id,
        )
    except ValueError as exc:
        # An unrecognised knob is the caller's mistake, not a server fault, and
        # it must not produce a run labelled with settings it never applied.
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    events.audit(
        db,
        action="LAB.EXPERIMENT_RUN",
        org_id=principal.org_id,
        actor_id=principal.id,
        actor_label=principal.label,
        resource_type="experiment",
        resource_id=experiment.id,
        detail={"config": config, "status": experiment.status},
    )
    db.commit()
    db.refresh(experiment)
    return ExperimentOut.model_validate(experiment)


@router.post("/experiments/compare")
def compare_experiments(
    ids: list[str],
    db: DbSession,
    principal: Principal = Depends(require(Permission.OPS_READ)),
):
    """Align two or more experiments on their shared metric keys.

    Only metrics that are `available` in *every* run are comparable; the rest
    are listed separately so a missing number is never silently read as a
    regression.
    """
    if len(ids) < 2:
        raise HTTPException(status_code=422, detail="Provide at least two experiment ids")

    rows = db.scalars(
        select(Experiment).where(
            Experiment.id.in_(ids), Experiment.org_id == principal.org_id
        )
    ).all()
    if len(rows) < 2:
        raise HTTPException(status_code=404, detail="Experiments not found")

    keys: set[str] | None = None
    for e in rows:
        available = {k for k, m in (e.metrics or {}).items() if m.get("available")}
        keys = available if keys is None else (keys & available)

    comparable = sorted(keys or set())
    incomparable = sorted(
        {k for e in rows for k in (e.metrics or {})} - set(comparable)
    )

    return {
        "experiments": [
            {
                "id": e.id, "name": e.name, "config": e.config,
                "status": e.status, "itemCount": e.item_count,
                "durationMs": e.duration_ms,
            }
            for e in rows
        ],
        "comparable": [
            {
                "key": key,
                "label": _shared_label(rows, key),
                "unit": rows[0].metrics[key].get("unit", "ratio"),
                "higherIsBetter": rows[0].metrics[key].get("higherIsBetter", True),
                "values": {e.id: e.metrics[key]["value"] for e in rows},
                #: per-run labels, present only where the runs disagree
                "labels": (
                    {e.id: e.metrics[key]["label"] for e in rows}
                    if len({e.metrics[key]["label"] for e in rows}) > 1
                    else None
                ),
            }
            for key in comparable
        ],
        "incomparable": incomparable,
    }


def _shared_label(rows: list[Experiment], key: str) -> str:
    """The row label for a metric measured across several runs.

    Recall@K carries K in its label, so two runs with different top-k produce
    two different labels for the same key. Borrowing the first run's label would
    print `Recall@8` over a column that actually measured `Recall@3`, so the
    parameter is replaced by `K` and the real values are exposed per run in
    `labels` for the UI to show against each column.
    """
    labels = {e.metrics[key]["label"] for e in rows}
    if len(labels) == 1:
        return labels.pop()
    return re.sub(r"@\d+", "@K", rows[0].metrics[key]["label"])


def _resolve_eval_set(db, principal, set_id: str | None) -> EvalSet:
    if set_id:
        row = db.get(EvalSet, set_id)
        if row is None or row.org_id != principal.org_id:
            raise HTTPException(status_code=404, detail="Evaluation set not found")
        return row
    row = db.scalar(
        select(EvalSet)
        .where(EvalSet.org_id == principal.org_id)
        .order_by(EvalSet.is_default.desc(), EvalSet.created_at)
    )
    if row is None:
        raise HTTPException(
            status_code=409,
            detail=(
                "No evaluation set exists. Run the seed script to create the "
                "default gold set before running an experiment."
            ),
        )
    return row


def _resolve_case(db, principal, case_id: str | None) -> Case:
    if case_id:
        row = db.get(Case, case_id)
        if row is None or row.org_id != principal.org_id:
            raise HTTPException(status_code=404, detail="Case not found")
        return row
    row = db.scalar(
        select(Case).where(Case.org_id == principal.org_id).order_by(Case.created_at)
    )
    if row is None:
        raise HTTPException(status_code=409, detail="No case is available to evaluate against")
    return row

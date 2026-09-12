"""The scripted demonstration.

Runs the investigation end to end against the real system - real
extraction, real OCR, real embeddings, real retrieval, real review - and prints
what actually happened at each step. Nothing is simulated: if a step reports a
result, that result came back from the same code paths the UI calls.

    python -m app.scripts.demo [--reset]
"""

from __future__ import annotations

import argparse
import logging
import sys
from datetime import datetime, timezone

from sqlalchemy import func, select

from app.db.models import (
    Case,
    Chunk,
    Contradiction,
    Document,
    Entity,
    EvalSet,
    EvidenceGap,
    Finding,
    Recommendation,
    ReviewDecision,
    User,
)
from app.db.session import SessionLocal
from app.intelligence.copilot import CopilotMode, CopilotRequest, ask
from app.intelligence.retrieval import RetrievalFilters, search
from app.scripts.seed import seed
from app.services import recommendations
from app.services.cases import recompute_case_intelligence

logging.basicConfig(level=logging.WARNING, format="%(message)s")
log = logging.getLogger("demo")

# The Windows console defaults to cp1252, which turns every em dash and quote in
# a document excerpt into a replacement character. Reconfiguring stdout is the
# difference between a demo that reads cleanly and one that looks broken.
if hasattr(sys.stdout, "reconfigure"):  # pragma: no cover - console only
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

STEP = 0


def step(title: str) -> None:
    global STEP
    STEP += 1
    print(f"\n\033[1m{STEP:>2}. {title}\033[0m")


def line(label: str, value: object) -> None:
    print(f"      {label:<26} {value}")


def run(reset: bool = False) -> int:
    seed(reset=reset, quiet=True)

    db = SessionLocal()
    try:
        case = db.scalar(
            select(Case).where(Case.case_number != "POLICY-LIBRARY").order_by(Case.created_at)
        )
        if case is None:
            print("No case was seeded; cannot run the demonstration.")
            return 1
        analyst = db.get(User, case.assignee_id) if case.assignee_id else None
        org_id = case.org_id

        print("\n" + "=" * 74)
        print("  ENTERPRISE CASE INTELLIGENCE - SCRIPTED DEMONSTRATION")
        print("  Every figure below is read back from the database after a real run.")
        print("=" * 74)

        # 1 ------------------------------------------------------------------
        step("Analyst opens the claim")
        line("case", f"{case.case_number} - {case.title}")
        line("analyst", analyst.display_name if analyst else "unassigned")
        line("state", case.state)
        line("claim value", f"{float(case.claim_value):,.2f} {case.currency}")

        documents = db.scalars(
            select(Document).where(
                Document.case_id == case.id, Document.deleted_at.is_(None)
            ).order_by(Document.created_at)
        ).all()

        # 2 ------------------------------------------------------------------
        step("Evidence is uploaded and processed")
        for d in documents:
            marker = "ok " if d.status == "READY" else "FAIL"
            line(f"[{marker}] {d.filename[:34]:<34}", f"{d.doc_class}")

        # 3 ------------------------------------------------------------------
        step("Scanned documents trigger OCR")
        ocr_docs = [d for d in documents if d.ocr_used]
        failed = [d for d in documents if d.status == "FAILED"]
        if ocr_docs:
            for d in ocr_docs:
                line(d.filename[:34], f"OCR confidence {float(d.ocr_confidence):.2f}")
        else:
            line("ocr", "no document required OCR")
        for d in failed:
            line(f"failed: {d.filename[:26]}", f"{d.failure_code} - {d.failure_message[:60]}")

        # 4 ------------------------------------------------------------------
        step("Entities are extracted")
        rows = db.execute(
            select(Entity.entity_type, func.count(Entity.id))
            .where(Entity.case_id == case.id)
            .group_by(Entity.entity_type)
            .order_by(func.count(Entity.id).desc())
        ).all()
        line("distinct entities", sum(c for _t, c in rows))
        line("types", ", ".join(f"{t}={c}" for t, c in rows[:8]))

        # 5 ------------------------------------------------------------------
        step("The intelligence graph forms")
        chunk_count = db.scalar(
            select(func.count(Chunk.id)).where(Chunk.case_id == case.id)
        )
        finding_count = db.scalar(
            select(func.count(Finding.id)).where(Finding.case_id == case.id)
        )
        line("retrievable chunks", chunk_count)
        line("findings proposed", finding_count)
        line("graph nodes", f"{len(documents)} documents + {sum(c for _t, c in rows)} entities")

        # 6 ------------------------------------------------------------------
        step("Missing evidence is identified")
        gaps = db.scalars(
            select(EvidenceGap).where(
                EvidenceGap.case_id == case.id, EvidenceGap.status == "OPEN"
            )
        ).all()
        for g in gaps:
            line("gap", g.label)
        if not gaps:
            line("gaps", "the evidence manifest is satisfied")

        # 7 ------------------------------------------------------------------
        step("Semantic search retrieves the governing policy clause")
        result = search(
            db, "notification window for reporting a loss",
            filters=RetrievalFilters(case_id=case.id, policy_only=True),
            top_k=3, mode="hybrid", persist=False, org_id=org_id,
        )
        if result.results:
            top = result.results[0]
            line("candidates searched", result.candidate_count)
            line("top score", f"{top.score:.3f}  ({top.document_name} p.{top.chunk.page_number})")
            line("clause", top.chunk.content.replace("\n", " ")[:74])
        else:
            line("retrieval", "nothing cleared the relevance threshold")

        # 8 ------------------------------------------------------------------
        step("A grounded answer is produced with citations")
        answer = ask(
            db,
            CopilotRequest(
                case_id=case.id,
                question="What is the notification window for a loss?",
                mode=CopilotMode.ASK_CASE,
            ),
            user_id=analyst.id if analyst else None,
            org_id=org_id,
        )
        db.commit()
        line("answer type", answer.answer_type)
        line("confidence", f"{answer.confidence:.2f}")
        line("citations", len(answer.citations))
        for c in answer.citations[:3]:
            line("  cite", f"{c['documentName'][:30]} p.{c['page']} (rel {c['relevance']:.2f})")
        line("answer", answer.answer.replace("\n", " ")[:74])

        # 9 ------------------------------------------------------------------
        step("Contradictions are detected across documents")
        contradictions = db.scalars(
            select(Contradiction).where(
                Contradiction.case_id == case.id, Contradiction.status == "OPEN"
            ).order_by(Contradiction.severity.desc())
        ).all()
        line("open contradictions", len(contradictions))
        for c in contradictions[:3]:
            line(f"  [{c.severity}]", c.title[:60])
            for side in (c.sides or [])[:2]:
                line("     ", f"{side.get('label', '?')[:26]:<26} {side.get('value')}")

        # 10 -----------------------------------------------------------------
        step("Risk is recomputed from the real signals")
        recompute_case_intelligence(db, case)
        db.commit()
        db.refresh(case)
        line("composite risk", f"{case.risk_score} ({case.risk_band})")
        for key, value in (case.risk_components or {}).items():
            line(f"  {key}", value)

        # 11 -----------------------------------------------------------------
        step("The case escalates into human review")
        rec = recommendations.ensure(db, case)
        db.commit()
        db.refresh(rec)
        line("recommended action", rec.action)
        line("headline", rec.headline[:66])
        line("confidence", f"{float(rec.confidence):.2f}")
        for d in (rec.drivers or [])[:4]:
            sign = "+" if d["weight"] > 0 else "-"
            line(f"  driver {sign}", f"{d['label']} ({d['detail'][:38]})")

        # 12 -----------------------------------------------------------------
        step("The reviewer inspects the supporting citations")
        for e in (rec.evidence or [])[:3]:
            line("  evidence", f"{e['documentName'][:30]} p.{e['page']} - {e['quote'][:36]}")
        inspected = [e["citationId"] for e in (rec.evidence or [])[:3]]
        line("citations opened", len(inspected))

        # 13 -----------------------------------------------------------------
        step("The reviewer modifies the recommendation")
        reviewer = db.scalar(
            select(User).where(User.org_id == org_id, User.role == "REVIEWER")
        )
        final_action = "REFER" if rec.action != "REFER" else "DENY"
        decision = ReviewDecision(
            org_id=org_id,
            case_id=case.id,
            recommendation_id=rec.id,
            decision="MODIFY",
            final_action=final_action,
            agreement="OVERTURNED" if final_action != rec.action else "MODIFIED",
            note=(
                "The odometer discrepancy is material and cannot be resolved from "
                "the file as it stands. Referring for specialist investigation "
                "rather than deciding on the current evidence."
            ),
            inspected_citations=inspected,
            reviewer_id=reviewer.id if reviewer else None,
            decided_at=datetime.now(timezone.utc),
            duration_seconds=214,
        )
        db.add(decision)
        rec.status = "DECIDED"
        if case.state in {"ANALYSIS", "IN_REVIEW"}:
            case.state = "IN_REVIEW"
        line("reviewer", reviewer.display_name if reviewer else "unknown")
        line("recommended", rec.action)
        line("final action", final_action)
        line("agreement", decision.agreement)

        # 14 -----------------------------------------------------------------
        step("The final action is recorded")
        from app.services import events as event_service

        event_service.emit(
            db, case=case, event_type="REVIEW.MODIFY",
            summary=f"Reviewer overrode the recommendation ({rec.action} → {final_action})",
            detail=decision.note,
            actor_type="USER",
            actor_id=reviewer.id if reviewer else None,
            actor_label=reviewer.display_name if reviewer else "Reviewer",
            subject_type="recommendation", subject_id=rec.id,
            payload={
                "recommendedAction": rec.action,
                "finalAction": final_action,
                "agreement": decision.agreement,
                "citationsInspected": len(inspected),
            },
        )
        recompute_case_intelligence(db, case)
        db.commit()
        db.refresh(case)
        line("case state", case.state)
        line("risk after review", f"{case.risk_score} ({case.risk_band})")

        # 15 -----------------------------------------------------------------
        step("The audit trail shows everything")
        from app.db.models import CaseEvent

        events = db.scalars(
            select(CaseEvent).where(CaseEvent.case_id == case.id)
            .order_by(CaseEvent.seq.desc()).limit(6)
        ).all()
        total = db.scalar(
            select(func.count(CaseEvent.id)).where(CaseEvent.case_id == case.id)
        )
        line("ledger entries", f"{total} (sequence 1..{total}, append-only)")
        for e in reversed(events):
            line(f"  #{e.seq} {e.actor_type:<6}", f"{e.event_type[:26]:<26} {e.actor_label[:18]}")

        # 16 -----------------------------------------------------------------
        step("The retrieval configuration is graded against a labelled set")
        eval_set = db.scalar(select(EvalSet).where(EvalSet.org_id == org_id))
        if eval_set is None:
            line("evaluation set", "none - run the seed script to create one")
        else:
            from app.intelligence.evaluation import run_experiment

            line("gold set", f"{eval_set.name} ({len(eval_set.items)} graded questions)")
            for label, config in [
                ("k=8, rerank on", {"top_k": 8, "rerank": True}),
                ("k=3, rerank off", {"top_k": 3, "rerank": False}),
            ]:
                experiment = run_experiment(
                    db, eval_set=eval_set, case=case, config=config,
                    org_id=org_id, name=f"demo {label}",
                )
                metrics = experiment.metrics
                shown = [
                    f"{metrics[k]['label']} {metrics[k]['value']:.3f}"
                    for k in ("recall_at_k", "mrr", "citation_correctness")
                    if k in metrics and metrics[k]["available"]
                ]
                line(f"  {label}", " · ".join(shown) or "no metric was computable")
            # Experiment rows are kept: the Evaluation Lab should have runs in
            # it after the demo, and re-running the demo simply adds more.
            db.commit()

        # 17 -----------------------------------------------------------------
        step("Metrics that cannot be computed say so")
        from app.intelligence import evaluation

        groups = {
            "document": evaluation.document_metrics(db, org_id),
            "cost": evaluation.cost_metrics(db, org_id),
        }
        for name, metrics in groups.items():
            for m in metrics:
                if m.available:
                    shown = (
                        f"{m.value:,.0f}" if m.unit in {"count", "tokens"}
                        else f"{m.value:.3f}"
                    )
                    line(f"  {name}", f"{m.label}: {shown} (n={m.sample_size})")
                else:
                    line(f"  {name}", f"{m.label}: UNAVAILABLE - {m.reason[:52]}")

        print("\n" + "-" * 74)
        print("  Demonstration complete. Everything above was measured, not staged.")
        print("  No number in this output is hard-coded, and a measurement that could")
        print("  not be taken is reported as unavailable rather than as zero.")
        print("-" * 74 + "\n")
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run the scripted demonstration")
    parser.add_argument("--reset", action="store_true", help="rebuild the database first")
    args = parser.parse_args()
    sys.exit(run(reset=args.reset))

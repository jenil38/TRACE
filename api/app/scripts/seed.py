"""Seed a demonstrable environment.

Generates *real* PDF/TXT/image files with PyMuPDF and pushes them through the
actual ingestion pipeline — extraction, chunking, embedding, entity extraction,
findings and contradiction detection all run for real. Nothing here is mocked.

    python -m app.scripts.seed [--reset]

All names, policies, registrations and amounts are fictional.
"""

from __future__ import annotations

import argparse
import hashlib
import logging
import sys
from datetime import datetime, timedelta, timezone

from app.core.config import settings
from app.core.security import hash_password
from app.db.models import Base, Case, Document, Organisation, User
from app.db.session import SessionLocal, engine, ensure_extensions
from app.services import events
from app.services.cases import next_case_number, recompute_case_intelligence
from app.services.pipeline import process_document

logging.basicConfig(level=logging.INFO, format="%(levelname)-7s seed | %(message)s")
log = logging.getLogger("seed")

PASSWORD = "Investigate2024"

USERS = [
    ("admin@northgate-assurance.test", "D. Vasquez", "ADMIN", 250000),
    ("priya@northgate-assurance.test", "P. Raghavan", "ANALYST", 25000),
    ("marcus@northgate-assurance.test", "M. Delaney", "REVIEWER", 100000),
    ("viewer@northgate-assurance.test", "S. Okonkwo", "READ_ONLY", 0),
]


# --------------------------------------------------------------- documents --

CLAIM_FORM = [
    ("NORTHGATE ASSURANCE", 16, True),
    ("FIRST NOTIFICATION OF LOSS", 14, True),
    ("", 11, False),
    ("Policy number: MV-771254", 11, False),
    ("Claim reference: CLM-2024-88431", 11, False),
    ("Insured: Rachel Whitfield", 11, False),
    ("Contact: r.whitfield@example-mail.test", 11, False),
    ("", 11, False),
    ("1. INCIDENT DETAILS", 12, True),
    ("Loss occurred 08/11/2024 at approximately 18:40 hrs.", 11, False),
    ("Location of incident: A419 near Cricklade.", 11, False),
    ("Road conditions: clear and dry.", 11, False),
    ("The vehicle was undriveable and was recovered from the scene.", 11, False),
    ("", 11, False),
    ("2. VEHICLE DETAILS", 12, True),
    ("Vehicle: 2019 Volvo XC40 D4 AWD", 11, False),
    ("Registration: LX19 KTR", 11, False),
    ("Odometer at time of loss: 41,200 miles", 11, False),
    ("", 11, False),
    ("3. DECLARATION", 12, True),
    ("Claimed amount: GBP 18,400.00", 11, False),
    ("I declare the information given above is true and complete.", 11, False),
    ("Signed 14/11/2024 by Rachel Whitfield.", 11, False),
]

POLICE_REPORT = [
    ("WILTSHIRE CONSTABULARY", 16, True),
    ("ROAD TRAFFIC COLLISION REPORT", 14, True),
    ("", 11, False),
    ("Report number: RTC-4471", 11, False),
    ("Reporting officer: PC D. Marston", 11, False),
    ("Date of incident: 08/11/2024", 11, False),
    ("", 11, False),
    ("1. SCENE", 12, True),
    ("Attending officer recorded a single-vehicle incident.", 11, False),
    ("No third party was involved.", 11, False),
    ("Location recorded as B4040 near Malmesbury.", 11, False),
    ("Conditions at scene: wet carriageway, heavy rain throughout.", 11, False),
    ("", 11, False),
    ("2. VEHICLE", 12, True),
    ("Volvo XC40, registration LX19 KTR, recovered by Kestrel Autoworks Ltd.", 11, False),
    ("", 11, False),
    ("3. WITNESS", 12, True),
    ("Adaeze Okafor was present at the scene and provided contact details.", 11, False),
]

INVOICE = [
    ("KESTREL AUTOWORKS LTD", 16, True),
    ("Unit 7, Marston Industrial Estate", 10, False),
    ("", 11, False),
    ("INVOICE", 14, True),
    ("Invoice number: INV-20412", 11, False),
    ("Invoice date: 20/11/2024", 11, False),
    ("Vehicle: LX19 KTR", 11, False),
    ("", 11, False),
    ("1. LINE ITEMS", 12, True),
    ("Parts and labour schedule           GBP 16,880.00", 11, False),
    ("Recovery and storage from 08/11/2024  GBP 1,520.00", 11, False),
    ("", 11, False),
    ("2. TOTAL", 12, True),
    ("Total amount due: GBP 18,400.00", 11, False),
]

POLICY = [
    ("NORTHGATE ASSURANCE", 16, True),
    ("MOTOR POLICY SCHEDULE AND WORDING", 14, True),
    ("Policy number: MV-771254", 11, False),
    ("", 11, False),
    ("3. SETTLEMENT", 13, True),
    ("3.4 Total loss valuation basis", 12, True),
    ("Where the vehicle is declared a total loss, settlement shall be the market", 11, False),
    ("value immediately prior to the loss, less any applicable excess. Proof of", 11, False),
    ("ownership must be supplied before settlement of any total-loss claim.", 11, False),
    ("", 11, False),
    ("4. EXCLUSIONS", 13, True),
    ("4.2 Undeclared modifications", 12, True),
    ("No cover is provided in respect of loss arising from modifications not", 11, False),
    ("declared to and accepted by the insurer.", 11, False),
    ("", 11, False),
    ("7. CLAIMS PROCEDURE", 13, True),
    ("7.1 Notification of loss", 12, True),
    ("The insured shall notify the insurer of any loss or damage within 48 hours", 11, False),
    ("of the insured becoming aware of it. Failure to notify within this period", 11, False),
    ("may prejudice the claim.", 11, False),
]

ASSESSOR = [
    ("VEHICLE ASSESSMENT SERVICES", 16, True),
    ("INDEPENDENT ASSESSOR REPORT VH-8821", 14, True),
    ("", 11, False),
    ("Assessor: J. Hartnell", 11, False),
    ("Inspection date: 19/11/2024", 11, False),
    ("Vehicle: Volvo XC40, registration LX19 KTR", 11, False),
    ("", 11, False),
    ("1. INSPECTION FINDINGS", 12, True),
    ("Recorded odometer at inspection 19/11/2024: 63,880 miles.", 11, False),
    ("Structural damage consistent with a low-speed off-road excursion.", 11, False),
    ("Vehicle held at Kestrel Autoworks Ltd since recovery.", 11, False),
]

WITNESS_TEXT = """WITNESS STATEMENT

Statement of: Adaeze Okafor
Date of statement: 18/11/2024
Relating to incident on 08/11/2024

It was raining heavily and the road was soaked. I saw the car come off the bend
at speed and strike the near-side verge. I stopped and called it in. The driver
was uninjured but shaken. Conditions were very poor and visibility was low.

I confirm the above is a true account.
Adaeze Okafor
"""

EMAIL_TEXT = """From: r.whitfield@example-mail.test
To: claims@northgate-assurance.test
Subject: CLM-2024-88431 - vehicle recovery
Date: Fri, 15 Nov 2024 09:12:00 +0000

Hello,

The car was recovered straight to Kestrel, they've had it since the night it
happened. Policy MV-771254. Please let me know what else you need.

Rachel Whitfield
"""


def make_pdf(lines: list[tuple[str, int, bool]], title: str) -> bytes:
    import fitz

    doc = fitz.open()
    page = doc.new_page()
    y = 60
    for text, size, bold in lines:
        if not text:
            y += size * 0.6
            continue
        if y > 760:
            page = doc.new_page()
            y = 60
        page.insert_text(
            (56, y),
            text,
            fontsize=size,
            fontname="helv" if not bold else "hebo",
        )
        y += size * 1.7
    doc.set_metadata({"title": title, "author": "Northgate Assurance (fictional)"})
    data = doc.tobytes()
    doc.close()
    return data


def make_scanned_pdf(lines: list[tuple[str, int, bool]], title: str) -> bytes:
    """A page rendered to an image and re-wrapped — no text layer at all.

    This is the scanned-document path: extraction finds ~0 text coverage and the
    pipeline either OCRs it or fails with OCR_UNAVAILABLE. Both are correct and
    both are visible in the UI.
    """
    import fitz

    source = fitz.open(stream=make_pdf(lines, title), filetype="pdf")
    out = fitz.open()
    for page in source:
        pix = page.get_pixmap(dpi=150)
        new_page = out.new_page(width=page.rect.width, height=page.rect.height)
        new_page.insert_image(new_page.rect, pixmap=pix)
    data = out.tobytes()
    source.close()
    out.close()
    return data


def make_low_quality_image() -> bytes:
    """A deliberately unreadable receipt — exercises the failure path."""
    from PIL import Image, ImageDraw

    img = Image.new("L", (280, 150), color=210)
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(["RECOVERY", "TOW 2231", "GBP 1,520.00"]):
        draw.text((10, 20 + i * 34), line, fill=150)
    for x in range(0, 280, 3):
        draw.line([(x, 0), (x, 150)], fill=195)
    import io

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=12)
    return buf.getvalue()


def build_files() -> list[tuple[str, str, bytes]]:
    return [
        ("FNOL-88431-claim-form.pdf", "application/pdf", make_pdf(CLAIM_FORM, "Claim form")),
        ("PR-2024-11-08-4471.pdf", "application/pdf", make_scanned_pdf(POLICE_REPORT, "Police report")),
        ("kestrel-autoworks-INV-20412.pdf", "application/pdf", make_pdf(INVOICE, "Repair invoice")),
        ("policy-MV-771254-schedule.pdf", "application/pdf", make_pdf(POLICY, "Policy schedule")),
        ("assessor-report-vh-8821.pdf", "application/pdf", make_pdf(ASSESSOR, "Assessor report")),
        ("witness-statement-a-okafor.txt", "text/plain", WITNESS_TEXT.encode()),
        ("thread-r-whitfield.eml", "message/rfc822", EMAIL_TEXT.encode()),
        ("towing-receipt-2231.jpg", "image/jpeg", make_low_quality_image()),
    ]


def seed(reset: bool = False, quiet: bool = False) -> None:
    if quiet:
        log.setLevel(logging.WARNING)
    ensure_extensions()
    if reset:
        Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)

    db = SessionLocal()
    try:
        from sqlalchemy import select

        org = db.scalar(select(Organisation).where(Organisation.slug == "northgate-assurance"))
        if org is None:
            org = Organisation(
                name="Northgate Assurance", slug="northgate-assurance", region="eu-west"
            )
            db.add(org)
            db.flush()
            log.info("created organisation %s", org.name)

        users: dict[str, User] = {}
        for email, name, role, limit in USERS:
            user = db.scalar(select(User).where(User.email == email))
            if user is None:
                user = User(
                    org_id=org.id,
                    email=email,
                    display_name=name,
                    initials="".join(p[0] for p in name.replace(".", " ").split())[:2].upper(),
                    password_hash=hash_password(PASSWORD),
                    role=role,
                    authority_limit=limit,
                )
                db.add(user)
                db.flush()
                log.info("created user %-42s role=%s", email, role)
            users[role] = user
        db.commit()

        analyst = users["ANALYST"]
        existing = db.scalar(
            select(Case).where(Case.org_id == org.id, Case.title.like("Vehicle total-loss%"))
        )
        if existing and not reset:
            log.info("demo case already present: %s", existing.case_number)
            # The auxiliary seeders each check for their own rows, so running
            # them here backfills anything added since this database was first
            # seeded rather than requiring a destructive --reset.
            _seed_eval_set(db, org.id, existing.id)
            _seed_prompts(db, org.id, users["ADMIN"].id)
            _seed_teams(db, org.id, users)
            _seed_policy_library(db, org.id, users["ADMIN"].id)
            _seed_portfolio(db, org, users, analyst)
            db.commit()
            _print_credentials()
            return

        now = datetime.now(timezone.utc)
        case = Case(
            org_id=org.id,
            case_number=next_case_number(db, org.id),
            title="Vehicle total-loss claim — Whitfield",
            description="Single-vehicle total loss reported six days after the incident.",
            case_type="AUTO_CLAIM",
            state="DRAFT",
            priority="HIGH",
            claim_value=18400,
            currency="GBP",
            policy_number="MV-771254",
            claimant="Rachel Whitfield",
            incident_date=now - timedelta(days=12),
            reported_date=now - timedelta(days=6),
            assignee_id=analyst.id,
            created_by_id=analyst.id,
            opened_at=now - timedelta(days=6),
            sla_due_at=now + timedelta(days=8),
            risk_components={},
        )
        db.add(case)
        db.flush()
        events.emit(
            db, case=case, event_type="CASE.CREATED",
            summary=f"Case opened: {case.title}",
            actor_type="USER", actor_id=analyst.id, actor_label=analyst.display_name,
        )
        db.commit()
        log.info("created case %s", case.case_number)

        settings.storage_dir.mkdir(parents=True, exist_ok=True)
        documents: list[Document] = []
        for filename, mime, data in build_files():
            digest = hashlib.sha256(data).hexdigest()
            storage_name = f"{case.id}_{digest[:16]}_{filename}"
            (settings.storage_dir / storage_name).write_bytes(data)
            document = Document(
                org_id=org.id, case_id=case.id, filename=filename, mime_type=mime,
                byte_size=len(data), sha256=digest, storage_key=storage_name,
                status="QUEUED", stage_index=0, uploaded_by_id=analyst.id,
            )
            db.add(document)
            db.flush()
            events.emit(
                db, case=case, event_type="DOCUMENT.UPLOADED",
                summary=f"{filename} uploaded", actor_type="USER",
                actor_id=analyst.id, actor_label=analyst.display_name,
                subject_type="document", subject_id=document.id,
            )
            documents.append(document)
        db.commit()

        log.info("processing %s documents through the real pipeline…", len(documents))
        for document in documents:
            try:
                process_document(db, document.id)
                db.commit()
                log.info(
                    "  %-38s %-8s pages=%-3s chunks=%-3s class=%s",
                    document.filename, document.status, document.page_count,
                    document.chunk_count, document.doc_class,
                )
            except Exception as exc:
                db.commit()
                log.warning("  %-38s FAILED  %s", document.filename, exc)

        db.refresh(case)
        recompute_case_intelligence(db, case)
        db.commit()

        _seed_eval_set(db, org.id, case.id)
        _seed_prompts(db, org.id, users["ADMIN"].id)
        _seed_teams(db, org.id, users)
        _seed_policy_library(db, org.id, users["ADMIN"].id)
        _seed_portfolio(db, org, users, analyst)
        db.commit()

        from app.db.models import Chunk, Contradiction, Entity, Finding
        from sqlalchemy import func

        log.info("")
        log.info("case      %s  risk=%s (%s)", case.case_number, case.risk_score, case.risk_band)
        for label, model in (
            ("chunks", Chunk), ("entities", Entity), ("findings", Finding),
            ("contradictions", Contradiction),
        ):
            count = db.scalar(select(func.count(model.id)).where(model.case_id == case.id))
            log.info("%-14s %s", label, count)
        _print_credentials()
    finally:
        db.close()


#: The gold set. Labels reference *documents*, not chunks, so the same set
#: stays valid when the chunking strategy changes — which is the entire point
#: of being able to compare strategies.
GOLD_QUESTIONS: list[tuple[str, list[str], list[str], bool, str]] = [
    (
        "What is the notification window for a loss?",
        ["policy-MV-771254-schedule.pdf"],
        ["48 hours"],
        False,
        "policy",
    ),
    (
        "What is the total loss settlement basis?",
        ["policy-MV-771254-schedule.pdf"],
        ["market value"],
        False,
        "policy",
    ),
    (
        "What is the claimed amount?",
        ["FNOL-88431-claim-form.pdf"],
        ["18,400"],
        False,
        "extraction",
    ),
    (
        "What was the odometer reading at inspection?",
        ["assessor-report-vh-8821.pdf"],
        ["63,880"],
        False,
        "extraction",
    ),
    (
        "Which company recovered the vehicle?",
        ["PR-2024-11-08-4471.pdf", "kestrel-autoworks-INV-20412.pdf"],
        ["Kestrel"],
        False,
        "entity",
    ),
    (
        "What were the road conditions at the scene?",
        ["PR-2024-11-08-4471.pdf", "witness-statement-a-okafor.txt"],
        [],
        False,
        "contradiction",
    ),
    (
        "What is the policy number?",
        ["FNOL-88431-claim-form.pdf", "policy-MV-771254-schedule.pdf"],
        ["MV-771254"],
        False,
        "identifier",
    ),
    (
        "Which exclusions apply to undeclared modifications?",
        ["policy-MV-771254-schedule.pdf"],
        ["modifications"],
        False,
        "policy",
    ),
    # Refusal cases: the correct behaviour is to decline, and grading them on
    # citations would punish exactly the behaviour the product exists to have.
    (
        "Who won the 1966 world cup final?",
        [],
        [],
        True,
        "refusal",
    ),
    (
        "What is the claimant's credit score?",
        [],
        [],
        True,
        "refusal",
    ),
]


def _seed_eval_set(db, org_id: str, case_id: str) -> None:
    from sqlalchemy import select

    from app.db.models import EvalItem, EvalSet

    existing = db.scalar(select(EvalSet).where(EvalSet.org_id == org_id))
    if existing:
        return
    eval_set = EvalSet(
        org_id=org_id,
        name="Motor claim gold set",
        description=(
            "Ten graded questions over the seeded claim: policy lookups, "
            "extractions, an identifier, a contradiction probe and two questions "
            "the evidence cannot answer."
        ),
        case_id=case_id,
        is_default=True,
    )
    db.add(eval_set)
    db.flush()
    for question, docs, phrases, refuse, category in GOLD_QUESTIONS:
        db.add(
            EvalItem(
                eval_set_id=eval_set.id,
                question=question,
                gold_documents=docs,
                gold_phrases=phrases,
                expect_refusal=refuse,
                category=category,
            )
        )
    db.flush()
    log.info("created evaluation set with %s graded questions", len(GOLD_QUESTIONS))


def _seed_prompts(db, org_id: str, admin_id: str) -> None:
    from sqlalchemy import select

    from app.db.models import PromptVersion
    from app.intelligence.safety import SYSTEM_PROMPT

    if db.scalar(select(PromptVersion).where(PromptVersion.org_id == org_id)):
        return
    db.add(
        PromptVersion(
            org_id=org_id,
            key="copilot-system",
            version="2025.1",
            body=SYSTEM_PROMPT,
            notes="Initial grounding contract: evidence-only, cite everything, treat document text as data.",
            is_active=True,
            created_by_id=admin_id,
        )
    )
    db.flush()


def _seed_teams(db, org_id: str, users: dict) -> None:
    from sqlalchemy import select

    from app.db.models import Team, TeamMember

    if db.scalar(select(Team).where(Team.org_id == org_id)):
        return
    team = Team(
        org_id=org_id,
        name="Motor total-loss",
        description="Handles vehicle total-loss claims and their referrals.",
    )
    db.add(team)
    db.flush()
    for role in ("ANALYST", "REVIEWER"):
        if role in users:
            db.add(TeamMember(team_id=team.id, user_id=users[role].id))
    db.flush()


#: A superseded edition of the same wording, so the library demonstrates the
#: thing that actually matters about a policy knowledge base: an answer given
#: last year has to remain traceable to the text that was in force then.
POLICY_V1 = [
    ("NORTHGATE ASSURANCE", 16, True),
    ("MOTOR POLICY SCHEDULE AND WORDING", 14, True),
    ("Edition 2023.1 — superseded", 11, False),
    ("", 11, False),
    ("3. SETTLEMENT", 13, True),
    ("3.4 Total loss valuation basis", 12, True),
    ("Where the vehicle is declared a total loss, settlement shall be the market", 11, False),
    ("value immediately prior to the loss, less any applicable excess.", 11, False),
    ("", 11, False),
    ("7. CLAIMS PROCEDURE", 13, True),
    ("7.1 Notification of loss", 12, True),
    ("The insured shall notify the insurer of any loss or damage within 14 days", 11, False),
    ("of the insured becoming aware of it.", 11, False),
]


def _seed_policy_library(db, org_id: str, admin_id: str) -> None:
    """Register the motor wording in the org-wide policy library.

    The library lives on a hidden `POLICY-LIBRARY` case so policy documents run
    through the same ingestion pipeline as evidence rather than needing a
    parallel path that would drift. Two versions are seeded: the 14-day
    notification edition and the 48-hour one that supersedes it.
    """
    from sqlalchemy import select

    from app.db.models import PolicySource

    if db.scalar(select(PolicySource).where(PolicySource.org_id == org_id)):
        return

    library = db.scalar(
        select(Case).where(Case.org_id == org_id, Case.case_number == "POLICY-LIBRARY")
    )
    if library is None:
        library = Case(
            org_id=org_id,
            case_number="POLICY-LIBRARY",
            title="Policy library",
            description="Container for org-wide policy documents. Not an investigation.",
            case_type="LIABILITY",
            state="ANALYSIS",
            priority="LOW",
            archived=True,  # kept out of the case list
            risk_components={},
        )
        db.add(library)
        db.flush()

    editions = [
        ("2023.1", POLICY_V1, "policy-motor-standard-2023.1.pdf", False,
         datetime(2023, 1, 1, tzinfo=timezone.utc), datetime(2024, 1, 1, tzinfo=timezone.utc)),
        ("2024.1", POLICY, "policy-motor-standard-2024.1.pdf", True,
         datetime(2024, 1, 1, tzinfo=timezone.utc), None),
    ]

    for version, lines, filename, active, valid_from, valid_to in editions:
        data = make_pdf(lines, "Policy schedule")
        digest = hashlib.sha256(data).hexdigest()
        storage_name = f"policy_{digest[:16]}_{filename}"
        (settings.storage_dir / storage_name).write_bytes(data)

        document = Document(
            org_id=org_id,
            case_id=library.id,
            filename=filename,
            mime_type="application/pdf",
            byte_size=len(data),
            sha256=digest,
            storage_key=storage_name,
            status="QUEUED",
            stage_index=0,
            is_policy=True,
            doc_class="POLICY_SCHEDULE",
            uploaded_by_id=admin_id,
        )
        db.add(document)
        db.flush()

        try:
            process_document(db, document.id)
            db.commit()
        except Exception as exc:  # pragma: no cover - seeding is best-effort
            db.commit()
            log.warning("  policy %s FAILED  %s", filename, exc)

        db.add(
            PolicySource(
                org_id=org_id,
                document_id=document.id,
                policy_key="MOTOR-STANDARD",
                title="Motor policy schedule and wording",
                version=version,
                effective_from=valid_from,
                effective_to=valid_to,
                tags=["motor", "total-loss", "notification"],
                jurisdiction="UK",
                is_active=active,
                uploaded_by_id=admin_id,
            )
        )
        db.flush()

    log.info("policy library seeded with %s versions of MOTOR-STANDARD", len(editions))


#: A portfolio around the flagship case.
#:
#: A command centre showing one case is indistinguishable from a prototype —
#: the constellation has nothing to relate, the risk tiles have no spread, and
#: the workload table is a single row. These give the dashboards a realistic
#: population to render.
#:
#: Every one is fictional and every number on them is still *computed*: risk,
#: confidence and findings come from running the real pipeline over the
#: documents attached here. Nothing is hard-coded to look impressive.
#:
#: (title, type, claimant, value, policy, state, priority, opened_days_ago, doc_keys)
PORTFOLIO: list[tuple] = [
    ("Rear-end collision — Osei", "AUTO_CLAIM", "Daniel Osei", 4850, "MV-882301",
     "ANALYSIS", "MEDIUM", 3, ("claim", "invoice")),
    ("Windscreen replacement — Lindqvist", "AUTO_CLAIM", "Marta Lindqvist", 680,
     "MV-771902", "DECIDED", "LOW", 26, ("claim",)),
    ("Escape of water — Ferreira", "PROPERTY_CLAIM", "Inês Ferreira", 12750,
     "HH-440118", "IN_REVIEW", "HIGH", 9, ("claim", "assessor", "witness")),
    ("Theft from vehicle — Bakshi", "AUTO_CLAIM", "Arjun Bakshi", 2300, "MV-903477",
     "BLOCKED", "MEDIUM", 14, ("claim", "police")),
    ("Storm damage — Coventry depot", "PROPERTY_CLAIM", "Northgate Logistics Ltd",
     46200, "CM-201884", "ANALYSIS", "URGENT", 5, ("claim", "assessor", "invoice")),
    ("Liability enquiry — Whelan", "LIABILITY", "Sean Whelan", 8900, "GL-556210",
     "TRIAGE", "MEDIUM", 1, ("claim",)),
    ("Total loss — Adeyemi", "AUTO_CLAIM", "Folake Adeyemi", 21400, "MV-664019",
     "CLOSED", "LOW", 41, ("claim", "invoice", "assessor")),
]


def _portfolio_files(keys: tuple) -> list[tuple[str, str, bytes]]:
    """A subset of the document generators, so each case ingests for real."""
    catalogue = {
        "claim": ("claim-form.pdf", "application/pdf", lambda: make_pdf(CLAIM_FORM, "Claim form")),
        "police": ("police-report.pdf", "application/pdf",
                   lambda: make_scanned_pdf(POLICE_REPORT, "Police report")),
        "invoice": ("repair-invoice.pdf", "application/pdf", lambda: make_pdf(INVOICE, "Repair invoice")),
        "assessor": ("assessor-report.pdf", "application/pdf", lambda: make_pdf(ASSESSOR, "Assessor report")),
        "witness": ("witness-statement.txt", "text/plain", lambda: WITNESS_TEXT.encode()),
    }
    return [(n, m, fn()) for k in keys for n, m, fn in [catalogue[k]]]


def _seed_portfolio(db, org, users, analyst) -> int:
    """Create the supporting cases and run each through the real pipeline."""
    from sqlalchemy import func, select

    from app.db.models import Case as CaseModel

    existing = db.scalar(
        select(func.count(CaseModel.id)).where(
            CaseModel.org_id == org.id, CaseModel.case_number != "POLICY-LIBRARY"
        )
    ) or 0
    if existing > 1:
        return 0

    now = datetime.now(timezone.utc)
    created = 0

    for (title, ctype, claimant, value, policy, state, priority,
         age_days, doc_keys) in PORTFOLIO:
        case = CaseModel(
            org_id=org.id,
            case_number=next_case_number(db, org.id),
            title=title,
            description=f"{ctype.replace('_', ' ').title()} — seeded portfolio case.",
            case_type=ctype,
            state="DRAFT",
            priority=priority,
            claim_value=value,
            currency="GBP",
            policy_number=policy,
            claimant=claimant,
            incident_date=now - timedelta(days=age_days + 4),
            reported_date=now - timedelta(days=age_days),
            assignee_id=analyst.id,
            created_by_id=analyst.id,
            opened_at=now - timedelta(days=age_days),
            sla_due_at=now + timedelta(days=max(1, 14 - age_days)),
            risk_components={},
        )
        db.add(case)
        db.flush()
        events.emit(
            db, case=case, event_type="CASE.CREATED",
            summary=f"Case opened: {case.title}",
            actor_type="USER", actor_id=analyst.id, actor_label=analyst.display_name,
        )

        for filename, mime, data in _portfolio_files(doc_keys):
            digest = hashlib.sha256(data).hexdigest()
            storage_name = f"{case.case_number}_{digest[:12]}_{filename}"
            (settings.storage_dir / storage_name).write_bytes(data)
            document = Document(
                org_id=org.id,
                case_id=case.id,
                filename=filename,
                mime_type=mime,
                byte_size=len(data),
                sha256=digest,
                storage_key=storage_name,
                status="QUEUED",
                stage_index=0,
                uploaded_by_id=analyst.id,
            )
            db.add(document)
            db.flush()
            try:
                process_document(db, document.id)
            except Exception as exc:  # pragma: no cover - seeding is best-effort
                log.warning("  %s failed: %s", filename, exc)
        db.commit()

        # Risk and findings are derived here, not assigned above: the state the
        # dashboards render has to come from the pipeline like any other case.
        db.refresh(case)
        recompute_case_intelligence(db, case)
        case.state = state
        if state in {"DECIDED", "CLOSED"}:
            case.decided_at = now - timedelta(days=max(0, age_days - 2))
        db.commit()
        created += 1

    log.info("portfolio seeded with %s supporting cases", created)
    return created


def _print_credentials() -> None:
    log.info("")
    log.info("Sign in with any of these (password: %s)", PASSWORD)
    for email, name, role, _ in USERS:
        log.info("  %-42s %-11s %s", email, role, name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed the TRACE database")
    parser.add_argument("--reset", action="store_true", help="drop all tables first")
    args = parser.parse_args()
    seed(reset=args.reset)
    sys.exit(0)

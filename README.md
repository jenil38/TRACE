# TRACE - Evidence Intelligence Platform

> Turn fragmented evidence into **explainable** intelligence.

An evidence-processing and decision-support system for regulated investigation
workflows - insurance claims, fraud referrals, compliance reviews. An investigator
opens a case, uploads PDFs, scans and email exports; the platform extracts the
facts, detects contradictions between documents, retrieves the governing policy
clauses, scores risk from measured signals, proposes an action with its reasons,
and cites every claim back to the page it came from. When the evidence does not
support an answer, it declines rather than guessing.

Then it measures itself: Recall@K, MRR, citation correctness and faithfulness
against a labelled evaluation set, and an override rate that says how often
humans actually disagreed with it.

**All seeded data is fictional.** No real claim, person or policy appears anywhere.

## Live demo

| | |
| --- | --- |
| **Web app** | https://trace-two-gamma.vercel.app |
| **API** | https://trace-api-23cu.onrender.com/api/v1/health (interactive docs at `/docs`) |

Sign in with any of the [demo accounts](#demo-accounts). The demo runs on free
tiers, so two things are deliberate: the API sleeps when idle, and the first
request after a quiet spell is slow while it wakes, migrates and re-seeds; and
nothing you upload survives a restart. [docs/21 §8](docs/21-deployment.md)
describes the hosted shape and why it differs from the full topology.

---

## Contents

- [Live demo](#live-demo)
- [What it does](#what-it-does)
- [Quick start](#quick-start)
- [The scripted demo](#the-scripted-demo)
- [Architecture](#architecture)
- [Document pipeline](#document-pipeline)
- [Retrieval and RAG](#retrieval-and-rag)
- [Human decision](#human-decision)
- [Evaluation](#evaluation)
- [Security](#security)
- [Testing](#testing)
- [Deployment](#deployment)
- [Configuration](#configuration)
- [Known limitations](#known-limitations)
- [Future work](#future-work)
- [Documentation](#documentation)

---

## What it does

| | |
| --- | --- |
| **Ingest** | PDF (born-digital and scanned), images, DOCX, TXT/CSV, RFC-822 email. Type is decided from magic bytes; the extension is never trusted. |
| **Read** | Native text extraction, with OCR triggered only when a page's text-layer coverage falls below 5%. An OCR result below the 0.55 confidence floor becomes a named failure, not a silently bad extraction. |
| **Structure** | Heading and clause detection, structure-aware or fixed chunking, page and bounding-box provenance carried through to every citation. |
| **Extract** | 12 entity types with per-hit confidence, capped by the OCR confidence of the region they were read from. |
| **Retrieve** | Hybrid dense + lexical search, reciprocal-rank fusion for ordering, an absolute score for the relevance threshold, optional reranking. |
| **Answer** | Seven bounded copilot modes. Every sentence is bound to a citation after generation, or it is dropped. |
| **Cross-check** | Contradiction detection across documents on shared facts, with both sides and their sources. |
| **Score** | A four-component risk composite from real case signals, with configurable weights and a visible decomposition. |
| **Recommend** | An action (approve / approve in part / deny / request evidence / refer) with signed drivers and inspectable evidence - never a bare number. |
| **Decide** | A reviewer agrees, modifies, rejects or requests evidence. Agreement is derived server-side, which is what makes the override rate meaningful. |
| **Prove** | Append-only case ledger plus a security log, merged into one filterable audit trail. |
| **Measure** | Live telemetry, plus graded experiments over a labelled evaluation set with A/B comparison. |

---

## Quick start

### Docker (Postgres + pgvector, API, worker, web)

```bash
docker compose up --build
```

```bash
docker compose exec api python -m app.scripts.seed
```

Web on `http://localhost:3000`, API docs on `http://localhost:8000/docs`.

> The compose file declares itself a **development** stack. The API refuses to
> start with the repo's default signing key under any other environment name -
> deploying means supplying a real `ECI_JWT_SECRET` first.

### Local - no Docker, no Postgres, no API keys

The whole system runs offline. Persistence falls back to SQLite, embeddings to a
deterministic local model, generation to an extractive generator.

```bash
python -m venv .venv && .venv/Scripts/pip install -r api/requirements.txt
```

```bash
cd api && ../.venv/Scripts/python -m alembic upgrade head && ../.venv/Scripts/python -m app.scripts.seed --reset
```

Then three processes:

```bash
cd api && ../.venv/Scripts/python -m uvicorn app.main:app --port 8000
```

```bash
cd api && ../.venv/Scripts/python -m app.workers.worker
```

```bash
cd web && npm install && npm run dev
```

### Demo accounts

Password for all four: `Investigate2024`

| Email | Role | What it can do |
| --- | --- | --- |
| `priya@northgate-assurance.test` | ANALYST | owns cases, uploads, asks the copilot |
| `marcus@northgate-assurance.test` | REVIEWER | works the queue, decides, reads the audit trail |
| `admin@northgate-assurance.test` | ADMIN | everything, including delete |
| `viewer@northgate-assurance.test` | READ_ONLY | reads; every mutation is refused |

Sign in as each to watch the permission model actually refuse things. The
navigation rail only shows destinations the signed-in role can open.

---

## The scripted demo

```bash
cd api && ../.venv/Scripts/python -m app.scripts.demo
```

This runs the whole investigation against the real system - seventeen steps,
from opening the case to grading the retrieval configuration - and prints what
actually happened at each one - real extraction, real OCR, real embeddings,
real retrieval, real review, real grading. Nothing in its output is hard-coded.

The seed generates eight documents at seed time and processes them through the
production pipeline:

| Document | What it exercises |
| --- | --- |
| Claim form (born-digital PDF) | native extraction, structure-aware chunking |
| Police report (**image-only PDF**) | scanned detection → OCR at 0.99 confidence |
| Repair invoice, policy schedule, assessor report | classification, clause sectioning |
| Witness statement (TXT), email thread (EML) | text and RFC-822 adapters |
| Towing receipt (**degraded JPEG**) | `OCR_LOW_QUALITY` failure at the 0.55 floor |

Resulting state, read back from the database after the run:

```
case CLM-2026-80001   risk 52 (GUARDED)
chunks           10
entities         26   across 12 types
findings         35
contradictions    2   odometer (HIGH), incident location (MEDIUM)
evidence gaps     1   proof of ownership (V5C)
policy library    2   versions of MOTOR-STANDARD, one superseded
evaluation set   10   graded questions
```

The two contradictions are the ones a human would actually raise: an odometer
reading of 41,200 miles on the claim form against 63,880 at inspection, and an
incident location that differs across three documents. Getting from a naive
detector's nine results to these two is described in
[the decision log](docs/19-engineering-decisions.md#contradiction-precision).

---

## Architecture

```
┌──────────────┐   HTTPS/JSON    ┌────────────────────┐
│  Next.js 15  │ ──────────────▶ │  FastAPI           │
│  React 19    │ ◀────────────── │  RBAC · rate limit │
│  R3F · Motion│   SSE (live)    │  security headers  │
└──────────────┘                 └─────────┬──────────┘
                                           │
              ┌────────────────────────────┼────────────────────────┐
              ▼                            ▼                        ▼
      ┌───────────────┐          ┌──────────────────┐    ┌──────────────────┐
      │ ingestion     │          │ intelligence     │    │ services         │
      │ detect        │          │ embeddings       │    │ cases · pipeline │
      │ extract · OCR │          │ retrieval        │    │ findings · jobs  │
      │ chunk · NER   │          │ copilot · safety │    │ events · review  │
      └───────┬───────┘          │ contradictions   │    │ telemetry        │
              │                  │ evaluation       │    └────────┬─────────┘
              │                  └────────┬─────────┘             │
              └───────────────┬───────────┴───────────────────────┘
                              ▼
                 ┌────────────────────────────┐      ┌──────────────────┐
                 │ PostgreSQL + pgvector      │      │ DB-backed queue  │
                 │ (SQLite locally and in CI) │ ◀──▶ │ worker process   │
                 │ 34 tables · append-only    │      │ bounded retries  │
                 │ case_event ledger          │      └──────────────────┘
                 └────────────────────────────┘
```

**Why one database and no message broker.** The queue is a table with a
conditional-`UPDATE` claim. At this scale that is a correct queue with
transactional consistency against the rows it processes, and it removes an
entire service from the deployment. The interface is narrow enough that swapping
in Redis or SQS later touches one module.

**Why the AI layer cannot write.** `app/intelligence/` returns proposals.
Only `app/services/` writes case state, and every write goes through the ledger.
A model can propose a finding; it cannot accept one.

**Dual-dialect persistence.** Three `TypeDecorator`s (GUID, JSONDict, Embedding)
let the same models run on PostgreSQL with pgvector and on SQLite. That is what
makes the offline path real rather than a stub - the tests and the local demo run
the same code as production, and CI proves both dialects accept the migrations.

---

## Document pipeline

```
upload → validate → detect type → extract → [OCR?] → parse structure
       → chunk → embed → index → derive findings → detect contradictions
       → recompute risk → evaluate escalation rules
```

Each stage records its outcome on the document. A failure is a **named code**
(`OCR_LOW_QUALITY`, `ENCRYPTED_PDF`, `NO_TEXT_LAYER`, `UNSUPPORTED_TYPE`) with a
human-readable message and a retry that resumes rather than restarts.

Two decisions worth defending:

- **OCR is conditional, not universal.** It runs when text-layer coverage is
  under 5%. Running it on a born-digital PDF costs seconds per page and produces
  *worse* text than the embedded layer.
- **Extraction confidence is capped by source quality.** A regex that is 0.95
  sure of a policy number, reading a page OCR'd at 0.53, yields 0.53. Otherwise a
  confident extractor launders a bad scan into a trusted fact.

---

## Retrieval and RAG

**Hybrid.** Dense cosine over feature-hashed embeddings plus a BM25-lite lexical
score. Reciprocal-rank fusion decides *order*; an absolute probabilistic-union
score `1 - (1 - dense)(1 - lexical)` decides the *threshold*. Those are separate
jobs, and an early version that used RRF for both made the threshold meaningless.

**Grounding is structural, not promised.** After generation, every sentence must
be verbatim-contained in its cited chunk, or ≥75% lexically entailed by it with a
strict number-subset check. Sentences that fail are dropped. If nothing survives,
the answer becomes an explicit `insufficient_evidence` refusal. This is why
"faithfulness" is a measured property here rather than a prompt instruction.

**Seven bounded modes**, not a chat box: ask case, ask document, ask policy,
compare documents, find contradictions, find missing evidence, summarise
timeline. Each has its own retrieval shape and answer contract.

**Prompt injection** in a document is neutralised, not deleted - the analyst
still sees the text, flagged. An override attempt in the *question* is refused
outright.

Every answer opens a **"Why this answer?"** panel: the normalised query, the
candidate pool, each chunk's dense/lexical/fused scores, what crossed the
threshold, and what was dropped at citation binding.

---

## Human decision

The review screen puts the AI recommendation and the human decision side by side.

The recommendation is never a bare verdict. It carries **signed drivers** - an
unresolved high-severity contradiction at +0.45, an outstanding evidence
requirement at +0.30, corroboration at -0.25 - and an explicit action ladder
rather than a threshold on an opaque score. Each driver names the signal it came
from, and the evidence panel lists the citations behind it.

Ticking a citation records that it was **opened** during the review. That is
stored with the decision, so an audit can distinguish a checked approval from a
rubber stamp.

`agreement` - `ACCEPTED`, `MODIFIED` or `OVERTURNED` - is derived on the server
by comparing the final action against the recommended one. The client cannot
assert it. An override rate is only worth reporting if it cannot be
self-reported.

---

## Evaluation

The Evaluation Lab reports two different kinds of number and never mixes them.

**Live metrics** are computed from stored telemetry: extraction success rate, OCR
usage and confidence, document failure rate, retrieval yield, refusal rate,
endpoint latency percentiles, error rates, model calls and token usage.

**Graded metrics** require gold labels and come from running an experiment
against a labelled evaluation set: Recall@K, Precision@K, MRR, hit rate, citation
correctness, faithfulness, answer relevance, unsupported answer rate and refusal
correctness.

Gold labels reference **documents, not chunks**, so the same set stays valid when
the chunking strategy changes - which is the entire point of being able to
compare strategies.

**A metric that cannot be computed is reported as unavailable with its reason.**
Never as zero. A zero reads as a measurement; "no retrieval has been executed in
the last 24h" does not. Cost is the clearest case: with local providers, tokens
are counted exactly and money is reported unavailable, because there is no
per-token price to multiply by.

A real A/B from the seeded gold set:

| | k=8, rerank on | k=3, rerank off |
| --- | --- | --- |
| Recall@K | 0.938 | 0.812 |
| MRR | 0.823 | 0.812 |
| Citation correctness | 1.000 | 0.875 |

Comparison aligns runs only on metrics available in *every* run; the rest are
listed as incomparable, because reading a blank as zero would invent a
regression. Where runs disagree on K, the shared row is labelled `Recall@K` and
each column carries the parameter it was actually measured at.

---

## Security

| Control | Implementation |
| --- | --- |
| **Passwords** | argon2id. Login failures are uniform - a wrong password and an unknown address are indistinguishable. |
| **Tokens** | Short-lived JWT access tokens; refresh tokens rotate, and reuse of a rotated token revokes the family. |
| **Authorisation** | Three layers: repository-level tenant scoping, route guards from a single `ROLE_PERMISSIONS` table, and resource rules (assignment ownership, authority limits, closed-case immutability). The admin UI renders that same table, so documentation cannot drift from enforcement. |
| **Tenant isolation** | A case in another organisation returns **404, not 403** - a 403 confirms the record exists. |
| **Uploads** | Type from magic bytes. Formats with a mandatory header cannot be claimed by extension, executables and archives are refused outright, and a blocked-extension list is enforced before sniffing. |
| **Rate limiting** | Fixed window per route class: login 10/60s, register 5/300s, search 60/60s, `/ask` 30/60s. |
| **Headers** | CSP `default-src 'none'`, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, on error responses too. |
| **Errors** | RFC 9457 problem+json with a trace id, and no internal detail. |
| **Startup** | The API refuses to start outside development with the default signing key or one under 32 characters. |
| **Audit** | Append-only `case_event`; `UPDATE`/`DELETE` revoked at the database role level on PostgreSQL with a rejecting trigger. |

---

## Testing

```bash
cd api && ../.venv/Scripts/python -m pytest
```

**410 tests, all passing** (`cd api && python -m pytest`). They run against a real file-backed database and the
real pipeline - no mocks. A pass means the actual code path works.

| File | Tests | What it pins down |
| --- | --: | --- |
| `unit/test_domain.py` | 24 | illegal transitions raise; risk is monotonic in every component; an uncited approval is blocked |
| `unit/test_ingestion.py` | 44 | magic bytes beat a spoofed extension; scanned-PDF detection; chunk determinism; date and money normalisation |
| `unit/test_intelligence.py` | 26 | identifier formatting is noise but identity is not; injection defanged rather than deleted; hallucinated numbers dropped |
| `unit/test_safety.py` | 78 | all six injection categories fire; benign investigative phrasing does not; hard overrides refuse while soft flags pass through; known false positives are pinned rather than papered over |
| `unit/test_migrations.py` | 1 | the migrations build the full schema on a fresh SQLite database, not only on PostgreSQL |
| `api/test_auth.py` | 26 | uniform login failure; refresh rotation with reuse detection; reuse after logout is refused; the full role × permission matrix |
| `api/test_cases.py` | 28 | ledger sequence contiguity; tenant isolation returns 404; authority limit blocks a decision |
| `api/test_tenant_isolation.py` | 36 | every derived-intelligence and operational endpoint is org-scoped; cross-tenant reads 404, not 403 |
| `api/test_pipeline_and_rag.py` | 55 | real telemetry on READY; named failure codes; grounded answers with citations; refusal when unanswerable |
| `api/test_retrieval_quality.py` | 14 | relevant and irrelevant query populations separated by the threshold, with margin |
| `api/test_evidence_integrity.py` | 8 | every citation resolves to a real chunk on a real page; an injection inside an uploaded document cannot steer the answer; a quoted or non-ASCII filename cannot break the download header |
| `api/test_data_consistency.py` | 9 | the ledger sequence survives a stale case object; reprocessing is idempotent; entities do not outlive their evidence; a closed case is immutable |
| `api/test_case_brief.py` | 8 | the brief carries citations; empty sections state their reason; only accepted findings become key facts; a cross-org brief 404s |
| `api/test_phase3.py` | 53 | agreement derived not trusted; unavailable metrics carry reasons; an unknown experiment knob is refused; the startup guard fires; a disguised executable is rejected; the rate limiter throttles |

Several tests assert a *property* rather than a constant - retrieval quality
asserts the separation between relevant and irrelevant populations, so it
survives recalibration instead of pinning a magic number.

### CI

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs four independent jobs:
backend tests; migrations against a real pgvector Postgres including an
autogenerate **drift check** and a full downgrade to base; frontend lint, type
check and build; and both Docker images.

> **Honest status:** every step is verified locally except the ones this machine
> cannot run. The migration job's SQLite equivalent passes here (upgrade, zero
> drift, downgrade to base); the PostgreSQL run and the Docker builds have not
> been executed, because neither Docker nor a Postgres server is available in the
> environment this was built in. The workflow has not been run on GitHub Actions.

---

## Deployment

`docker-compose.yml` brings up Postgres with pgvector, the API, a separate worker
process, and the web app. Alembic owns the schema - the API never creates tables
in a real deployment.

The worker is a separate process so CPU-bound ingestion never competes with
request handling for the GIL; scale it with `docker compose up --scale worker=4`.

Deploying beyond compose means: a managed Postgres with the `vector` extension,
object storage in place of the document volume, `ECI_JWT_SECRET` from a secret
manager, `ECI_ENVIRONMENT=production`, and `ECI_CORS_ORIGINS` set to the real
web origin. [`docs/21`](docs/21-deployment.md) covers the topology, the full configuration
reference and a release checklist. No cloud infrastructure code is committed,
because writing Terraform that has never been applied would be a claim rather
than a deliverable.

---

## Configuration

Everything is `ECI_`-prefixed. The defaults run offline with no API keys.

| Variable | Default | Notes |
| --- | --- | --- |
| `ECI_DATABASE_URL` | SQLite file | `postgresql+psycopg://…` for production |
| `ECI_ENVIRONMENT` | `development` | anything else enforces the JWT secret guard |
| `ECI_JWT_SECRET` | dev default | must be ≥32 unique chars outside development |
| `ECI_EMBEDDING_PROVIDER` | `local` | or `openai` with `ECI_OPENAI_API_KEY` |
| `ECI_GENERATOR_PROVIDER` | `extractive` | or `anthropic` with `ECI_ANTHROPIC_API_KEY` |
| `ECI_CHUNK_STRATEGY` | `structure` | or `fixed` |
| `ECI_TAU_RETRIEVAL` | `0.25` | **recalibrate if you change the embedder** |
| `ECI_TAU_AUTO` / `ECI_TAU_REVIEW` | `0.92` / `0.70` | auto-accept and forced-review thresholds |
| `ECI_OCR_ENGINE` | `auto` | Tesseract → RapidOCR → named failure |
| `ECI_RATE_LIMIT_ENABLED` | `true` | disabled in the test environment only |

---

## Known limitations

Stated plainly, because a portfolio project that claims none is not being honest.

- **The default embedder is feature hashing, not a neural model.** It is
  deterministic, dependency-free and good enough to demonstrate hybrid retrieval
  and the evaluation harness. A hosted embedder is one setting away, and the
  retrieval threshold must be recalibrated when you switch - the code says so in
  the place it matters.
- **The default generator is extractive.** It selects and orders evidence
  sentences rather than composing prose. That makes grounding trivially
  verifiable, which is the point offline; with `ECI_GENERATOR_PROVIDER=anthropic`
  the same citation-binding filter applies to a hosted model's output.
- **Entity extraction is rule-based**, not a trained NER model. Precision on the
  seeded corpus is good; a new document class will need new patterns.
- **Contradiction detection compares typed facts**, not semantics. It will find a
  disagreeing odometer reading; it will not notice two narratives that are
  incompatible in prose.
- **Rate limiting is in-process fixed-window.** It is per instance, so it is
  correct for one process and approximate behind a load balancer. A shared store
  is the fix, and it is not written.
- **The evaluation set is ten questions over one case.** Enough to demonstrate
  the harness and produce a real A/B; not enough to make a claim about
  production quality.
- **PostgreSQL and Docker paths are unverified in this environment** - see the CI
  note above.
- **Single-region, single-tenant-per-org.** No sharding, no read replicas, no
  cross-region replication.

- **Two open dependency advisories remain.** `pip-audit` reports 2 findings in
  `pdfminer-six`, reached transitively through `pdfplumber`, which pins it
  exactly - a newer pdfminer cannot be installed without forking pdfplumber.
  This is on the untrusted-input path (PDF parsing), so it is a real exposure,
  not a formality. A dependency-scanning job runs in CI and reports rather than
  gates, so the finding stays visible. Down from 54 findings across 6 packages
  before this pass.

## Future work

Ordered by what would matter most, not by what is easiest.

1. A larger, multi-case evaluation set with inter-annotator agreement, so quality
   claims have error bars.
2. A trained NER model, evaluated against the rule-based baseline on the same set
   - the harness for that comparison already exists.
3. Semantic contradiction detection over claim triples rather than typed fields.
4. Shared-store rate limiting and idempotency keys on mutating routes.
5. Object storage plus per-tenant encryption keys for documents at rest.
6. Streaming answers over the existing SSE channel.

---

## Repository layout

```
docs/          architecture (01-17), Phase 2 implementation (18),
               engineering decisions (19), deployment (21)
api/           FastAPI backend - 14,000 lines
  app/core/          config, security, permissions, middleware
  app/db/            34 tables, dialect-portable types, session
  app/domain/        pure logic: state machines, risk, escalation
  app/ingestion/     detect, extract, OCR, chunking, entities
  app/intelligence/  embeddings, retrieval, copilot, safety,
                     contradictions, evaluation
  app/services/      cases, documents, pipeline, findings, events,
                     jobs, recommendations, telemetry
  app/api/v1/        88 operations across 76 paths
  app/workers/       background worker
  app/scripts/       seed, demo
  alembic/           migrations
  tests/             410 tests
web/           Next.js 15 frontend - 19,000 lines
  src/lib/api.ts     typed client
  src/app/           landing · command center · cases · review · lab ·
                     observability · audit · admin · policies
  src/components/    primitives · case · review · lab · data · state ·
                     three · command
.github/workflows/ci.yml
docker-compose.yml
```

---

## Documentation

| | |
| --- | --- |
| [`docs/01`-`docs/17`](docs/) | Product and technical architecture, data model, API spec, RBAC, design/motion/3D systems, demo case |
| [`docs/18`](docs/18-phase2-implementation.md) | Phase 2 implementation, including where the Phase 1 design was wrong |
| [`docs/19`](docs/19-engineering-decisions.md) | Engineering decision log - what was chosen, what was rejected, and what a measurement changed |
| [`docs/21`](docs/21-deployment.md) | Deployment: topology, what changes for production, configuration reference, release checklist |

---

## Tech

**Backend:** FastAPI · SQLAlchemy 2.0 · Alembic · PostgreSQL + pgvector ·
Pydantic v2 · PyJWT · argon2 · PyMuPDF · pdfplumber · RapidOCR/Tesseract ·
python-docx · NumPy · pytest

**Frontend:** Next.js 15 · React 19 · TypeScript (strict) · Tailwind 3.4 ·
Framer Motion · React Three Fiber · Radix primitives · cmdk · Recharts · Lucide

**Infrastructure:** Docker · Docker Compose · GitHub Actions

Every entry above is used in the codebase and can be explained in terms of what
it does here.

## The three properties everything is built around

| Property | Mechanism |
| --- | --- |
| **Grounded** | Every finding and answer carries `citations[] → {documentId, page, bbox, quote}`. A post-generation filter drops any sentence not traceable to its cited chunk. |
| **Calibrated** | Confidence is composed from retrieval support, corroboration and source quality - and capped by the OCR confidence of the source region. |
| **Accountable** | Append-only ledger with denormalised actor labels; `UPDATE`/`DELETE` revoked at the database level. The AI layer has no write access to case state. |

If the AI were removed, this would still be a working case-management system with
document processing, search and an audit trail. If the animation were removed, the
UX would still be good. If the 3D were removed, every workflow would still be
reachable - the evidence map has a list view that carries the same information.

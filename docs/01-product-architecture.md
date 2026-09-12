# 01 - Product Architecture

## 1. What the product is

**TRACE - Evidence Intelligence Platform** is an evidence-processing and decision-support
system for organisations that must reach a *defensible* conclusion about a *bundle of messy
documents*.

The canonical vertical used throughout this build is **insurance claim investigation**, but the
domain model is deliberately generic: a *case* is any investigation that accumulates evidence,
produces findings, and terminates in a decision that must be auditable.

Adjacent verticals the same model serves without schema change: fraud investigation, KYC/AML
review, legal discovery, HR/ER investigation, clinical claim adjudication, regulatory compliance
review, incident post-mortem.

## 2. The problem

An investigator receives 8-40 heterogeneous artefacts per case: PDFs, scanned images, email
threads, forms, invoices, statements. Today they:

1. Read everything manually (2-6 hours per case).
2. Re-key facts into a claims system.
3. Try to remember which policy clause applies.
4. Notice contradictions only if they happen to hold two documents in memory at once.
5. Write a summary with no traceability back to source.

The failure modes are **missed evidence**, **undetected contradiction**, and **unexplainable
decisions**. The last one is what makes naive LLM automation unacceptable here: an answer without
a citation is not usable as the basis for denying a claim.

## 3. Product thesis

> Turn fragmented evidence into **explainable** intelligence.

Three non-negotiable properties:

| Property | Meaning | Mechanism |
| --- | --- | --- |
| **Grounded** | Every AI statement points at a source span | `Finding.citations[] -> {documentId, page, bbox, quote}` |
| **Calibrated** | The system states how sure it is | `confidence` on every extraction/finding + routing thresholds |
| **Accountable** | Every state change has an actor and a reason | Append-only `case_events` ledger; no silent AI writes |

If the model is not confident, the product does not guess - it **escalates to human review**.
That escalation is a first-class product surface, not an error path.

## 4. System decomposition

```
+----------------------------------------------------------------------+
|  CLIENT - Next.js App Router  (PHASE 1, this build)                   |
|  Landing | Command Center | Case Workspace | Review | Health          |
|  Design system | Motion system | 3D intelligence layer | a11y layer   |
+---------------+------------------------------------------------------+
                |  REST + SSE  (JWT bearer)
+---------------v------------------------------------------------------+
|  API GATEWAY - FastAPI                                                |
|  AuthN/AuthZ | validation | RBAC | rate limit | audit hook            |
+---+--------------+--------------+---------------+--------------------+
    |              |              |               |
+---v----+   +-----v------+  +----v--------+ +----v--------------+
| Case   |   | Ingestion  |  | Intelligence| | Governance        |
| Service|   | Service    |  | Service     | | Service           |
|        |   |            |  |             | |                   |
| CRUD   |   | upload     |  | classify    | | audit ledger      |
| state  |   | AV scan    |  | extract     | | review queue      |
| machine|   | OCR        |  | embed/index | | RBAC policy       |
| assign |   | layout     |  | retrieve    | | retention         |
| SLA    |   | chunk      |  | summarise   | | export/redaction  |
|        |   | derive     |  | contradict  | |                   |
|        |   |            |  | risk score  | |                   |
+---+----+   +-----+------+  +----+--------+ +----+--------------+
    |              |              |               |
+---v--------------v--------------v---------------v--------------------+
|  PERSISTENCE                                                          |
|  PostgreSQL (cases, documents, chunks, findings, events)              |
|  pgvector (embeddings)  |  filesystem store (originals)                |
|  (design-time diagram - see the note below)                            |
+-----------------------------------------------------------------------+
```

> **Built vs designed.** The diagram above is the original design. The system
> as built uses a **database-backed job queue** rather than Redis, and the local
> **filesystem** rather than object storage. See
> [`docs/19`](19-engineering-decisions.md) for why the broker was rejected.

### Why a modular monolith, not microservices

One FastAPI deployable, four internal packages with enforced import boundaries. A case
investigation is a *transactional* workflow - document state and case state must move together.
Distributed transactions across four services would buy nothing but operational cost. The
boundaries exist so the ingestion worker pool can be extracted later; it is the only component
with a genuinely different scaling profile (CPU/GPU-bound, bursty, retry-heavy).

## 5. Processing is asynchronous, the UI is not

Ingestion takes 4-90 s per document. The UI never blocks on it.

```
POST /documents  -->  202 Accepted + documentId (status = QUEUED)
                        |
                        +- worker claims   --> EXTRACTING --> SSE push
                        +- OCR if needed   --> OCR         --> SSE push
                        +- chunk + embed   --> INDEXING     --> SSE push
                        +- terminal        --> READY|FAILED --> SSE push
```

The frontend models a document as a **state machine with an optimistic local mirror**, so the
pipeline visual animates from the moment of drop, before the server has replied. A failed
document is a *visible, retryable* first-class object, never a swallowed error.

## 6. Trust boundary

The AI layer has **no write access to case state**. It emits *proposals*:

- proposed classification
- proposed extractions
- proposed findings
- proposed risk score

A proposal becomes case state only via **(a)** auto-accept above a configured confidence
threshold, logged with `actorType = SYSTEM`, or **(b)** an explicit human accept/reject, logged
with `actorType = USER`. This single rule is what makes the audit trail meaningful, and it is
what the entire "Findings / Review / Timeline" UI triad exists to express.

## 7. Non-goals for Phase 1

Explicitly out of scope in this build: real OCR, real embeddings, vector search, live LLM calls,
model evaluation harness, multi-tenant billing, mobile native apps. All backend behaviour is
represented by typed mock data with the exact shapes the API will return, so the swap in Phase 2
is a transport change, not a rewrite.

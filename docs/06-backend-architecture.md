# 06 - Backend Architecture (original design)

> ## ⚠ This document is the original design, not the built system
>
> It was written before implementation and describes a topology that was
> **deliberately not built**. What actually exists:
>
> | This document says | What was built |
> | --- | --- |
> | Redis job queue, `arq` worker, four named queues | **One database-backed queue** - a `job` table claimed with a conditional `UPDATE`. Rationale in [`docs/19`](19-engineering-decisions.md#d1--one-database-no-message-broker) |
> | Redis pub/sub per case for SSE | SSE reads directly from the database |
> | S3-compatible object store for originals | Local filesystem via `ECI_STORAGE_DIR` |
> | `maintenance` queue assembling export bundles | No export bundle exists |
>
> Kept because the reasoning is worth reading and because the decision to
> *reject* this design is itself part of the record. For the architecture that
> runs, see the README and [`docs/18`](18-phase2-implementation.md).

## 1. Deployable topology

```
                    +--------------------+
   client  ------->  |  api  (FastAPI)    |  uvicorn, N replicas, stateless
                    +---+-------------+--+
                        |             |
                 asyncpg|             |redis
                    +---v---+     +---v----+
                    | Postgres|    | Redis  |  queue + cache + SSE pub/sub
                    | pgvector|    +---+----+
                    +---+-----+        |
                        |          +---v-----------------+
                        +----------|  worker  (arq)      |  M replicas
                                   |  ingestion pipeline |  CPU-bound
                                   +---+-----------------+
                                       |
                                   +---v------+
                                   | S3/MinIO |  originals + derivatives
                                   +----------+
```

Everything ships as containers; `docker-compose.yml` for local, the same images for deploy.

## 2. Package layout

```
api/
  app/
    main.py                 app factory, middleware, lifespan
    config.py               pydantic-settings
    deps.py                 DI: db session, current_user, rbac guard
    api/v1/
      cases.py documents.py findings.py search.py review.py
      events.py health.py auth.py admin.py
    domain/                 pure logic, no I/O
      case_state.py         the transition table from doc 03, executable
      document_state.py
      coverage.py           evidence manifest resolution
      risk.py               weighted risk components
      escalation.py         rules R1-R7
    services/
      case_service.py ingestion_service.py intelligence_service.py
      governance_service.py
    ingestion/
      pipeline.py           orchestrator
      steps/ virus.py extract.py ocr.py layout.py chunk.py embed.py
      adapters/ pdf.py image.py email.py office.py
    intelligence/
      classify.py extract.py retrieve.py summarise.py contradict.py
      prompts/ *.jinja
      eval/ groundedness.py retrieval.py extraction.py
    db/
      models/ *.py          SQLAlchemy 2.0 declarative
      repositories/ *.py
      session.py
    events/
      emitter.py            single choke point for case_events
      schemas.py
  alembic/
  tests/
    unit/ domain/ ...       state machines, coverage, risk, escalation
    integration/ api/ ...   testcontainers-postgres
    fixtures/               the same demo case the frontend uses
```

**Import rule enforced in CI:** `domain/` may not import from `services/`, `db/`, or `api/`. All
business rules are pure functions over dataclasses, which is what makes them cheap to unit-test
and what keeps the state machine identical to its documentation.

## 3. Request lifecycle

```
request
  -> CORS + request-id middleware
  -> auth middleware        decode JWT, load principal, attach to request.state
  -> route handler
       -> deps.require(Permission.CASE_UPDATE)     RBAC guard, 403 on failure
       -> pydantic request model validation        422 on failure
       -> service call (transaction opens)
            -> domain function (pure)
            -> repository write
            -> events.emit(...)                    same transaction
       -> commit
  -> pydantic response model
  -> audit middleware writes access log (read-side, separate from case_events)
```

`events.emit` participating in the same transaction is the crucial detail: it is impossible to
change case state without an event row, because both succeed or both roll back.

## 4. Async work

`arq` on Redis. Chosen over Celery for a native-async codebase, and over a database queue because
ingestion bursts (a 40-document case dropped at once) want a real broker.

| Queue | Concurrency | Jobs |
| --- | --- | --- |
| `ingest.fast` | 16 | virus scan, native text extraction, chunking |
| `ingest.heavy` | 4 | OCR, layout analysis, image derivatives |
| `intel` | 8 | classification, extraction, embedding, summarisation |
| `maintenance` | 2 | retention, re-index, export bundle assembly |

Retries: exponential backoff, max 3, then `FAILED` with the stage recorded. Idempotency by
`(document_id, stage)` - a re-run never duplicates chunks.

## 5. Realtime

`GET /api/v1/cases/{id}/stream` - SSE, one Redis pub/sub channel per case.
Event frames reuse the `CaseEvent` schema, so the client's timeline reducer and its live-update
reducer are the same code path. WebSockets were rejected: the traffic is strictly server→client,
and SSE survives proxies and reconnects for free.

## 6. Testing strategy

| Layer | Tool | What is asserted |
| --- | --- | --- |
| Domain | pytest, property-based via hypothesis | every illegal transition raises; risk is monotonic in each component |
| Repository | pytest + testcontainers Postgres | pgvector queries, cascade deletes, ledger append-only trigger |
| API | httpx AsyncClient | RBAC matrix (every route × every role), validation, pagination |
| Pipeline | golden files | a fixed PDF produces byte-stable chunks |
| Eval | offline harness | groundedness, citation precision, extraction F1 against a labelled set |

Coverage gate 85% on `domain/` and `services/`, 70% overall.

## 7. Operational concerns

- **Migrations**: Alembic, forward-only, every migration reversible in staging.
- **Config**: 12-factor, `pydantic-settings`, secrets from env/secret manager only.
- **Observability**: structlog JSON logs with `request_id` + `case_id`, OpenTelemetry traces,
  Prometheus counters for pipeline stage duration and failure rate - the same series that back the
  in-product System Health page.
- **Rate limits**: per-principal token bucket; upload endpoints additionally limited by bytes/min.
- **Data residency**: object store bucket per region; `Case.region` pins all derivatives.

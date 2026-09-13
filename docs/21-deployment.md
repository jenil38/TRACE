# 21 - Deployment

What it takes to run this outside a laptop, what changes from the demo stack, and
what has and has not been executed.

> **Verification status.** Everything in this document is written against the
> real configuration surface of the application - the environment variables
> exist, the startup guard is enforced, the migrations run. But **Docker is not
> available in the environment this project was built in**, so the container
> builds and the compose stack have not been executed here, and the GitHub
> Actions workflow has not run on GitHub. Treat this as a deployment design with
> a verified application layer, not as a deployment that has been performed.

---

## 1 · Topology

Four processes and two stateful dependencies.

| Component | What it is | Scales |
| --- | --- | --- |
| **web** | Next.js standalone server | horizontally, stateless |
| **api** | FastAPI under uvicorn | horizontally, stateless |
| **worker** | `python -m app.workers.worker` | horizontally, claims are safe under concurrency |
| **db** | PostgreSQL 16 with the `vector` extension | vertically; read replicas would need routing work that is not written |
| **documents** | a filesystem path (`ECI_STORAGE_DIR`) | must be shared storage if api and worker are on different hosts |

The worker is a separate process specifically so CPU-bound ingestion - PDF
parsing, OCR, embedding - never competes with request handling for the GIL. Two
web processes and four workers is a reasonable starting shape; the queue is a
table, so adding workers needs no coordination.

**The one hard constraint:** `api` and `worker` must see the same document
storage. In compose that is a shared volume. Anywhere else it is either a shared
filesystem or, better, object storage - see §6.

---

## 2 · The local stack

```bash
docker compose up --build
docker compose exec api python -m app.scripts.seed
```

This is the demo stack and it says so: `docker-compose.yml` sets
`ECI_ENVIRONMENT=development`, which is the only environment in which the API
will start with the repository's default signing key.

Scale the worker to see the queue behave under concurrency:

```bash
docker compose up --scale worker=4
```

---

## 3 · What changes for a real deployment

In order of importance.

### 3.1 Secrets

```
ECI_JWT_SECRET       # ≥32 chars, from a secret manager, never in an image
ECI_DATABASE_URL     # includes credentials; inject at runtime
ECI_ENVIRONMENT      # production
```

The API **refuses to start** if `ECI_ENVIRONMENT` is anything other than
`development` or `test` and the signing key is the default or under 32
characters. That is deliberate: a default signing key outside development is a
silent total compromise of every token, so failing to boot is the correct
behaviour. Do not work around it by setting the environment back to
`development`.

Rotating `ECI_JWT_SECRET` invalidates every issued token. That is a forced
logout, not an outage - but schedule it.

### 3.2 Database

Managed PostgreSQL 16 with the `vector` extension enabled:

```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

Alembic owns the schema. The API never creates tables in a real deployment.
Run migrations as a **release step, before** new application containers start:

```bash
alembic upgrade head
```

Every migration in this repository has a working `downgrade`, and CI proves a
full `upgrade head` → `downgrade base` cycle, because a migration that cannot be
reversed is a migration that cannot be rolled back during an incident.

**The pgvector index is dialect-conditional.** On PostgreSQL the embedding column
is a real `vector` with an `ivfflat` index; on SQLite it is a JSON array searched
brute-force in process. The observability page displays which one is live, so
nobody has to guess whether vector search is actually indexed.

### 3.3 CORS and origins

```
ECI_CORS_ORIGINS=["https://cases.example.com"]
NEXT_PUBLIC_API_URL=https://api.example.com/api/v1
```

`NEXT_PUBLIC_API_URL` is baked in at **build** time - it is a build arg in
`web/Dockerfile`, not a runtime variable. A web image built for one environment
cannot be promoted to another; build per environment.

Note that `localhost` and `127.0.0.1` are different origins to a browser. Both
are in the development default because leaving one out produces a CORS failure
that looks like an API outage.

### 3.4 TLS and headers

Terminate TLS at the load balancer. The application already sends
`Content-Security-Policy: default-src 'none'`, `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`, on error
responses as well as successful ones. Outside development and test it also
sends `Strict-Transport-Security`; keeping HSTS at the edge as well does no harm.

### 3.5 Rate limiting

The limiter is **in-process fixed-window**. Behind a load balancer with N
instances the effective limit is N× the configured one. For the login and
registration limits that matters, so either terminate rate limiting at the edge
or accept the multiplier knowingly. A shared-store limiter is on the future-work
list and is not written.

---

## 4 · Health and readiness

| Endpoint | Use |
| --- | --- |
| `GET /api/v1/health` | liveness - cheap, no database round trip |
| `GET /api/v1/health/detail` | readiness and dashboards - checks the database, reports queue depth and the configured model stack |

The worker has no HTTP surface. Its liveness is inferred from the most recent job
claim, shown on the observability page. There is no heartbeat table, and the UI
says "never in this deployment" rather than inventing an UP badge.

---

## 5 · Configuration reference

Everything is `ECI_`-prefixed. Defaults run offline with no API keys.

| Variable | Default | Change it when |
| --- | --- | --- |
| `ECI_DATABASE_URL` | SQLite file | always, in production |
| `ECI_ENVIRONMENT` | `development` | always, in production |
| `ECI_JWT_SECRET` | dev default | always, in production |
| `ECI_STORAGE_DIR` | `api/storage/documents` | when using shared or mounted storage |
| `ECI_CORS_ORIGINS` | localhost variants | always, in production |
| `ECI_EMBEDDING_PROVIDER` | `local` | switching to a hosted embedder - **requires a reindex and threshold recalibration** |
| `ECI_GENERATOR_PROVIDER` | `extractive` | switching to a hosted generator |
| `ECI_ANTHROPIC_API_KEY` / `ECI_OPENAI_API_KEY` | empty | with the matching provider |
| `ECI_TAU_RETRIEVAL` | `0.25` | after changing the embedder - see below |
| `ECI_TAU_AUTO` / `ECI_TAU_REVIEW` | `0.92` / `0.70` | tuning auto-accept and escalation |
| `ECI_CHUNK_STRATEGY` | `structure` | evaluating `fixed` - **requires a reindex** |
| `ECI_OCR_ENGINE` | `auto` | pinning Tesseract or RapidOCR |
| `ECI_RATE_LIMIT_ENABLED` | `true` | never, in production |
| `ECI_WORKER_POLL_SECONDS` | `1.0` | trading queue latency against database load |
| `ECI_EMBEDDED_WORKER` | `false` | hosting the API and worker as one process, e.g. a single free web service |

### Changing the embedder is not a config change

`ECI_TAU_RETRIEVAL` is calibrated against the current embedder's score
distribution. A different model produces a different distribution, so the same
threshold means something different - usually "accept everything" or "accept
nothing". Switching embedders means:

1. change the provider and dimension,
2. run a full reindex,
3. re-run the evaluation set at several thresholds,
4. set the threshold from that measurement.

The Evaluation Lab exists to make step 3 a five-minute job rather than a guess.

---

## 6 · Known gaps for production

Stated rather than papered over.

- **Documents are on a filesystem.** Fine for one host or a shared volume; wrong
  for a multi-AZ deployment. The storage layer is accessed through one module,
  so an S3/Blob adapter is a contained change - it is not written.
- **No object-level encryption at rest** beyond what the volume or bucket
  provides. Per-tenant keys are on the future-work list.
- **In-process rate limiting** - see §3.5.
- **No read replicas or connection-pool routing.** Every query goes to the
  primary.
- **No backup or restore procedure is committed.** Managed PostgreSQL snapshots
  cover the database; document storage would need its own policy.
- **Single region.**

None of these block the demo, and pretending otherwise by committing
infrastructure code that has never been applied would make the repository less
trustworthy, not more.

---

## 7 · Release checklist

1. `alembic upgrade head` against the target database, as a release step.
2. Confirm `ECI_ENVIRONMENT=production` and a real `ECI_JWT_SECRET` - the API
   will refuse to start otherwise, which is the intended check.
3. Build the web image with the correct `NEXT_PUBLIC_API_URL` for that
   environment.
4. Deploy `api`, then `worker`, then `web`.
5. Hit `/api/v1/health/detail` and confirm the database is reachable and the
   embedding model is what you expect.
6. Open the observability page and confirm the dialect reads `postgresql` and
   the vector index reads `ivfflat`. If it says brute-force, the extension is
   missing and search will be slow rather than broken - which is exactly the
   failure that is easy to miss without the display.

---

## 8 · Hosted demo: Render and Vercel

The public demo runs the smallest honest shape of this system, on free tiers.

| Piece | Where | How |
| --- | --- | --- |
| **web** | Vercel | root directory `web`, with `NEXT_PUBLIC_API_URL` set before the first build |
| **api + worker** | Render, one Docker web service | `render.yaml`; `api/start.sh` migrates, seeds, then serves on `$PORT` |
| **db** | SQLite inside the API container | the free tier has no persistent disk |

What differs from §1, and why:

- **One process, not two.** `ECI_EMBEDDED_WORKER=true` runs the job loop on a
  thread inside the API, because the free tier offers no background workers.
  That is exactly the GIL contention §1 warns about. For a demo it is an
  acceptable trade; the separate worker remains the default everywhere else.
- **SQLite, and it resets.** The service has no persistent disk and sleeps when
  idle, so every cold start rebuilds the schema and re-seeds the fictional demo
  case. Nothing a visitor uploads outlives a restart, and vector search is
  brute-force, which the observability page reports.
- **Cold starts are slow.** The first request after a quiet spell wakes the
  service, and it answers only once migrations and the seed have run.
- **No signing key is ever typed.** Render generates `ECI_JWT_SECRET`
  (`generateValue` in the blueprint), so it is never committed or copied.

Order of operations, because each side needs the other's URL:

1. Create the Render blueprint from `render.yaml` with a placeholder
   `ECI_CORS_ORIGINS`, and note the service URL.
2. Import the repository into Vercel with root directory `web` and
   `NEXT_PUBLIC_API_URL=https://<render-service>/api/v1`, then deploy.
3. Set `ECI_CORS_ORIGINS=["https://<vercel-domain>"]` on Render; the API
   restarts with the new origin.

`NEXT_PUBLIC_API_URL` also feeds the web app's Content-Security-Policy
`connect-src`, so a build without it blocks every API call from the browser.

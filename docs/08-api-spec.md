# 08 - API Structure

Base: `/api/v1`. JSON only. JWT bearer. Cursor pagination. All mutating routes accept an
`Idempotency-Key` header.

## Conventions

- **Errors** use RFC 9457 problem+json:
  `{ "type": "/errors/case-state-invalid", "title": "...", "status": 409, "detail": "...",
    "instance": "/api/v1/cases/…", "traceId": "…" }`
- **Pagination**: `?limit=50&cursor=…` → `{ "items": [...], "nextCursor": "…", "total": 1284 }`
- **Filtering**: repeatable typed params, e.g. `?state=ANALYSIS&state=IN_REVIEW&riskBand=HIGH`
- **Sorting**: `?sort=-riskScore,slaDueAt`
- **Sparse fields**: `?include=riskComponents,counts` - the case index does not pay for the
  workspace payload.

## Auth

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/auth/login` | → access (15 min) + refresh (7 d, httpOnly cookie, rotating) |
| POST | `/auth/refresh` | rotation with reuse detection |
| POST | `/auth/logout` | revokes the refresh family |
| GET | `/auth/me` | principal + effective permissions (drives UI capability gating) |

## Cases

| Method | Path | Permission / behaviour |
| --- | --- | --- |
| GET | `/cases` | `case:read` | list + filters + saved views |
| POST | `/cases` | `case:create` | → 201, emits `CASE.CREATED` |
| GET | `/cases/{id}` | `case:read` | full case aggregate |
| PATCH | `/cases/{id}` | `case:update` | title, priority, assignee, claim value |
| POST | `/cases/{id}/transition` | `case:update` | `{ "to": "IN_REVIEW", "reason": "…" }` → 409 if the transition table forbids it |
| POST | `/cases/{id}/decide` | `case:decide` | `{ outcome, rationale }`, guarded by authority limit |
| POST | `/cases/{id}/assign` | `case:assign` | |
| GET | `/cases/{id}/coverage` | `case:read` | manifest resolution + gaps |
| GET | `/cases/{id}/stream` | `case:read` | **SSE** live events |
| GET | `/cases/{id}/export` | `case:export` | provenance bundle (PDF + JSON), async → job id |

## Documents

| Method | Path | Permission / behaviour |
| --- | --- | --- |
| POST | `/cases/{id}/documents` | `document:upload` | multipart or pre-signed init → **202** + document stub |
| GET | `/cases/{id}/documents` | `document:read` | |
| GET | `/documents/{id}` | `document:read` | includes pipeline status detail |
| GET | `/documents/{id}/content` | `document:read` | short-lived signed URL |
| GET | `/documents/{id}/pages/{n}` | `document:read` | page render + chunk bboxes for overlay |
| POST | `/documents/{id}/retry` | `document:upload` | re-enqueue from `failureStage` |
| POST | `/documents/{id}/reclassify` | `document:update` | human override of `docClass` |
| DELETE | `/documents/{id}` | `document:delete` | soft delete, event logged |

Files above the direct-upload threshold use a pre-signed flow: `POST /documents:init` returns a
PUT; the client uploads directly to object storage; `POST /documents:complete` enqueues ingestion.

## Findings & intelligence

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/cases/{id}/findings` | `finding:read` |
| POST | `/findings/{id}/accept` | `finding:decide` |
| POST | `/findings/{id}/reject` | `finding:decide` |
| POST | `/findings:bulk-accept` | `finding:decide` |
| GET | `/cases/{id}/entities` | `case:read` |
| GET | `/cases/{id}/contradictions` | `case:read` |
| POST | `/contradictions/{id}/resolve` | `finding:decide` |
| GET | `/cases/{id}/policy-references` | `case:read` |
| POST | `/cases/{id}/summarise` | `ai:invoke` - regenerate the grounded brief |

## Search & copilot

| Method | Path | Body / response |
| --- | --- | --- |
| POST | `/cases/{id}/search` | `{ query, mode: "semantic"|"lexical"|"hybrid", topK, filters }` |
| POST | `/cases/{id}/ask` | `{ question, scope: "case"|"case+policy" }` → **SSE stream** of tokens then a terminal `citations` frame |

The final frame includes retrieval diagnostics and citation objects; streaming text is never
committed to case state until the terminal grounded response has passed validation.

## Review

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/review` | `review:read` - queue with reason codes and SLA headroom |
| POST | `/review/{id}/claim` | `review:act` |
| POST | `/review/{id}/approve` | `review:act` |
| POST | `/review/{id}/return` | `review:act` |

## Governance

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/cases/{id}/events` | `case:read` - the ledger, filterable by actor type |
| GET | `/audit` | `audit:read` - org-wide, cross-case |
| GET | `/health` | public liveness; `/health/detail` requires `ops:read` |
| GET | `/metrics` | Prometheus scrape, network-restricted |

## Frontend repository mapping (Phase 1 → Phase 2)

Every mock function in `web/src/data/` mirrors one endpoint exactly:

| Mock function | Endpoint |
| --- | --- |
| `listCases(filter)` | `GET /cases` |
| `getCase(id)` | `GET /cases/{id}` |
| `getCaseDocuments(id)` | `GET /cases/{id}/documents` |
| `getCaseFindings(id)` | `GET /cases/{id}/findings` |
| `getCaseEntities(id)` | `GET /cases/{id}/entities` |
| `getCaseContradictions(id)` | `GET /cases/{id}/contradictions` |
| `getCaseEvents(id)` | `GET /cases/{id}/events` |
| `searchCase(id, query)` | `POST /cases/{id}/search` |
| `askCopilot(id, question)` | `POST /cases/{id}/ask` |

The view layer depends on repository-shaped functions rather than importing mock data directly.
Replacing the Phase 1 transport therefore changes one boundary, not each screen.

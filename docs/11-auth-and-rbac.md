# 11 - Authentication & RBAC

## 1. Authentication

| Aspect | Decision |
| --- | --- |
| Primary | Email + password (argon2id, m=64 MiB, t=3, p=4) |
| Enterprise | OIDC / SAML SSO per organisation, JIT provisioning, group→role mapping |
| MFA | TOTP required for `REVIEWER`, `COMPLIANCE`, `ADMIN`; optional for `ANALYST` |
| Access token | JWT, 15 min, `RS256`, claims: `sub, org, roles[], perms[], authority_limit, jti` |
| Refresh token | opaque, 7 d, httpOnly + Secure + SameSite=Strict cookie, **rotating** |
| Reuse detection | a replayed refresh token revokes the entire family and emits `SECURITY.TOKEN_REUSE` |
| Service auth | mTLS + scoped machine tokens for the ingestion workers |

The access token carries a **flattened permission list** so the frontend can gate UI affordances
without an extra round trip. It is a UX optimisation only - the server re-checks every permission
on every request. Client-side gating is never a security boundary.

## 2. Roles

| Role | Intent | Key permissions |
| --- | --- | --- |
| `VIEWER` | read-only stakeholder | `case:read`, `document:read`, `finding:read` |
| `ANALYST` | owns cases, does the work | + `case:create/update`, `document:upload/update/delete`, `finding:decide`, `ai:invoke`, `case:escalate` |
| `SENIOR_ANALYST` | analyst with decision authority | + `case:decide` (bounded by `authority_limit`) |
| `REVIEWER` | works the review queue | + `review:read/act`, `case:decide`, `case:assign` |
| `COMPLIANCE` | audit and export | `case:read` (org-wide), `audit:read`, `case:export`, `case:redact` |
| `OPS` | platform health | `ops:read`, `document:retry`, `health:detail` |
| `ADMIN` | org administration | user/role management, thresholds, retention, connectors |
| `EXTERNAL_ASSESSOR` | case-scoped outsider | `case:read`, `document:upload` - **scoped to a single case**, time-boxed |

Roles are additive bundles. A user may hold several; effective permissions are the union.

## 3. Permission catalogue

```
case:read case:create case:update case:assign case:escalate case:decide
case:export case:redact case:delete
document:read document:upload document:update document:delete document:retry
finding:read finding:decide
review:read review:act
ai:invoke
audit:read ops:read health:detail
org:users org:roles org:settings org:connectors
```

Permission names are stable API vocabulary. Roles are organisation-configurable bundles of those
permissions; adding a role does not require changing route code.

## 4. Enforcement

RBAC is enforced at three layers:

1. **Tenant isolation** - every query is filtered by `org_id` from the token at the repository
   boundary. Cross-organisation identifiers return 404 rather than confirming that a record exists.
2. **Route permission** - a dependency checks the required permission before the handler runs.
3. **Resource rule** - ownership, case-scoped grants, authority limits and lifecycle invariants are
   checked against the loaded object.

   > Tenant isolation must apply to intelligence queries as well as CRUD. The earlier assumption was
   > not true: global retrieval was scoped by *case*, so a search that omitted a case id pooled
   > candidates across organisations and returned their document text. `org_id` is now a required
   > argument to every retrieval entry point and is asserted by
   > `tests/api/test_tenant_isolation.py`, which fails if the filter is removed.

A route permission is necessary but not sufficient. `case:update` does not let an analyst edit a
case assigned to another analyst; `case:decide` does not bypass the principal's authority limit;
and no content mutation is accepted after closure. The full role × route × resource-state matrix
× (owned / not-owned / closed) is a generated test in `tests/integration/test_rbac.py`.

## 5. Frontend implications (implemented in Phase 1 shape)

| Concern | Rule |
| --- | --- |
| Case scoping | `EXTERNAL_ASSESSOR` grants are rows in `user_role` with `scope = case_id` and an expiry |
| Navigation | routes whose read permission is absent are not rendered |
| Affordances | mutation controls are hidden or disabled from effective permissions |
| Disabled state | the reason is stated; absence alone must not leave the user guessing |
| Expiry | an expired scoped grant produces the same 404 as a resource that never existed |

The UI consumes the effective permission list from `/auth/me`; it never infers authority from a
role label. This lets custom role bundles work without frontend changes. Server enforcement remains
authoritative if a user constructs a request outside the UI.

## 6. Security events

Authentication events (login success/failure, logout, role change, MFA reset and
`SECURITY.TOKEN_REUSE`) land in the org audit log, separate from per-case `case_event` rows.
They carry request id, actor, IP, user agent and outcome, but never raw credentials or tokens.

# 07 - Database Entities & Schema

PostgreSQL 16 + `pgvector`. All ids are UUIDv7 (time-ordered) except human-facing case numbers.
All timestamps are `timestamptz`. All tables carry `created_at`; mutable tables carry `updated_at`.

## 1. Entity relationship overview

```
organisation 1---* user *---* role
organisation 1---* case
case 1---* document 1---* page 1---* chunk
case 1---* entity 1---* entity_mention *---1 chunk
case 1---* finding 1---* citation *---1 chunk
case 1---* contradiction *---* finding      (via contradiction_finding)
case 1---* evidence_gap
case 1---* policy_reference *---1 chunk     (chunk in a policy document)
case 1---* note
case 1---* review_item
case 1---* case_event                       (append-only)
```

## 2. Core tables

### `organisation`
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| name | text | |
| region | text | data residency pin |
| settings | jsonb | thresholds: tau_auto, tau_review, tau_retrieval |

### `user`
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| org_id | uuid fk | |
| email | citext unique | |
| display_name | text | |
| password_hash | text | argon2id |
| status | enum | `ACTIVE, SUSPENDED, INVITED` |
| authority_limit | numeric(14,2) | max claim value this user may decide alone |
| last_login_at | timestamptz | |

### `role` / `user_role`
Roles are named bundles of permissions; see doc 11. `user_role(user_id, role_id, scope)` where
`scope` is `ORG` or a specific `case_id` (case-scoped grants for external assessors).

### `case`
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| org_id | uuid fk | |
| case_number | text unique | `CLM-2024-88431`, human key |
| title | text | |
| case_type | enum | `AUTO_CLAIM, PROPERTY_CLAIM, LIABILITY, FRAUD_REFERRAL, ...` |
| state | enum | doc 03 case states |
| priority | enum | `LOW, NORMAL, HIGH, URGENT` |
| risk_score | smallint | 0-100, nullable until first scoring |
| risk_band | enum | derived, stored for index efficiency |
| risk_components | jsonb | `{evidenceIntegrity, behavioural, financial, policyAlignment}` |
| confidence | numeric(4,3) | aggregate AI confidence for the case |
| claim_value | numeric(14,2) | |
| currency | char(3) | |
| assignee_id | uuid fk null | |
| opened_at | timestamptz | |
| sla_due_at | timestamptz | |
| decided_at | timestamptz null | |
| outcome | enum null | `APPROVED, PARTIALLY_APPROVED, DENIED, WITHDRAWN, REFERRED` |
| outcome_rationale | text null | |

Indexes: `(org_id, state)`, `(org_id, assignee_id, state)`, `(org_id, risk_band)`,
`(org_id, sla_due_at)`, GIN on `to_tsvector(title || case_number)`.

### `document`
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| case_id | uuid fk | |
| filename | text | |
| mime_type | text | |
| byte_size | bigint | |
| sha256 | char(64) | dedupe within a case |
| storage_key | text | object store key of the original |
| doc_class | enum null | `CLAIM_FORM, POLICE_REPORT, REPAIR_INVOICE, EMAIL_THREAD, WITNESS_STATEMENT, POLICY_SCHEDULE, RECEIPT, REGISTRATION, ASSESSOR_REPORT, PHOTO, UNKNOWN` |
| doc_class_confidence | numeric(4,3) null | |
| status | enum | doc 03 document states |
| failure_stage | text null | |
| failure_code | text null | |
| failure_message | text null | |
| retry_count | smallint default 0 | |
| page_count | int null | |
| requires_ocr | boolean | |
| ocr_confidence | numeric(4,3) null | mean page confidence |
| text_layer_coverage | numeric(4,3) null | drives the OCR decision |
| language | text null | |
| supersedes_id | uuid fk null | previous version |
| uploaded_by | uuid fk | |
| ingested_at | timestamptz null | |

Unique: `(case_id, sha256)` - re-uploading the same bytes is a no-op, not a duplicate.

### `page`
`id, document_id, page_number, width_pt, height_pt, ocr_confidence, thumbnail_key`.

### `chunk` - the retrieval unit
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| document_id | uuid fk | |
| page_id | uuid fk null | null for non-paginated sources (email bodies) |
| ordinal | int | order within the document |
| content | text | normalised text |
| token_count | int | |
| bbox | jsonb null | `{x, y, w, h}` in page points - **this is what makes citations clickable** |
| section_path | text null | `"4.2 > Exclusions > Flood"` from layout analysis |
| embedding | vector(1024) | |
| checksum | char(64) | idempotent re-chunking |

Index: `ivfflat (embedding vector_cosine_ops) WITH (lists = 200)` (HNSW once the corpus grows),
plus `(document_id, ordinal)` and a GIN `tsvector` for hybrid lexical search.

### `entity`
`id, case_id, entity_type (PERSON|ORG|VEHICLE|LOCATION|DATE|MONEY|POLICY_NUMBER|PHONE|EMAIL|IBAN),
canonical_value, normalised_value jsonb, mention_count, first_seen_at, confidence`.

Canonicalisation is a real problem: "R. Whitfield", "Whitfield, Rachel", "rachel.whitfield@..."
must resolve to one entity. Strategy: type-specific normalisation → blocking key → similarity
merge with a stored `merge_reason` so a wrong merge is explainable and reversible.

### `entity_mention`
`id, entity_id, chunk_id, span_start, span_end, surface_form, confidence`.

### `finding` - an AI proposal
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| case_id | uuid fk | |
| finding_type | enum | `EXTRACTION, SUMMARY, RISK_SIGNAL, POLICY_MATCH, TIMELINE_EVENT, ANOMALY` |
| category | text | e.g. `incident.date`, `vehicle.odometer` |
| label | text | human-readable claim |
| value | jsonb null | structured value for extractions |
| confidence | numeric(4,3) | |
| status | enum | `PROPOSED, ACCEPTED, REJECTED, SUPERSEDED, DISPUTED` |
| model_id | text | which model produced it |
| prompt_version | text | reproducibility |
| decided_by | uuid fk null | |
| decided_at | timestamptz null | |
| decision_note | text null | |

### `citation`
`id, finding_id, chunk_id, quote text, relevance numeric(4,3)`.
A `finding` of type `EXTRACTION`, `SUMMARY` or `POLICY_MATCH` **must** have ≥ 1 citation -
enforced by a deferred constraint trigger, not by application convention.

### `contradiction`
`id, case_id, severity (LOW|MEDIUM|HIGH), kind (VALUE_MISMATCH|TIMELINE_CONFLICT|
IDENTITY_CONFLICT|POLICY_CONFLICT), description, status (OPEN|RESOLVED|DISMISSED),
resolution_note, resolved_by, resolved_at` + join table `contradiction_finding`.

### `evidence_gap`
`id, case_id, required_type, status (OPEN|SATISFIED|WAIVED), waived_by, waived_reason,
requested_at, satisfied_by_document_id`.

### `policy_reference`
`id, case_id, chunk_id, clause_ref, title, effect (COVERS|EXCLUDES|LIMITS|REQUIRES), relevance`.

### `note`
`id, case_id, author_id, body, pinned bool, anchors jsonb` where anchors optionally point at a
document/page/bbox so a human note has the same provenance shape as an AI citation.

### `review_item`
`id, case_id, reason_codes text[], opened_at, opened_by, assigned_to, status
(PENDING|IN_PROGRESS|APPROVED|RETURNED), decision_note, decided_by, decided_at, sla_due_at`.

### `case_event` - the ledger
| column | type | notes |
| --- | --- | --- |
| id | uuid pk | |
| case_id | uuid fk | |
| seq | bigint | monotonic per case, from a per-case sequence |
| event_type | text | dotted, see doc 12 |
| actor_type | enum | `USER, SYSTEM, MODEL, INTEGRATION` |
| actor_id | uuid null | |
| subject_type | text null | `document, finding, contradiction, ...` |
| subject_id | uuid null | |
| payload | jsonb | before/after, reason, model metadata |
| request_id | text null | ties back to the access log |
| occurred_at | timestamptz | |

**Append-only enforcement:** `REVOKE UPDATE, DELETE ON case_event FROM app_role;` plus a
`BEFORE UPDATE OR DELETE` trigger that raises. The ledger is the product's integrity claim; it is
protected at the database level, not by trusting the ORM.

## 3. Derived/materialised

- `case_summary_mv` - per-case counts (documents by status, open contradictions, gaps, pending
  findings) refreshed on event write. Backs the case index table and the command centre without
  N+1 aggregation.
- `org_daily_metrics` - throughput, cycle time, escalation rate, extraction failure rate. Backs
  System Health and the evaluation preview.

## 4. Retention & deletion

`case.retention_until` set at `CLOSED`. A maintenance job hard-deletes object-store originals and
chunk content at expiry while **retaining** `case_event` rows with content fields nulled - so the
fact that a decision happened survives even after the evidence is legally required to be gone.

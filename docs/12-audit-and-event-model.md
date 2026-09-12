# 12 - Audit & Event Model

## 1. Two distinct logs

| Log | Question it answers | Retention | Mutable |
| --- | --- | --- | --- |
| `case_event` | "What happened to this case, and who caused it?" | life of the case + retention window | **never** |
| `access_log` | "Who looked at what, when, from where?" | 400 days | never |

They are separate because they have different readers (investigator/compliance vs security),
different volumes (thousands vs millions), and different retention obligations. Conflating them
produces a case timeline drowned in page views.

## 2. Event taxonomy

Dotted `DOMAIN.ACTION`, past tense, one event per meaningful state change.

```
CASE.CREATED            CASE.UPDATED           CASE.STATE_CHANGED
CASE.ASSIGNED           CASE.REASSIGNED        CASE.PRIORITY_CHANGED
CASE.ESCALATED          CASE.INFO_REQUESTED    CASE.DECIDED
CASE.WITHDRAWN          CASE.CLOSED            CASE.EXPORTED
CASE.RISK_SCORED

DOCUMENT.UPLOADED       DOCUMENT.STAGE_STARTED DOCUMENT.STAGE_COMPLETED
DOCUMENT.CLASSIFIED     DOCUMENT.OCR_COMPLETED DOCUMENT.READY
DOCUMENT.FAILED         DOCUMENT.RETRIED       DOCUMENT.RECLASSIFIED
DOCUMENT.SUPERSEDED     DOCUMENT.DELETED       DOCUMENT.QUARANTINED

FINDING.PROPOSED        FINDING.ACCEPTED       FINDING.REJECTED
FINDING.SUPERSEDED      FINDING.DISPUTED

CONTRADICTION.DETECTED  CONTRADICTION.RESOLVED CONTRADICTION.DISMISSED
GAP.DETECTED            GAP.SATISFIED          GAP.WAIVED

AI.SUMMARY_GENERATED    AI.QUESTION_ASKED      AI.ANSWER_RETURNED
AI.INSUFFICIENT_EVIDENCE

REVIEW.OPENED           REVIEW.CLAIMED         REVIEW.APPROVED
REVIEW.RETURNED

NOTE.ADDED              NOTE.EDITED            NOTE.DELETED
```

## 3. Event envelope

```jsonc
{
  "id": "0192f3a1-...",
  "caseId": "0192f39c-...",
  "seq": 47,                          // monotonic per case
  "type": "FINDING.ACCEPTED",
  "actorType": "USER",                // USER | SYSTEM | MODEL | INTEGRATION
  "actorId": "0192f100-...",
  "actorLabel": "P. Raghavan",        // denormalised for immutable display
  "subjectType": "finding",
  "subjectId": "0192f4b2-...",
  "summary": "Accepted extraction: incident date 2024-11-08",
  "payload": {
    "before": { "status": "PROPOSED" },
    "after":  { "status": "ACCEPTED" },
    "confidence": 0.94,
    "modelId": "extract-v3",
    "promptVersion": "2024.11.2",
    "reason": null
  },
  "requestId": "req_7f3c...",
  "occurredAt": "2024-11-19T09:41:22.104Z"
}
```

**`actorLabel` is denormalised on purpose.** If a user is later renamed or deleted, the ledger must
still show who acted at the time. A join to a mutable `user` table would silently rewrite history.

## 4. Actor types and why they matter

| actorType | Meaning | UI treatment |
| --- | --- | --- |
| `USER` | a human clicked something | accent-bordered ledger row, avatar |
| `SYSTEM` | deterministic platform rule (auto-accept, SLA timer, retention) | neutral row, gear glyph |
| `MODEL` | an AI proposal was produced | dashed left border + model id chip |
| `INTEGRATION` | inbound from an external system | neutral row, plug glyph |

The timeline's default filter shows `USER` and `MODEL`. `SYSTEM` noise is one toggle away. The
visual distinction between "a person decided" and "a model proposed" is the single most important
affordance in the entire audit surface.

## 5. Write path guarantees

1. Events are written **in the same transaction** as the state change they describe. No dual-write,
   no outbox drift between state and ledger.
2. `seq` comes from a per-case sequence with a unique constraint on `(case_id, seq)`, so gaps and
   reordering are detectable.
3. On PostgreSQL, `UPDATE`/`DELETE` on `case_event` are blocked by a trigger installed in
   migration `b100_pgvector_and_ledger`. (SQLite has no equivalent; the local/dev database relies
   on the application never issuing one.)
4. `seq` is allocated by the database - `UPDATE ... SET event_seq = event_seq + 1 RETURNING` -
   not read into the process and incremented there. Two concurrent appends therefore serialise
   instead of computing the same position.

> **Not implemented.** A rolling per-case hash chain (`h_n = sha256(h_{n-1} || event_n)`) with
> stored checkpoints, and an export bundle carrying them, are **planned, not built**. This section
> previously described both as though they existed. Tamper-evidence today rests on the trigger and
> on the sequence constraint, which detect mutation *through* the database but not beneath it.

## 6. Read surfaces

| Surface | Source | Shape |
| --- | --- | --- |
| Case timeline page | `GET /cases/{id}/events` | grouped by day, filterable by actor type and subject |
| "Updated 14m ago" in the case header | latest event | relative time, tooltip with absolute + actor |
| Recent activity (Command Center) | cross-case event feed | 25 most recent, scoped by permission |
| Compliance audit | `GET /audit` | cross-case, exportable CSV/JSON |
| Live workspace updates | SSE `/cases/{id}/stream` | same envelope, reduced by the same client reducer |

Because the live stream and the historical query emit the identical envelope, the client has one
reducer. A late-arriving SSE frame and a page refresh converge on the same state by construction.

## 7. Export bundle (designed, NOT implemented)

> **There is no `/export` route.** Nothing in `app/api/` serves this, and no code
> assembles a zip. The section is kept as a specification of what a compliance
> deliverable would contain, because the *contents* are the considered part - but
> it describes future work, not behaviour you can invoke today.

The intended shape was `GET /cases/{id}/export` producing a zip:

```
case-CLM-2024-88431/
  narrative.pdf             human-readable dossier with inline citations
  case.json                 full aggregate, schema-versioned
  events.jsonl              the complete ledger
  events.checkpoint.txt     hash-chain checkpoints + signature
  documents/                originals (or redacted variants)
  chunks.jsonl              text + bbox for every cited chunk
  manifest.json             sha256 of every file, model ids, prompt versions
```

This bundle is the concrete artefact behind the product's claim of explainability: it lets a
third party reconstruct, offline, exactly why a decision was made and on what evidence.

# 03 — Case Lifecycle & State Machines

The case is the central object. Everything else — documents, findings, entities, events — hangs
off it. Three interlocking state machines govern the product: **case**, **document**, and
**finding**.

## 1. Case state machine

```
                        +------------------+
                        |      DRAFT       |  case shell exists, no evidence yet
                        +---------+--------+
                                  | first document reaches READY
                        +---------v--------+
                        |    INTAKE        |  evidence arriving, coverage incomplete
                        +---------+--------+
                                  | coverage check passes (or analyst overrides)
                        +---------v--------+
              +---------|   ANALYSIS       |---------+
              |         +---------+--------+         |
              |                   |                  |
   evidence gap /                 | findings settled  | contradiction or
   info requested                 |                   | low confidence or
              |         +---------v--------+          | value > threshold
     +--------v-------+ |   READY_FOR_     |  +-------v--------+
     |    BLOCKED     | |   DECISION       |  |   IN_REVIEW    |
     +--------+-------+ +---------+--------+  +-------+--------+
              |                   |                    |
              | info received     |                    | approved / rejected
              +---------> ANALYSIS <-------------------+  (rejected -> ANALYSIS)
                                  |
                        +---------v--------+
                        |    DECIDED       |  outcome recorded + rationale
                        +---------+--------+
                                  | retention window / appeal window elapses
                        +---------v--------+
                        |     CLOSED       |  immutable; export only
                        +------------------+

  any non-terminal state --> WITHDRAWN (claimant withdrew / duplicate / fraud referral out)
```

### Transition table

| From | To | Trigger | Guard | Event emitted |
| --- | --- | --- | --- | --- |
| — | `DRAFT` | analyst creates case | `case:create` | `CASE.CREATED` |
| `DRAFT` | `INTAKE` | first document `READY` | — | `CASE.STATE_CHANGED` |
| `INTAKE` | `ANALYSIS` | coverage satisfied **or** analyst override | `case:update` | `CASE.STATE_CHANGED` |
| `ANALYSIS` | `BLOCKED` | evidence gap raised / info requested | `case:update` | `CASE.INFO_REQUESTED` |
| `BLOCKED` | `ANALYSIS` | requested document reaches `READY` | — | `CASE.STATE_CHANGED` |
| `ANALYSIS` | `IN_REVIEW` | escalation rule fires **or** manual send | `case:escalate` | `CASE.ESCALATED` |
| `ANALYSIS` | `READY_FOR_DECISION` | no open contradictions, confidence ≥ τ_auto | — | `CASE.STATE_CHANGED` |
| `IN_REVIEW` | `READY_FOR_DECISION` | reviewer approves findings | `review:approve` | `REVIEW.APPROVED` |
| `IN_REVIEW` | `ANALYSIS` | reviewer rejects / returns | `review:reject` | `REVIEW.RETURNED` |
| `READY_FOR_DECISION` | `DECIDED` | decision recorded with rationale | `case:decide` | `CASE.DECIDED` |
| `DECIDED` | `CLOSED` | retention job | system | `CASE.CLOSED` |
| any | `WITHDRAWN` | withdrawal | `case:withdraw` | `CASE.WITHDRAWN` |

**Invariants**

1. A case can never reach `DECIDED` with an unresolved contradiction of severity `HIGH`.
2. A case can never reach `DECIDED` without at least one accepted finding carrying a citation.
3. Backward transitions are always permitted to `ANALYSIS` and always emit an event — the ledger
   never rewrites, it appends.
4. `CLOSED` is immutable. Reads and exports only.

### Escalation rules (the "why" shown in the review queue)

A case enters `IN_REVIEW` automatically when **any** rule fires:

| Rule | Condition | Reason code |
| --- | --- | --- |
| R1 | any finding with `confidence < 0.70` | `LOW_CONFIDENCE` |
| R2 | any open contradiction with severity ≥ `MEDIUM` | `CONTRADICTION` |
| R3 | `riskScore ≥ 70` | `HIGH_RISK` |
| R4 | claim value ≥ authority limit of assignee | `AUTHORITY_LIMIT` |
| R5 | required evidence type missing at decision time | `EVIDENCE_GAP` |
| R6 | retrieved policy clause conflicts with proposed outcome | `POLICY_CONFLICT` |
| R7 | any document failed ingestion and was not superseded | `INGESTION_FAILURE` |

The reason code is stored on the review item and rendered as a chip; the analyst never has to
guess why a case landed in the queue.

## 2. Document state machine

```
UPLOADED -> QUEUED -> SCANNING -> EXTRACTING -> [OCR] -> CHUNKING -> EMBEDDING -> READY
                                                                                    |
   any stage --> FAILED (retryable, reason captured) ---------------------------------+
   READY    --> SUPERSEDED (a newer version of the same artefact was uploaded)
   any      --> QUARANTINED (AV hit) -- terminal, never rendered inline
```

- `OCR` is entered only when the extractor reports a text-layer coverage below 5% of page area.
- `FAILED` carries `failureStage`, `failureCode`, `failureMessage` and a `retryCount`.
- `SUPERSEDED` documents remain in the ledger and are visible with a strike treatment; they are
  excluded from retrieval.

**UI contract:** these nine states map 1:1 onto the pipeline visual. There is no "loading" state
in the product; there are *named stages*, because a named stage is diagnosable and a spinner is not.

## 3. Finding state machine

```
PROPOSED -> ACCEPTED   (auto if confidence >= tau_auto, else human)
         -> REJECTED   (human only)
         -> SUPERSEDED (a later extraction replaced it)
         -> DISPUTED   (contradicts another accepted finding)
```

Thresholds (configurable per tenant, defaults shown):

| Symbol | Default | Meaning |
| --- | --- | --- |
| `tau_auto` | 0.92 | auto-accept an extraction without human confirmation |
| `tau_review` | 0.70 | below this, force human review of the case |
| `tau_retrieval` | 0.35 | minimum cosine similarity for a chunk to be cited |

## 4. Coverage model (evidence gap detection)

Each case type declares a **required evidence manifest**. For `AUTO_CLAIM`:

| Evidence type | Required | Satisfied by |
| --- | :-: | --- |
| Claim form | yes | `CLAIM_FORM` |
| Incident report | yes | `POLICE_REPORT` or `INCIDENT_STATEMENT` |
| Damage evidence | yes | `REPAIR_INVOICE` or `DAMAGE_PHOTOS` or `ASSESSOR_REPORT` |
| Policy document | yes | `POLICY_SCHEDULE` |
| Proof of ownership | yes | `REGISTRATION` or `TITLE` |
| Witness statement | no | `WITNESS_STATEMENT` |
| Correspondence | no | `EMAIL_THREAD` |

The coverage engine resolves the manifest against classified documents and emits `EvidenceGap`
records. Gaps are what put a case into `BLOCKED`, and what the "Request information" action
templates its message from.

## 5. Risk scoring (deterministic in Phase 1)

`riskScore` is a 0–100 integer computed from four weighted components, each independently
displayed so the number is never a black box:

| Component | Weight | Signal |
| --- | --- | --- |
| Evidence integrity | 0.30 | contradictions, OCR quality, superseded documents |
| Behavioural signal | 0.25 | timeline anomalies, late reporting, prior claim density |
| Financial exposure | 0.25 | claim value vs policy limit vs segment baseline |
| Policy alignment | 0.20 | retrieved clause conflicts, exclusions triggered |

Bands: `0–29 LOW`, `30–54 GUARDED`, `55–69 ELEVATED`, `70–84 HIGH`, `85–100 CRITICAL`.

The UI **always** shows the four components alongside the composite. A single risk number with no
decomposition is exactly the kind of unexplainable output this product exists to eliminate.

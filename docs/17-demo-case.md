# 17 — Demo Case Structure

All data is **fictional**. Names, policy numbers, registrations, addresses and amounts are
invented; any resemblance to real people, vehicles or policies is coincidental.

## The anchor case

| Field | Value |
| --- | --- |
| Case number | `CLM-2024-88431` |
| Title | Vehicle total-loss claim — Whitfield |
| Type | `AUTO_CLAIM` |
| State | `ANALYSIS` |
| Priority | `HIGH` |
| Claim value | £18,400.00 |
| Policy | `MV-771254` |
| Incident date | 8 Nov 2024 |
| Reported | 14 Nov 2024 (6 days later — triggers the §7.1 notification clause) |
| Assignee | P. Raghavan (Senior Analyst) |
| Risk | **78 / HIGH** |
| Confidence (aggregate) | 0.81 |
| SLA due | 27 Nov 2024 |

### Risk decomposition (weights from doc 03 §5)

| Component | Score | Weight | Contribution |
| --- | --- | --- | --- |
| Evidence integrity | 84 | 0.30 | 25.2 |
| Behavioural signal | 72 | 0.25 | 18.0 |
| Financial exposure | 68 | 0.25 | 17.0 |
| Policy alignment | 88 | 0.20 | 17.6 |
| **Composite** | | | **77.8 → 78** |

## Evidence (8 documents — one failed, one processing, on purpose)

| # | Document | Class | Status | Notes |
| --- | --- | --- | --- | --- |
| DOC-001 | `FNOL-88431-claim-form.pdf` | `CLAIM_FORM` | `READY` | 4 pp, born-digital, text layer 0.94 |
| DOC-002 | `PR-2024-11-08-4471.pdf` | `POLICE_REPORT` | `READY` | 6 pp, scanned, OCR 0.91 |
| DOC-003 | `kestrel-autoworks-INV-20412.pdf` | `REPAIR_INVOICE` | `READY` | 3 pp |
| DOC-004 | `policy-MV-771254-schedule.pdf` | `POLICY_SCHEDULE` | `READY` | 18 pp, the policy corpus for this case |
| DOC-005 | `thread-r-whitfield.eml` | `EMAIL_THREAD` | `READY` | 9 messages, 2 attachments recursed |
| DOC-006 | `witness-statement-a-okafor.pdf` | `WITNESS_STATEMENT` | `READY` | scanned, **OCR 0.74** — drags confidence down |
| DOC-007 | `towing-receipt-2231.jpg` | `RECEIPT` | **`FAILED`** | `OCR_LOW_QUALITY` at stage `ocr`, retryable |
| DOC-008 | `assessor-report-vh-8821.pdf` | `ASSESSOR_REPORT` | **`INDEXING`** | live pipeline demo |

**Evidence gap:** proof of ownership (`REGISTRATION` / V5C) — `OPEN`. This is what would block the
case at decision time and what the "Request information" action templates from.

## Entities (23 total; the load-bearing ones)

| Entity | Type | Mentions | Appears in |
| --- | --- | --- | --- |
| Rachel Whitfield | `PERSON` (claimant) | 14 | 001, 002, 005, 006 |
| Adaeze Okafor | `PERSON` (witness) | 5 | 002, 006 |
| PC D. Marston (4471) | `PERSON` (officer) | 3 | 002 |
| Kestrel Autoworks Ltd | `ORG` (vendor) | 7 | 003, 005 |
| 2019 Volvo XC40 · `LX19 KTR` | `VEHICLE` | 11 | 001, 002, 003, 008 |
| `MV-771254` | `POLICY_NUMBER` | 6 | 001, 004, 005 |
| A419 nr Cricklade | `LOCATION` | 4 | 001, 005 |
| B4040 nr Malmesbury | `LOCATION` | 3 | 002, 006 |
| 8 Nov 2024, 18:40 | `DATE` | 9 | 001, 002, 006 |
| £18,400.00 | `MONEY` | 5 | 001, 003 |
| 41,200 mi | `MEASURE` | 2 | 001 |
| 63,880 mi | `MEASURE` | 3 | 003, 008 |

## Findings (14 proposals; representative set)

| Id | Category | Label | Conf. | Status |
| --- | --- | --- | --- | --- |
| F-001 | `incident.date` | Incident occurred 8 Nov 2024, ~18:40 | 0.96 | `ACCEPTED` (auto) |
| F-002 | `claimant.identity` | Claimant is Rachel Whitfield, policy MV-771254 | 0.98 | `ACCEPTED` (auto) |
| F-003 | `vehicle.identity` | 2019 Volvo XC40, reg LX19 KTR | 0.97 | `ACCEPTED` (auto) |
| F-004 | `claim.amount` | Claimed amount £18,400.00 | 0.95 | `ACCEPTED` (auto) |
| F-005 | `vehicle.odometer` | Odometer at loss: 41,200 mi (claim form) | 0.88 | `DISPUTED` |
| F-006 | `vehicle.odometer` | Odometer at inspection: 63,880 mi (assessor) | 0.93 | `DISPUTED` |
| F-007 | `incident.location` | A419 near Cricklade | 0.79 | `PROPOSED` |
| F-008 | `incident.location` | B4040 near Malmesbury | 0.86 | `DISPUTED` |
| F-009 | `incident.conditions` | Road conditions: clear and dry | 0.72 | `DISPUTED` |
| F-010 | `incident.conditions` | Heavy rain at time of incident | 0.64 | `DISPUTED` — **below τ_review** |
| F-011 | `policy.notification` | Notified 6 days after loss; §7.1 requires 48 h | 0.91 | `PROPOSED` |
| F-012 | `repair.total` | Repair estimate £16,880 + £1,520 recovery | 0.94 | `ACCEPTED` (auto) |
| F-013 | `anomaly.prior_claims` | Third claim on this policy in 14 months | 0.83 | `PROPOSED` |
| F-014 | `summary.brief` | Grounded case brief (5 sections) | 0.81 | `PROPOSED` |

Every finding carries 1–3 citations pointing at `documentId + page + bbox + quote`.

## Contradictions (3)

| Id | Kind | Severity | Sides |
| --- | --- | --- | --- |
| CTR-01 | `VALUE_MISMATCH` | **HIGH** | F-005 (41,200 mi, claim form p.2) vs F-006 (63,880 mi, assessor p.4) — 22,680 mi in 11 days |
| CTR-02 | `IDENTITY_CONFLICT` | `MEDIUM` | F-007 (A419 Cricklade, claim form) vs F-008 (B4040 Malmesbury, police report) — 11 miles apart |
| CTR-03 | `SEMANTIC` | `MEDIUM` | F-009 ("clear and dry") vs F-010 ("heavy rain") — witness statement contradicts the claim form |

## Policy references (retrieved)

| Clause | Title | Effect | Relevance |
| --- | --- | --- | --- |
| §3.4 | Total loss valuation basis | `LIMITS` | 0.91 |
| §4.2 | Exclusions — undeclared modifications | `EXCLUDES` | 0.68 |
| §7.1 | Notification of loss (48 hours) | `REQUIRES` | 0.94 |

## Escalation

Reason codes fired: `CONTRADICTION` (R2, CTR-01 HIGH), `HIGH_RISK` (R3, 78),
`LOW_CONFIDENCE` (R1, F-010 at 0.64), `EVIDENCE_GAP` (R5, ownership),
`INGESTION_FAILURE` (R7, DOC-007). Five of seven rules — this case is the worked example of the
whole escalation model.

## Timeline (36 ledger events, abridged)

```
14 Nov 09:02  USER    CASE.CREATED           P. Raghavan
14 Nov 09:04  USER    DOCUMENT.UPLOADED      x5
14 Nov 09:04  SYSTEM  DOCUMENT.STAGE_*       ingestion, 40 events
14 Nov 09:07  MODEL   DOCUMENT.CLASSIFIED    5 documents, mean conf 0.94
14 Nov 09:11  MODEL   FINDING.PROPOSED       x11
14 Nov 09:11  SYSTEM  FINDING.ACCEPTED       x5 auto (conf >= 0.92)
14 Nov 09:12  MODEL   CONTRADICTION.DETECTED CTR-01 (HIGH)
14 Nov 09:12  SYSTEM  GAP.DETECTED           proof of ownership
14 Nov 09:12  SYSTEM  CASE.RISK_SCORED       78 (HIGH)
15 Nov 11:20  USER    NOTE.ADDED             "Requested V5C from claimant"
18 Nov 08:44  USER    DOCUMENT.UPLOADED      witness statement
18 Nov 08:46  MODEL   CONTRADICTION.DETECTED CTR-03 (MEDIUM)
19 Nov 09:41  USER    FINDING.ACCEPTED       F-012
19 Nov 14:05  USER    DOCUMENT.UPLOADED      towing receipt
19 Nov 14:06  SYSTEM  DOCUMENT.FAILED        OCR_LOW_QUALITY
20 Nov 10:15  USER    DOCUMENT.UPLOADED      assessor report  [in progress]
```

## Portfolio cases (Command Center, 14 total)

A spread designed so every visual state is represented: two `CRITICAL`, three `HIGH`, four
`ELEVATED`, three `GUARDED`, two `LOW`; six in `ANALYSIS`, three `IN_REVIEW`, two `INTAKE`, one
`BLOCKED`, one `READY_FOR_DECISION`, one `DECIDED`. Three cases share entities with
`CLM-2024-88431` (the repair vendor **Kestrel Autoworks** appears in three cases — the constellation
edge that makes the fraud-ring signal visible), and one case has an all-failed ingestion batch so
the failure UI is exercised.

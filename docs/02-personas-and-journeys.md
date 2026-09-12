# 02 - Personas & User Journeys

## Personas

### P1 - Investigator / Claims Analyst (primary, ~70% of sessions)

**Priya, 31, Senior Claims Investigator.** Carries 6-10 open cases. Measured on cycle time *and*
overturn rate on appeal. Lives in the Case Workspace, keyboard-heavy, two monitors.

- Needs: fast orientation on an unfamiliar case; to find the one fact that decides it; to never be
  embarrassed by evidence she missed.
- Fears: signing off on a summary that turns out to be hallucinated.
- Success looks like: *"I read the brief, checked four citations, found the odometer
  contradiction, decided."*
- **Design implication:** citation-first UI. Nothing the AI asserts is presented without a
  visible, one-click route to the source span. Keyboard shortcuts for every primary action.

### P2 - Review Lead / Supervisor (~15%)

**Marcus, 44, Investigations Team Lead.** Owns the queue, not individual cases. Approves
high-value denials. Cares about throughput, SLA breach risk and analyst load balance.

- Needs: the queue as a whole; which cases are stuck and why; reassignment.
- **Design implication:** the Command Center is his home page, and the review queue must expose
  *why* an item escalated (low confidence / contradiction / policy conflict / value threshold).

### P3 - Compliance & Audit (~5% of sessions, veto power over the product)

**Dana, 52, Compliance Officer.** Arrives after the fact. Asks "who decided this, on what basis,
and when?" Also handles regulator requests and data-subject access requests.

- Needs: immutable timeline; full-provenance case export; redaction.
- **Design implication:** the Case Timeline is a first-class page, not a sidebar widget, and it
  interleaves system events and human events in one ledger with actor attribution.

### P4 - Platform / ML Engineer (~5%)

**Sam, 28.** Owns pipeline health and model quality. Wants extraction failure rate, OCR quality
distribution, retrieval hit rate, groundedness scores.

- **Design implication:** System Health and Evaluation are *product surfaces*, not a separate
  Grafana tab. This is also the surface that makes the engineering legible to a technical reviewer.

### P5 - Administrator (rare)

Manages users, roles, retention policy, confidence thresholds, connectors. Low-frequency,
high-consequence - every action is confirmed and audited.

---

## Journeys

### J1 - Open a case and reach a decision (P1, the core loop)

```
Command Center
  |
  +- New Case  (Cmd+K -> "Create case", or the primary CTA)
       |
       +- Case created ................................ CASE.CREATED
       |
       +- Drop 7 documents onto the Evidence rail
       |    +- pipeline animates per document
       |    |    +- classify -> "Claim Form", "Police Report", ...
       |    |    +- extract  -> entities, dates, amounts
       |    |    +- index    -> retrievable
       |    +- coverage check -> "Missing: proof of ownership"  (gap chip)
       |
       +- AI Findings tab populates (confidence + citations on each)
       |    +- bulk-accept high-confidence extractions
       |    +- inspect 2 low-confidence ones -> jump to source span
       |
       +- Contradictions tab: "Odometer 41,200 mi vs 63,880 mi"
       |    +- trace the relationship in the Evidence Map (3D) or the list (2D)
       |
       +- Ask Copilot: "Does the policy cover flood damage?"
       |    +- grounded answer + 3 citations into Policy PDF, section 4.2
       |
       +- Risk = 78 (High), above the auto-decide threshold
            +- Send to Review ......................... CASE.ESCALATED
```

**Time budget the design targets:** first meaningful orientation in **under 20 seconds** from case
open. That is why the workspace header carries case number, title, risk, state, confidence,
assignee and last-updated on one line - whole-case status at a glance.

### J2 - Work the review queue (P2)

```
Command Center -> "Requires review (6)" tile
  +- Review Queue, sorted by SLA headroom
       +- row expands: escalation reason + the specific low-confidence finding
            +- Approve             ......... CASE.DECISION_APPROVED
            +- Request information ......... CASE.INFO_REQUESTED (+ evidence gap)
            +- Reassign            ......... CASE.REASSIGNED
```

### J3 - Reconstruct a decision months later (P3)

```
Global search -> CLM-2024-88431
  +- Case -> Timeline
       +- filter: [human actions] [AI proposals] [state changes] [ingestion]
            +- any row -> "what the system knew at this moment"
                 +- export dossier (PDF narrative + JSON provenance bundle)
```

### J4 - Diagnose a pipeline regression (P4)

```
Command Center -> System Health
  +- "Extraction failures 3.1% (up)" -> drill into the failing document class
       +- sample failing documents -> OCR confidence histogram
            +- correlate: all are 200 dpi faxed scans
```

### J5 - First contact (evaluator / hiring engineer)

```
Landing page
  +- Hero: the thesis in one line over a live 3D case constellation
  +- "View demo case" -> straight into a fully populated workspace, no signup
  +- Architecture / Evaluation / Security sections -> proof it was engineered,
     not merely styled
```

This journey is designed for explicitly. The product is also a portfolio artefact; the landing
page must convert a skim-reading engineer into someone who clicks into the workspace within
15 seconds.

---

## Journey-to-surface matrix

| Journey | Landing | Command Center | Workspace | Review | Timeline | Health |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| J1 core loop | - | entry | **primary** | exit | support | - |
| J2 queue | - | **primary** | drill-in | **primary** | support | - |
| J3 audit | - | search | support | - | **primary** | - |
| J4 pipeline | - | entry | sample | - | - | **primary** |
| J5 evaluation | **primary** | showcase | showcase | - | - | showcase |

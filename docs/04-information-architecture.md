# 04 — Information Architecture, Page Hierarchy & Navigation

## 1. Object hierarchy

```
Organisation
  +- User / Role
  +- Case                       <-- THE CENTRAL OBJECT
       +- Document              (evidence artefact)
       |    +- Page
       |         +- Chunk       (retrieval unit, carries bbox + embedding)
       +- Entity                (person, vehicle, amount, date, location, org)
       |    +- EntityMention    (entity <-> chunk, with span)
       +- Finding               (AI proposal, carries citations + confidence)
       |    +- Citation         -> Chunk
       +- Contradiction         (links >= 2 findings/citations)
       +- EvidenceGap           (missing required evidence type)
       +- PolicyReference       (retrieved external policy clause)
       +- Note                  (human annotation)
       +- ReviewItem            (escalation, reason code, decision)
       +- CaseEvent             (append-only ledger row)
```

Everything a user sees is reachable from a case, and every case object carries provenance back to
a document span. That is the whole information architecture in one sentence.

## 2. Page hierarchy

```
/                                  Landing (public, product entry)
/command-center                    Command Center (operational dashboard)
/cases                             Case index (dense table, filters, saved views)
/cases/[caseId]                    Case Workspace  -> redirects to /evidence-map
   /evidence-map                   3D/2D relationship canvas   [center pane]
   /documents                      Document viewer + extraction overlay
   /timeline                       Investigation timeline (ledger)
   /findings                       AI findings, grouped, accept/reject
   /contradictions                 Conflict inspector
   /search                         Semantic search / retrieval space
/review                            Review queue (supervisor)
/health                            System + pipeline health
/settings                          Profile, appearance, shortcuts, thresholds
/settings/organisation             Users, roles, retention          (ADMIN)
```

Sub-navigation inside a case is **tabs on the center pane**, not a route change of the whole
shell: the left rail, right rail and case header persist. This is deliberate — the user must never
lose the "which case am I in" anchor. Routes still change so the URL is shareable and the back
button behaves.

## 3. Navigation structure

### Three-zone chrome

```
+------------------------------------------------------------------------------+
| TOPBAR   breadcrumbs | global search (Cmd+K) | env chip | theme | user        |
+--------+---------------------------------------------------------------------+
|        |                                                                      |
| PRIMARY|  PAGE                                                                |
| RAIL   |                                                                      |
|        |                                                                      |
| Center |                                                                      |
| Cases  |                                                                      |
| Review |                                                                      |
| Health |                                                                      |
|        |                                                                      |
| ------ |                                                                      |
| Settin |                                                                      |
+--------+---------------------------------------------------------------------+
```

Inside a case the page area itself becomes a three-column workspace (see §4), giving a maximum of
four vertical bands on desktop. Four is the ceiling; a fifth band is where enterprise tools become
unusable.

### Primary rail

| Item | Route | Badge |
| --- | --- | --- |
| Command Center | `/command-center` | – |
| Cases | `/cases` | open case count |
| Review | `/review` | pending review count (accent) |
| System Health | `/health` | degraded-service dot |
| Settings | `/settings` | – |

Collapsible to a 56 px icon rail (persisted in `localStorage`), auto-collapsed below 1280 px,
replaced by a bottom tab bar below 768 px.

### Breadcrumbs

`Cases / CLM-2024-88431 / Findings` — the case segment is a **switcher**, not a link: clicking it
opens a popover of recent and assigned cases so lateral movement between cases costs one click.

## 4. Case Workspace zones

```
+---- CASE HEADER ------------------------------------------------------------+
| CLM-2024-88431  Vehicle Total-Loss Claim - Whitfield   [HIGH 78] [ANALYSIS]  |
| assigned: P. Raghavan    updated: 14m ago      [Actions v] [Send to review]  |
+--------------+-----------------------------------------+--------------------+
| EVIDENCE     |  CENTER PANE (tabs)                      | INTELLIGENCE       |
| RAIL         |                                          | RAIL               |
|              |  Evidence Map | Documents | Timeline |   |                    |
| Evidence     |  Findings | Contradictions | Search      | AI Copilot         |
| Documents  7 |                                          |  (grounded chat)   |
| Entities  23 |                                          |                    |
| Policies   2 |                                          | Risk decomposition |
| Timeline     |                                          | Confidence         |
| Notes      4 |                                          | Metadata           |
|              |                                          | Review status      |
| [ + Add ]    |                                          | Quick actions      |
+--------------+-----------------------------------------+--------------------+
   280px                  fluid, min 560px                      360px
```

Both rails collapse independently (`[` and `]` shortcuts). State persists per user.

## 5. What the user must always be able to answer

The IA is validated against these seven questions. Each has a permanent, non-scrolling home:

| Question | Where it is answered |
| --- | --- |
| Which case am I in? | Case header, always pinned, always visible |
| What evidence belongs to it? | Left rail counts + Documents tab |
| What did the AI extract? | Findings tab + entity chips on the left rail |
| Which findings are uncertain? | Confidence bar on every finding; low-confidence filter is default-on in the review context |
| Where did an answer come from? | Citation chips inline; click -> document + page + highlighted span |
| What requires review? | Review status block in the right rail + global Review badge |
| What changed, and who did it? | Timeline tab (full ledger) + "updated Nm ago" in the header |

## 6. Density strategy

Target information density is **high but banded**. Three density tiers are used consistently:

| Tier | Row height | Used for |
| --- | --- | --- |
| Compact | 32 px | tables, entity lists, event ledger |
| Default | 44 px | evidence rail, findings cards collapsed |
| Comfortable | 64 px+ | expanded findings, review items, dashboard tiles |

Density is a user setting (`compact` / `default`) applied via a data attribute on `<html>`, so it
is one CSS variable swap rather than a component-level branch.

## 7. URL and state contract

- All *navigational* state lives in the URL (case, tab, selected document, selected finding).
- All *view* state lives in `localStorage` (rail collapse, density, theme, saved filters).
- All *ephemeral* state lives in React (hover, drag, transient selection).

Consequence: any workspace view is shareable by URL, including a specific finding on a specific
page of a specific document — `/cases/CLM-2024-88431/documents?doc=DOC-004&page=2&finding=F-014`.
That property is what makes the citation UX possible.

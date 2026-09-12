# 05 - Frontend Architecture

## 1. Stack and why

| Choice | Reason |
| --- | --- |
| **Next.js 15 App Router** | Server Components keep the heavy case shell off the client bundle; nested layouts map exactly onto the workspace zone model; streaming suspense matches the async ingestion story. |
| **TypeScript, strict** | The domain has ~20 entities and 3 state machines. Types are the specification; the mock layer and the future API share one `types/` module. |
| **Tailwind 3.4 + CSS variables** | Tokens live in CSS custom properties so theming is a variable swap, not a class rewrite. Tailwind is the *application* layer for those tokens, never the source of truth for colour. |
| **Framer Motion 11** | Layout animation (`layoutId`) is what makes tab and panel transitions feel physical. Declarative variants keep motion in the component tree rather than in imperative side effects. |
| **React Three Fiber 9 + drei** | 3D as React components means the graph is data-driven and shares the same selection state as the 2D list. |
| **Radix primitives** | Accessibility of dialog/menu/tooltip/tabs is genuinely hard. Radix is used *headless* - every visual is ours. shadcn/ui is used as a pattern reference, not installed wholesale. |
| **Recharts** | Adequate for the four dashboard chart shapes needed; custom SVG is used wherever the visual is bespoke (sparklines, risk decomposition, confidence bands, OCR histogram). |
| **next-themes** | Correct SSR-safe class toggling with no flash. |
| **No GSAP** | Evaluated and rejected. Every motion requirement is met by Framer Motion + CSS; adding a second animation runtime would cost ~30 kB and split the timing vocabulary across two systems. |
| **No global state library** | URL + React context + `localStorage` cover it. Redux/Zustand would be ceremony over a mostly server-derived data model. |

## 2. Rendering strategy

| Surface | Rendering | Rationale |
| --- | --- | --- |
| Landing | Server Component shell, client islands for 3D and scroll effects | fast first paint, heavy visuals deferred |
| Command Center | Server Component fetch, client islands for constellation + charts | data is server-owned |
| Case Workspace shell | Server Component (`layout.tsx`) | case header/rails render before any JS |
| Center tabs | Client Components | rich interaction, shared selection state |
| 3D scenes | `next/dynamic({ ssr: false })` behind an intersection gate | ~450 kB of three.js never blocks first paint |

The 3D bundle is **never** in the initial payload of any route. `SceneWrapper` handles the dynamic
import, capability gate, intersection observer and reduced-motion check in one place.

## 3. Directory structure

```
web/src/
  app/
    layout.tsx                 root: fonts, providers, skip link
    globals.css                token definitions + base layer
    page.tsx                   landing
    (product)/
      layout.tsx               app chrome: rail + topbar + command palette
      command-center/page.tsx
      cases/page.tsx
      cases/[caseId]/
        layout.tsx             workspace shell: header + 3 zones
        page.tsx               -> redirect to evidence-map
        evidence-map/page.tsx
        documents/page.tsx
        timeline/page.tsx
        findings/page.tsx
        contradictions/page.tsx
        search/page.tsx
      review/page.tsx
      health/page.tsx
      settings/page.tsx
    error.tsx | not-found.tsx | loading.tsx
  components/
    primitives/    button badge input dialog drawer tooltip tabs popover
                   scroll-area separator switch checkbox select skeleton kbd
                   progress table toast segmented
    layout/        AppRail AppTopbar Breadcrumbs PageHeader MobileTabBar
                   SectionHeading Panel
    case/          CaseHeader EvidenceRail IntelligenceRail CopilotPanel
                   FindingCard CitationChip ContradictionCard DocumentViewer
                   EntityList TimelineLedger PolicyList NoteList
    data/          StatTile ChartFrame Sparkline RiskDecomposition
                   ConfidenceBar DataTable FilterBar
    state/         StatusDot StatePill RiskPill ConfidencePill PipelineStages
    feedback/      EmptyState ErrorState LoadingState skeletons
    motion/        MotionConfigProvider PageTransition AnimatedNumber
                   StaggerList RevealOnScroll
    three/         SceneWrapper CameraRig GraphNode GraphEdge DocumentLayer
                   ProcessingNode RiskField RetrievalPoint
                   scenes/ CaseConstellation EvidenceGraph DocumentStack
                           ProcessingPipeline RiskFieldScene RetrievalSpace
                   fallbacks/ ConstellationFallback GraphFallback
    command/       CommandPalette CommandProvider
    cursor/        CursorProvider CustomCursor useCursorState
  lib/             utils.ts motion.ts format.ts keyboard.ts theme.ts
  hooks/           use-media-query use-prefers-reduced-motion use-mounted
                   use-hotkey use-persisted-state use-in-view use-3d-enabled
  data/            cases documents findings entities contradictions events
                   policies activity health graph  (typed mock layer)
  types/           index.ts    (single source of domain types)
```

## 4. Component hierarchy (case workspace)

```
RootLayout
  ThemeProvider
  MotionConfigProvider
  ToastProvider
  CursorProvider
    ProductLayout
      AppRail
      AppTopbar
        Breadcrumbs (CaseSwitcher popover)
        GlobalSearchTrigger
      CommandPalette (portal)
      MobileTabBar (< md)
      CaseLayout
        CaseHeader
          CaseIdentity | RiskPill | StatePill | Assignee | LastUpdated | Actions
        WorkspaceGrid
          EvidenceRail
            RailSection[] -> DocumentListItem | EntityChip | PolicyItem | Note
          CenterPane
            WorkspaceTabs (animated indicator, layoutId)
            <route content>
              EvidenceMap    -> SceneWrapper -> EvidenceGraph | GraphFallback
              Documents      -> DocumentViewer + ExtractionOverlay
              Timeline       -> TimelineLedger
              Findings       -> FindingCard[] -> CitationChip[]
              Contradictions -> ContradictionCard[]
              Search         -> SearchInput + RetrievalSpace + ResultList
          IntelligenceRail
            CopilotPanel
            RiskDecomposition
            ConfidenceSummary
            CaseMetadata
            ReviewStatus
            QuickActions
```

**Composition rules**

1. Primitives never import from `case/` or `data/`. Dependency flow is strictly
   `primitives -> state -> data -> case -> app`.
2. No component reads mock data directly except page-level Server Components; everything below
   receives props. This is what makes the Phase 2 API swap mechanical.
3. Any component that renders AI output must accept `confidence` and `citations` - enforced by the
   `AiOutput` base prop type. It is impossible to render an ungrounded assertion by accident.

## 5. Data flow

Phase 1:

```
data/*.ts (typed fixtures)
   -> Server Component page reads via a repository-shaped function
        getCase(id) / listCases(filter) / getFindings(caseId)
   -> props down to client components
```

Phase 2 changes only the body of those repository functions to `fetch()` calls. Their signatures
and return types are already the API contract, so nothing above them changes.

Live updates (Phase 2) arrive by SSE into a `CaseStreamProvider` that patches the same shapes;
Phase 1 simulates this with a `useSimulatedPipeline` hook so the pipeline visual is genuinely
animated rather than a static mock.

## 6. Performance budget

| Metric | Budget | Measured (Phase 1 production build) |
| --- | --- | --- |
| Shared JS (all routes) | ≤ 120 kB | **103 kB** |
| Landing first-load JS | ≤ 220 kB | **207 kB** |
| Command Center first-load JS | ≤ 220 kB | **212 kB** |
| Heaviest workspace route | ≤ 220 kB | **196 kB** (findings) |
| three.js / R3F in any initial payload | **0 kB** | **0 kB** - lazy only |
| recharts in any initial payload | **0 kB** | **0 kB** - lazy only |
| LCP (landing, desktop) | ≤ 1.8 s | to be measured on deploy |
| INP | ≤ 200 ms | to be measured on deploy |
| Constellation frame time (300 nodes) | ≤ 8 ms/frame | to be measured |

Two modules exist purely to hold the heavy static imports so `next/dynamic` has
something to split on:

- `components/three/canvas-host.tsx` - the only module importing `@react-three/fiber`
- `components/data/charts.tsx` - the only module importing `recharts`

Importing `Canvas` directly inside `SceneWrapper` pulled ~230 kB into every route
that merely *referenced* a scene (landing measured 434 kB before the split). The
indirection is the whole reason the lazy-loading design actually holds.

Techniques used: instanced meshes for nodes, single `BufferGeometry` for all edges, `frameloop="demand"`
where the scene is static, off-screen render pause, `dpr={[1, 1.75]}` cap, no post-processing stack.

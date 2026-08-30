# 15 — 3D System

## 1. Rule: 3D must carry information

Every scene encodes real case data on real axes. No decorative geometry, no ambient spheres, no
particles that mean nothing. The test applied to each scene: **name the variable each spatial
dimension encodes.** If an axis has no variable, it is removed.

And the hard constraint: **no information exists only in 3D.** Every scene has a lossless 2D
equivalent (table, list, or SVG) reachable by a visible toggle, used automatically on mobile,
under reduced motion, and when WebGL is unavailable.

## 2. Depth system

Scene space is normalised to a 100 × 60 × 100 unit box. Camera is perspective, 42° FOV, orbit
constrained to ±38° azimuth and 8–62° polar — the user can look *around* the data but never
upside-down or under it. Disorientation is the failure mode of 3D data views, and constraint is
the fix.

| Layer | Z range | Contents |
| --- | --- | --- |
| Far | −50 … −20 | reference grid, axis planes, horizon fog |
| Mid | −20 … +20 | data objects (nodes, layers, points) |
| Near | +20 … +50 | selection highlight, focus ring, labels |
| Overlay | DOM | HTML labels via `<Html>`, tooltips, legends |

Fog (`--bg-base`, near 60 / far 200) does the depth work that shadows do in 2D. No shadow maps
anywhere — they cost frames and add nothing at this scale.

## 3. Reusable primitives

| Component | Responsibility |
| --- | --- |
| `SceneWrapper` | The only entry point. Handles dynamic import, WebGL capability probe, `IntersectionObserver` gate, reduced-motion check, mobile check, DPR cap, `frameloop` mode, error boundary, and the 2D fallback swap. No scene is ever mounted directly. |
| `CameraRig` | Declarative camera targets. `focus(target, distance)` eases position + lookAt with `--dur-deliberate`; cuts instantly under reduced motion. Owns the orbit constraints and the "return to overview" action. |
| `GraphNode` | One entity/document/finding. Props: `position, kind, weight, status, selected, focused, dimmed`. Renders an instanced base + a billboard glyph; emits pointer + focus events. |
| `GraphEdge` | One relationship. Props: `from, to, strength, kind, active`. Quadratic bezier tube, width by strength, dashes for inferred vs solid for extracted, animated dash offset only when `active`. |
| `DocumentLayer` | One page or one processing layer as a thin plane with a thumbnail texture; supports stack offset, tilt, hover-lift, and a peel-open transition. |
| `ProcessingNode` | One pipeline stage: idle / active / complete / failed, with a flow connector to the next node. |
| `RiskField` | A displaced plane whose height field is the four risk components; peaks are the dominant contributor. Colour ramps through the status scale. |
| `RetrievalPoint` | One chunk in projected embedding space: position from a 2D/3D projection, size by token count, colour by relevance to the current query. |

Shared support: `useSceneTheme()` (reads CSS variables → THREE colours, re-reads on theme change),
`useSelection()` (the *same* selection context the 2D lists use — clicking a row highlights the
node and vice versa), `<SceneLegend>`, `<SceneAxis>`, `<A11yProxy>`.

## 4. The five scenes

### 4.1 Case Intelligence Constellation — Command Center centrepiece
- **X** = time since opened, **Y** = risk score, **Z** = aggregate AI confidence.
- Node size = document count. Node colour = risk band. Halo = requires review.
- Edges = shared entities between cases (a shared claimant, vehicle, or repair vendor) — this is
  the fraud-ring signal, and it is the reason this view exists at all.
- Interaction: hover → HTML label card; click → camera focus + case detail preview; double-click →
  open the case.
- Fallback: sortable table with the same four columns plus a "linked cases" column.

### 4.2 Evidence Graph — Case Workspace centre pane
- Force-directed in 3D, seeded deterministically (the same case always lays out identically —
  non-determinism here destroys spatial memory between sessions).
- Node kinds: `document`, `entity`, `finding`, `policy`, `contradiction`.
- Edge kinds: `extracted-from`, `mentions`, `cites`, `contradicts`, `governed-by`.
- Interaction: click to select (syncs the rails), drag to reposition, `E` to expand a node's
  neighbours, `F` to focus, `Esc` to reset. Contradiction edges pulse.
- Fallback: a grouped relationship list — "Odometer reading — appears in 3 documents — conflicts".

### 4.3 Document Stack — evidence rail / document view
- Pages as stacked planes with real thumbnails; scroll scrubs through the stack; a chunk's bbox
  projects as a highlighted rectangle on its page plane.
- Also renders the *processing layers* of one page: scan → deskew → OCR text layer → chunk boxes,
  as four separated planes. This is the clearest possible explanation of what the pipeline did.
- Fallback: the standard paginated document viewer with an overlay toggle.

### 4.4 Processing Pipeline — ingestion visual
- Ten `ProcessingNode`s along a gentle arc; a document travels the arc as ingestion progresses.
- Flow particles between the active pair only (never all edges — that is the decorative failure).
- Failure renders as a broken connector with the failure code as an HTML label.
- Fallback: a horizontal stage strip (also used inline in the evidence rail on all viewports).

### 4.5 Retrieval Space — semantic search
- Chunks as `RetrievalPoint`s in a projected embedding space; the query enters as an accent point;
  the top-k light up and draw connectors to the query; everything below `tau_retrieval` dims to 12%.
- This is the single best explanation of "where did this answer come from" — the user *sees* the
  neighbourhood the answer was drawn from, and sees what was excluded.
- Fallback: ranked result list with relevance bars.

### 4.6 Risk Field — right rail / landing
- Displaced grid; four peaks for the four risk components; composite score as the integral.
- Fallback: a stacked horizontal bar with the four components (this is actually the *default* on
  the right rail; the 3D version appears on the landing page and in an expanded modal).

## 5. Performance

| Technique | Applied to |
| --- | --- |
| `InstancedMesh` for nodes | constellation (up to 500), graph (up to 400) |
| One merged `BufferGeometry` for edges | all graph scenes |
| `frameloop="demand"` | any scene without ambient motion; `invalidate()` on interaction |
| `IntersectionObserver` pause | every scene — off-screen scenes render zero frames |
| `visibilitychange` pause | all scenes |
| `dpr={[1, 1.75]}` | all scenes |
| No post-processing | global — bloom/DoF cost 30–40% frame time for a look this design rejects anyway |
| Texture budget | 512 px thumbnails, KTX2 in Phase 2, max 24 live textures in the stack |
| Geometry budget | ≤ 60k triangles per scene |
| Lighting | one hemisphere + one directional, no shadows, MeshBasic/MeshStandard only |

Target: ≤ 8 ms/frame at 1440p on integrated graphics.

## 6. Interaction contract

| Input | Action |
| --- | --- |
| hover | highlight + HTML label (150 ms delay) |
| click | select (syncs to 2D lists and URL) |
| double-click | drill in / open |
| drag on node | reposition (graph only), spring settle on release |
| drag on empty space | orbit |
| scroll | dolly (clamped), never page-scroll hijack — the canvas only takes the wheel when hovered *and* focused |
| `Tab` | cycles a DOM proxy list of nodes, moving camera focus with each |
| `Enter` / `Space` | activate the focused node |
| `Esc` | clear selection, return camera to overview |
| `R` | reset view |

Scroll capture is the most common 3D-on-web sin. Here the canvas requires focus before it consumes
wheel events, and a visible hint appears on first hover.

## 7. Accessibility of 3D

`A11yProxy` renders a visually-hidden but focusable `<ul>` mirroring every node with its full label
and data values. Screen readers get a complete, ordered description of the scene. Focusing a proxy
item moves the camera and announces the node via an `aria-live="polite"` region. The visible 2D
fallback toggle is a real button in the panel header, not a hidden preference.

## 8. Degradation ladder

```
full 3D  ->  no WebGL2 / integrated GPU under load  ->  reduced 3D (no ambient, static camera)
         ->  prefers-reduced-motion                 ->  static 3D render, no auto-motion
         ->  viewport < 768px / touch               ->  2D fallback (automatic)
         ->  WebGL unavailable / context lost       ->  2D fallback + a non-alarming notice
```

Context loss is handled explicitly: `webglcontextlost` swaps to the fallback and offers a retry.

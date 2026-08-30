# 14 — Motion System

## 1. Principle

Motion is a **communication channel**, not decoration. Every animation in this product answers one
of six questions:

| Question | Motion answer |
| --- | --- |
| What changed? | the changed thing moves or tints; nothing else does |
| Where did it come from? | shared-element transition (`layoutId`) |
| Is the system working? | pipeline stage progression, streaming cursor, live pulse |
| What is in focus? | depth: focused layer rises, siblings recede and desaturate |
| How are these related? | edge trace, connector draw, linked highlight |
| How much? | number interpolation, bar/arc growth |

If an animation answers none of these, it is deleted. This is enforced at review.

## 2. Duration & easing tokens

| Token | ms | Use |
| --- | --- | --- |
| `--dur-instant` | 80 | press feedback, checkbox |
| `--dur-fast` | 140 | hover, tint, chip |
| `--dur-base` | 220 | panel open, tab indicator, tooltip |
| `--dur-slow` | 380 | page transition, drawer, dialog |
| `--dur-deliberate` | 620 | camera focus, graph expansion, hero reveal |
| `--dur-ambient` | 2400+ | live pulse, breathing, flow particles |

| Easing | Curve | Use |
| --- | --- | --- |
| `--ease-out` | `cubic-bezier(.22,1,.36,1)` | **default** — things entering or settling |
| `--ease-in-out` | `cubic-bezier(.65,0,.35,1)` | things moving between two known positions |
| `--ease-in` | `cubic-bezier(.55,0,1,.45)` | things leaving |
| `--ease-spring` | spring `{ stiffness: 320, damping: 34, mass: 0.9 }` | layout, drag release, card lift |
| `--ease-precise` | `cubic-bezier(.4,0,.2,1)` | data-driven values, progress, numbers |

**Exits are faster than entrances** (×0.6). A dialog that takes as long to leave as to arrive feels
sluggish.

## 3. The vocabulary

### Page transitions
Route change: outgoing `opacity 1→0, y 0→-6px, 130 ms ease-in`; incoming
`opacity 0→1, y 8px→0, 260 ms ease-out`, 40 ms overlap. Never a slide across the whole viewport —
in a dense tool that reads as disorientation.

### Layered panel transitions
Rails collapse by animating `width` + `opacity` of contents with a 60 ms content-fade lead, so text
never squashes. Drawers use `x` translation with a scrim fade at 0.6× the drawer duration.

### Z-depth motion (focus)
When a dialog or command palette opens, the layer beneath receives `scale(0.994)` +
`brightness(0.82)` + `blur(1px)` over 260 ms. Subtle, but it makes the overlay feel *above* rather
than *on top of*.

### Card lift
`hover: y -2px, surface +1 step, shadow E1→E2, 140 ms ease-out`. Selected cards do **not** lift —
they gain an accent bar. Lift means "you could act on this"; the accent bar means "this is active".

### Number interpolation
`AnimatedNumber` interpolates on value change with `--ease-precise`, duration scaled by magnitude
of change (140–520 ms), tabular figures so width never jitters. Only for values that *changed
while visible* — mount-time count-ups are theatre and are disabled by default.

### Tab indicator
Framer `layoutId="tab-indicator"` on a 2 px accent underline; spring easing. The label colour
crossfades over 140 ms.

### Command palette
Scrim 0 → 0.55 over 180 ms; panel `y 12px→0, scale .98→1, opacity 0→1` over 220 ms ease-out;
result rows stagger 14 ms each, capped at 8 rows animated (beyond that they appear instantly —
staggering 40 rows is slower than useful).

### Drag & drop (evidence upload)
Dropzone activates on `dragenter` with an accent hairline + `--accent-muted` tint at 8% and a
1.5 px inset dashed ring; the rail's list items push apart by 6 px with spring easing to show the
insertion point. On drop, the new item enters at `scale .96 → 1` with the pipeline visual already
at stage 1 — the optimistic animation begins before the network call resolves.

### Processing / pipeline
Stage chips fill left-to-right with `--ease-precise`; the active stage carries a 2.4 s ambient
shimmer at 6% opacity. Completed stages snap (no easing) to a filled state — completion should feel
discrete, progress should feel continuous.

### Streaming AI output
Text arrives token-grouped with a 1.5 px accent caret; the citations block enters *after* the
stream with a 260 ms reveal. The visual order enforces the product rule: prose is provisional
until it is cited.

### Contextual tooltips
120 ms delay in, 0 ms out, `opacity + y 4px`, 140 ms. Tooltips on data values show the exact
value + provenance, so they earn their existence.

### Skeletons
Never a pulsing block grid. Skeletons mirror the **real layout** (correct row heights, correct
column widths) with a 1.6 s linear shimmer at 4% opacity travelling −20% → 120%. Skeleton → content
crossfades over 180 ms with no layout shift, because the skeleton had the true dimensions.

### Micro-interactions (the complete permitted list)
copy-to-clipboard checkmark morph · accept/reject finding row collapse · citation chip → document
highlight pulse (2 pulses, 900 ms) · risk pill hue transition on rescore · toast slide-in from
bottom-right with a stacking offset · sidebar badge count bump (`scale 1→1.18→1`, 220 ms) ·
kbd key depress on shortcut fire · graph node ripple on select.

Anything not on this list requires justification against §1.

## 4. Orchestration

- **Stagger** 24 ms between siblings, cap 10 items, cap total 320 ms.
- **Never animate more than two properties** on a single element simultaneously (transform +
  opacity is the norm; colour counts as one).
- **Layout animation is opt-in**, never global — `layout` on a list of 200 rows is a frame-rate fire.
- **`will-change`** is applied only during an interaction, removed on completion.
- All transform/opacity, no animated `width`/`height`/`top`/`left` except the two rail collapses,
  which are width-animated deliberately and are the only reflowing animations in the product.

## 5. `prefers-reduced-motion`

A `MotionConfigProvider` wraps the app with Framer's `MotionConfig reducedMotion="user"`, plus:

| Category | Reduced behaviour |
| --- | --- |
| Page/panel transitions | opacity only, 120 ms |
| Layout/shared element | disabled; instant position |
| Ambient (shimmer, pulse, flow) | **removed entirely** |
| Number interpolation | set final value immediately |
| 3D auto-rotation & camera easing | disabled; camera cuts |
| Parallax / scroll-driven | disabled |
| Skeleton shimmer | static block |
| Toasts | fade only |

Reduced motion never removes *information* — a state change still tints, a stage still fills,
it simply does so without travel.

## 6. Performance rules

60 fps floor on a 2019 laptop. Enforced by: transform/opacity-only animation, `content-visibility`
on off-screen panels, virtualised long lists (findings, events, chunks), a single `requestAnimationFrame`
loop shared by ambient effects, and pausing every ambient animation when
`document.visibilityState !== "visible"`.

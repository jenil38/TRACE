# 13 — Design System: "OBSIDIAN"

## 1. Design direction

The interface is an **instrument**, not a dashboard. Reference points: a forensic lab bench, a
Bloomberg terminal, a film-grading suite, a mastering console. Dark, matte, dense, quiet — with a
single cold accent that behaves like an indicator lamp rather than a brand colour.

Four principles, applied as tie-breakers whenever a design decision is contested:

1. **Evidence over ornament.** Every pixel either carries information or supports reading it.
2. **Depth is meaning.** Elevation encodes interaction layer, never decoration.
3. **Colour is signal.** Chromatic pixels are rationed. Neutral surfaces + one accent + reserved
   status hues. If everything is coloured, nothing is a warning.
4. **Restraint reads as expensive.** Hairlines instead of borders, matte instead of gloss, one
   accent instead of gradients.

**Explicit anti-patterns** (checked at review): no neon-on-black cyberpunk, no glassmorphism panel
stacks, no blue→purple gradients, no decorative blobs, no drop shadows on flat surfaces, no
animated background particles, no rounded-2xl-everything.

## 2. Colour

Defined as HSL channel triplets in CSS variables so Tailwind can compose them with alpha.

### Neutral ramp (dark, primary theme)

| Token | Value | Role |
| --- | --- | --- |
| `--bg-base` | `hsl(220 14% 5%)` | page ground, the darkest surface |
| `--bg-sunken` | `hsl(220 14% 4%)` | wells, inset areas, code |
| `--surface-1` | `hsl(220 12% 7%)` | rails, topbar |
| `--surface-2` | `hsl(220 11% 9%)` | cards, panels |
| `--surface-3` | `hsl(220 10% 12%)` | raised card, hover |
| `--surface-4` | `hsl(220 10% 16%)` | popovers, dialogs, menus |
| `--line-subtle` | `hsl(220 10% 16%)` | hairline dividers |
| `--line` | `hsl(220 10% 20%)` | default border |
| `--line-strong` | `hsl(220 9% 28%)` | emphasised border, focus ring track |
| `--text-primary` | `hsl(220 15% 94%)` | |
| `--text-secondary` | `hsl(220 9% 68%)` | |
| `--text-tertiary` | `hsl(220 8% 48%)` | |
| `--text-disabled` | `hsl(220 8% 34%)` | |

Surfaces are **cool-neutral, not pure grey** — a 220° hue at 10–14% saturation. Pure `#111` reads
cheap; a slight blue-slate cast reads like calibrated equipment.

### Accent — "Verdigris"

| Token | Value | Use |
| --- | --- | --- |
| `--accent` | `hsl(168 62% 52%)` | selection, focus, active nav, primary action, live data |
| `--accent-hover` | `hsl(168 62% 58%)` | |
| `--accent-muted` | `hsl(168 40% 22%)` | tinted fills, chip backgrounds |
| `--accent-contrast` | `hsl(220 20% 6%)` | text on accent |

One accent. It never means "good" or "bad" — it means **"the system is paying attention here"**:
current selection, focus, active tab, live pipeline, retrieved chunk. This separation of accent
from semantics is what lets status colours stay legible.

### Status ramp (reserved, never used for chrome)

| Token | Value | Meaning |
| --- | --- | --- |
| `--status-critical` | `hsl(358 68% 58%)` | critical risk, hard failure, high-severity contradiction |
| `--status-high` | `hsl(18 78% 56%)` | high risk, blocked |
| `--status-elevated` | `hsl(38 84% 56%)` | elevated risk, warning, low confidence |
| `--status-guarded` | `hsl(48 62% 52%)` | guarded risk, minor caution |
| `--status-stable` | `hsl(142 46% 50%)` | verified, accepted, healthy |
| `--status-neutral` | `hsl(220 9% 52%)` | draft, closed, inactive |
| `--status-info` | `hsl(206 62% 58%)` | informational, system actor |

The risk ramp is a genuine **ordinal scale** (yellow → amber → orange → red), so a risk pill's hue
is readable as magnitude, not just category.

### Light theme

Not an inversion. Re-derived: `--bg-base: hsl(220 20% 98%)`, surfaces stepping *down* in lightness
(98 → 100 → 96 → 93), lines at 88/82/72, text at 12/38/52%. Accent darkens to `hsl(168 68% 32%)`
for AA contrast on light. Status hues darken ~12% lightness and gain ~6% saturation.

## 3. Typography

| Role | Family | Rationale |
| --- | --- | --- |
| Display | **Instrument Serif** | The forensic/legal register. A serif on a landing hero and section titles is the single most differentiating typographic choice here — it reads as gravitas, not startup. |
| UI / body | **Inter** | Highest legibility at 12–14 px in dense tables. |
| Data / mono | **IBM Plex Mono** | Case numbers, ids, amounts, timestamps, confidences, code. Tabular figures are mandatory for scannable columns. |

### Scale (1.200 minor third, 14 px base)

| Token | Size / line-height | Use |
| --- | --- | --- |
| `text-2xs` | 10 / 14, `+0.08em`, uppercase | micro labels, table headers |
| `text-xs` | 11.5 / 16 | metadata, chips |
| `text-sm` | 13 / 20 | dense body, table cells |
| `text-base` | 14 / 22 | default body |
| `text-md` | 16 / 24 | panel titles |
| `text-lg` | 19 / 28 | section titles |
| `text-xl` | 23 / 32 | page titles |
| `text-2xl` | 28 / 36 | display small |
| `text-3xl` | 38 / 44 | display |
| `text-4xl` | 52 / 56 | hero secondary |
| `text-5xl` | 72 / 74, `-0.02em` | hero |

**Rules.** Mono for every number a user might compare or copy. Uppercase micro-labels always carry
letter-spacing. Never more than three type sizes in one panel. Display serif never below 19 px.

## 4. Spacing, radius, elevation

**Spacing** — 4 px base: `0.5, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24` (× 4 px).
Component padding is drawn from `2 / 3 / 4` (8/12/16 px); section rhythm from `8 / 12 / 16`.

**Radius** — deliberately tight; large radii read consumer.

| Token | Value | Use |
| --- | --- | --- |
| `--radius-xs` | 3 px | chips, badges, tags |
| `--radius-sm` | 5 px | inputs, buttons, table row hover |
| `--radius-md` | 8 px | cards, panels |
| `--radius-lg` | 12 px | dialogs, popovers, drawers |
| `--radius-xl` | 16 px | hero cards, feature surfaces |

**Elevation** — a hierarchy of *four* levels, each a triple of (background step, border, shadow).
Shadows are near-black and low-spread; on dark backgrounds most of the elevation cue comes from
the surface step and the border, not the shadow.

| Level | Surface | Border | Shadow | Used by |
| --- | --- | --- | --- | --- |
| E0 flush | `--bg-base` | none | none | page ground |
| E1 panel | `--surface-2` | `--line-subtle` | `0 1px 2px rgb(0 0 0 / .40)` | cards, rails |
| E2 raised | `--surface-3` | `--line` | `0 4px 16px -4px rgb(0 0 0 / .55)` | hover, dragged, active card |
| E3 overlay | `--surface-4` | `--line-strong` | `0 16px 48px -12px rgb(0 0 0 / .70)` | popover, dropdown, tooltip |
| E4 modal | `--surface-4` | `--line-strong` | `0 32px 80px -16px rgb(0 0 0 / .80)` | dialog, command palette |

A fifth signal, **`--glow-accent`** (`0 0 0 1px accent/.35, 0 0 24px -6px accent/.30`), is applied
only to *live* or *selected* objects. It is the one place glow is permitted.

## 5. Surface hierarchy in practice

```
E0  page ground
 +- E1  rail          (left)          E1  intelligence rail (right)
 +- E1  center pane
      +- E1  card
           +- E2  card:hover / selected
      +- E2  drag ghost
 +- E3  popover / tooltip / menu
 +- E4  dialog / command palette / drawer
```

Never skip a level (no E1 → E3 hover). Never nest E2 inside E2.

## 6. Interaction states

Every interactive element defines all seven:

| State | Treatment |
| --- | --- |
| rest | surface + hairline |
| hover | +1 surface step, border → `--line`, 120 ms |
| active/pressed | −1 surface step, `scale(0.985)`, 80 ms |
| focus-visible | `0 0 0 2px --bg-base, 0 0 0 4px --accent` (double ring, always visible on any surface) |
| selected | accent left-bar (2 px) or accent border + `--accent-muted` tint |
| disabled | `--text-disabled`, no hover, `cursor: not-allowed`, **and a reason on hover** |
| loading | inline skeleton or progress; never a layout-shifting spinner |

Focus is **never** removed. Focus-visible only, but present on every focusable element including
3D canvas objects, which expose a focusable DOM proxy.

## 7. Component tokens

Buttons: `primary` (accent fill), `secondary` (surface-3 + line), `ghost` (transparent → surface-3),
`danger` (critical fill), `link`. Heights `28 / 32 / 36 / 44` px for `xs/sm/md/lg`.
Inputs: 32 px default, 12 px horizontal padding, mono for numeric inputs.
Chips: 20 px, `--radius-xs`, 11.5 px mono label.
Tables: 32 px compact rows, sticky header with a `backdrop-blur` + `--surface-1/85` background,
zebra off by default (hairlines do the work), hover reveals the row action cluster.

## 8. Iconography

Lucide, 1.5 px stroke, 16 px in dense UI / 18 px in panel headers / 20 px in nav. Never larger than
24 px except in empty states (32 px, `--text-tertiary`). Icons never appear alone in a primary
action without an accessible name.

## 9. Density modes

`data-density="compact" | "default"` on `<html>` swaps three variables (`--row-h`, `--pad-y`,
`--font-body`). One switch, no component branching.

## 10. Grid and layout

12-column fluid grid, 24 px gutters, max content width 1600 px on marketing surfaces; the product
shell is **full-bleed** (an operational tool that centres itself in 1200 px on a 32" monitor is
wasting the user's hardware). Rails are fixed-width, the centre pane is fluid with a 560 px floor.

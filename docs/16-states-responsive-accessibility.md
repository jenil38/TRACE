# 16 — States, Responsive Strategy & Accessibility

---

# Part A — Error, Loading & Empty States

## A1. Loading

Three loading treatments, chosen by *what is known*:

| Treatment | When | Example |
| --- | --- | --- |
| **Skeleton** | layout is known, data is not | case list, findings, document rail |
| **Named stage** | a multi-step process with knowable stages | document ingestion, export bundle |
| **Inline progress** | a single measurable operation | file upload %, embedding batch |

There is **no generic full-page spinner** anywhere in the product. A spinner communicates "wait";
a named stage communicates "the OCR step is running, 4 of 10". Only the latter is diagnosable.

Streaming AI output uses a fourth treatment: a caret and progressive text, with the answer marked
provisional until the citations frame lands.

## A2. Empty states

Every empty state has four parts: a restrained glyph, a factual title, one sentence of context,
and the **single most useful action**.

| Surface | Title | Action |
| --- | --- | --- |
| No cases | "No open cases" | Create case · View demo case |
| Case with no evidence | "No evidence yet" | Drop files, or Connect a source |
| No findings yet | "Analysis pending" | shows which documents are still processing |
| No contradictions | "No contradictions detected" | + "across 7 documents and 23 findings" — an empty state that reports *coverage* is reassurance, not absence |
| Search, no results | "Nothing above the relevance threshold" | Lower threshold · Broaden to policy corpus |
| Review queue empty | "Queue clear" | + throughput stat for the day |
| Filtered to nothing | "No cases match these filters" | Clear filters (with the filter summary shown) |

The distinction between "no data" and "no results for your filter" is maintained everywhere —
conflating them is how users conclude the system is broken.

## A3. Error states

| Scope | Treatment |
| --- | --- |
| Field | inline, below the field, `--status-critical`, `aria-describedby`, never a toast |
| Object (a document failed) | in place, in the rail, with the named failure code and a Retry button |
| Panel (a widget's data failed) | contained error card inside the panel; the rest of the page stays usable |
| Route (page data failed) | `error.tsx` boundary — what failed, what still works, retry, and the trace id |
| Global (auth/network lost) | topbar status strip, not a modal; work is never blocked by a transient network blip |
| 3D (context lost) | silent swap to the 2D fallback + a small notice with a retry |

**Every error carries an identifier.** A `traceId` shown in mono with a copy button, because the
first question support asks is "what was the trace id".

Toasts are used **only** for: an async action that succeeded off-screen, an undoable action (with
an Undo affordance), and a background job completing. Never for validation, never for a failure the
user can see in place.

## A4. Optimistic and offline

Mutations apply optimistically with a subtle "pending" tint; a failure rolls back the row and
raises an in-place error, never a silent revert. Offline puts the topbar into a degraded strip and
queues mutations; the queue is visible and cancellable.

---

# Part B — Responsive Strategy

**Not a shrunk desktop.** Three genuinely different compositions.

## B1. Breakpoints

| Token | Width | Composition |
| --- | --- | --- |
| `xs` | < 480 | single column, bottom nav, sheet-based detail |
| `sm` | 480–767 | as above, wider cards |
| `md` | 768–1023 | **tablet**: rails become overlay drawers, simplified 3D |
| `lg` | 1024–1279 | two zones: rail auto-collapsed to icons + centre; right rail as drawer |
| `xl` | 1280–1599 | full three-zone workspace |
| `2xl` | ≥ 1600 | three-zone + wider centre, constellation gets more depth |

## B2. Per-surface behaviour

| Surface | Desktop (≥1280) | Tablet (768–1279) | Mobile (<768) |
| --- | --- | --- | --- |
| Chrome | left rail + topbar | icon rail + topbar | topbar + **bottom tab bar** |
| Command Center | 3D constellation centrepiece + tile grid | 2D constellation (SVG) + tiles | stacked tiles, constellation replaced by a ranked list |
| Case Workspace | 3 zones simultaneously | centre + drawers (`[`/`]` or swipe) | **tab-switched**: Evidence / Work / Intel as three full-screen views |
| Evidence Map | full 3D | 3D, reduced node cap, no ambient | 2D relationship list |
| Document viewer | side-by-side page + extraction overlay | stacked with a toggle | page-first, extraction in a bottom sheet |
| Copilot | right rail panel | drawer | full-screen sheet from the bottom tab |
| Tables | full columns | priority columns 1–5 | **card rows** — a horizontally scrolling table on mobile is a failure |
| Command palette | ⌘K centred dialog | ⌘K | full-screen search from the topbar |

## B3. Mobile-specific rules

- No 3D canvases mount below 768 px. Not "smaller" — **not mounted**, so the bundle is never
  fetched on a phone.
- Touch targets ≥ 44 × 44 px; the compact density mode is unavailable on touch.
- Primary action is a bottom-anchored bar within thumb reach, not a top-right button.
- Drawers use native-feeling sheets with a drag handle and snap points.
- The custom cursor is fully disabled (no pointer, no listeners bound).

---

# Part C — Accessibility

Target: **WCAG 2.2 AA**, with the AAA contrast target for body text on dark surfaces.

## C1. Structure

Semantic landmarks on every page: `<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>`.
One `<h1>` per page; heading levels never skip. The case workspace uses `aria-label` on each
region ("Evidence", "Workspace", "Case intelligence") so a screen-reader user can jump between the
three zones directly.

A skip link ("Skip to case workspace") is the first focusable element.

## C2. Keyboard

The entire product is operable without a pointer. Global shortcuts:

| Keys | Action |
| --- | --- |
| `⌘K` / `Ctrl K` | command palette |
| `/` | focus search |
| `G` then `C` / `R` / `H` | go to Command Center / Review / Health |
| `[` / `]` | toggle left / right rail |
| `1`–`6` | switch centre-pane tab |
| `J` / `K` | next / previous item in the focused list |
| `A` / `X` | accept / reject the focused finding |
| `C` | open the focused finding's first citation |
| `N` | new note |
| `U` | upload evidence |
| `?` | shortcut reference |
| `Esc` | close overlay / clear selection |

Shortcuts are suppressed while a text input has focus, are discoverable via `?` and in the command
palette (which shows the binding next to each command), and are user-rebindable in Settings.

Focus management: dialogs trap focus and restore it on close; route changes move focus to the page
`<h1>`; the drag-and-drop upload has a keyboard-accessible file-picker equivalent.

## C3. Screen readers

- Live regions: `aria-live="polite"` for pipeline stage changes, finding decisions, and search
  result counts; `assertive` reserved for errors and destructive confirmations.
- Every status colour is paired with **text or a glyph** — risk pills read "High · 78", not colour
  alone. Contradiction severity uses a distinct icon per level.
- Charts expose an accessible table alternative (`<figure>` + visually-hidden `<table>`).
- 3D scenes expose `A11yProxy` (doc 15 §7).
- Icon-only buttons always carry `aria-label`; decorative icons are `aria-hidden`.
- Loading regions use `aria-busy`; skeletons are `aria-hidden` with a single live announcement.

## C4. Contrast

| Pair | Ratio |
| --- | --- |
| `--text-primary` on `--bg-base` | 15.8 : 1 |
| `--text-secondary` on `--surface-2` | 7.4 : 1 |
| `--text-tertiary` on `--surface-2` | 4.7 : 1 |
| `--accent` on `--bg-base` | 8.9 : 1 |
| `--accent-contrast` on `--accent` | 11.2 : 1 |
| status hues on `--surface-2` | ≥ 4.6 : 1 (all seven verified) |
| focus ring against any surface | ≥ 3 : 1 (guaranteed by the double-ring technique) |

Non-text contrast (borders, form outlines, chart marks) meets 3:1.

## C5. Motion, forms, and other

- `prefers-reduced-motion` handled system-wide (doc 14 §5), plus an in-product override in Settings
  for users on machines where the OS setting is not available to them.
- `prefers-contrast: more` raises all hairlines to `--line-strong` and text to primary.
- Forms: every input has a persistent visible `<label>` (never placeholder-as-label), errors are
  programmatically associated, required fields are marked in text as well as with `aria-required`.
- Zoom to 200% without horizontal scrolling on all non-3D surfaces.
- No time-limited interactions except the session timeout, which warns and can be extended.
- Colour-blind safety: the risk ramp is verified under deuteranopia/protanopia simulation, and
  every risk indicator carries its numeric score, so hue is never the only channel.

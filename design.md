# Cubecloud Agentic OS — Design System

The locked design system for the agent-desktop browser shell. Every new screen
and component reads from this file. When a rule here conflicts with a
preference, this file wins until it is amended.

Scope: the product UI (23 views in `agent-desktop/src/renderer/src/screens`).
There is no marketing surface in this repo.

---

## 1. What this product is

A local-first AI control plane. The operator runs agents on their own machine,
points them at their own models, and reads what the agents did. The interface
is a **workbench**, not a landing page: dense, quiet, and optimised for someone
who keeps it open all day.

That framing drives every decision below. Concretely:

- Density is a feature. Empty space must earn itself.
- Chrome recedes; content and status advance.
- Nothing animates for decoration. Motion confirms a state change or it does
  not happen.
- The UI never claims something it has not measured. If a number is unknown it
  renders as `—`, never as a plausible-looking placeholder.

---

## 2. Tokens

All tokens are CSS custom properties declared in
`agent-desktop/src/renderer/src/assets/main.css` under `:root` (scale) and
`[data-theme="dark"|"light"]` (colour). Two files own them; nothing else
defines a raw colour, size, or radius.

### 2.1 Type scale

Measured baseline before the scale existed: 651 `font-size` declarations across
17 distinct sizes, chosen per rule.

| Token | Value | Use |
|---|---|---|
| `--text-2xs` | 10px | Uppercase micro-labels, badge counts |
| `--text-xs` | 11px | Eyebrows, field micro-labels |
| `--text-sm` | 12px | Metadata, secondary labels, table cells |
| `--text-md` | 13px | Body copy in dense panels, card descriptions |
| `--text-base` | 14px | Default body, inputs, list rows |
| `--text-lg` | 16px | Panel and section headings |
| `--text-xl` | 20px | Screen title (`<h1>`) |
| `--text-display` | 24px | Reserved: empty-state and hero numerals only |

**Rule.** A new font size requires a new token. `font-size: 15px` is a bug.

### 2.2 Leading

| Token | Value | Use |
|---|---|---|
| `--leading-none` | 1 | Button and chip labels (optical centring) |
| `--leading-tight` | 1.15 | Display headings |
| `--leading-snug` | 1.35 | Dense labels, form controls, panel titles |
| `--leading-normal` | 1.5 | Body copy, list items, table cells |
| `--leading-relaxed` | 1.65 | Long-form prose (SOUL editor, plan bodies) |

Every text element resolves leading from this set. `line-height: normal` is a
bug: it was on 183 elements and made two adjacent paragraphs look like
different products.

### 2.3 Spacing

4pt grid. Measured baseline: 30 distinct values, 16 of them off-grid.

`--space-0` 0 · `--space-1` 4 · `--space-2` 8 · `--space-3` 12 ·
`--space-4` 16 · `--space-5` 20 · `--space-6` 24 · `--space-7` 32 ·
`--space-8` 40 · `--space-9` 48 · `--space-10` 64

8px is the default card padding and gap. 16px is the gap between cards. 24px is
the screen gutter. Reach for the half-step (4px) only for inline icon gaps.

**Rule.** Never derive a component's height from padding. Padding belongs to
the spacing scale and will be re-snapped; height belongs to the component.
`.btn-sm` was 25px purely because its padding was `6px 14px`, and re-gridding
the padding silently took `.btn` from 34 to 30px.

### 2.4 Radius

| Token | Value | Use |
|---|---|---|
| `--radius-xs` | 4px | Chips, inline code, tight pills |
| `--radius-sm` | 6px | Inputs, small buttons, list rows |
| `--radius-md` | 10px | Cards, panels, default buttons |
| `--radius-lg` | 14px | Large containers, hero cards |
| `--radius-xl` | 20px | Modals and sheets |
| `--radius-pill` | 999px | Status chips, toggle tracks |

`50%` is permitted only for circles (avatars, dot indicators). The one
asymmetric radius (`0 4px 4px 0`) is the split-editor gutter and is documented
at its call site.

### 2.5 Colour

Semantic only. A component asks for a role, never a hue.

| Token | Role |
|---|---|
| `--bg-primary` | Page surface |
| `--bg-secondary` | Card surface |
| `--bg-tertiary` | Recessed well: inputs, code, chips |
| `--bg-elevated` | Raised surface: popovers, dropdowns |
| `--bg-hover`, `--bg-active` | Interaction states |
| `--text-primary` | Body and headings |
| `--text-secondary` | Supporting copy |
| `--text-muted` | Metadata, disabled, placeholder |
| `--border`, `--border-bright`, `--border-focus` | Divider, edge, focus ring |
| `--accent` | **Fill only.** Primary buttons, selected track |
| `--accent-text` | **Text only.** Links, active labels, accent-as-type |
| `--accent-subtle` | Tinted background behind accent content |
| `--success`, `--success-text`, `--success-bg` | Positive state |
| `--error`, `--error-bg` | Failure state |
| `--warning`, `--warning-bg` | Caution state |

**The accent split is load-bearing.** `--accent` is a deep navy (#003f7a)
because white text sits on top of it. Used as text it measures 1.98:1 on a dark
surface — unreadable. Thirteen rules made exactly that mistake, including every
provider badge and the active sidebar label. If you are setting `color:`, the
token is `--accent-text`. If you are setting `background:`, it is `--accent`.

**Contrast floors.** Body text 4.5:1, large text (≥18px, or ≥14px bold) 3:1,
UI component boundaries and state indicators 3:1 (WCAG 2.2 SC 1.4.11). Both
themes are verified by `scripts/audit-dark-contrast.cjs`, which composites
translucent layers before measuring — reading the first non-transparent
background without compositing reports failures on `rgba(239,68,68,0.10)`
that are not real.

---

## 3. Typography

**Families.** `--font-sans` is Google Sans (six weights, self-hosted in
`assets/fonts`, `font-display: swap`). `--font-mono` is Fira Code. The stack
falls back to the system UI face.

- Never introduce a webfont without self-hosting it: the app is offline-first
  and a CDN link is a blank screen in an air-gapped install.
- Numerals in data contexts use `font-variant-numeric: tabular-nums`. PIDs,
  ports, token counts and latency figures must not shift width when they
  change.

**Hierarchy.** Exactly one `<h1>` per screen, carrying the screen name. Panel
headings are `<h2>`. Sub-sections inside a panel are `<h3>`. Never skip a level:
eight screens shipped with `h1 → h3` because their title was an `<h2>` and
their panels were `<h3>`.

**Measure.** Prose caps at `--measure` (68ch). A paragraph that spans a 1440px
window is unreadable.

**Emphasis.** Weight and colour, not italics and not size jumps. Display type
is roman; italic survives only as body-copy emphasis.

---

## 4. Layout

- The shell is a fixed sidebar plus a scrolling content pane.
- Screen content fills the pane and left-aligns under the title; it does
  not centre horizontally, and it is not capped to a narrow column — a
  1100px cap on a wide monitor leaves the right half of the window empty.
  Where a measure is needed for readability (prose), cap the prose, not the
  pane. Short screens centre their content vertically rather than stranding
  it at the top.
- Card grids use `repeat(auto-fit, minmax(min(100%, 420px), 1fr))` so one card
  fills the row and two cards split it. A hard `repeat(2, 1fr)` leaves a lone
  card stranded in the left half with dead space beside it.
- Two-column groups collapse to one column below 1100px.
- Everything that scrolls has `overflow-y: auto` on exactly one element.

**Density.** A list row is 32–40px. A card is 16px padding with 8px internal
gaps. A settings row is a label plus a control on one line, with the control
right-aligned. If a screen needs more than two scroll levels, the information
architecture is wrong, not the spacing.

---

## 5. State

Every interactive element ships all eight states. Missing states are the
single most common reason a screen reads as unfinished.

| State | Requirement |
|---|---|
| Default | Resting appearance |
| Hover | Background or border shift, 150ms |
| Focus-visible | 2px `--accent` ring, 2px offset, **never animated** |
| Active | 1px depression (`translateY(1px)`) |
| Disabled | `opacity: 0.45`, `cursor: not-allowed`, no hover response |
| Loading | Shape-matched skeleton, not a spinner |
| Error | Inline, adjacent to the cause, `--error`, actionable text |
| Success | Silent, or a one-line confirmation that auto-clears |

**Empty states are designed, not omitted.** A list with no rows shows what the
list is for, why it is empty, and the one action that would fill it. Loading is
never an empty state; the two must look different.

---

## 6. Motion

- Durations: 150ms for state, 200–250ms for layout, 300ms maximum.
- Easing: `cubic-bezier(0.2, 0.8, 0.2, 1)` for entrances, `ease` for colour.
- Animate `transform` and `opacity` only. Two rules still animate `width` and
  are tracked as debt.
- `prefers-reduced-motion: reduce` collapses everything to a 150ms opacity
  crossfade, or to nothing. The global rule uses `0.01ms` for `transition` and
  `animation`; spatial keyframes get their own `animation: none` override.
- Nothing loops forever except a genuine live indicator (a scanning pulse, a
  running-job spinner). A decorative loop is a bug.

---

## 7. Interaction

- Hit areas: 32px minimum for pointer-dense desktop controls, 44px for anything
  touch-facing (WCAG 2.2 SC 2.5.8 sets 24px as the legal floor; 32 is the
  comfort floor). Set height with `min-height`, never with padding.
- Icon-only buttons carry `aria-label`. Toggle buttons carry `aria-pressed`.
- A clickable non-button is a bug: use `<button>`. The audit flags
  `[onclick]` on a `div`.
- Destructive actions confirm in place, naming what will be deleted. They do
  not use `window.confirm`.
- Optimistic updates beat confirmation dialogs for reversible actions; pair
  them with an undo affordance.
- Settings write through and confirm. A settings control that does not persist
  is worse than one that is absent.

---

## 8. Copy

- Sentence case everywhere except micro-labels, which are uppercase with
  `letter-spacing: 0.04em`.
- Active voice, present tense. "Save changes", not "Changes will be saved".
- Errors name the cause and the next action. "Could not reach the runtime at
  127.0.0.1:8642. Start it and retry." Never "Something went wrong."
- No exclamation marks. No "Oops". No emoji in product chrome.
- Numbers are real or absent. `—` for unknown. Never a fabricated metric.
- Every string is an i18n key. A literal string in a component is a bug: this
  is how 194 keys came to render as `headroom.sidecar.title` in the UI.

---

## 9. Accessibility contract

Verified mechanically, per view, by the audits in section 11.

- One `<h1>` per screen; no skipped heading levels.
- Every control reachable by keyboard, with a visible focus ring.
- Text contrast 4.5:1 (3:1 for large text and UI boundaries), both themes.
- Hit areas ≥32px.
- Icon-only controls labelled.
- `prefers-reduced-motion` honoured.
- Landmarks: one `<main>`, plus `<nav>` for the sidebar.

---

## 10. Anti-patterns

Named so they are not repeated. Each one shipped in this codebase.

| Anti-pattern | Why it is wrong |
|---|---|
| Sizing from padding | Re-gridding padding silently changes component height |
| `--accent` as `color:` | Deep navy fill, 1.98:1 as text; use `--accent-text` |
| Raw i18n key in the DOM | 194 keys rendered as `headroom.sidecar.title` |
| Class with no stylesheet rule | CodeGraph/EverOS/Headroom rendered as unstyled HTML |
| `{single}` brace placeholder | i18next needs `{{double}}`; 28 strings shipped visible braces |
| Heading that skips a level | Breaks screen-reader outline navigation |
| `<div onClick>` | Unreachable by keyboard |
| Spinner where a skeleton belongs | Layout jumps when content arrives |
| Centred column under a left-aligned title | Reads as a broken alignment |
| Card grid with a hard column count | Lone card stranded with dead space |
| Animation on `width`/`height`/`top`/`left` | Forces layout, drops frames |
| Fabricated metric | Destroys trust the moment it is checked |

---

## 11. Verification

Do not claim a screen is correct because it looks correct. These run against
the live container and fail loudly, including when they measure zero views.

| Script | Checks |
|---|---|
| `scripts/audit-design-panels.cjs` | Contrast, clipping, stuck skeletons, placeholders, horizontal overflow |
| `scripts/audit-type-and-targets.cjs` | Leading, heading outline, hit areas |
| `scripts/audit-dark-contrast.cjs` | Both themes, alpha-composited backgrounds |
| `scripts/audit-classes-in-dom.cjs` | Every rendered class has a stylesheet rule |
| `scripts/audit-i18n-keys.cjs` | Every referenced key exists in the bundle |
| `scripts/audit-i18n-placeholders.cjs` | No single-brace placeholders |
| `scripts/audit-browser-e2e.cjs` | Every view mounts with no console or request errors |
| `scripts/deploy-console.cjs` | Served bundle hash matches the host build |

`npm run typecheck` and `npx vitest run` must both pass. A UI change with a
failing suite is not done.

---

## 12. Amending this file

Add a token only when a second call site needs the same value. Add a rule only
when a defect recurs. Every rule in the anti-pattern table was written after
the defect shipped, not in anticipation of it.

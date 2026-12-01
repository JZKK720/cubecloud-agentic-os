# Make the Codebase Memory "Install" action reachable

Written against: `41a3cef`

## Evidence chain

- **Surface**: Agent Desktop → MCP screen → bundled-registry result for
  `codebase-memory`. Reached from the nav item `navigation.mcp` in
  `src/renderer/src/screens/Layout/Layout.tsx` (group `platform`).
- **Problem**: When Codebase Memory is not installed, the row renders an
  **enabled** primary button labelled `mcp.oneClickInstall` ("Install"). It is
  not disabled and it is not a dead button — clicking it writes a `mcp_servers`
  entry to `config.yaml` pointing at `npx -y codebase-memory-mcp`, even though
  the registry's own hint states the binary must already be on PATH. The user
  gets "installed" with no binary present, and the MCP server fails at first use
  with no UI signal that the prerequisite was skipped. Meanwhile the code
  written to prevent exactly this (`cbmDisabled`) is wired to a branch that
  never renders for this entry.
- **Design evidence**:
  - `src/renderer/src/screens/Mcp/Mcp.tsx:576-578` computes
    `const isCbm = entry.name === "codebase-memory";`
    `const cbmInstalled = cbmStatus?.found ?? false;`
    `const cbmDisabled = isCbm && cbmStatus !== null && !cbmInstalled;`
  - `src/renderer/src/screens/Mcp/Mcp.tsx:591-599` renders a `mcp-status-off`
    "not installed" pill for this entry.
  - `src/renderer/src/screens/Mcp/Mcp.tsx:620-634` uses `cbmDisabled` **only** in
    the `else` branch (the non-one-click "Add" button).
  - `src/renderer/src/screens/Mcp/Mcp.tsx:620` branches on
    `isOneClickInstall(entry)` **first**, and `codebase-memory` satisfies that
    predicate, so the branch carrying `cbmDisabled` is unreachable for it.
  - `src/renderer/src/screens/Mcp/registry.ts` — `isOneClickInstall` returns
    `!needsEnvKeys && /^npx\b/i.test(entry.detail.trim())`; the
    `codebase-memory` entry has `detail: "npx -y codebase-memory-mcp"` and no
    `envKeys`, so it returns `true`.
  - `src/renderer/src/screens/Mcp/registry.ts` — that same entry's own `hint`
    is: *"Install via install.sh / install.ps1, Scoop, Winget, or npm. The
    binary must be on PATH."* So the registry documents a prerequisite the UI
    does not gate on.
- **Owner**: `src/renderer/src/screens/Mcp/Mcp.tsx` (the search-panel row
  rendering), with the predicate owned by
  `src/renderer/src/screens/Mcp/registry.ts`.
- **Scope**: one row in the MCP bundled-registry result list. No other entry
  has an external-binary prerequisite expressed as a `hint`, so this is
  intentionally narrow (see Stop conditions).
- **Uncertainty**: none in the code path. Whether Codebase Memory *should*
  become one-click-installable (by having the app fetch the binary) is a product
  decision this plan does **not** make; the plan only makes the existing,
  already-written guard reachable and honest.

## Design decision

The disable guard must be evaluated **before** the one-click branch, so a
registry entry that declares an unmet external-binary prerequisite is disabled
rather than silently configured. Two changes make that true:

1. Move the `cbmDisabled` check out of the `else` branch so it applies to the
   one-click button as well.
2. Give the disabled button a discoverable reason, because a disabled control
   with no explanation strands the user (the `hint` text is already rendered
   above the button, so the button only needs a `title` to pair with it).

This resolves the root problem — "the guard exists but is unreachable" — rather
than the symptom ("this one button looks odd"), which is why the fix belongs in
the branch order, not in a special case for `codebase-memory`.

## Reuse

- `mcpDisabled` predicate already computed in `Mcp.tsx:577-578` — no new state.
- `cbmStatus` already fetched at `Mcp.tsx:510-514` via
  `window.hermesAPI.discoverCodebaseMemory()` — no new IPC.
- `.btn.btn-primary.btn-sm` and the existing `disabled` styling (`design.md`
  §Components: "Disabled state is 50% opacity, not color swap") — no new visual
  primitive.
- `mcp-search-item-hint` block at `Mcp.tsx:616-618` is the existing place the
  prerequisite is already explained in prose; the `title` attribute references
  the same fact rather than introducing new copy.

Exemplar for "disable a primary action whose prerequisite is unmet, and say
why": `src/renderer/src/screens/Settings/Settings.tsx` gate on
`disabled={openingFolder || !hermesHome}` plus its adjacent
`settings-field-hint`.

## Changes

1. `src/renderer/src/screens/Mcp/Mcp.tsx` — the `results.map(...)` row body
   (currently lines ~575-641).
   - **Change**: hoist the guard so both branches honour it. Compute once per
     row, e.g. `const blockedByPrereq = cbmDisabled;` and then, in the
     `isOneClickInstall(entry)` branch, render the button with
     `disabled={installing === entry.name || blockedByPrereq}` **and**
     `title={blockedByPrereq ? entry.hint : undefined}`. Remove `cbmDisabled`
     from the `else` branch's `disabled` prop only if it becomes redundant
     there; otherwise leave the `else` branch exactly as it is.
   - **Preserve**: the optimistic `installing === entry.name` state, the
     `onOneClickInstalled` callback, the `mcp-status-*` pill, the `hint` block,
     and the XERJ special-case dispatch inside `handleOneClickInstall`.
   - **Verify**: with Codebase Memory absent, its button is disabled and
     carries the hint as its `title`; every other one-click entry is unaffected;
     with Codebase Memory present (`discoverCodebaseMemory` → `found: true`), the
     button is enabled and installs as before.

2. `src/renderer/src/screens/Mcp/Mcp.test.tsx`
   - **Change**: add a regression test in the existing `Mcp search panel`
     describe block. Mock `discoverCodebaseMemory` to resolve
     `{ found: false, path: null, version: null }`, search `"codebase-memory"`,
     and assert the Install button is disabled; add the converse case with
     `found: true` asserting it is enabled.
   - **Preserve**: the existing 23 tests in that file.
   - **Verify**: the new test fails against the current code (button enabled
     when `found: false`) and passes after change 1.

## Scope

- **Inherit**: none — `cbmDisabled` is local to this render loop and has no
  other consumer.
- **Verify**: every other row in the bundled registry (all entries where
  `isCbm === false`) must render and behave identically; the `else` branch
  (non-one-click entries) must keep its current disable behaviour.
- **Exclude**: do **not** make Codebase Memory auto-download its binary, do not
  change `isOneClickInstall`'s predicate, and do not convert the other `hint`
  strings into prerequisites — the other hints describe optional keys, not
  required binaries.

## Validation

- **Product**: On the MCP screen, search "codebase-memory" with the binary
  absent → the Install action is visibly disabled and explains the prerequisite.
  With the binary present → it installs and the row reports installed.
- **Interface**: both `dark` (default) and `light` themes;
  desktop width and the narrow viewport already captured in
  `agent-desktop/.design-audit/mcp-narrow.png`; keyboard focus must still reach
  the button (disabled removes it from tab order — confirm the `hint` text above
  carries the explanation for keyboard users, since `title` alone is not
  announced).
- **System**: confirm no second disable mechanism is introduced — the same
  `disabled` + `title` pattern used elsewhere in Settings should be the only one.
- **Repository**: `cd agent-desktop && npm.cmd exec vitest run src/renderer/src/screens/Mcp/Mcp.test.tsx`
  → all tests pass including the two new ones; `npm.cmd run typecheck` → exit 0.

## Stop conditions

- Stop if `isOneClickInstall` changes such that `codebase-memory` no longer
  matches it — re-derive the branch order before editing.
- Stop if a second registry entry gains an external-binary prerequisite: this
  plan's narrow `entry.name === "codebase-memory"` predicate must be generalised
  into a registry field (e.g. `requiresBinary: string`) instead of duplicating
  the special case.
- Stop if `discoverCodebaseMemory` is removed or its result shape changes.

## Design documentation

- After acceptance and validation: record in `agent-desktop/design.md`
  §Components that a bundled-registry action whose prerequisite is unmet renders
  `disabled` **and** must expose the reason via `title` mirroring its
  `mcp-search-item-hint`. Destination: `agent-desktop/design.md`.

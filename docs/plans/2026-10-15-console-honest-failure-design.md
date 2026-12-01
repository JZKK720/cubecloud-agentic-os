# A Console That Never Lies — honest-failure design for the AI Workspace surface

**Date:** 2026-10-15
**Status:** approved-by-measurement (user unavailable; see §0)
**Sibling docs:** `2026-10-15-workspace-control-plane-design.md` (remote/console/configure/setup),
`2026-10-06-cubecloud-agent-integration-plan.md` (the original contract).
**Scope:** `agent-desktop/src/renderer/src/screens/WorkspaceConsole/` and the read paths it consumes.

---

## 0. How this reading was chosen

The question asked was "how are we able to tackle so we can use our desktop console
perfectly flawless?" — which admits at least four readings (one-surface/two-front-ends;
multi-user sign-in works; never lies; production-shipable). The reading was **measured,
not guessed**, because the four need unrelated work and the most dangerous one leaves a
trace in the code:

| Candidate reading | Evidence for / against |
|---|---|
| One surface, two front ends (un-stub everything) | 43 of 316 capabilities are `notBridged` — real, but incomplete-by-design and reviewed elsewhere |
| Multi-user sign-in works | The client half now exists (`workspace-client.ts`); the remaining blocker is **workspace-side** (`_DELEGATED_ALLOWED_PREFIXES`) |
| **Never lies** | ✅ **Measured, three-layer live defect** — see §1 |
| Production-shipable (CI, docs, installers) | Nothing measured broken |

The third reading wins because it is the only one where the software **actively
misinforms** the operator, and because it gets *worse* with every future bug: any new
failure in this surface arrives pre-camouflaged as "no data".

## 1. The defect — a three-layer silent-failure chain

Traced end to end for a signed-in multi-user console:

| Layer | File | What happens |
|---|---|---|
| 1. Module | `cubecloud-agent-sessions.ts` | `listWorkspaceSessions()` **correctly** returns `{success:false, data:[], error:"HTTP 401 …"}` |
| 2. Hook | `useWorkspaceConsoleData.ts` | `setSessions((await …).data)` — **keeps only `.data`**; `success` and `error` are destroyed. The surrounding `catch { setSessions([]) }` is a second silent net |
| 3. Panel | `SessionsPanel.tsx` | `data.sessions.length === 0` → renders **"No sessions reported."** The file contains no reference to `error` whatsoever |

Net effect: **an expired credential is rendered identically to an empty server.**

The same shape repeats in `OverviewPanel`'s stack card and in
`useWorkspaceConsoleData`'s `surfaces` branch (`catch { setSurfaces(null) }` → the panel
silently omits the card).

### 1.1 Two supporting defects

1. **Inconsistent origin.** `useWorkspaceConsoleData` resolves `base` from the probe and
   passes it to `listWorkspaceSessions`/`listWorkspaceAgents`, but passes **`null`** to
   `workspaceGovernanceSurfaces` and `workspaceGovernanceElicitations`. In one screen,
   two different resolution paths — so a signed-in remote console can read sessions from
   the right server and governance from the wrong one.
2. **Duplicate stub capabilities.** `governance-seed.ts` registers
   `name: "listWorkspaceSessions"` while the bridge derives `workspaceSessionsList` from
   the *channel* `workspace-sessions-list`. Different keys, so the bridge's
   already-present skip does not fire and it registers **dead `notBridged` stubs**
   alongside the live seeds — for `workspace-sessions-list`, `workspace-agents-list`,
   and `workspace-session-snapshot`.

## 2. Outcome (one sentence)

**A console that never presents a failure as an absence, and never presents a stub as a
feature.**

## 3. Design

### 3.1 One error-carrying shape for every read

Each load becomes a `ReadOutcome<T>`: `{ status, data, error, reason }` where `status` is
the existing `classifyWorkspaceResponse` vocabulary (`ok` / `unauthenticated` /
`out_of_scope` / `unsupported` / `server_error` / `unreachable`) plus `stubbed` for a
`notBridged` envelope. The classification already exists in `workspace-client.ts`; the
hook simply stops throwing it away.

### 3.2 Every failure is rendered, and rendered differently by cause

The panel branches on `status`, not on `length`:

| `status` | What the operator sees |
|---|---|
| `ok`, empty | "No sessions reported." — *now truthful* |
| `unauthenticated` | "Not signed in." + a button that jumps to the Identity tab |
| `out_of_scope` | "Your credential cannot read this surface (delegated scope)." — the §10.2 boundary, named |
| `stubbed` | "This surface is not available in this build." — a stub never masquerades as a feature |
| `unreachable` / `server_error` | The underlying error text |

A `catch` that swallows becomes impossible to write: the hook's helpers return an outcome,
never throw.

### 3.3 Stub detection is centralised, not per-panel

`notBridged: true` in a handler envelope is the single marker. One predicate
(`isNotBridged`) decides, so a future panel cannot forget it.

### 3.4 One origin per screen

`surfaces` and `elicitations` receive the **already-resolved** `base`, matching the
sessions/agents calls. Two resolution paths in one screen is a bug generator.

### 3.5 The duplicate stubs are removed, not tolerated

Hand seeds use the preload *method* name; the bridge uses the *channel*-derived name.
The bridge gains an explicit alias check against the channel as well as the derived name,
so a hand seed with a different naming convention still suppresses its own channel.

## 4. Smallest version that ships value

1. `ReadOutcome` + `isNotBridged` in the hook; `sessions`/`agents`/`surfaces` carry it.
2. `SessionsPanel` and the `OverviewPanel` stack card render `status !== "ok"`.
3. `surfaces`/`elicitations` take the resolved `base`.
4. A test per branch — including the one that matters: **401 must not render as
   "No sessions reported."**

Explicitly **not** included: un-stubbing the 43 channels (separate slice, separate
review); any change to the workspace (cross-repo, §10.5 of the sibling doc).

## 5. Cost of nothing

Every future defect in this surface ships pre-camouflaged. Two already did in this
repository: the `/v1/scheduled_tasks` typo and the `_DELEGATED_ALLOWED_PREFIXES` 403 both
rendered as empty lists, and **one of them had a green unit test asserting the wrong
path** because the test and the code shared the same misunderstanding.

## 6. Cost of wrong

The risk is over-correcting into noise: an error banner on a locally-running
single-user console that simply has no sessions. The exit ramp is the `ok`-and-empty
branch — it must stay quiet, and it is asserted. If the console becomes shouty for a
healthy local workspace, the change is wrong.

## 7. Metric

Against a server with auth enabled:
- a 401 session read renders a **named** unauthenticated state, and
- a 403 governance read renders a **named** out-of-scope state, and
- a healthy local workspace renders **exactly zero** new error affordances.

Three assertions; all three currently fail or do not exist.

**Measured 2026-10-15.** The third is verified end-to-end: the live workspace on
`:6767` answers all ten console surfaces with `200` and the console adds no error
affordance. The first two are verified against forced 401/403 responses
(`tests/workspace-console-honest.test.tsx`), because **the running workspace is
single-user** (`/v1/info` → `{accounts_enabled: false, single_user: true}`), so they
cannot be produced by it. That distinction matters: a green result against a
single-user server is *not* evidence the multi-user path works, and this doc should not
be read as claiming it does.

## 8. What was actually broken, in order of blast radius

| # | Defect | Where | Reached production because |
|---|---|---|---|
| 1 | `success`/`error` discarded; panel branched on `length` | `useWorkspaceConsoleData` → `SessionsPanel` | the module layer was correct, so every unit test of it passed |
| 2 | `surfaces` and `elicitations` called with `null` while probe/sessions used the resolved origin | `useWorkspaceConsoleData` | each call worked in isolation; only the combination is wrong |
| 3 | `elicitationError` computed and never rendered | `ApprovalsPanel` | the variable existed, so it *looked* handled |
| 4 | `GovernanceSurfacesResult` had no `success` field at all | `cubecloud-agent-governance.ts` | an empty `policies[]` was assumed to mean "no policies" |
| 5 | probe reported `reachable: true` with no identity and no stack | `cubecloud-agent-probe.ts` | 401 and 404 both leave `info` null |

## 9. Kill signal

If, after this lands, a failure in this surface is *still* indistinguishable from an
empty result anywhere the panel renders, the design has failed and the hook boundary is
the wrong place — the fix belongs at the IPC boundary instead.


# Implementation Plan — Close the "declared but not landed" gap

> **Date:** 2026-11-05
> **Status:** PLAN — awaiting operator decision on D1/D2 below.
> **Supersedes:** `tasks/plan.xerj-done.md` (the XERJ plan; that work is complete).

## Overview

Five rounds of audit found one recurring defect class:

> **A subsystem is written, exported, unit-tested, and documented as delivered — but it is never called by anything the user runs.**

Every finding below is an instance of that one bug, not five unrelated bugs. The fixes already landed made the code stop lying. What remains is **two product decisions** that change behaviour, which I am not making unilaterally.

---

## What is already fixed (in the working tree, verified)

| # | Defect | Fix | Guard |
|---|---|---|---|
| 1 | `audit-smoke-safe.cjs` printed the unknown-channel count but always exited 0 | now sets `process.exitCode = 1` | `tests/ipc-audit-gate.test.ts` |
| 2 | `live-smoke.cjs` always called `process.exit(0)` | exits 1 on any red | negative-tested |
| 3 | `live-smoke.cjs` could not load modules (no bundling) | `buildSync({ bundle: true })` | live run 10/10 |
| 4 | `live-smoke.cjs` asserted `reachable === false` — i.e. it failed when the tool worked | asserts result *shape* instead | live run 10/10 |
| 5 | YAML double-quote escaping corrupted Windows paths / base64 keys | shared `yamlScalar()` | 2 tests, negative-tested |
| 6 | `listMcpServers` truncated commands at the first space (`npx`, not `npx -y …`) | `readYamlScalar()` | `mcp-roundtrip-e2e.test.ts` |
| 7 | `hermes-harness` reported every failure as success | `if (error) throw error` | 2 tests, negative-tested |
| 8 | Harness registry test asserted `size >= 1` (could never fail) | asserts the exact 4-key roster | `harness-registry.test.ts` |
| 9 | `applied: true` on a middleware that changed nothing | `false` | — |
| 10 | Gateway IM toggles were silent no-ops that reported success | `isSupportedPlatform()` + rollback | `platform-support.test.ts` |
| 11 | **163 platform-core tests never executed** | second vitest project (node env) | 163/163 pass |
| 12 | Missing i18n keys rendered raw dotted strings | key-existence guard over the en tree | `i18n-key-existence.test.ts` |

Gate status: typecheck 0 · **184 files / 1985 tests** · IPC audit 0 unknown · live smoke 10/10 · asar 7/7 · mojibake/skill-counts/doc-pair/i18n 0.

---

## Decision D1 — the four orphaned `platform-core` modules

**Facts (verified):** `createProviderRouter`, `createMemoryService`, `createRunStore`, `createSubagentConfig` have **0** callers in `agent-desktop/src` or `console-backend`. They are implemented (~640 LOC), exported from the barrel, and have ~59 tests (now running). The adoption plan (`2026-08-12-external-repo-adoption-plan.md`) said P2 lands in `models.ts`, P4 in `memory.ts`, P9 adds a SQLite `run-store.ts` + worker — **none of that happened**.

### D1-A — Wire them

| Task | What | Files | Verify |
|---|---|---|---|
| A1 | `ProviderRouter` into model resolution (`anthropic:x` → provider) | `src/main/models.ts` | new prefix-parse/dispatch test; `models` suite still green |
| A2 | `MemoryService` into `memory.ts` — **must add the `restore()` the plan requires** | `src/main/memory.ts`, `platform-core/src/memory-service.ts` | `memory-service.test.ts` + new `restore()` case |
| A3 | `run-store` (SQLite) + `run-worker` for durable resume | `src/main/run-store.ts` (new), `sessions.ts` enqueue | persistence-survives-restart test |
| A4 | Enforce subagent read-only tools at dispatch — **needs `tools` added to `HarnessTurnInput`**, which is the missing capability | `platform-core/src/harness.ts`, `subagent.ts` | test rejecting a non-read-only tool at dispatch, not just in config |

### D1-B — Delete them

Remove the 4 modules + their tests + barrel exports; mark P2/P4/P9 `DEFERRED` in the adoption plan. ~640 LOC and ~59 tests removed. Zero user-visible change.

> **Why this is a decision, not a bug fix:** A2 and A4 need *new* functionality (`restore()`, a `tools` field) and change memory/subagent behaviour. I will not design that silently.

---

## Decision D2 — doctrine vs. reality on transports

**Facts (verified):**
- `2026-10-08-second-brain-doctrine.md:46` says, present tense: *"there is no second transport. (Electron is retired; the browser is the only shell.)"*
- Reality: Electron **is** the shipped shell (`"main": "./out/main/index.js"`, `build:win: electron-builder`), `src/preload/index.ts` is 2,669 lines, **and** `console-backend/server.ts` exists, and `parity-check.cjs` still asserts `kernel ⊆ preload`.
- The companion design doc (`2026-10-08-desktop-overhaul-design.md:140`) says delete Electron **"only after F's live pass"** — it was always a target state, written as achieved.

### D2-A — Correct the document (recommended, cheap)

Rewrite rule 1 in the present tense of reality: two transports exist during the migration, kept in parity by `parity-check.cjs` until Phase F deletes the Electron entry. **1 file, no risk.**

### D2-B — Finish Phase F

Delete `src/main/index.ts` Electron entry, `src/preload/*`, `electron-builder.yml`, packaging scripts; migrate the 9 remaining `electron`-importing main files onto the kernel. A product rewrite needing its own plan.

---

## Proposed order

| Step | Work | Depends on | Risk |
|---|---|---|---|
| 1 | **D2-A** — correct doctrine rule 1 | none | none (docs) |
| 2 | **D1** — pick A (wire) or B (delete) | you | product |
| 3 | If D1-A: A1 → A2 → A3 → A4, each independently shippable | step 2 | medium |
| 4 | Re-run the full audit ladder | 1–3 | — |

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Wiring `MemoryService` changes memory semantics for existing users | High | config flag; keep flat `readMemory` default until migrated |
| Adding `tools` to `HarnessTurnInput` breaks adapter implementers | Medium | optional field; both adapters already ignore tools |
| Deleting modules loses a future capability | Low | recoverable from git history and the upstream repos (`qm`, `openworker`) |
| Phase F (D2-B) is a large rewrite | High | out of scope here; needs its own plan |

## Open questions

1. **D1: wire or delete?** (I lean delete — P2's own landing point, `hermes-harness.oneShot`, is still a stub returning `""`.)
2. **D2: correct the doc now, or schedule Phase F this quarter?**

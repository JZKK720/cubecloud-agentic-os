# 2026-11-30 — Harness consolidation: retire Electron packaging, prune IronClaw/OpenClaw

> **Status:** DRAFT — awaiting operator approval. Nothing is built from this
> document until it is approved.

## 1. Why this exists

The desktop shipped as an Electron binary plus a console kernel. The
product direction has since moved to **Docker Compose + HTTP**: the kernel
is a headless server that talks to runtimes over HTTP, and the browser
shell is served on a published container port. The Electron path is still
built and still tested, but it is no longer the delivery vehicle.

At the same time the runtime catalog has accumulated harnesses that were
never used for inference or chat: **IronClaw** and **OpenClaw**. Meanwhile
the harnesses that *are* used — **Hermes** (default), **Raven**,
**DeepSeek Harness**, and the **pi-mono** coding agent — carry the real
product value.

Keeping unused harnesses is not free. They own UI surfaces, kernel
channels, preload bridges, installer paths, SSH tunnel branches, and
locale copy across 8 languages. Every one of those is a surface that must
be maintained, i18n'd, and tested.

**This document is a correction as much as a plan.** Three of the
"remaining work" items previously reported were wrong. §2 records what is
actually true, verified against the tree.

## 2. Current truth (verified 2026-11-30, not remembered)

| Claim previously made | Actual state | Evidence |
|---|---|---|
| "Phase D / EverOS v2 — **unstarted**" | **DONE and merged** | PR #11 `feat(everos): EverOS v2 client, scope isolation, and desktop wiring (Phase D)`, merged 2026-11-28 |
| "`managed-apps/everos.ts` still speaks v1" | Adapter imports `pingEverOsV2`, `getMemoriesV2`, `toEverOsV2Config` from `../everos-v2` | `managed-apps/everos.ts:15-19` |
| "the IPC layer still calls v1" | `index.ts` handlers call `pingEverOsV2` / `addMemoryV2` / `searchMemoriesV2`. **Zero** callers of `pingEverOs` / `addEverOsMemory` / `searchEverOsMemory` outside `everos.ts` itself | grep across `src/**` |
| (not previously stated) | The EverOS dashboard is implemented | `screens/EverOS/EverOS.tsx`, 25 KB |
| (not previously stated) | The v2 path was validated against a **live server with Ollama** | `docs/plans/2026-11-28-everos-live-verification.md` |

`everos.ts` (v1) is retained deliberately — the Phase D plan's Task 8 says
"do not delete it in this phase"; removal follows `RETIRED_AND_LEGACY.md`
in a later release.

**Therefore: EverOS v2 is not work. It is a documentation fix.**

## 3. Goals

1. Stop shipping the Electron installer; make the container the only
   delivery path.
2. Remove IronClaw and OpenClaw from the runtime catalog and every surface
   they own.
3. Keep Hermes, Raven, DeepSeek Harness, and the coding-agent CLIs intact
   and working throughout.
4. Leave the repo green: typecheck, full Vitest, container smoke, parity
   check.

## 4. Non-goals

- Not deleting `everos.ts` v1 (the Phase D plan defers it; the config loader
  still uses it).
- Not deleting the Electron *source* under `src/main/` — the kernel boots it.
- Not adding new runtime harnesses.
- Not touching the console kernel's HTTP / AG-UI surface.

## 5. Anti-goals

These would make the work a failure even if it "completes":

- **Breadth-first deletion.** Removing IronClaw and OpenClaw in one sweep,
  leaving the tree unbuildable for days.
- **Breaking the container path.** The kernel imports `src/main/*`; any
  "retire Electron" step that severs kernel → main is a hard stop.
- **Silent capability loss.** Shipping a catalog that no longer lists
  IronClaw while `ironclawHealth` still answers from the kernel would make
  the UI lie — exactly what the ManagedApp contract forbids.
- **Blindly regenerating `dispatch-table.json`.** See risk R1: the current
  generator produces output the parity checker rejects.

## 6. Constraints found during recon

| Constraint | Measurement |
|---|---|
| Electron coupling in source | **11 files + 1 test** (`askpass.ts`, `main/index.ts`, `installer.ts`, `media.ts`, `runtime-provider-actions.ts`, `security.ts`, `sudoCreds.ts`, `updater-log.ts`, `workspace-console.ts`, `preload/askpass.ts`, `preload/index.ts`, `tests/askpass-security.test.ts`) |
| Kernel electron imports | **0** — the kernel is already electron-free |
| `electron-updater` in deps | Present; the kernel does not use it |
| IronClaw surface | **445 hits / 61 non-test files**; owns `screens/SandboxTasks`, 4 kernel channels (`ironclaw-probe/models/dispatch`), a sandbox module, an SSH branch |
| OpenClaw surface | **757 hits / 66 non-test files**; concentrated in `Setup.tsx` (82) and `Settings.tsx` (83), plus installer and migration paths |
| Locale copies | Each harness name appears in **4 files × 8 locales** |
| `pi` catalog entry | Points at **pi.ai** — Inflection's consumer chat, not an attachable harness |
| Test suite | ~1936 tests; only **1** imports electron |

## 7. Approaches considered

### A. Big-bang removal (rejected)
Delete both harnesses and the Electron packaging in one commit.
Rejected: 445 + 757 hits across ~127 files including shared catalogs, the
preload bridge, 32 locale files and the kernel dispatch table. The tree
would be unbuildable for most of the work, and one bad deletion blocks
every other task.

### B. Freeze-then-prune (chosen)
Three sequential changes, each independently green:

1. **Freeze Electron packaging** — stop building the installer, keep the
   source.
2. **Prune IronClaw, then OpenClaw** — one harness per commit, deepest
   surface first.
3. **Fix the `pi` entry** — point it at pi-mono.

Trades speed for reversibility: each step is a single revert if wrong.

### C. Keep everything, mark unused as deprecated (rejected)
Cheapest, but leaves ~2,000 lines of dead UI and 32 locale files to
maintain, and keeps a packaging job whose artifact nobody uses. This is
the state the repo drifted into; the question asked was to resolve it.

## 8. Why IronClaw before OpenClaw

Not by hit count — OpenClaw has more (757 vs 445) — but IronClaw's are
**deeper**: a dedicated screen, a sandbox module, kernel channels and an
SSH branch. OpenClaw's are **wider but shallower**: mostly copy and
setup-flow branches. Removing the deep one first proves the pattern
(catalog → preload → kernel channels → UI → locales → tests) on a smaller
file count; OpenClaw then repeats it.

## 9. Design — the four changes

### Change 1: Freeze Electron packaging

**What:** remove the Windows packaging job from CI and unwire
`electron-updater` from the kernel boot path. Keep `src/main/*` untouched,
because the kernel imports it.

**Explicitly still working:** `npm run dev`, the container build, the
browser shell.

**Verify:** typecheck, full Vitest, container smoke.

**Revert:** restore the CI job block; nothing else moved.

### Change 2: Prune IronClaw

Order — each a separate commit, tree green after each:

1. Remove the catalog entry from `RUNTIME_PROVIDER_CATALOG` and
   `DOCKER_DISCOVERY_TARGETS`.
2. Remove kernel channels `ironclaw-probe`, `ironclaw-models`,
   `ironclaw-dispatch`, plus the `<id>Health` route — and update the
   dispatch table **only after R1 is resolved**.
3. Remove preload bridge methods.
4. Remove `screens/SandboxTasks/` and its route.
5. Remove the SSH-tunnel IronClaw branch.
6. Remove the 4 locale keys × 8 locales.
7. Remove or repair tests.

### Change 3: Prune OpenClaw

Same seven steps, applied to `check-openclaw`, the `OpenClaw task manager`
orchestrator entry, `Setup.tsx` branches, and `installer.ts` paths.

**Additional risk:** `TASK_ORCHESTRATOR_CATALOG` has an `openclaw` entry
with `integrationStatus: "optional"`. Removing the runtime but leaving the
orchestrator would be an inconsistency; both go.

### Change 4: Fix the `pi` entry

`agent-clis.ts` declares `{ id: "pi", name: "Pi", commands: ["pi"],
docsUrl: "https://pi.ai/" }`. Replace with the pi-mono coding agent
(`badlogic/pi-mono`), matching the operator's stated intent to use it
alongside OpenCode and Hermes.

## 10. Risks

**R1 — the `dispatch-table.json` generator disagrees with the parity
checker.** Measured this session: running
`node console-backend/extract-dispatch-table.cjs` produces a table that
makes `parity-check-v2.cjs` **fail** (6 kernel capabilities lose their
preload methods), while the committed 2026-10-08 table **passes**. The
committed table is stale — it still shows `pingEverOs` for `everos-ping` —
but green. Any change touching kernel channels must fix the generator or
hand-edit the table. Do not run the generator blindly.

**R2 — locale churn.** Each harness name lives in 4 files × 8 locales = 32
edits per harness. `check-i18n-coverage` must stay green (currently
1841/1841 keys).

**R3 — the kernel imports `src/main/*`.** "Retire Electron" must never mean
"move or delete `src/main`". Only the *packaging* goes.

**R4 — silent capability loss.** Removing a catalog entry without removing
its `<id>Health` kernel route makes the UI contradict the kernel.

## 11. What is left to the builder

- Whether Change 1 also drops `electron-updater` from `package.json`
  dependencies or only unwires it. Recommendation: unwire first, remove
  the dependency in a follow-up once nothing imports it.
- What replaces the Windows packaging job, if anything. A container-image
  publish workflow already exists from a prior change.
- Whether `RETIRED_AND_LEGACY.md` records IronClaw/OpenClaw at removal
  time, or in a later release per the existing convention.

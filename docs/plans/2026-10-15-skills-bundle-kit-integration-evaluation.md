# Skills-Bundle-Kit Integration Evaluation — pin, compare, integrate

> **Date:** 2026-10-15
> **Hub:** [JZKK720/cubecloud-skills-bundle-kit](https://github.com/JZKK720/cubecloud-skills-bundle-kit) — the skills + CLIs + MCP hub
> **Pinned revision:** `a7125b1872c9bc8930a0f34fb95d4cc1fb8b697e` (2026-08-11) — local snapshot at `docs/plans/external-repos/cubecloud-skills-bundle-kit/` (gitignored, untracked; re-clone to refresh)
> **Hub self-label:** README badge says `version-1.5.0`; CHANGELOG stops at `[1.1.0] 2026-07-29`; latest commit is a `chore:` housekeeping pass. Treat "1.5.0" as unverifiable and pin by commit instead.
> **Scope:** evaluate the hub's live integration with `agent-desktop` (the Agentic OS console), quantify the drift, and specify the arrangement that lets the AI-workspace be configured, controlled, and managed from the desktop.

---

## 1. Why this evaluation (provenance)

This work started from a user report: *"the persona, memories, skills, MCPs and all the tools are not there in the agent-desktop."*

Systematic debugging found **nothing was removed**. What was actually wrong:

1. The user was looking at the **console kernel browser shell** at `localhost:6770` — a Docker container whose `HERMES_HOME` is the empty named volume `console-data`. Its profile genuinely is empty (empty SOUL, 0 skills, 0 MCP). That is the persona/memory/skills/MCP report.
2. The console kernel reported `hermesHome` = `/data/hermes` (the empty volume), while the live Hermes gateway serves a *different* home — a host bind mount at `hermes-agent/data`. **Two containers, two profiles, no shared state.**

Fixed and verified in the same pass (see §6). This document is the follow-on: pinning the **skills/tools hub** and evaluating how it should feed the desktop.

---

## 2. What the hub actually is

A Windows one-command installer that assembles a VS Code Copilot Chat agent stack:

| Layer | Hub claim (README) | What the snapshot contains |
|---|---|---|
| Skills | badge **144** | `setup/skills-list.csv` = **152** non-comment rows; `~/.agents/skills/` = **321** dirs / **331** `SKILL.md` |
| CLIs | **18** | named in README (skillspector, graphify, gbrain, headroom, wigolo, …) |
| MCP servers | **11** | `setup/mcp.json.template` = **11** servers |
| Fork mirrors | **39** | read-only backups under `~/dev/forks/JZKK720/` |
| DESIGN.md library | **74** | indexed by the `design-md-library` skill |
| Security | SkillSpector hard gate | no skill lands without a passing scan (exit 0) |

Install pipeline: `setup/setup-global-skills.ps1` → creates the `~/.agents/{skills,skills._disabled,skills._staging,skills._reference}` skeleton → scans (SkillSpector) → validates (`skills-ref`) → copies → writes `%APPDATA%\Code\User\mcp.json`.

**Counters are already stale** (144 claimed vs 152 listed vs 321 on disk). The hub's own `AGENTS.md` requires counter reconciliation after every batch; this is the hub's maintenance debt, not the desktop's — but it makes the badge useless as an integration contract.

---

## 3. Measured integration state

The hub integrates at **three layers**, with three very different maturity levels.

| Layer | Hub writes to | Desktop reads from | Status |
|---|---|---|---|
| **Skills (read)** | `~/.agents/skills/` | `listBundledSkills()` → `~/.agents/skills`, source `user-global` | ✅ **Working** |
| **Skills (manage)** | `~/.agents/skills/` | `listInstalledSkills()` → `HERMES_HOME/skills/<cat>/<name>/` | ⚠️ **Split** |
| **MCP** | `%APPDATA%\Code\User\mcp.json` | Hermes `config.yaml` `mcp_servers:` | ❌ **No bridge** |
| **CLIs** | PATH | `discoverAgentClis()` (35-entry catalog) | ✅ Compatible by construction |

### Live evidence (console kernel at `HERMES_HOME=hermes-agent/data`)

```
listBundledSkills: 335 total
  by source: { "user-global": 287,  "bundled-desktop": 48 }
listInstalledSkills: 129   (HERMES_HOME/skills — NOT the hub's 287)
listMcpServers:        9   (hermes config.yaml)
```

So the hub's skills are **already visible** to the desktop — 287 of them — as `user-global`, and the Skills screen has a first-class badge for exactly that source (`skills.sourceUserGlobal`). The integration is better than the report suggested.

### MCP is the real gap

Three disjoint registries, zero shared entries:

| Registry | Count | Written by |
|---|---|---|
| VS Code `mcp.json` | **26** | the hub |
| Hub `mcp.json.template` | **11** | the hub's canonical set |
| Hermes `config.yaml` `mcp_servers:` | **9** | the desktop |

**All 11 hub template servers are tier-2 integrated surfaces the desktop already ships or probes** — markitdown, skillspector, scrapling, gbrain, graphify, headroom, loop-engineering, watch-skill, wigolo, skillopt — yet the desktop's MCP screen shows **0** of them, because it reads `config.yaml` and the hub writes `mcp.json`.

---

## 4. Findings

1. **Nothing was "removed" — and never was.** `git log -S` pickaxe over the nav label keys (`navigation.soul`, `navigation.skills`, `navigation.memory`, `navigation.mcp`, `navigation.tools`) across `Layout.tsx` returns exactly one commit: `3d2d511` — the `cubecloud-desktop/` → `agent-desktop/` directory rename. The keys have never been added-and-removed; the only deleted screen in 80 commits is the dead `Kanban` screen (`40f487e`). The running console bundle contains every label (`Persona`, `Skills`, `MCP`, `Tools`, `Sessions & agents`).

2. **The empty persona/skills/MCP is a profile-wiring defect, not a product decision.** `compose.console.yaml` hardcodes `HERMES_HOME: /data/hermes` on the named volume `console-data`. The gateway serves a different home (`hermes-agent/data` → `/opt/data`). A console pointed at an empty volume is *correct* and shows *nothing*. **Fixed §6.3.**

3. **`skills-discovery.ts` is dead code, and correctly so — its premise is false.** Its header reads *"P7: Skills-bundle-kit integration … handles both layouts"*, assuming the hub installs **categorized** (`<category>/<name>/`). Measured: the hub installs **flat** (`<name>/SKILL.md`), 321 of 321. `normalizeSkillPath()` would therefore return `uncategorized` for every hub skill regardless. Grep across `src/` confirms **no consumer** beyond its own unit tests. It should stay unwired — this was a wrong assumption baked into a module, not a missing integration. (Removed the import I briefly added.)

4. **`readFlatBundledRoot` invented a synthetic `"desktop"` category.** Every entry took `meta.category || "desktop"` — a label that means "no category", colliding with the real `bundled-desktop` *source* label. Measured reality: **only 1 of the hub skills and 1 of the repo skills declare `category:` in frontmatter**, and **0 of the hub dirs** hub dirs lack a top-level `SKILL.md`. So the hub's skills genuinely *have no categories*: the overwhelming majority render as `uncategorized`. This is a **hub data gap, not a desktop parsing bug** — no desktop fix can synthesize categories the hub never writes. The change here only removes the misleading `"desktop"` bucket and lets the 1 real value through.

5. **Many hub skills are shadowed by repo copies via name-collision dedup.** `listBundledSkills()` dedups by *name* while iterating `DESKTOP_BUNDLED_SKILL_ROOTS`, and the repo root is pushed **before** the user-global root. Arithmetic: the hub dirs − 34 names that also exist in the shipped repo skills = **287** observed, matching the live probe exactly. The visible copy is the *repo's* `bundled-desktop` version of `karpathy-guidelines`, `sp-*`, `po-*`, `gstack-*`, `ecc-*`, `gbrain-*`; the hub's own SkillSpector-scanned copies never surface. **This is the real, actionable defect** — and it now has a tested precedence seam (`listBundledRootsUnder(..., { prefer: "user-global" })`).

5. **The MCP surface has no desktop-side counterpart at all.** There is no probe, no reader, and no importer for `%APPDATA%\Code\User\mcp.json`. The hub's canonical 11-server set is invisible to the console, and the desktop cannot manage the MCP registry the hub installs.

6. **The hub is a Windows-only, user-scoped installer with a machine-specific path baked in.** `mcp.json.template` embeds `C:\Users\KkJz-Th\dev\forks\JZKK720\SkillOpt\...` — a foreign absolute path that is wrong on this machine and will be wrong on every other. It is the hub's single largest portability defect.

7. **Hub counters are unverifiable** (144 badge vs 152 CSV vs 321 disk vs 331 SKILL.md). The hub's `AGENTS.md` mandates reconciliation; it has drifted.

---

## 5. Recommended arrangement

Keep the hub as the **source of truth for the skills/MCP supply**, and make the desktop the **consumer + governor**. Four moves, ordered by value:

| # | Move | Where | Value |
|---|---|---|---|
| **A** | **Remove the synthetic `"desktop"` category and expose the hub-shadowing seam.** Hub skills now fall back to `uncategorized` (truthful) instead of a fake category, and `listBundledRootsUnder(..., { prefer })` lets the console pick the hub's SkillSpector-scanned copy over the repo's when names collide. | `src/main/skills.ts` (done) | Medium — fixes findings 4 + 5 |
| **A′** | **Have the hub write real categories.** Nothing in the desktop can synthesize categories the hub never emits: only 1/321 hub skills declare `category:`. Either the hub's `skills-list.csv` gains a category column the installer stamps into frontmatter, or the desktop's category filter stays effectively single-bucket for hub skills. **This is a hub-side change.** | hub repo | Medium — the only way the category filter becomes useful |
| **B** | **Add an MCP-registry bridge.** A new `mcp-registry.ts` that (a) *reads* VS Code `mcp.json`, (b) reconciles it against Hermes `config.yaml` `mcp_servers:`, (c) surfaces hub-installed servers in the MCP screen. Read-only first; import on operator action. | new `src/main/mcp-registry.ts` + MCP screen panel | High — the hub's 11 canonical servers become manageable |
| **C** | **Make the shared profile the documented default** for the console, with the `hermes-agent/data` bind mount in the quickstart. | `compose.console.yaml` (done) + setup guide | Medium — removes the "everything is empty" class of report |
| **D** | **Report hub drift instead of trusting the badge.** A console panel that compares `skills-list.csv` × disk × `listBundledSkills()` and flags the divergence the hub's own `AGENTS.md` requires. | Skills screen (drift banner) | Medium — makes the hub's staleness visible instead of silent |

Explicitly **out of scope** (matching the hub's single-writer discipline): the desktop must not write `~/.agents/skills/` or `%APPDATA%\Code\User\mcp.json`. The hub owns install; the desktop owns observation, control, and promotion. That mirrors the doctrine already locked for the AI Workspace (`2026-10-07-second-brain-doctrine.md` §4: *promotion stays operator-triggered; index, don't duplicate*).

---

## 6. Fixes landed in this pass (verified)

| # | Defect | Fix | Evidence |
|---|---|---|---|
| 6.1 | Kernel could not resolve the bare `@cubecloud/platform-core` specifier — vault + swarm families failed with `Cannot find module '...src\main\@cubecloud\platform-core.ts'` | `generic-bridge.ts::importMain` now falls back to `createRequire(...).resolve()`, honouring `exports` and yielding the symlink realpath (outside `node_modules`, so type-stripping is allowed) | `listVaultFiles` 500 → 200 `[]`; `listSwarmAgents` 500 → 200 `[]` |
| 6.2 | `__filename is not defined` — the Electron-free main modules are bundler-CJS but load as ESM in the kernel; `headroom-mcp-server.ts` resolves its own script path via `__filename` | `resolve-ts-loader.mjs` gained a `load()` hook injecting `__filename`/`__dirname` for `.ts` ESM modules that reference them. Node 24 reports type-stripped modules as `module-typescript`, not `module` — matching only `module` silently skips every file | `headroomMcpStart` 500 → 200 `{"state":"running","running":true,"pid":...}`; a server was actually spawned and then cleaned up |
| 6.3 | Console profile disconnected from the gateway profile (finding 2) | `compose.console.yaml` gained a documented optional `CONSOLE_HERMES_HOME` mount so both containers share one profile; default unchanged | `docker compose config` with the var set → `source: <host data dir> → target: /data/hermes`; `kernelHome` then reports the shared home |
| 6.4 | Persona/skills/MCP appeared missing | Verified **populated** when pointed at a real profile: SOUL 431 chars, **129** installed skills, **335** bundled, **17** toolsets enabled, **1** MCP server (`codegraph`) — the count tracks the profile's own `config.yaml`, which is exactly the point of §6.3 | `readSoul`/`listInstalledSkills`/`listBundledSkills`/`getToolsets`/`listMcpServers` all 200 with non-empty bodies |

**Validation:** `npm run typecheck:node` → 0 errors; the 4 console-kernel suites → **37/37 pass**; full suite → **153 files / 1611 tests pass** (3 skipped).

> Known pre-existing, unrelated: `better-sqlite3` is built for Electron's ABI (140) so SQLite-backed channels (`listSessions`) fail under plain `node` (137) locally — they work in the container, which installs its own binary. Root `npm run typecheck` also fails on `packages/platform-core` (`Cannot find module 'fs'`) because its declared `@types/node` is only installed in CI (commit `261cd8b`).

---

## 7. Verification commands

```powershell
# 1. Pin / refresh the hub snapshot
git clone --depth 1 https://github.com/JZKK720/cubecloud-skills-bundle-kit.git `
  docs/plans/external-repos/cubecloud-skills-bundle-kit
git -C docs/plans/external-repos/cubecloud-skills-bundle-kit rev-parse HEAD

# 2. Hub inventory vs its own badge (drift check)
(Get-Content docs/plans/external-repos/cubecloud-skills-bundle-kit/setup/skills-list.csv |
  Where-Object { $_ -and -not $_.StartsWith('#') }).Count        # listed
(Get-ChildItem ~/.agents/skills -Directory).Count                 # on disk

# 3. What the desktop actually sees
#    boot the kernel, then:
#      POST /api/console/listBundledSkills   -> count user-global vs bundled-desktop
#      POST /api/console/listInstalledSkills -> HERMES_HOME skills
#      POST /api/console/listMcpServers      -> hermes config.yaml

# 4. Shared profile (finding 2)
$env:CONSOLE_HERMES_HOME='D:/users/joeyzh/github-pr/hermes-agent/data'
docker compose -f compose.console.yaml config | Select-String 'data/hermes'
```

---

## 8. Attribution

Nothing is vendored from the hub into this repo — interoperation only. The hub's skills retain their own upstream licenses; the desktop reads them in place. The single committed artifact of this evaluation is this document.

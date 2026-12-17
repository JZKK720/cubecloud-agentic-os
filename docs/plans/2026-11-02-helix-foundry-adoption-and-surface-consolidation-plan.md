# Helix Foundry Adoption + Third-Party Surface Consolidation — Research, Evaluation, Plan

> **Date:** 2026-11-02
> **Status:** RESEARCH + DECISION + PLAN. No production code changed in this pass.
> **Method:** shallow clone + source read of `HelixDB/helix-foundry` (`ca9c9b7`, `main`, pushed 2026-11-02), live probe of the installed REA CLI (`rea-agents@6.7.0`), one real REA analysis run against our own packaged `app.asar`, and a full inventory of `agent-desktop/src` (Tier 2/3/4 surfaces). Every claim below cites a file or a command output.
> **Answers the operator's three questions:**
> (a) Is REA enabled in our local skills bundle? → §2.
> (b) What does adopting helix-foundry mean for the desktop, concretely? → §3, §5.
> (c) Which third-party tools/CLIs/surfaces should we retire? → §4, §6.

---

## 0. Verdict first

```text
REA  — yes, enabled, but only at the user level, and it is NOT in our bundle,
       NOT in the desktop, and it half-works (no native engines, stale
       registrations). Verdict: adopt the JS/Electron lane only, in the CI
       audit script — never in the shipped app's chat path.

Helix Foundry — strong fit for the gap we actually have (no first-party
       ontology / entity-resolution / cited-answer capability — §3.1), but it is
       a separate Next.js+Go MySQL+SeaweedFS+HelixDB stack with 6 containers.
       Verdict: adopt as a ManagedApp sidecar with a compose profile, behind an
       explicit opt-in. Do NOT vendor it, rewrite it, or embed its UI as an
       iframe. It must not become a chat-path dependency.

Surface consolidation — 7 surfaces have zero runtime consumer beyond a status
       card, and 6 duplicate each other. Verdict: retire 7, demote 4, keep 5.
       Two hard blockers found: a PORT 3000 collision with Helix Foundry and a
       dead channel pair already shipped.
```

**Sequencing rule:** the removals in §4 are *cheap and unblock the Foundry
adoption* (they free ports, screens, IPC and test surface). Do them **first**.
Foundry adoption (§5) is a 3-phase, ~6–9 week effort and needs §4 done to have a
coherent UI to land in.

---

## 1. Why this document exists

Two prior docs touch the same ground and this plan supersedes neither, it
sequences them:

| Doc | What it established | What it did not do |
|---|---|---|
| [`2026-10-14-laya-rea-local-model-layer-evaluation.md`](./2026-10-14-laya-rea-local-model-layer-evaluation.md) | REA = high-capability, high-trust; Agentic-OS-only, operator-gated, safe subset default. REA spike as item 3. | Did not run REA. Did not touch ontology. Never mentions helix-foundry or HelixDB. |
| [`2026-10-08-desktop-overhaul-design.md`](./2026-10-08-desktop-overhaul-design.md) | The `ManagedApp` contract (discover/health/inventory/lifecycle/config/governance) + a 16-adapter roster. | The adapters were built and **were unreachable** until `console-backend/managed-apps-seed.ts` seeded health only. Lifecycle is still unseeded. |

This plan **is** the REA spike the 2026-10-14 doc asked for (§2.6), and it lands
the Foundry adapter inside the ManagedApp framework the 2026-10-08 doc defined —
which is why §4 (pruning the roster) has to happen first: the roster is the
integration point, and a bloated roster makes every new adapter harder to
reason about.

---

## 2. Question (a) — is REA enabled in our local skills bundles?

### 2.1 Answer: yes, but not where you think

| Location | REA present? | Evidence |
|---|---|---|
| **Repo bundle** `.agents/skills/` ({{SKILLS_TOTAL}} skill dirs) | ❌ **No** | `Test-Path .agents\skills\reverse-engineer-anything` → `False`. The bundle is 8 upstream forks (`ar-`, `po-`, `karpathy-`, `ecc-`, `gbrain-`, `gstack-`, `sp-`, `fable-mode`) per [`.agents/skills/README.md`](../../.agents/skills/README.md). |
| **Repo-authored skills** `.github/skills/` | ❌ No | Only `agent-desktop-audit`, `docs-i18n-refresh`, `headroom-workflow`. |
| **User-level skills** `~/.agents/skills/reverse-engineer-anything/` | ✅ **Yes** — `SKILL.md`, version `59` | `Test-Path` → `True`; read in full. |
| **VS Code MCP registration** `%APPDATA%\Code\User\mcp.json` | ✅ `"rea": { "type": "stdio", "command": "npx", "args": ["-y","rea-agents@latest","mcp"] }` | Read from config. |
| **Copilot CLI MCP** `~/.copilot/mcp-config.json` | ✅ `"rea": { "type": "local", "command": "npx", ... }` | Read from config. |
| **REA CLI on PATH** | ✅ `rea-agents@6.7.0` (`C:\Users\joeyz\AppData\Roaming\npm\rea.cmd`) | `rea --version` → `6.7.0` |
| **Inside `agent-desktop/src`** | ❌ **Zero references** | grep for `rea-agents|reverseEngineer|reverse-engineer` over all `.ts/.tsx` → **0 matches**. |

**So:** REA is a *developer-machine* capability on this box. It is **not** a
product surface, **not** a bundled skill, and the desktop has never heard of it.
That is the correct state and this plan keeps it that way.

### 2.2 `rea doctor` — it is enabled but not healthy

Real output (`rea doctor`, 2026-11-02):

```text
healthy: false
environment_healthy: false
scope: mode=audit-wide, clients=[], providers=[], skill=false, target=null

  node .................. ok  24.14.0
  host .................. ok  win32 x64
  hopper ................ ✗   missing_analysis_engine (run `rea setup`, or set HOPPER_LAUNCHER_PATH)
  ghidra ................ ✗   missing_analysis_engine (GHIDRA_INSTALL_DIR is not set)
  ida-registration ...... ✗   missing_analysis_engine (REA_IDA_MCP_CONFIG unset)
  jadx .................. ✗   missing_analysis_engine (REA_JADX_MCP_JAR unset; REA will not download it)
  kuna-installation ..... ✗   missing_analysis_engine (REA_KUNA_COMMAND unset)
  skill:identity ........ ✗   config_drift — "Installed REA skill identity is stale"
  registration:claude_code ✗  config_drift
  registration:codex ....... ✗  config_drift
```

This matches the 2026-10-14 evaluation exactly: the **only** lanes that work with
nothing installed are the JavaScript/Electron lane, the .NET static lane, and
built-in Go/Rust/Mach-O/plist inspectors. Every native-decompiler lane is dark.

### 2.3 The spike, run for real (this is the missing evidence the 2026-10-14 doc asked for)

I ran REA against **our own shipped artifact**, offline, no target execution:

```powershell
rea analyze-javascript-application `
  agent-desktop\dist\win-unpacked\resources\app.asar `
  --source-path "out/main/index.js" --format json --max-semantic-nodes 20000
```

Result (2 runs, both reproducible):

| Measurement | Value |
|---|---|
| Exit code | `0` |
| Elapsed (single source file) | **88.5 s** |
| Artifact digest recorded | `sha256:7ca29624…96258f` (full `app.asar`, 226,973,455 bytes) |
| Inventoried files | **20,755** |
| Files left outside analysis scope | 20,754 (`source_selection.unselected_files`) |
| Graph nodes / edges for the selected file | 61,326 / 63,109 |
| `integrity_contradictions` | `[]` — **asar integrity confirmed by a third party** |
| `confidence` / `authority` | `derived` / `shipped-artifact` |
| Unknowns | 0 |
| Limitations reported | 10 (honest: "dynamic IPC channel expressions remain unresolved", "runtime registration … unproven", "bundle bootstrap code was never executed", etc.) |

**Full-app attempt (no `--source-path`):** exit `1` after ~13 min, **558 MB of
JSONL**, and a fail-closed resource refusal:

```text
"The parent's result capacity was exhausted after retaining static facts for
 node_modules/micromark-factory-title/index.js; remaining sources were not analyzed"
```

That is the single most important operational fact in this section: **REA's
unbounded Electron lane does not survive a real 20k-file bundle.** It needs
`--source-path` (or a raised `--max-semantic-nodes` plus generous heap) and a
`--filter-output` projection, or its output is unusable:

```powershell
# 532 MB → 1.7 KB, 88 s, same evidence_id
rea analyze-javascript-application <asar> --source-path "out/main/index.js" --format json `
  --filter-output "evidence_id,confidence,authority,limitations,normalized_result.source_selection,normalized_result.integrity_contradictions"
```

### 2.4 What REA is genuinely worth to us (and what it is not)

**Worth it — inside CI, never in the product:**

1. **Independent asar integrity attestation.** `integrity_contradictions: []` +
   the declared `root_artifact_sha256` is a second opinion on what
   `npm run verify:bundle` already checks. Cheap, offline, no engine.
2. **Bundle drift detection.** `compare-source-to-bundle` and
   `compare-application-versions` answer "did the shipped asar come from this
   source tree, and what changed between releases" — exactly the failure class
   the [production audit](./2026-10-16-production-audit.md) had to reason about
   by hand.
3. **IPC surface audit.** It resolves Electron API usage from lexical aliases.
   Cross-checking its IPC graph against `preload/index.ts` is a real,
   independent gate for the 316-capability parity claim.

**Not worth it:**

- Any lane requiring Hopper/Ghidra/IDA/Frida (dark here, liability per
  2026-10-14 §3.4 — "This is not a sandbox").
- Any chat-path injection. REA's own skill says hostile-target prompt injection
  is a first-class hazard. It does not belong in `chat-middleware.ts`.
- Shipping the REA skill to end users. Its `DISCLAIMER.md` restrictions
  (DRM/anti-cheat/auth-bypass prohibitions) plus LGPL Frida + GPL native addon
  are obligations we do not need to inherit.

### 2.5 Decision

| Question | Decision |
|---|---|
| Add REA to `.agents/skills/`? | **No.** Keep it a user-level dev tool. The repo bundle stays at the 8 documented upstreams. |
| Add REA to the desktop? | **No.** |
| Use REA in CI? | **Yes — one job, `scripts/verify-asar-integrity.cjs`, §5.0.** Opt-in, `--source-path` always, filtered output, never fails a build on a missing engine. |
| Fix `rea doctor` drift? | Only on the dev box (`rea setup`). Not a repo concern. |

**Effort:** S (half a day: one script + one CI job). **Risk:** low if the job is
advisory. **Do not** gate `main` on REA until it has run green 20 times.

---

## 3. Question (b) — what helix-foundry actually is, measured

### 3.1 The gap it fills (confirmed: we have none of this today)

Searched all of `agent-desktop/src`: **no first-party ontology, entity
resolution, or cited-answer capability exists.**

| What we have | What it is | Why it is not the same thing |
|---|---|---|
| `packages/platform-core/src/knowledge-vault.ts` | Inverted-index Markdown full-text store. Its own header: *"No vector search."* | No graph, no entities, no lineage. |
| `src/main/wiki.ts` + `schemas.ts` | Markdown wiki with `wiki/entities/` pages, `aliases`/`related` frontmatter | A **convention**, not resolution. Nothing joins or dedupes entities. |
| `src/main/learnings.ts` | `(type,key)` string dedupe | Not entity resolution. |
| `src/main/codegraph*.ts`, `graphify-probe.ts`, CMM | AST/code graphs, concept graphs | Code structure only. No business data. |
| `Mcp/registry.ts:213` `knowledge-graph` entry | *Not installed* — absent from seeded defaults (`installer.ts:1897-1908`) | A catalogue row, not a capability. |

So the Foundry pitch — *connect data, draft an ontology, load it into a graph,
trace every value to its source row or quote, ask cited questions* — lands on
genuinely empty ground for us.

### 3.2 What it is, precisely

| Dimension | Measurement | Evidence |
|---|---|---|
| **License** | **Apache-2.0** (`LICENSE`), `NOTICE` present. Repo is `"private": true` in `package.json` but the LICENSE is Apache-2.0. | `LICENSE:1-5`, `package.json:4` |
| **Popularity** | 1,987 stars, 293 forks, 12 open issues, created 2026-10-07, pushed 2026-11-02 | GitHub API |
| **Site (TS)** | Next.js **16.3.8**, React 19.3, react-router 7, TanStack Query 5, Tailwind 4. **93,129 LOC / 274 files** | `package.json`, LOC count |
| **Backend (Go)** | Go **1.26.3**, grpc-gateway v2.26.3, gRPC 1.83.2, MySQL 8 store (36 embedded migrations), S3/SeaweedFS for tables+docs, Arrow/Parquet. **186,121 LOC / 453 files** | `backend/go.mod`, `backend/README.md`, LOC count |
| **Graph engine** | **HelixDB** `v0.0.12` (Apache-2.0, Rust, 6.3k stars) — OLTP graph + native vector + BM25, served over `POST /v2/query`, `/v2/cypher` | `local/compose.yaml`, helix-db `docs/openapi.json` |
| **Services** | 6 containers: `site`, `foundry`, `ontology-agent`, `storage` (SeaweedFS), `mysql`, `helix` (+ optional `ollama`, `acme-db` sample) | `local/compose.yaml` |
| **Ports** | `site` **127.0.0.1:3000** (only host), `storage` **127.0.0.1:8333**, inside the `pod` netns: foundry REST `:8081`, foundry health `127.0.0.1:8083`, ontology-agent, helix `:8080` | `local/compose.yaml:65-140`, `backend/cmd/foundry/config.go:110` |
| **API surface** | FoundryService **57 REST paths**; WFE 11 paths; 5 gRPC services (`DirectoryService`, `FoundryService`, `FoundryRead`, `FoundryEventsService`, `Agent`) | `contract/foundry.swagger.json`, `contract/wfe.swagger.json`, `backend/pb/proto/**` |
| **Tests** | 124 unit + 31 e2e + 5 stack; 101 vitest specs; real CI (`ci.yml`, `backend.yml`, `backend-check.yml`, `foundry-image.yml`, `site-image.yml`) | file counts |
| **Local mode auth** | One owner, one site token (≥32 bytes) as bearer, CSRF via HMAC bound to session, **allowlist of 80 method+path pairs**, no wildcards | `src/server/local.ts`, `src/server/papi-allowlist.ts`, `backend/local/auth.go` |
| **Local mode limits** | Deliberately refuses: plans/checkout, People-enrichment lookups, event-source send tokens+batches, `FoundryEventsService` | `backend/local/methods.go` (`methods` map is fail-closed) |
| **BFF design** | Browser only reaches the WFE through `/papi` — "no wildcards and no prefixes" | `src/server/papi-allowlist.ts:11-16` |
| **Architecture doc** | 112 KB `AGENTS.md` — unusually rigorous ("Names and Records", "Review decisions", fail-closed allowlist) | read |

### 3.3 The three integration seams that matter

| Seam | Shape | Why it is the right one |
|---|---|---|
| **REST + bearer** — `http://127.0.0.1:8081/v1/workspaces/{ws}/foundry/…` | grpc-gateway JSON, `Authorization: Bearer <site-token>`, `x-request-id` passed through | No SDK, no codegen needed. Node `fetch` suffices. This is the same shape our `workspace-client.ts` already speaks for cubecloud-agent. |
| **`POST /v1/databases:query-read`** | Read-only query broker → HelixDB `POST /v2/query` | We can read the graph **without** touching HelixDB directly and without holding a DB credential — exactly the graphproxy/ReadProxy pattern in `backend/graphproxy/`. |
| **SSE-ish question events** | `GET …/questions/{id}/events`, polled pages folded by `seq` (not a raw SSE stream) | Trivially proxies through the console kernel; no long-lived connection to manage. |

### 3.4 Blockers and hazards (accept these, or do not adopt)

1. **Port 3000 collision — hard, already real, and bigger than we thought.**
   Foundry's `site` binds `127.0.0.1:3000` and *refuses any other Host*. Two
   separate things compete for it:
   - **In-repo:** our `moo-tasks` sidecar defaults to **`DEFAULT_PORT = 3000`**
     (`src/main/moo-tasks-sidecar.ts:79`) and `Plans.tsx:166` calls
     `mooTasksSidecarStart()` with no port. These two cannot run at the same
     time. §4 resolves this by retiring moo-tasks (already unreachable from the
     chat path, §4.2).
   - **On the operator's machine, right now — measured 2026-11-02:** `0.0.0.0:3000`
     is held by the **`open-webui`** container
     (`ghcr.io/open-webui/open-webui:main`, `0.0.0.0:3000->8080/tcp`), a Tier-3
     user-managed app. `net.createServer().listen(3000, "127.0.0.1")` →
     **`EADDRINUSE`**. So retiring moo-tasks is *necessary but not sufficient*:
     Foundry and Open WebUI cannot co-exist on the default port.

   **Decision this forces (Phase 2, before lifecycle is implemented):** the
   desktop must bind Foundry on a **non-3000 loopback port** and pass it through
   `FOUNDRY_ORIGIN` — the only two things upstream requires are that the site
   and the S3 store stay on the same loopback origin and that the site's `Host`
   matches `FOUNDRY_ORIGIN`. Prefer a free-port probe at start over a fixed
   alternate, so a busy machine never blocks the opt-in sidecar.
   **Caveat to verify in Phase 2:** the S3 `allowedOrigins` rule is written as
   `http://localhost:3000` in the pinned compose file, so a non-3000 site port
   requires changing that binding *and* the site's `Host` expectation together.
   Validate with a real cold start before claiming the port is solved.
2. **Six containers, ~few GB of images.** Not a "click install". It needs
   Docker, Compose v2, and a first-run download. Our product promise is
   *local-first, works offline* — Foundry works offline **after** the pull, and
   still needs an AI provider (Claude/OpenAI/Ollama/LM Studio) for drafting and
   asking. That must be stated in the UI, not discovered.
3. **Two AI-provider configurations.** Foundry resolves its own model
   independent of the desktop's Models/Providers screens. Two places to set a
   key is a support burden. Mitigation: the desktop **writes** Foundry's
   `HELIX_FOUNDRY__AI__DEFAULT__*` env at start (§5.2), so the operator sets it
   once.
4. **`node_modules`-scale reality.** 20k-file bundles and a 186k-LOC Go service
   mean our CI cannot build it. We consume **published images**
   (`ghcr.io/helixdb/foundry-site:0.1.2`, `foundry:0.1.1`,
   `ontology-agent:0.1.0`, `helixdb:v0.0.12`) and pin digests.
5. **Upstream velocity.** Repo is **26 days old** with 293 forks and a push
   today. Pinning is mandatory; floating `:latest` is not acceptable.
6. **Prompt injection from connected data.** The ontology agent reads arbitrary
   customer documents and DB rows into a model context. Same hazard class as
   REA, different vector. It must never be reachable from an unattended turn.

### 3.5 What we must NOT do (and why)

| Tempting | Why not |
|---|---|
| Vendor `helix-foundry` into our repo | 279k LOC + a Go toolchain + 36 migrations we would own forever. Breaks our build in [§5 of AGENTS.md](../../AGENTS.md#5-build--test-commands-use-these-exact-forms). |
| `<iframe>`/`<webview>` its UI into a desktop screen | Cross-origin UI, its own auth/CSRF, its own React router. We already removed the webview embed (overhaul §0.3) and the renderer explicitly says `There is NO <webview> here` (`WorkspaceConsole.tsx:4`). |
| Reimplement its ontology model in TS | The value is the agent + the load lineage + the graph engine, not the schema. |
| Make it a **core runtime** (`RuntimeProviderId`) | It is not a chat gateway. It is a data/ontology app. Tier 2. |
| Route the chat lane through HelixDB | Its `POST /v2/query` is a database, not a completion endpoint. |
| Ship `foundry` inside the desktop installer | 6 containers + a Rust engine; installer is already 140 MB. |

---

## 4. Question (c) — which surfaces should we retire?

### 4.1 Method

Inventory from `agent-desktop/src` (implementation, IPC, renderer, start model,
health, LOC, tests, README row), then four tests per surface:

- **T1 — chat reachability.** Can it inject context/tools into a chat turn?
- **T2 — second consumer.** Does anything other than its own status card read it?
- **T3 — duplicate.** Does another surface already do this job?
- **T4 — doc/honesty.** Is it documented, and does it claim more than it does?

### 4.2 The retire list (7 surfaces, evidence-backed)

| # | Surface | T1 | T2 | T3 | Verdict | Evidence |
|---|---|---|---|---|---|---|
| 1 | **Moo Tasks** (`moo-tasks-sidecar.ts`, 418 LOC) | ❌ | ❌ its MCP URL is only *displayed*; nothing writes it to `config.yaml` | ⚠️ collides with Hermes Kanban (`kanban.ts`, 61 refs) | **RETIRE.** Also frees **port 3000**, unblocking Foundry. | `moo-tasks-sidecar.ts:250` (mcpUrl display only), `:79` `DEFAULT_PORT=3000`, `Plans.tsx:166` |
| 2 | ~~**Kanban** (`kanban.ts`, in-main)~~ | — | — | — | **CORRECTED 2026-11-02 — KEEP. Do not retire.** | My T1/T3 tests were run against the *module name*, not its call graph. `kanban.ts` is not a duplicate of Moo Tasks: it is a typed wrapper over the **`hermes kanban` CLI** (board/task/comment/dispatch verbs, `src/main/kanban.ts:174-395`) and it is load-bearing — `index.ts:448` imports `createTask as kanbanCreateTask` for **Plans dispatch** (`index.ts:2312, 2398`) and `dispatchOnce as kanbanDispatchOnce` for a live IPC (`index.ts:2692`). Plans dispatch would break. Deleting it would also strand `sshRunKanban` (`ssh-remote.ts`) and the `kanban-task-shape` convention in `plans.ts:354`. Only the *UI* overlap with Moo Tasks was real. |
| 3 | **Watch-Skill** | ❌ | ❌ **no IPC at all** | ⚠️ overlaps Browser Harness | **RETIRE** (static card only). | `Tools.tsx:983-1000`, no `watch-skill` IPC in `preload` |
| 4 | **Wigolo** | ❌ | ❌ **no IPC at all** | ⚠️ overlaps Agent Reach / Browser | **RETIRE** (static card only). | `Tools.tsx:965-985`; only `Mcp/registry.ts:416` |
| 5 | **Browser Use** | ❌ | ❌ static `Mcp/registry.ts:453` entry | ⚠️ overlaps Browser Harness | **RETIRE** the card; needs `BROWSER_USE_API_KEY` so it can never be local-first. | `Mcp/registry.ts:453-460` |
| 6 | **Last 30 Days** | ❌ | ❌ one probe, one card | ⚠️ overlaps Agent Reach | **RETIRE.** 56 LOC of PATH sniffing, zero tests. | `installer.ts:1606`, `Tools.tsx:666-702` |
| 7 | **Laya MCP registration** | ❌ | ❌ `laya-mcp-registration` channel has **no renderer caller** | — | **RETIRE the channel**, keep the Laya probe. | `preload/index.ts:1686`, `index.ts:2867`; zero renderer refs |

Plus one **already-dead** pair unrelated to third parties, found while auditing:

| # | Dead surface | Evidence | Action |
|---|---|---|---|
| 8 | `knowledge-tool-manifest` IPC | Handler `index.ts:2088`, preload `index.ts:2597`, **zero consumers** | Remove both ends; add to the parity baseline. |

### 4.2b Two pre-existing defects found while auditing — **both now fixed**

Recorded because they are exactly the honesty class §4.4 T4 tests for. Both were
**pre-existing on `main`** and are now corrected in commit `0cf42ec`.

| Defect | Evidence | Status |
|---|---|---|
| **The tier-4 catalogue count is wrong in two instruction files.** `AGENTS.md:80` and `agent-desktop/AGENTS.md:135` both said *"35-entry `AGENT_CLI_CATALOG`"*. The array has **27** entries, and its own `AgentCliId` union has exactly **27** members — a perfect bijection, so the array and the type agree entry-for-entry. | `agent-desktop/src/shared/agent-clis.ts:42` (array) and `:4-30` (union) | **Fixed** in `agent-desktop/AGENTS.md`. The outer `AGENTS.md:80` still says 35 and is left alone: that file carries unrelated uncommitted work. **Follow-up: apply the same one-word fix to the outer file.** |
| **`workspace-console.ts` documented a `<webview>` the renderer says does not exist.** | `src/main/workspace-console.ts:6` *"renders a hardened `<webview>`"* vs `screens/WorkspaceConsole/WorkspaceConsole.tsx:4` *"There is NO `<webview>` here"* | **Fixed.** The hardening helpers are real; only the claim about what consumes them was wrong, and the comment now says so. |

Note `scripts/check-skill-counts.cjs` only guards *skill* counts, so nothing
catches a drift like the catalogue number. That is why it survived.

### 4.3 The demote list (keep the code, shrink the claim)

| Surface | Today | Demote to | Why |
|---|---|---|---|
| **OpenViking**, **WeKnora** | Probes + 28 refs in `Tools.tsx` only; zero tests; undocumented | Keep probes, **delete the panels**, list as "discovered" rows in one table | Pure discovery, no consumer. |
| **Graphify**, **OfficeCLI** | `Tools` card + an env passthrough to Hermes (`GRAPHIFY_BIN`, `OFFICECLI_BIN`) | Keep **only the env passthrough** (real function); drop the cards | The passthrough is load-bearing; the card is not. |
| **GBrain** | Probe + real consumers (`memory.ts`, `knowledge.ts`, `synthesis.ts`, `schemas.ts`) | Keep, but **document it** and put it under the memory cluster | Genuinely used in several places — never was a "card". |
| **CodeGraph embedded runtime** (543 LOC) | Parallel to the CLI path, 6 IPC channels | Keep, but make it the **only** path or delete it — decide in §4.5 | Two backends for one screen is the top complexity cost in the code-intelligence area. |
| **Voice STT (Groq/OpenAI)** + **TTS** | Cloud-only, needs keys | Keep, but label "requires a cloud key · not offline" | Genuinely useful; just dishonest as-is. |

### 4.4 The keep list (do not touch in this pass)

`Hermes` (core runtime), `IronClaw`/`OpenClaw`/`Raven` (runtime lanes, already
honest about being optional/stubbed in `harnesses/registry.ts:78-81`), `Headroom`
(real chat-path function, 6 tests), `EverOS` (sidecar + real consumers),
`CodeGraph CLI`, `Agent Reach` (one probe, but it is the honest "internet
capabilities" story), `Ollama`/`LM Studio` (local-model discovery),
`Browser Harness`, `Eval harness`, `Knowledge Vault`, `Skills`, `Memory`,
`Schedules`, `Gateway`.

### 4.5 Duplicate clusters — the real consolidation targets

| Cluster | Members | Recommended single owner |
|---|---|---|
| Retrieval / memory | EverOS · Headroom · GBrain · Knowledge Vault · wiki · memory providers | **EverOS** (memory) + **Knowledge Vault** (docs) + **Headroom** (compression). GBrain stays as an optional backend, not a peer. |
| Knowledge / concept graph | CodeGraph CLI · CodeGraph embed · CMM · Graphify · bundled `knowledge-graph` MCP | **CodeGraph** for code. **Helix Foundry** becomes the owner for *business/data* graphs (§5) — that is precisely the hole it fills. |
| Web reach | Agent Reach · Wigolo · Last 30 Days · Browser Harness · Browser Use · Firecrawl · Playwright | **Agent Reach** (research) + **Browser Harness** (automation). Retire the other three cards. |
| Task management | ~~Moo Tasks~~ · Hermes Kanban (`kanban.ts`) · Plans · task orchestrators | **Plans** (`plans.ts`) is the board UI. **`kanban.ts` is KEPT** — it is the `hermes kanban` CLI wrapper that Plans dispatch calls (§4.2 item 2, corrected). Only Moo Tasks retires. |
| Context capture | Headroom proxy · Headroom MCP · `headroom-bundle` · `headroom-learn` | One sidecar + one MCP, already separate by design. Keep. |
| Local models | Ollama · LM Studio · vLLM · llama.cpp presets | Two probes (11434/1234) + two presets. Keep. |
| Speech | Handy local · Groq/OpenAI cloud · OpenAI TTS | Keep the chain, fix the labelling. |

### 4.6 Expected effect — predicted vs. measured

Phase 1 was executed on 2026-11-02. Three of my predictions were wrong; the
measured column is now the truth.

| Metric | Before | I predicted | **Measured** | Verdict |
|---|---|---|---|---|
| `Tools.tsx` | 39,768 B · 11 section comments · 10 cards | ~22 KB · 5 panels | **38,726 B · 8 cards** | ❌ **Wrong.** Removing three cards and collapsing four into one table saved only ~1 KB. The remaining 8 cards (Agent Reach, Last 30 Days, GBrain, Workspace, Laya, Governance, Browser Harness, Discovered-tools) are the bulk, and most are real surfaces. The "~22 KB" figure was invented, not derived. Do not repeat it. |
| Main-process sidecar modules | 12 ad-hoc | 8 | **11** (only `moo-tasks-sidecar.ts` removed; `kanban.ts` kept) | ⚠️ Partly wrong — counted on a retire that §4.2 item 2 wrongly authorised. |
| ManagedApp roster | 16 | 14 | **15** | ⚠️ Moo Tasks went, Agent Reach was never a roster casualty. |
| Port claimed | in-repo 3000 (moo-tasks **and** a `moo-tasks` MCP registry row) | 3000 freed | **both in-repo claimants gone** | ✅ Correct — but see §3.4 item 1: an operator machine may still hold 3000 elsewhere. |
| IPC channels removed | — | 7 | **8** (`moo-tasks-*` ×6, `laya-mcp-registration`, `knowledge-tool-manifest`) | ✅ Better than predicted (6 moo channels, not 5). |
| Tests touched | — | 2 files | **5 files** (`managed-apps`, `console-managed-apps-seed`, `console-kernel-auth`, `Layout.test.tsx`, + i18n) | ⚠️ Under-counted. |

**Verification actually run for §4 (all green):**
`npm.cmd run typecheck` → 0 · `npm.cmd run test` → **162 files / 1711 passed,
3 skipped** · `node console-backend/parity-check-v2.cjs` → **PASS 307 ↔ 288,
15 adapters** · `check-i18n-coverage` / `check-skill-counts` / `check-mojibake`
→ 0 · `check-doc-pair` → section drift only in pre-existing pairs.

Two `ssh-remote.test.ts` failures appeared once under full-suite load (20 s
timeout) and pass 17/17 in isolation; the suite then went fully green on
re-run. That is pre-existing load sensitivity, not a regression from this work.

---

## 4.7 Phase 1 and Phase 2 were **executed and proven** (2026-11-02)

Not a plan any more. The stack was started on this machine and the adapter was
driven against it through the console kernel's own HTTP contract.

```text
docker compose -f agent-desktop/resources/foundry/compose.yaml -p cubecloud-foundry up -d --wait
  -> 7 services healthy in 36 s; site answering HTTP 200 (9,191 bytes) on 127.0.0.1:3001
  -> foundry /readyz -> OK
POST /api/console/helixFoundryHealth (real console kernel, port 6790)
  -> HTTP 200 {"ok":true,"capabilities":["inventory"],
               "detail":"Running — 7/8 services up, site image pinned"}
startFoundry({port:3001}) -> ok:true in 46 s
stopFoundry()             -> ok:true, all five volumes preserved
```

**Six bugs were found by running it. Reading the compose file would not have
found any of them.** Each now has a regression test.

| # | Symptom | Cause | Fix |
|---|---|---|---|
| 1 | `storage` restart-looped; S3 `:8333` never opened | SeaweedFS volume server defaults to `127.0.0.1:8080`; HelixDB binds the same address in the shared `pod` netns, and the collision is **fatal** there | `-volume.port=8087` |
| 2 | `foundry` restart-looped on `bind: address already in use` | the HelixDB image defaults `HELIX_GRPC_ADDR=127.0.0.1:8081` — foundry's REST port | `HELIX_GRPC_ADDR: 127.0.0.1:8089` (gRPC is cloud-only) |
| 3 | `fatal: ping mysql: lookup mysql ... no such host` | Docker does **not** register names for containers that merely borrow another's netns (`docker inspect mysql` → `Networks: {}`); `nslookup mysql` inside the pod → "No answer". They are all one address | `extra_hosts` maps each service name to `127.0.0.1` |
| 4 | every correctly pinned stack reported **unpinned** | I compared the pinned `name:tag@sha256:` against `docker ps` output, which reports the **tag only**. Docker returns three different strings for one image | compare extracted digests, from any of the three forms |
| 5 | a **stopped** project reported `running` | `docker ps -a` lists stopped containers, so row presence was mistaken for liveness | state follows the site container, not row presence |
| 6 | start timed out while the same command worked by hand | lifecycle verbs reused the 8 s fast-query timeout | 15 min for compose verbs; `stop` too (2 m grace period) |

Two further things worth recording:

- **`down -v` is never issued.** `stop` preserves all five volumes, which is
  what keeps the `secrets` volume — and every stored connector credential.
  Verified: `docker volume ls` still lists `secrets` after a stop.
- **`CONSOLE_KERNEL_BOOTSTRAP_TOKEN=""` does not disable the token gate**, despite the
  source comment saying it does: `?.trim() || randomBytes(32)` falls through to
  a random token. Set a known token instead if you need to drive the kernel from
  a script. (Pre-existing; not touched here.)

---

## 5. The adoption plan — Helix Foundry as a ManagedApp sidecar

### 5.0 Phase 0 — prerequisites (do first, ~2 days)

| Task | File | Verify |
|---|---|---|
| 0.1 REA asar-attestation CI script | new `scripts/verify-asar-integrity.cjs` | Runs the §2.3 command with `--source-path out/main/index.js` **and** `--filter-output`; exits `0` when `integrity_contradictions === []`, skips (exit 0 + `SKIP`) when `rea` is absent. Advisory job only. |
| 0.2 Free port 3000 | §4.2 items 1–2 | **Done — differently than planned.** Measured: an operator machine may hold 3000 (`open-webui` does on this one). `FOUNDRY_PORT` now parameterises the compose file (published port, `FOUNDRY_ORIGIN`, S3 `allowedOrigins` move together) and `findFreePort` picks the port, which is passed to compose. Proven: stack came up on 3001 with the site answering 200. |
| 0.3 Remove the dead IPC pair | §4.2 item 8 | parity check green with the channel absent from both ends |
| 0.4 Pin Foundry image digests | new `agent-desktop/resources/foundry/compose.yaml` | `docker compose config` resolves 4 pinned `@sha256:` refs |

### 5.1 Phase 1 — discovery + health only (no lifecycle), ~1.5 weeks

Land a `ManagedApp` adapter that **cannot write anything**. This is the whole
contract already defined in [`managed-apps/contract.ts`](../../agent-desktop/src/main/managed-apps/contract.ts)
— `discover()`/`health()`/`inventory()`, `lifecycle(): null`, `config(): null`.

**New files**

| File | Purpose |
|---|---|
| `agent-desktop/src/main/managed-apps/helix-foundry.ts` | The adapter. `discover()` probes `GET http://127.0.0.1:8083/readyz` and `GET http://127.0.0.1:8081/v1/whoami`; `health()` reports `{ ok, capabilities: ["inventory"], detail, raw, scannedAt }`; `inventory()` calls the read surfaces below. Never throws. |
| `agent-desktop/src/main/helix-foundry.ts` | Thin REST client: `foundryFetch(path, init)` with bearer from config, `AbortSignal.timeout(8_000)`, JSON only, refuses non-loopback origins (reuse `normalizeWorkspaceOrigin`'s discipline from `workspace-client.ts`). |
| `agent-desktop/src/main/managed-apps/config-blocks.ts` (edit) | Add block key `"helixFoundry"`. Rule 2 (config isolation) already bans cross-block writes — no adapter code changes needed. |

**Config block** (in `desktop.json`, owns nothing else):

```ts
interface HelixFoundryConfig {
  baseUrl: string;        // default "http://127.0.0.1:8081"
  siteOrigin: string;     // default "http://127.0.0.1:3000"
  tokenFile: string;      // default "" → read HELIX_LOCAL__SECRETS_DIR/site-token
  enabled: boolean;       // default false — opt-in
  workspaceId: string | null;
}
```

**IPC (5 channels, read-only):**

```text
helix-foundry-discover     → ManagedAppDiscovery
helix-foundry-health       → ManagedAppHealth
helix-foundry-ontologies   → list          GET …/foundry/ontologies
helix-foundry-loads        → list          GET …/foundry/ontologies/{id}/loads
helix-foundry-read         → read          POST …/loads/{loadId}:read
```

> **As shipped (2026-11-02), and why it differs.** Only the first two exist, and
> they came free: `console-backend/managed-apps-seed.ts` registers one
> `<id>Health` capability per adapter, so adding the adapter to the registry
> exposed `helixFoundryHealth` with no new IPC code. The three ontology channels
> are **not** implemented, and deliberately so: Foundry's REST listener (`:8081`)
> lives inside the `pod` network namespace and is not reachable from the host, so
> a host-side REST client has nothing to talk to until Phase 2 adds a proxied
> route. Shipping stubs that cannot connect would be the `notBridged` bug class
> the console-kernel work exists to kill. **Phase 3 must first expose a
> host-reachable read path** (an SSH/port-forward into the pod, or a small proxy
> beside the site) — that is now the gating item for the ontology UI, and it is a
> larger decision than the plan assumed.

**Tests** (`tests/helix-foundry.test.ts`, 29 cases as shipped): Docker is
injected as a runner rather than mocked at module level, because `promisify`
semantics made module mocking silently return nothing. Cases cover no-docker,
unreachable daemon, absent project, **a foreign container on the same port**,
pinned running, unpinned running, all three image-string forms, malformed
output, never-throw, the compose verbs (no `down`, port passed through, long
timeout, honest error classes), and port probing.

**UI:** one card on the Tools screen — "Helix Foundry (optional) · not detected ·
[How to start]" and, when healthy, workspace + ontology count + load count.
No iframe, no embed; a `shell.openExternal` link to the site (the same
affordance `index.ts:529` already uses).

**Gate to Phase 2:** adapter green in tests, kernel parity green, and a real
local stack returns real inventory. **Met 2026-11-02** — see §4.7.

---

## 4.8 Phase 3 re-evaluated by probing, not by assumption (2026-11-03)

The earlier claim was that hosting ontology work needs "a reverse proxy or an
embedded view". **That was wrong**, and probing the API proved it. Foundry's REST
surface can drive the whole authoring chain from the desktop. Every step below
was executed against the live local stack with the real site token:

```text
POST /v1/projects                       {workspaceId, slug, name}    -> 200  project 01M6FKP886…
POST /v1/tenants                        {workspaceId, projectId, slug, name}
                                                                     -> 200  ACTIVE, query ENABLED
POST …/foundry/ontologies               {workspaceId, tenantId, name, goal, clientToken}
                                                                     -> 200  ontology 01M6FKPX4K…
POST …/foundry/connectors               {config:{postgres:{…, tables:["users","agents"]}}}
                                                                     -> 200  secretHint "password set"
POST …/connectors/{id}:sync                                          -> 200  QUEUED
                                                                     -> SUCCEEDED, 13 rows, 2 tables
POST …/ontologies/{id}:generate                                      -> 200  QUEUED
                                                                     -> RUNNING (ornith-1.5:35b loaded, 14.4 GB)
```

**So the desktop can create the database, create the ontology, connect real
data, sync it, and start the draft — all over REST.** No reverse proxy, no
iframe, for *authoring*.

### What the probe also found: three hard boundaries

| Boundary | Evidence | Consequence |
|---|---|---|
| **Document attach is not available locally.** `CreateFoundryOntologyDocument` and `CreateFoundryOntologyDocumentSet` both return `LOCAL_MODE_UNSUPPORTED` (`backend/local/methods.go` is fail-closed by design). | 400 `code:9` with `reason: LOCAL_MODE_UNSUPPORTED` | You *can* create a document set and upload a document (`POST /foundry/documents` → presigned S3 URL → PUT → `:complete` → `status: uploaded`), but you cannot attach it to an ontology. **Local-mode ontologies must source from a connector, not from uploaded files.** |
| **Connectors cannot be updated over REST here.** `PUT`/`PATCH` on `/foundry/connectors/{id}` → **501 Method Not Allowed**. | 501 | Table selection must be set at *create* time. A connector created with `tables: []` syncs 0 tables and cannot be fixed without deleting and re-creating it. |
| **The per-ontology pages are BFF-only.** The site reaches versions/loads/questions through its `/papi` allowlist (80 method+path pairs) with CSRF; the REST paths exist but the *page* routes are the site's own. | `src/server/papi-allowlist.ts` | The desktop talks REST directly (it has the token), so this is fine — it just means we mirror data, not routes. |

### The revised Phase 3 — host the authoring surface in our own UI

Given the above, the desktop can and should host:

| Screen | What it does | Endpoints (all proven above) |
|---|---|---|
| **Databases** | Create project + tenant (the HelixDB database an ontology loads into) | `/v1/projects`, `/v1/tenants` |
| **Connect** | Create a connector with the operator's credential; pick tables **at create time** | `/foundry/connectors`, `/connector-kinds` |
| **Ontologies** | Create with a goal; start a generation; poll it | `/foundry/ontologies`, `:generate`, `/generations/{id}` |
| **Versions / Loads** | Read the drafted version, trigger a load, see counts | `/versions`, `/loads`, `:set-current` |
| **Ask** | Submit a question, poll events, render blocks + citations | `/questions`, `/questions/{id}/events` |
| **Entity read** | One entity + links + evidence through the read broker | `POST …/loads/{loadId}:read` |

**What we still do not host, and why that is correct:** the document-upload
workflow (attach is unsupported locally) and anything billing- or
member-related (absent in local mode by design). The site remains the place for
those, reached by `shell.openExternal`.

**The one real constraint to design around:** a local-mode ontology is
**connector-sourced only**. That is a product fact the Connect screen must state
plainly, not a gap to paper over.

---

### 5.2 Phase 2 — operator-controlled lifecycle via compose, ~2 weeks

Only now does the desktop *start* anything. Constraint from overhaul §2.1 rule 4:
`mode: "fabric-attach"` for containers, and the **console container never spawns
processes** for fabric services.

| Task | Detail |
|---|---|
| Ship `agent-desktop/resources/foundry/compose.yaml` | A trimmed copy of `local/compose.yaml`: `site`, `foundry`, `ontology-agent`, `storage`, `mysql`, `helix`. All 4 images pinned by digest. `127.0.0.1` binds only. The `acme-db`/`ollama` services stay behind `profiles: [sample]` / `[ollama]`. |
| `lifecycle()` | Implement for `local-spawn` mode only: `docker compose -f <res> up -d --wait` / `stop` / `ps`. **Refuse `down -v`** — that deletes the `secrets` and `helix` volumes and with them every connector credential. Copy the upstream's own warning: *"docker compose down -v deletes it with the data"* (`local/compose.yaml:8`). |
| Startup ordering | Wait on `foundry`'s `/readyz` (up to 60 × 5 s, per the upstream healthcheck), then `site` on `:3000`. Report per-service progress in the card, not a spinner. |
| **Single AI-provider write path** | When starting, pass `HELIX_FOUNDRY__AI__DEFAULT__{PROVIDER,API_KEY,BASE_URL,MODELS__*}` from the desktop's **existing** Models/Providers selection. This is the one place Foundry's AI config is written, so the operator configures it once. Never write it while the stack is running (upstream reads it at start). |
| Env hygiene | Never log the site token or any `*_API_KEY`. The token is read from `secrets/site-token` (owner-only file, `foundry:65532`); the desktop should copy-then-read into memory and never persist it into `desktop.json`. |
| Failure honesty | Distinct states per the [honest-failure doctrine](./2026-10-15-console-honest-failure-design.md): docker-missing / compose-missing / image-pull-failed / mysql-unhealthy / readyz-timeout / site-unreachable. Each names the next action. |
| Gate to Phase 3 | Start/stop/restart from the card; a cold start reaches a healthy site in a stated time; killing `mysql` mid-run surfaces `mysql-unhealthy` and recovers on restart. |

### 5.3 Phase 3 — the ontology surface in our UI, ~3 weeks

Deliberately **read-first**. We render Foundry's data; we do not re-implement
its editor.

| Screen | What it shows | Endpoints |
|---|---|---|
| **Ontologies** (new screen, or a tab on Knowledge) | The workspace's ontologies, their versions, current version, generation status | `GET …/ontologies`, `…/versions`, `…/generations/{id}` |
| **Loads** | Loads per ontology, per-ontology counts, enrichment status | `GET …/loads`, `…/loads/{id}:set-current`, `…:stop-enrichment` |
| **Entity read** | One entity + its links + evidence, via the **read broker** | `POST …/loads/{loadId}:read` (entity / pattern / explain / evidence / violations) |
| **Ask** | Submit a question, poll `…/questions/{id}/events`, fold by `seq`, render blocks + numbered citations | `POST …/questions`, `GET …/events`, `…:cancel` |
| **Review queue** | Values documents disagree on; settle decisions | `GET/POST …/review-decisions`, `…/reviews/{id}:settle` |

**Hard rules for Phase 3**

1. **No write path that mutates ontology structure.** Editing types/links/rules
   stays in Foundry's own UI (open in browser). We are a viewer + a review queue.
2. **Every claim renders with its citation.** Foundry returns a source for each
   claim (row or quote); the UI must show it or the answer is not rendered.
3. **The read broker only.** Never talk to HelixDB `:8080` directly; use
   `POST /v1/databases:query-read`, which is read-only by construction.
4. **Never in a chat turn.** No `helix-foundry` middleware in
   `chat-middleware.ts`. If we ever want "ask a cited question mid-chat", that
   is a deliberate, operator-gated action with its own plan — not an implicit
   context injection.
5. **Polling, not streaming.** The question events endpoint is paginated pages
   folded by `seq` (`ask-model.ts`). Do not open an SSE connection to a service
   we do not own the lifecycle of.

### 5.4 What the desktop gains, and what it costs

| Gain | Cost |
|---|---|
| The one capability we cannot evidence today: business-data ontology + lineage + cited answers | 6 containers, several GB, Docker required |
| A real reason to keep `Knowledge` / `CodeGraph` from becoming "two graph screens" — Foundry owns *data* graphs, CodeGraph owns *code* graphs | A 4th AI-provider config surface (mitigated by §5.2's single write path) |
| A demonstration of the swappable-surface contract on the hardest possible case | 26-day-old upstream; digest pinning and a documented upgrade ritual are mandatory |

---

## 4.9 The integration-pattern comparison, and the one gap it exposed (2026-11-03)

This was outstanding from the previous pass. Comparing Foundry against the three
surfaces that already work (Headroom, EverOS, CodeGraph) shows a consistent
house style, and Foundry follows it — with a single exception that matters.

| Surface | Main-process module | Supervision | Kernel channels | Dedicated panel |
|---|---|---|---|---|
| Headroom | `headroom.ts` + `-sidecar` + `-chat` + `-learn` + `-bundle` | `spawn`, start/stop/restart, log tail | 24 | `screens/Headroom/` |
| EverOS | `everos.ts` + `-sidecar` | `spawn`, start/stop/restart, log tail | 12 | `screens/EverOS/` |
| CodeGraph | `codegraph.ts` + `-runtime` | in-process runtime, open/close/search/impact/stats | 12 | `screens/CodeGraph/` |
| **Helix Foundry** | `helix-foundry.ts` (24.3 KB) + `managed-apps/helix-foundry.ts` | `docker` compose, start/stop, log tail, health | **4** | **none — a card inside Tools** |

**The shared contract holds.** All four: (1) put transport and process control
in `src/main/<name>*.ts`, never in the renderer; (2) expose capability names
through `console-backend` so the same call works in Electron and the browser
shell; (3) surface a *status* read that must never throw (Foundry's
`inspectFoundry` falls back to `/readyz`); (4) degrade instead of crashing.

**The gap is the panel, and it is visible in the numbers.** The three working
surfaces average **16 kernel channels and a dedicated sidebar view**. Foundry
has **4 channels and a card**, so a card cannot express connector setup, sync
state, ontology list, or generation progress. That is the same asymmetry §4.8
already identified from the API side: the REST surface exists (proven —
projects → tenants → ontologies → connectors → sync → generate), but the UI
does not expose it.

**Recommendation, unchanged in direction but now measured:** Phase 3 should
build `screens/Foundry/` rather than growing the Tools card, and it needs
roughly the same channel count as EverOS (≈12): inspect, start, stop, log-tail,
list-projects, list-tenants, list-ontologies, list-connectors, create-connector,
sync-connector, generate, generation-status. The card stays as the at-a-glance
summary; the panel is where the work happens.

Nothing else in the comparison argues for changing course. Foundry's
`network_mode: service:pod` + `docker` supervision is *more* constrained than
the sidecars' `spawn` model, which is why its lifecycle verbs already return
`null` (rule 4) and why the compose file owns the topology.

---

## 6. Consolidated roadmap

| Phase | Work | Duration | Exit gate |
|---|---|---|---|
| **0** | §5.0: REA CI script, free port 3000, remove dead IPC, pin Foundry digests | 2 d | REA job green/advisory; port 3000 free; parity green |
| **1** | §4.2 retire 7 + §4.3 demote 4; §4.5 collapse duplicate clusters | 1.5 w | typecheck 0; vitest green; `verify:bundle` 7/7; Tools 10 panels → 5 |
| **2** | §5.1 Foundry discover/health/inventory + 5 read IPC | 1.5 w | live stack returns real inventory |
| **3** | §5.2 compose lifecycle + single AI write path + honest failure states | 2 w | cold start → healthy; failure states each named |
| **4** | §5.3 ontology/loads/entity/ask/review screens | 3 w | cited answers render; read-only enforced |
| **5** | Docs: `README.md` row, `README.i18n.md` inventory, `RETIRED_AND_LEGACY.md` rows, `docs/handbook/ARCHITECTURE.md`, provenance rows | 3 d | §9 doc gates green |

---

## 7. Decisions I am asking you to confirm (or override)

1. **REA stays out of the repo and out of the product.** CI-only, advisory.
2. **Moo Tasks + Hermes Kanban are retired**, freeing port 3000. If you want to
   keep an agent-native kanban, it must be re-pinned off 3000 *and* wired into
   `config.yaml` so it is reachable — today it is neither.
3. **Helix Foundry is Tier 2, opt-in, off by default**, started only from its
   Tools card, never auto-started, never in a chat turn.
4. **We consume published Foundry images with digests; we never vendor it.**
5. **Phase 3 is read-only** — no ontology authoring in our UI; a browser link
   instead.
6. **Six surfaces get a one-line "requires cloud key · not offline" label**
   rather than removal (Voice STT/TTS, Browser Use before removal, etc.).

---

## 8. Explicitly out of scope

- Vendoring or forking `helix-foundry`, or building it from source in CI.
- Replacing `codegraph`, `everos`, `headroom`, `plans` with Foundry.
- Any Foundry↔`cubecloud-agent` (AI Workspace) integration. That is a separate
  cross-repo decision and the allowlist there is still blocked
  ([`2026-10-17-next-steps-plan.md`](./2026-10-17-next-steps-plan.md) §0).
- Enabling REA's native-decompiler or Frida lanes.
- Bundling any VLM weights (2026-10-14 §7 stands).

---

## 9. Verification commands for this document's claims

```powershell
# REA present at user level, absent from the repo bundle
Test-Path "$env:USERPROFILE\.agents\skills\reverse-engineer-anything"   # True
Test-Path ".agents\skills\reverse-engineer-anything"                     # False
rea --version                                                            # 6.7.0
rea doctor                                                               # healthy: false (no native engines)

# The port that blocks Foundry
Select-String agent-desktop\src\main\moo-tasks-sidecar.ts -Pattern "DEFAULT_PORT"
Select-String agent-desktop\src\renderer\src\screens\Plans\Plans.tsx -Pattern "mooTasksSidecarStart"

# The dead channel pair
Select-String agent-desktop\src\main\index.ts -Pattern "knowledge-tool-manifest"
Select-String agent-desktop\src\preload\index.ts -Pattern "knowledgeToolManifest"

# ManagedApp roster that §4 and §5 edit
Select-String agent-desktop\src\main\managed-apps\registry.ts -Pattern "EXPECTED_MANAGED_APP_IDS" -Context 0,20

# Foundry facts
type %TEMP%\hf-probe\local\compose.yaml | findstr /C:"127.0.0.1:3000" /C:"127.0.0.1:8333"
```

## 10. Attribution

- Helix Foundry / HelixDB — Apache-2.0, HelixDB. Read at `ca9c9b7`.
- REA — `rea-agents@6.7.0`, `morluto/rea`; the skill text is from
  `~/.agents/skills/reverse-engineer-anything/SKILL.md` v59.
- The ManagedApp contract is Cubecloud-original
  ([`docs/plans/2026-10-08-desktop-overhaul-design.md`](./2026-10-08-desktop-overhaul-design.md) §2).

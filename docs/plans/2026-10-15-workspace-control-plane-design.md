# Remote · Console · Configure · Setup — the Agentic OS ↔ AI Workspace control plane

> **Date:** 2026-10-15
> **Status:** DESIGN (sp-brainstorm output) — awaiting approval before planning.
> **Question answered:** *how can we actually remote, console, configure and set up the cubecloud-agent AI Workspace from the agentic-os-desktop app?*
> **Predecessors:** `2026-10-06-cubecloud-agent-integration-plan.md` (contract rows A–G), `2026-10-07-second-brain-doctrine.md` (kernel/shell split), `2026-10-06-workspace-agentic-os-coordination-matrix.md` (rows R1–R7).
> **Method:** live probing of a running workspace (`:6767`) and the console kernel, plus static inventory of both codebases. Every claim below cites a measured artefact.

---

## 1. Outcome (one sentence)

An operator opens the desktop, picks the AI Workspace they mean (local container, remote host, or appliance) — **including over SSH** — and then configures and supervises that workspace's sessions, policies, agents, MCP servers, projects and files from the desktop's own screens, with the desktop never becoming a second writer of workspace state.

---

## 2. Where we actually are — four measured findings

The four verbs are not equally served today. Probing the **live** workspace settles it:

| Measured against live `:6767` | Result |
|---|---|
| `/health`, `/v1/info`, `/v1/me`, `/v1/stack/status` | **200** — attach/probe works |
| `/v1/scheduled-tasks` | **200** ← the real path |
| `/v1/scheduled_tasks` | **404** ← what the desktop fetches |
| `/v1/policy-registry`, `/v1/sharing`, `/v1/agents`, `/v1/harnesses` | **200** |
| `/v1/projects`, `/v1/notes`, `/v1/snippets` | **404** — not exposed by the server today |

**Finding 1 — endpoint path drift is breaking governance silently.**
`cubecloud-agent-governance.ts` fetches `/v1/scheduled_tasks` (underscore). The workspace registers `/v1/scheduled-tasks` (hyphen, router prefix `/v1`). The live probe reproduces the exact symptom: `workspaceGovernanceSurfaces` returns `{"scheduledTasks":[],"policies":[],"shares":[],"errors":["scheduled_tasks HTTP 404"]}`. **The Scheduled Tasks half of the governance view has never worked** — and it fails *quietly*, because the module is tolerant by design.

**Finding 2 — the committed OpenAPI contract is stale, and that is why drift happened.**
The workspace commits a generated `openapi.json` (441 KB, `openapi 3.1.0`, CI drift test `tests/server/test_openapi_drift.py`). But the file on `HEAD` lists **65 paths** and **omits `/v1/scheduled-tasks` entirely** — along with `/v1/stack/status`, `/v1/notes`, `/v1/snippets`, `/v1/file-index`, `/v1/workspace/scan`. The live server's own `/openapi.json` is *newer* than the committed copy. So there is a machine-readable contract, but the desktop is not consuming it and its snapshot lags the server.

**Finding 3 — "configure" is the biggest gap, and it is architectural, not cosmetic.**
Of 311 kernel capabilities, **52 are hard stubs** (`notBridged`). The stubs cluster exactly on the write/configure verbs: `set-model-config`, `set-connection-config`, `set-ssh-config`, `set-env`, `set-active-profile`, `set-platform-enabled`, plus `workspace-provision-env`, `agent-bundle-promote`, `everos-*`, `headroom-*-config`, `learnings-*`, `wiki-ingest-*`. Read verbs work (`readSoul` 200, `listMcpServers` 200, `getToolsets` 200); writes do not. They are stubs because they are **stateful mutations held in `index.ts` closures** — the same class the bridge already hand-maps for the vault and approvals, just not yet done for config.

**Finding 4 — "remote" is half-built and its missing half is auth, not transport.**
SSH transport primitives exist and are solid — `startSshTunnel`, `ensureSshTunnel`, `isSshTunnelHealthy`, `diagnoseSshConnection`, `testSshConnection`. But the workspace's own API has **no authentication** (its `API.md` "Not Yet" section lists *Authentication*, *Rate limiting*, and `PUT /api/agents/{id}` as absent), and the desktop's workspace modules have **no credential concept at all** — `probeCubecloudAgent`, `listWorkspaceSessions` and friends take only a `baseUrl`. `CUBECLOUD_AGENT_URL` is read in exactly two places, both env-only, with no settings surface or persistence.

---

## 3. The design: one contract, four verbs, a single-writer discipline

```
                    ┌──────────────────────────────────────────────┐
                    │  agent-desktop  (Agentic OS)                 │
                    │                                              │
  REMOTE ──────────►│  workspace-target.ts   resolve + creds       │
  SETUP  ──────────►│  cubecloud-agent-config.ts  env provisioning │
  CONSOLE ─────────►│  cubecloud-agent-*.ts  read mirrors          │
  CONFIGURE ───────►│  kernel: un-stub the write verbs             │
                    └───────────────┬──────────────────────────────┘
                                    │  ONE contract
                                    │  generated from the server
                                    ▼
                    ┌──────────────────────────────────────────────┐
                    │  cubecloud-agent  (AI Workspace, :6767)      │
                    │  /v1/sessions · /v1/policies · /v1/agents ·  │
                    │  /v1/scheduled-tasks · /v1/sharing · /health │
                    └──────────────────────────────────────────────┘
```

### 3.1 The contract is generated, never hand-typed

The root cause of Finding 1 is that a path string was retyped by hand in a different repo. The fix is not "correct the typo" — it is to remove the retyping.

- The workspace publishes its live `/openapi.json` (already served, `openapi 3.1.0`).
- A desktop-side generator emits `agent-desktop/src/main/workspace-contract.generated.ts`: endpoint paths, methods, and request/response types.
- A drift test asserts the generated file matches the server's published schema — the same shape as the workspace's own `test_openapi_drift.py`.
- A *second* guard is needed because the committed snapshot is already stale (Finding 2): the generator must be runnable against a **running** server so it cannot inherit a stale file.

This is the "semantic and syntactic logic" the desktop is missing today: it knows *what* to call because it read the schema, not because someone typed it correctly.

### 3.2 Remote = target resolution + credentials, reusing shipped transport

A single `workspace-target.ts` owning one resolution order, replacing today's scattered env reads:

1. explicit user setting (new, persisted per profile) →
2. `CUBECLOUD_AGENT_URL` env (existing behavior, unchanged) →
3. loopback default `http://127.0.0.1:6767`.

Three target kinds, deliberately different:

| Kind | Transport | Already exists |
|---|---|---|
| **local container** | direct HTTP to loopback | ✅ probe + supervisor |
| **remote host** | `ssh-tunnel.ts` local-forward, then treat as loopback | ✅ primitives exist; needs wiring to the target resolver |
| **appliance (M3)** | same as remote host | ⚠️ same wiring |

Credentials ride as an optional `Authorization: Bearer` header supplied from the desktop vault. **Blocker, and it is now the critical path:** the workspace's default `header` auth mode takes identity from a **proxy-injected `X-Forwarded-Email`** — there is no artifact a desktop client can hold — and `oidc`/`accounts` modes use browser cookies the desktop cannot participate in. The one mechanism that fits a browserless client is the workspace's existing **RFC 8628 device grant**, and its tokens are currently scoped too narrowly for the console's job. **§10 specifies this in full now that multi-user is confirmed.** Remote-over-SSH is transport-ready today; remote-over-LAN is gated on the workspace widening the delegated allowlist.

### 3.3 Console = read mirrors that cannot mutate

Keeps the locked discipline (doctrine §4): the desktop is a **viewer**, not an owner. New read surfaces go through the same tolerant-join + explicit-error-list shape `cubecloud-agent-governance.ts` already uses (once its path is fixed). Sessions, policies, sharing, agents and harnesses already work; scheduled tasks is a one-line fix; projects/notes/snippets are **not exposed by the server** and must not be invented client-side.

### 3.4 Configure = un-stub the write verbs in the kernel

The 52 stubs are not evenly valuable. They split cleanly:

| Tier | Stubs | Why |
|---|---|---|
| **A — must work** | `set-model-config`, `set-connection-config`, `set-active-profile`, `set-env`, `set-platform-enabled`, `set-ssh-config` | these *are* "configure the workspace from the desktop" |
| **B — operator actions** | `workspace-provision-env`, `agent-bundle-promote` | the two operator-gated writes the contract already defines |
| **C — defer** | `everos-*`, `headroom-*-config`, `learnings-*`, `wiki-ingest-*`, `schemas-*`, updater verbs | sidecar/tool surfaces, orthogonal to the workspace |

Each Tier-A stub needs the same treatment the vault and approvals already received: re-instantiate the in-closure state machine kernel-side. That is mechanical, precedented, and testable.

### 3.5 Setup = generation with a hash-stamped header and a single writer

`cubecloud-agent-config.ts` already exists and is correct in design: `PROVISION_STAMP_PREFIX`, `fingerprintApiKey`, `buildProvisionEnv`, `writeProvisionEnv`. Provisioning stays **operator-triggered, once, at provision time**, never a background sync — the single-writer rule already locked in the contract (§5.3). The gap is only that the kernel cannot reach it (it is a stub), not that the design is wrong.

---

## 4. Smallest version that ships value

Ranked by (value ÷ risk). Each is independently shippable and verifiable.

| # | Slice | Why first | Verify | Status |
|---|---|---|---|---|
| **1** | **Fix `/v1/scheduled_tasks` → `/v1/scheduled-tasks`** | one string; the governance view genuinely starts working | live probe: `workspaceGovernanceSurfaces` returns populated `scheduledTasks`, `errors: []` | ✅ **DONE** — §8 |
| **2** | **Generate the contract from the live `/openapi.json`** + drift test | kills the whole bug class in §3.1 | generator run against `:6767`; drift test fails when a path is hand-edited | ⬜ next |
| **3** | **`workspace-target.ts`** — one resolver + persisted setting | makes "remote" a *setting* instead of an env var | unit tests on precedence; SSH-forwarded target resolves to the tunnel URL | ✅ **DONE** — §8 |
| **4** | **Un-stub Tier A** (`set-model-config` first) | the first real "configure the workspace" win | kernel returns 200 and writes; renderer toggles a settings value end-to-end | ✅ **DONE** — §8 |
| **5** | **Tier B** — `workspace-provision-env`, `agent-bundle-promote` | the contract's two operator-gated writes | hash-stamped env written once; bundle promote maps 201/409/400 | ✅ **DONE** — §12 |
| **6** | **Device-grant client** (§10.3) — `workspace-client.ts`: request code → show verification URI + user code → poll `/oauth/token` → refresh token in the **vault**; `resolveWorkspaceTarget` attaches `Authorization: Bearer` and refreshes on 401 | **Prerequisite for any multi-user use.** Without it the console has no credential at all against an auth-enabled server | mocked device flow: authorize → poll pending → poll approved → token stored; refresh on 401; **and a workspace-side change (widening `_DELEGATED_ALLOWED_PREFIXES` to read-only console surfaces) tracked as a cross-repo dependency** | ✅ **DONE** — §11 (workspace-side allowlist still open, §11.5) |

Explicitly **not** in the smallest version: Tier C stubs; any workspace mutation beyond the two Tier-B writes; an MCP-registry bridge (that is the sibling evaluation's scope, `2026-10-15-skills-bundle-kit-integration-evaluation.md` §5 move B).

---

## 5. Cost of nothing / cost of wrong

**Cost of nothing.** The governance view keeps returning empty lists, and every hand-typed path is a latent silent 404 on a tolerant reader. The failure mode is *silence* — the desktop looks like it is working while showing nothing, which is precisely the class of bug that started this whole investigation.

**Cost of wrong.** The dangerous wrong here is the desktop becoming a **second writer** of workspace state. That is already fenced: the contract defines exactly two operator-gated writes, a CI guard bans session-mutation calls from `cubecloud-agent-*.ts`, and doctrine §4 locks "promotion stays operator-triggered". The exit ramp is the existing single-writer tests — if a slice breaks one, revert it; the guards are mechanical.

**Asymmetric upside.** Once the contract is generated, adding a console surface stops being an integration project and becomes a schema read. That is the difference between this taking one slice per screen and one slice per *plane*.

---

## 6. Metric and kill signal

**Metric.** `workspaceGovernanceSurfaces().errors` is empty, and the count of hand-typed workspace path literals in `src/main` is **0** (measured: currently ≥3 in `cubecloud-agent-governance.ts` alone). Threshold: both true, verified against a **live** workspace, not a fixture.

**Kill signal.** If, after slice 2, the generated contract still cannot express the surfaces the desktop needs (i.e. the server's published schema keeps omitting real routes, as it does today for `/v1/scheduled-tasks`), then the OpenAPI snapshot is not a usable contract and the approach should be replaced by direct route-registry introspection against a running server. Re-evaluate at that point rather than building a generator on a broken source.

---

## 7. Open questions (one at a time, when you are back)

1. ~~**Auth boundary**~~ — **ANSWERED: the remote target WILL be multi-user.** See §10, which supersedes the earlier "auth is a non-issue" note and specifies what this requires.
2. **Who owns the generated contract** — should it live in `packages/platform-core` (shared TS, already exists) or `agent-desktop/src/main`? `platform-core` is TS-only and the workspace is Python, so it can host the *generated output* but not the generator's source of truth.
3. **Does the stale `openapi.json` get fixed workspace-side** (regenerate + commit) or does the desktop always read the live endpoint? The CI drift test suggests the workspace intends the committed file to be authoritative — in which case the workspace's own drift test is not catching staleness and that is a finding for the workspace repo.

---

## 8. Slice 1 as built (2026-10-15)

| Step | Result |
|---|---|
| Confirmed the defect live | `:6767/v1/scheduled-tasks` → 200, `/v1/scheduled_tasks` → 404 |
| Found why it stayed hidden | `tests/cubecloud-agent-governance.test.ts` mocked `/v1/scheduled_tasks` — **the test enshrined the wrong path**, so the suite was green while production was empty |
| Wrote the failing test first | new case asserts the requested URL contains `/v1/scheduled-tasks` and **not** `/v1/scheduled_tasks` → 2 failures (red) |
| Fixed the module | `cubecloud-agent-governance.ts`: request `/v1/scheduled-tasks`; error label `scheduled-tasks HTTP <status>` |
| Re-ran | 10/10 pass |
| Verified against the **live** workspace | `workspaceGovernanceSurfaces` → `errors: []` (previously `["scheduled_tasks HTTP 404"]`) |

The counts returned 0 for all three surfaces; that is correct data — the running workspace has no scheduled tasks, policies, or shares configured.

---

## 9. Slices 3 and 4 as built (2026-10-15)

### Slice 4 — Tier-A configure verbs un-stubbed

Six channels were registered as `notBridged` stubs even though every pure
function they wrap already existed in `src/main`. The kernel could **read** a
profile but never **configure** one; because the browser shell has no Electron
IPC to fall back on, "configure the workspace from the console" was wholly
unreachable.

| Channel | Now delegates to |
|---|---|
| `set-env` | `config.setEnvValue` |
| `set-model-config` | `config.setModelConfig` |
| `set-active-profile` | `profiles.setActiveProfile` |
| `set-platform-enabled` | `config.setPlatformEnabled` |
| `set-connection-config` | `config.get/setConnectionConfig` |
| `set-ssh-config` | `config.get/setConnectionConfig` (ssh block) |

The SSH branches from `index.ts` are deliberately **not** mirrored: a headless
container shell has no `ssh2` session, so the local write path is the correct
behavior there. The bridge reports `28 manual` (was `22`).

Verification — all six against a live kernel booted on an **isolated, throwaway
`HERMES_HOME`** (never the real profile):

| Channel | Before | After |
|---|---|---|
| `setEnv` | `{success:false, notBridged:true}` | `true`, and `.env` gained `KERNEL_CFG_PROOF=1` |
| `setModelConfig` | stub | `true`, and `config.yaml`'s `model:` block updated |
| `setActiveProfile` | stub | `true` |
| `setConnectionConfig` | stub | `true`, `desktop.json` updated |
| `setPlatformEnabled` | stub | `true` |
| `setSshConfig` | stub | `true`, `sshConfig` block written |

The new suite (`tests/console-kernel-configure.test.ts`, 4 tests) proves the
wiring through **rejection** paths only — it asserts that the real handler's
validation error surfaces instead of the stub envelope, so it never writes to a
profile.

**A false alarm worth recording.** My first probe appeared to show
`setModelConfig` appending a duplicate `model:` key. It was my *test fixture*:
PowerShell's `Set-Content` writes a UTF-8 **BOM**, and `readTopLevelBlock`'s
`^model:` anchor does not match a BOM-prefixed first line, so it fell through to
append. Re-tested BOM-free — as every real config is (checked all three on this
machine, none has a BOM) — `setModelConfig` splices **in place** with no
duplicate. No product bug; the fix was to the fixture.

That same PowerShell round-trip also mangled an em-dash in one of my test files
(the CP1252-misdecoded-UTF-8 class, e.g. `鈥` rather than `—`). Two lessons:

1. **Do not round-trip source files through PowerShell `Set-Content`.** It
   injects a BOM and re-encodes CJK/typographic characters. Edit files with the
   editor tool, or write bytes explicitly with
   `[System.IO.File]::WriteAllText(path, text, (New-Object System.Text.UTF8Encoding $false))`.
2. **The repo's existing mojibake protocol only scans for `U+FFFD`.** A file can
   contain `鈥` (valid UTF-8, wrong characters) and pass that scan. The check
   worth running on changed files is a **byte-level** one: BOM absent, and
   `Buffer.from(text,'utf8').equals(buf)` true.

### Slice 3 — one workspace-target resolver

Before: `CUBECLOUD_AGENT_URL` was read in two env-only places, and
`ssh-tunnel.ts` exposed `getSshTunnelUrl()` that **nothing in the workspace
family consumed** — so an operator could start an SSH tunnel and the console
would still probe loopback. "Remote" half-worked.

`src/main/workspace-target.ts` now owns the single precedence, most-specific first:

| Order | Source | Validation regime |
|---|---|---|
| 1 | active SSH tunnel (only when `connectionMode === "ssh"`) | loopback-normalized |
| 2 | persisted user setting (`desktop.json` → `workspaceUrl`) | **loopback-only** (user input) |
| 3 | `CUBECLOUD_AGENT_URL` env | **any host** (operator-set, may be container DNS) |
| 4 | loopback `:6767` | — |

`kind` reports the transport shape (`local`/`remote`) while `source` reports
provenance — so a tunnel is `{kind:"local", source:"tunnel"}`, which is the
honest pairing since a tunnel's local end *is* loopback. The kernel's
`workspaceProbeUrl` now consults the resolver, verified live returning the env
origin instead of the hard-coded default.

`tests/workspace-target.test.ts` (10 tests) pins all four precedence rules, the
two validation regimes, and the setting key name.

**A process note.** An early version of that test used `writeDesktopConfig`
against the real `HERMES_HOME`, which mutated the machine's actual
`desktop.json` (it gained `sshConfig` and flipped `connectionMode` to `ssh`).
The file has been restored byte-for-byte to its original content and the test
rewritten to use an injected reader. No suite in this repo should ever write to
a real profile.

---

## 10. The multi-user answer — what changes
**Decision (2026-10-15): the remote target will have multiple users.** That
closes open question 1 and invalidates the optimistic note in §3.2 ("a
loopback/SSH-forwarded target has the desktop as the only client"). It does not
merely permit more work — it makes one mechanism **mandatory** and one
architectural claim **false**.

### 10.1 The workspace already has the machinery — use it, don't build auth

The workspace is *not* auth-less in the sense that matters. It ships a
three-mode `UnifiedAuthProvider` (`OMNIGENT_AUTH_PROVIDER`):

| Mode | Identity source | Usable by a desktop client? |
|---|---|---|
| `header` (default) | a **proxy-injected** `X-Forwarded-Email`. Server rejects absent header with 401, fail-closed | ❌ No — identity is injected *by* a trusted proxy; there is no artifact a client can hold |
| `oidc` | `__Host-ap_session` signed cookie from an authorization-code + PKCE login | ❌ Not really — cookie flows are browser-shaped, and the desktop is not a browser |
| `accounts` | the same signed-cookie machinery, server-minted login | ❌ Same |

So in all three the desktop-as-client has **no credential**. But the workspace
also ships exactly the right primitive:

> **RFC 8628 OAuth 2.0 Device Authorization Grant** — `POST /oauth/device/authorize`,
> `GET /oauth/device`, `POST /oauth/device/approve|deny`, `POST /oauth/token`,
> `POST /oauth/revoke`. Its stated purpose: *"any browserless client obtains a
> delegated, per-user access token without a user credential ever passing
> through the client."*

`designs/DEVICE_AUTH.md` already maps the RFC roles; Slack is merely the first
consumer, and the doc names *"applying the same delegated grant to other
non-browser clients"* as an anticipated follow-up. The desktop is such a client.

**Decision: the desktop uses the device grant. No new server-side auth
mechanism is required.**

### 10.2 The blocker: device tokens are fail-closed scoped

`_DELEGATED_ALLOWED_PREFIXES` is a deliberate security boundary — a token
carrying a `grant_id` claim is rejected on anything outside it, *even if the
underlying user is an admin*, so a delegated client can never reach
`/auth/users`, `/auth/invite`, or `/auth/setup`.

Measured against the console surfaces the desktop actually calls:

| Console surface | Reachable by a device token |
|---|---|
| `/health`, `/v1/sessions`, `/v1/agents` | ✅ allowed |
| `/v1/info`, `/v1/me`, `/v1/stack/status` | ❌ **blocked** |
| `/v1/harnesses`, `/v1/policy-registry`, `/v1/sharing`, `/v1/scheduled-tasks` | ❌ **blocked** |

**This is the crux of the multi-user answer.** The allowlist was scoped for a
chat bot. The console's job *is* governance — policies, sharing, schedules —
so as it stands a device-authenticated desktop can read sessions and agents and
almost nothing else. The console would silently degrade exactly the way the
governance path did in §8: a tolerant reader, an empty list, no error.

### 10.3 What multi-user actually requires

| # | Requirement | Owner | Why |
|---|---|---|---|
| 1 | Extend `_DELEGATED_ALLOWED_PREFIXES` to the **read-only** console surfaces (`/v1/info`, `/v1/me`, `/v1/stack/status`, `/v1/harnesses`, `/v1/policy-registry`, `/v1/sharing`, `/v1/scheduled-tasks`) | **workspace repo** | otherwise the console cannot do its job |
| 2 | Keep every **mutation** off that list *by default* — a shared multi-user deployment must have a delegated token that can read governance but cannot change it | **workspace repo** | this preserves and strengthens the existing boundary |
| 3 | A `workspace-client.ts` in the desktop implementing the device flow: request code → surface verification URI + user code in the UI → poll `/oauth/token` → persist the rotating refresh token in the **vault**, never in source or `desktop.json` | this repo | the client half of RFC 8628 |
| 4 | `resolveWorkspaceTarget` becomes credential-aware: attach `Authorization: Bearer <access>` per request and refresh on 401 | this repo | slice 3 already centralizes the origin; it should centralize the credential too |
| 5 | **Per-user isolation assertion** — the console must never show one user's governance view under another's identity. A test that runs two device grants against one server and asserts distinct `/v1/me` + disjoint session lists | this repo | multi-user is precisely where a caching mistake becomes a data leak |
| 6 | `CUBECLOUD_DEVICE_CLIENT_SECRET` on the server, matching value in the desktop vault, so only an authorised client can drive `/oauth/device/authorize` | both | the workspace doc notes the endpoints are public when unset — "safe" only while the client target is a fixed operator config, which is now a user-supplied remote URL |
### 10.4 Consequences for the existing slices

- **Slice 1 (governance path fix)** — unchanged, still correct, still needed.
- **Slice 3 (`workspace-target.ts`)** — its precedence stands, but it must grow
  a credential dimension. The *setting* source becomes "user-entered origin"
  and a new *credential* source becomes "device grant held in the vault". This
  is a clean extension, not a rewrite: `WorkspaceTarget` already separates
  `baseUrl` / `kind` / `source` and there is one call site to thread a header
  through.
- **Slice 4 (un-stubbed configure)** — unchanged for *local* targets. For a
  **remote multi-user** target, the desktop must **not** write the remote
  server's `config.yaml`; those writes stay local-profile operations. This is
  the single-writer rule again, now load-bearing rather than theoretical.
- **New slice 6** — the device-grant client (§10.3 items 3–6) is a prerequisite
  for *any* multi-user console use, so it should land **before** slices 2 and 5.

### 10.5 Metric for this concern

The console is correct for multi-user when, against a server with
`OMNIGENT_AUTH_ENABLED=1`: (a) an unauthenticated probe gets 401 rather than
silently reporting "unreachable", (b) a device-authenticated probe gets real
data on every read surface the UI renders, and (c) two different device grants
produce two different `me` identities and disjoint session lists. Any of those
failing should be a *loud* failure, not an empty list.

---

## 11. Slice 6 as built (2026-10-15) — the device-grant client

### 11.1 What shipped

| Piece | Where |
|---|---|
| RFC 8628 client: authorize → poll → refresh, rotation-safe | `agent-desktop/src/main/workspace-client.ts` (new) |
| Per-origin credential store (`<HERMES_HOME>/desktop/workspace-credentials.json`, mode 0o600) | same module |
| Credential attachment on every governance read/write | `cubecloud-agent-governance.ts` — `fetchJson` grew an optional `authHeaders` |
| 5 IPC handlers (authorize / poll / status / refresh / sign-out) | `index.ts` |
| Preload + type surface — **no token ever crosses to the renderer** | `preload/index.ts`, `preload/index.d.ts` |
| Kernel parity for the same 5 capabilities | `console-backend/governance-seed.ts` (dispatch table + route map regenerated; parity PASS) |
| Sign-in UI: user-code block, copy, open-approval, renew, sign out | `screens/WorkspaceConsole/IdentityPanel.tsx` (new) + `tabIdentity` |
| i18n keys | `src/shared/i18n/locales/en/workspaceConsole.ts` (the 7 other locales inherit via `FALLBACK_LOCALE`) |
| Credential on **every** console read, not just governance | `cubecloud-agent-probe.ts`, `cubecloud-agent-sessions.ts`, `managed-apps/workspace.ts`, `console-backend/server.ts` |

`workspaceProbeUrl` — both the Electron channel and the kernel capability — now
consults `resolveWorkspaceTarget()`, so the *origin* and the *credential* are
resolved by the same precedence instead of in two places.

**Client secret (§10.3 item 6).** `clientHeaders()` reads
`CUBECLOUD_DEVICE_CLIENT_SECRET` from the env when no explicit value is injected,
and sends it as `X-Agent-Meow-Client-Secret` — the exact header the workspace's
`device_auth.py` compares. Env is deliberate: the *server* is configured by env,
so the client is too, and nothing secret enters `desktop.json` (which the
renderer can rewrite). An explicit argument still wins, which is what the tests
inject. With the value unset the header is **absent**, not empty — the server
compares presented bytes, and some proxies treat a present-but-empty auth header
as an attempt worth rejecting. Three tests pin all of that, including the env
var name, so it cannot drift out of sync with the workspace in silence.

### 11.1.1 Attaching the header everywhere, not just in the governance relay

The first cut threaded the credential only through `cubecloud-agent-governance.ts`,
which is where the *design* discussed it. That was incomplete in a way that would
have been invisible on a local server and wrong on a real one: with auth enabled,
`/v1/info`, `/v1/stack/status`, `/v1/sessions` and `/v1/agents` all 401 too. The
Overview panel would have shown a reachable server with a blank stack and zero
sessions, and the Sessions tab an empty list — no error, no clue.

So every workspace read now takes the same optional `authHeaders`: the probe
(pass 2), the sessions/agents/snapshot readers, the managed-app adapter, and the
kernel's own `seed`-time handlers. `/health` deliberately stays headerless in the
probe so a signed-out operator still sees "the server is up" rather than a false
"unreachable" — a fix for the blank-panel problem must not create a new blind spot.

`tests/workspace-credential-wire.test.ts` (5 tests) is what makes this claim
checkable: it runs each surface against a server that 401s any request without a
valid bearer, so a missed call site fails as an empty result instead of passing.


### 11.2 The three properties the tests exist to protect

1. **Rotation is persisted before success is reported.** The server rotates the
   refresh token on every use and revokes the whole grant if a previous one is
   replayed (`_handle_refresh_grant`). A client that kept the rotated token in
   memory would brick itself permanently on the next restart — an
   unrecoverable, silent failure. Two tests cover it: one asserts the store
   holds the new token, one drives two real rotations against a fake server that
   implements the same reuse-detection and asserts the grant survives.
2. **Credentials are keyed by origin.** `authorizationHeader()` returns `null`
   for an origin with no credential rather than falling back to "any token we
   hold". In a multi-user deployment that fallback *is* the data-leak shape.
3. **401 and 403 are told apart.** `classifyWorkspaceResponse` maps 401 →
   `unauthenticated` (sign in) and 403 → `out_of_scope` (the delegated-scope
   boundary of §10.2). `listGovernanceSurfaces` now labels both explicitly in
   `errors[]` instead of letting them render as an empty governance view — the
   same silent-failure mode as the §8 underscore-path bug.

### 11.3 Verification

| Check | Result |
|---|---|
| `tests/workspace-client.test.ts` (new) | 24 pass — wire contract, full RFC 8628 error space, rotation, per-origin isolation, classification, client-secret sourcing |
| `tests/workspace-multiuser-isolation.test.ts` (new) | 6 pass — two real device flows against a fake server with reuse-detection: distinct `/v1/me`, disjoint session lists, 403 as `out_of_scope`, refresh survives, sign-out stops access |
| `tests/workspace-console.test.tsx` | 12 pass (5 new: six tabs, user code shown, `invalid_client` explained, live session state, sign out) |
| `tests/workspace-credential-wire.test.ts` (new) | 5 pass — every console read against a 401-forcing server |
| Full suite | **159 files / 1677 tests pass** (3 skipped) |
| `npm run typecheck` | 0 errors |
| Kernel parity (`parity-check-v2.cjs`) | **PASS** — 316 kernel capabilities ↔ 296 preload invoke methods |
| Kernel `/health` | 316 capabilities (was 311) |

### 11.4 Two defects found in my own work during this slice

1. **A test hung the whole runner.** `pollForDeviceToken` with `interval: 0` and
   an injected clock that the injected `sleep` advanced by `0` never reached its
   deadline — an unbounded loop that OOM'd vitest at 4 GB. The fix was to the
   *test*: a zero interval is only safe when the clock actually advances. The
   production guard (the deadline check at the top of the loop) is correct; the
   test had disabled the very mechanism whose bound it asserted.
2. **A channel name broke capability parity.** I named the channel
   `workspace-credential-signout`, whose camelization is `Signout`, while the
   preload method is `workspaceCredentialSignOut` → `SignOut`. The parity check
   caught it — it compares name-from-channel against name-from-preload, which is
   exactly what that check exists for. Renamed to `workspace-credential-sign-out`.
3. **A jsdom/Node realm mismatch looked exactly like a wiring bug.** The new
   wire test initially failed all five cases with `reachable: false` and empty
   data — which is what a missing-header bug looks like. The actual error was
   `TypeError: RequestInit: Expected signal ("AbortSignal {}") to be an instance
   of AbortSignal`: the repo's default jsdom environment supplies an
   `AbortController` from a different realm than the one Node's `fetch`
   validates against. The fix is a `// @vitest-environment node` docblock; the
   product code was correct throughout. Worth recording because the repo's other
   real-server smokes (`ironclaw-attach`, `hermes-agent-attach`) never hit this —
   they drive `node:http` directly rather than `fetch`, and the existing probe
   unit test stubs `fetch` globally, so nothing exercised the combination before.

### 11.5 Cross-repo dependency — still open, and still the blocker

**Nothing in this slice makes the console work against an auth-enabled
multi-user server on its own.** `_DELEGATED_ALLOWED_PREFIXES` (§10.2) permits a
device token `/health`, `/v1/agents`, `/v1/hosts`, `/v1/sessions`, `/v1/runners`,
`/oauth/token`, `/oauth/revoke` — and nothing else. Measured, that means a
signed-in console can read sessions and agents and then gets **403** on
`/v1/info`, `/v1/me`, `/v1/stack/status`, `/v1/harnesses`,
`/v1/policy-registry`, `/v1/sharing` and `/v1/scheduled-tasks` — i.e. on
essentially every governance surface the Policies and Overview tabs render.

The desktop now *reports* that honestly (`out_of_scope` in `errors[]` rather
than an empty list), which is the correct client behavior. But the console's
governance job stays unreachable until the workspace widens the allowlist to the
**read-only** console surfaces while keeping every mutation off it. That is a
change in the **workspace repo**, tracked as §10.3 items 1–2.

### 11.6 Pre-existing, not introduced here

1. **The kernel selftest needs a token it never sends.**
   `console-backend/selftest.cjs` fails at step 2 with `HTTP 401
   {"success":false,"error":"invalid console token"}`. The kernel gates `/api/*`
   on a per-boot `CONSOLE_KERNEL_BOOTSTRAP_TOKEN` and the selftest never presents it.
   Verified unrelated to this slice: `registry.ts` and `selftest.cjs` are
   untouched by this work, and setting `CONSOLE_KERNEL_BOOTSTRAP_TOKEN=""` does not disable
   the gate (the empty string falls through the `||` to a fresh random token).
2. **One test rewrites the machine's real `desktop.json` — with identical
   content.** Found while verifying that this slice's tests are hermetic.
   `tests/managed-apps.test.ts` ("writeAppBlock round-trips a patch into its own
   block only") calls the real `writeAppBlock("workspace", …)` twice against the
   real `HERMES_HOME`, then restores. Measured with SHA-256 across a full-suite
   run: **content byte-identical before and after** (`b4f93e08…`, 373 B), only the
   mtime advances. It does not corrupt state, but it does violate the rule that
   no test may touch a real profile, and it would silently rewrite a real
   operator's file if the probe value ever escaped the `sessionId` slot. Left
   unmodified here as out of scope (§3 surgical changes); it wants the same
   scratch-`HERMES_HOME` pin the new suites use.

---

## 12. Slice 5 as built (2026-10-15) — the Tier-B operator writes

### 12.1 What shipped

| Channel | Kernel handler | Gate |
|---|---|---|
| `workspace-provision-env` | `buildProvisionEnv` + `writeProvisionEnv` | dry run unless `write: true`, **and** an explicit `writePath` |
| `agent-bundle-promote` | `promoteAgentBundle(base, input, authHeaders)` | workspace-side 409 on conflict — the kernel never overwrites silently |

`promoteAgentBundle` grew a third parameter so the promote carries the console's
credential; without it an auth-enabled workspace rejects the POST at 401 before it
can answer 409.

### 12.2 A real hole the bridge closed, and the desktop still had

`index.ts` wrote the provision fragment with `options.writePath ?? ""`. An empty
string is not a refusal — `fs.writeFile("", …)` resolves against the **process
cwd**, so a `write: true` with no path would have dropped an env file containing
a live API key into whatever directory the app happened to be started from. That
is precisely what the gate spec forbids ("the fragment goes in the workspace's
provision location").

The kernel bridge now refuses it explicitly, and — because the same feature
should not mean two things depending on which front end calls it — the guard was
mirrored into `index.ts`. Both are asserted.

### 12.3 Verification

| Check | Result |
|---|---|
| `tests/console-kernel-configure.test.ts` | 13 pass (7 new: dry run writes nothing, missing `writePath` refused, real write + fingerprints-only report, fingerprint shapes, unnamed bundle rejected pre-network, no `notBridged` envelope) |
| Live probe, isolated `HERMES_HOME`, booted kernel | dry run → `written: false`, no file; `write: true` with no path → `error: "writePath is required when write is set"`; with a path → file written, `fingerprintedKeys: ["HERMES_API_KEY=sk-a…mnop"]` while the file holds the real key; empty-name promote → rejected client-side |
| Full suite | **159 files / 1684 tests pass** (3 skipped) |
| `npm run typecheck` | 0 errors |
| IPC parity | **PASS** — 316 kernel capabilities ↔ 296 preload invoke methods |
| Lint on my new code | 0 errors (verified by diffing counts against `HEAD`: `generic-bridge.ts` 5 → 5, `index.ts` 1 → 1) |
| Stub count | 45 → **43** (the two Tier-B writes; `workspace-provision-fingerprint` was already a `delegate`, so no handler was added for it) |

### 12.4 What is still unreachable from the kernel

43 manual channels still answer `notBridged`. They cluster in families that are
whole subsystems rather than gaps in one: EverOS (6), Headroom (6), Learnings
(4), the updater (4), plus `read-file` / `read-directory` / `read-image-file`,
`open-external`, `sync-session-cache`, `refresh-hermes-version`,
`knowledge-tool-manifest`, `schemas-infer-type`, `weknora-probe`,
`laya-mcp-registration`, `generate-api-server-key`, `get-desktop-bundled-skill-path`,
`adopt-hermes-home`, `autoplan-build-briefs`, `plans-dispatch`,
`wiki-ingest-file-as-markdown`, `diagnose-ssh-connection`, `test-ssh-connection`,
the three `decision-*` verbs, and three dead channel-name collisions
(`workspace-sessions-list`, `workspace-agents-list` — hand-seeded under different
capability names, so the bridge registers duplicate stubs alongside the live
seeds).

The first three families are mechanical: each is a set of pure `src/main`
functions with no Electron dependency, exactly like the Tier-A verbs. They are
deliberately **not** in Slice 5's scope — the design's rule is one writer per
surface, and un-stubbing a whole subsystem at once is how a console quietly
acquires write authority nobody reviewed.




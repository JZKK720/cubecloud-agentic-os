# Foundry ↔ 6767 Federated Control Plane Release Audit

**Date:** 2026-12-17
**Scope:** Synchronized release of the federated Cubecloud Foundry and cubecloud-agent control plane.
**Authority model:** 6767 remains authoritative for sessions, agents, runners, files, transcripts, and execution. Foundry coordinates, configures, approves, audits, and governs through explicit delegation.

## Release provenance

### cubecloud-agentic-os (Foundry)

- Final `main`: `7d48c2ef8e0caa47b207902423030fe4d806c73a`
- Feature PR: https://github.com/JZKK720/cubecloud-agentic-os/pull/32
- Digest-pin PR: https://github.com/JZKK720/cubecloud-agentic-os/pull/33
- CI: success
- Published console image:
  - `ghcr.io/jzkk720/cubecloud-console-backend:sha-158b24e`
  - `sha256:283d473934f8d93d043423a3419a783416057390e2d06677a025231a8f074c90`
  - OCI revision: `158b24e103a0ea5c4c872753911a8d78dfe06de6`
- Served renderer bundle: `index-BbZ7o5qI.js`
- Published-image boot/health verification: passed
- Live container: `cubecloud-stack-console-backend-1`
  - container ID: `85a1ab0737bc8665352e07183165c45517ef5d3497cfb2ed6761754a1658303c`
  - image ID: `sha256:283d473934f8d93d043423a3419a783416057390e2d06677a025231a8f074c90`
  - health: `healthy`

### cubecloud-agent (6767)

- Final `main`: `9844c6ef17c4eb0ae514032e2bae4bd2d0007186`
- Control-plane PR: https://github.com/JZKK720/cubecloud-agent/pull/19
- CI stabilization PRs:
  - https://github.com/JZKK720/cubecloud-agent/pull/20
  - https://github.com/JZKK720/cubecloud-agent/pull/22
- Runtime digest-pin PR: https://github.com/JZKK720/cubecloud-agent/pull/21
- Image publication run: https://github.com/JZKK720/cubecloud-agent/actions/runs/50052207776
- Contract:
  - OpenAPI version: `3.2.0`
  - Operations: `20`
  - Contract fingerprint: `sha256:49163937a591101eff02b922e776e6a5b00f9ad347c0bb24b10f8bd23fe3dda7`
- Published runtime digests:
  - server: `sha256:8100d5da91b0996a32446d74028e574f6e1e5914255ea97314c3761d9e20eae8`
  - host: `sha256:d0575ac4242ed88a13ce1764decaf549267d55f65fa24d6eed23c614586b891b`
  - qwen3-tts: `sha256:01096340ec1c9697306e2c77b069e192a8f26a4744e640e7a75eeb41e4f4a754`
  - qwen3-asr: `sha256:68eca299a58e7232fdce6fe49ad69f40b1e234a81c43c19320b6eab8af46404e`
  - server-openshell: `sha256:6719513b0cbdfd53998c63753b827b2330582184da465ce3480da285622b0639`
  - server-kubernetes: `sha256:ca735902cf284abb3b55109489c2bc28b38e85a8b3e98b0ff3d3f73f1ab2b4cc`
- Live pinned containers:
  - server: `cubecloud-agent-full-cubecloud-agent-server-1`
    - container ID: `ff5252e14637ae3ae0e81dfc0491af7f40cc385884a462e3a5e6dc6504aac306`
    - image ID: `sha256:8100d5da91b0996a32446d74028e574f6e1e5914255ea97314c3761d9e20eae8`
    - health: `healthy`
  - host: `cubecloud-agent-full-cubecloud-agent-host-1`
    - container ID: `2deca2ddc8bf2932b3cbcab33eace2fa089dd68a14dc4ba6e07110c0d160c064`
    - image ID: `sha256:d0575ac4242ed88a13ce1764decaf549267d55f65fa24d6eed23c614586b891b`
  - qwen3-tts: `cubecloud-agent-full-qwen3-tts-1`
    - image ID: `sha256:01096340ec1c9697306e2c77b069e192a8f26a4744e640e7a75eeb41e4f4a754`
    - health: `healthy`
  - qwen3-asr: `cubecloud-agent-asr`
    - image ID: `sha256:68eca299a58e7232fdce6fe49ad69f40b1e234a81c43c19320b6eab8af46404e`
    - health: `healthy`

## Verification evidence

### Local source gates (post-sync, pre-merge)

- Foundry full Vitest: `3121 passed`, `9 skipped` across `237 passed` test files (plus 1 skipped file).
- Foundry typecheck and production `electron-vite build`: passed.
- Generated workspace contract check: passed.
- Foundry IPC audit: `225 safe channels`, `0 uncategorized`.
- Kernel/preload parity: passed.
- Stylesheet, hardcoded-text, untranslated-locale, mojibake, skill-count, doc-pair, and i18n gates: passed.
- Foundry canonical Dockerfile build and boot smoke: passed (355 capabilities).
- 6767 focused control/auth/deploy suites: `296 passed`.
- 6767 deployment/image-lock/cold-deploy suites: `204 passed`.
- 6767 OpenAPI drift check: passed.
- 6767 Ruff format/check: passed.
- Independent correctness review: pass, no actionable blockers.
- Independent security review: one medium client-ID log-injection issue identified, fixed with strict input validation and regression coverage, then re-reviewed as closed.

### CI and publication

- Foundry PR 32 CI: success.
- Foundry PR 33 CI: success.
- Foundry `main` CI after final merge: success.
- Foundry container publication after final merge: success.
- 6767 PR 19 CI: success after rerunning only the unstable shard (the failure was an unrelated host startup timeout).
- 6767 PR 21 CI: success after syncing the merged PTY stabilization; the pin change itself had all deterministic checks green.
- 6767 multi-arch runtime publication: success, including anonymous pull verification and SBOM generation.
- 6767 final `main` CI after PR 21/22 merge: success at final head `9844c6ef17c4eb0ae514032e2bae4bd2d0007186`.

### Live stack and browser smoke

- Foundry pinned container health: `healthy`.
- 6767 pinned server health: `healthy`; `/health` returned `{"status":"ok"}`.
- Live 6767 manifest: deployment `cubecloud-agent-full`, server version `0.18.17`, OpenAPI `3.2.0`, 20 operations, fingerprint `sha256:49163937a591101eff02b922e776e6a5b00f9ad347c0bb24b10f8bd23fe3dda7`.
- Foundry browser smoke on the published image:
  - token embedded in HTML: `false`
  - cookies: `0`
  - `X-Frame-Options`: `DENY`
  - CSP includes `frame-ancestors 'none'`
  - console errors: `0`
  - browser lifecycle Start/Stop/Restart buttons: `0 / 0 / 0`
  - Helix Foundry surface: read-only inventory only
  - 320px dark-mode horizontal overflow: `0`
  - clipped labels: `0`

## Final disposition

The release is complete for source, CI, immutable image publication, Compose pinning, local stack recreation, and live browser verification. The live stack now runs the published immutable digests above rather than local overlay images.
## Addendum — 2026-12-18: lifecycle adoption gap sealed

**Gap found by the cross-stack audit:** Compose lifecycle adoption and status always failed against the shipped quickstart stack with `expected services mismatch`.

**Root cause:** the quickstart declares one-shot init services with `restart: "no"` (e.g. `qwen3-asr-download`, `security-guard`). After a one-shot container exits, Compose leaves no container record, so `docker compose ps --all` returns fewer services than `docker compose config`. Verification required exact set equality, so adoption could never succeed on a real deployment.

**Fix:** services whose Compose config declares `restart: "no"` are treated as optional at container-verification time. A missing one-shot service is tolerated; a missing required service, an unknown extra service, or any image mismatch still fails closed. Mirrored in `agent-desktop/src/main/workspace-lifecycle.ts` and `scripts/workspace-lifecycle.cjs`.

**Release provenance:**

- Fix PR: https://github.com/JZKK720/cubecloud-agentic-os/pull/35 (commit `36c6afdd592ad8c323e3d750f313f8d4b7a3f2e8`)
- Digest-pin PR: https://github.com/JZKK720/cubecloud-agentic-os/pull/36 (commit `fdb7fe8c4d545d648fc25c0337192dafffb8dfa1`)
- Published console image: `ghcr.io/jzkk720/cubecloud-console-backend:sha-36c6afd@sha256:7ef6873092c02dfbe2730dff7aaf669d954b467fc137e6040970d35ae590fb04`
- Live container `cubecloud-stack-console-backend-1` now runs that digest, health `healthy`; the deployed source contains the fix.
- CI for both merges: success (container smoke, desktop-shell-checks, dev-boot, doc/i18n checks).
- TDD: the new one-shot adoption tests failed before the fix and pass after; full Foundry suite 3125 passed / 9 skipped; typecheck clean.
- Live verification: operator CLI `adopt` + `status` succeed against `cubecloud-agent-full`; desktop path auto-discovers the `voice-asr` profile and adopts. Browser smoke on the new image: 0 console errors, 0 cookies, no embedded token, 0 overflow at 320px, 0 lifecycle buttons in browser mode.

## Addendum — 2026-12-18 (later): OpenViking integration, Helix promote + token persistence, elicitation audit truthfulness

**Scope (Foundry PR https://github.com/JZKK720/cubecloud-agentic-os/pull/41, 6767 PR https://github.com/JZKK720/cubecloud-agent/pull/25):**

1. **OpenViking fully integrated (read-only, key-isolated interop).**
   - Console config capability: openvikingConfigRead / openvikingConfigSave / openvikingConfigProbe (IPC + preload + kernel bridge + Tools form). The user API key is write-only, validated, origin-change guarded, and allowed over plain HTTP only for loopback (https elsewhere).
   - Read-only **OpenViking MCP broker** on port 6787 (OPENVIKING_MCP_PORT=0 disables): four allowlisted tools openviking_search, openviking_list, openviking_read, openviking_health, proxying to the configured OpenViking `/mcp` with the saved user key (host-gateway fallback when a loopback URL is used inside the container). Registration token persisted 0600 across restarts.
   - Integrations panel shows the OpenViking broker status, its four tools, and a Register button (enabled only for an editable session).
   - A dedicated OpenViking user (`cubecloud-foundry`, admin, account `default`) was created in the operator-hosted OpenViking v0.5.6; `/api/v1/sessions` and `/mcp` tool calls verified with that user key. (The root key is refused for tenant-scoped data APIs — 403 — by OpenViking's own auth model.)
2. **Helix MCP editable session-scoped agent.** The Integrations panel can promote an editable session-scoped agent (`agentBundlePromote`; `AgentPromotionResult.sessionId`) and authorize `workspace.bundle.promote` via the device grant — the missing path that kept every built-in/read-only agent at `mcp_servers_editable: false`.
3. **Helix MCP broker token persistence.** The registration token + URL are persisted to `HERMES_HOME/desktop/helix-foundry-mcp-registration.json` (0600) and reused across restarts; corrupt/short records rotate.
4. **Elicitation resolve audit truthfulness.** 6767's resolve route now returns `{"queued": false, "matched": <bool>, "match_reason": <str>}`; Foundry treats `matched: false` as a failed resolve and records `matched` / `matchReason` on the audit row (older 6767 without `matched` stays unknown, null). `resources/workspace-openapi.json` and the generated contract were regenerated from 6767.

**Verification gates run locally before merge:**

- Foundry: `npm run typecheck` clean; `contract:workspace:check` up to date; `check-i18n-coverage --strict` no drift; `check-mojibake` clean; console `selftest.cjs` PASS (360 capabilities); full vitest **3179 passed / 9 skipped**.
- 6767: Ruff clean; 47 focused server tests (control manifest, openapi drift, delegated scopes, resolve paths) pass, incl. 5 new elicitation-match tests.
- Both PR CI runs (desktop-shell-checks, container smoke, dev-boot, 6767 E2E/Pytest shards) validate the exact commits.

**Note:** The publish + digest pin + stack recreate for the console image are performed after merge (see the follow-up pin PR), because the console image must be rebuilt from the merged main commit.

## Final disposition — 2026-12-18: OpenViking + Helix + elicitation round merged and live

**Merged commits**

- Foundry: PR #41 → merge `62c1f51918a5df775598f97e9357cfeca414bf5b`; pin PR #42 → merge `aeb26961cefacb72b296440f2bfacce0455635fa`.
- 6767: PR #25 → merge `95d6dae01e7aead4448291606e3e7be700cbab5f`; pin PR #26 → merge `dadc89986f54dbf7e2ec530f47de483ab66f300c`.

**Published immutable images (live stack uses these)**

- Console: `ghcr.io/jzkk720/cubecloud-console-backend:sha-62c1f51@sha256:09107dc993d38a53c7367844edd53064b946984ac876d4a652ff0a446d1e5bee`
- 6767 (`v0.18.17@sha256:…`): server `f35843e29787e62e369c47e8ac7da316858b16461dcb678341044c2d15cf5554`, host `30b5df25aeff6ca8dd30f8c7fd9fb388fe6ce6307c1a63002c45277104f3ecf8`, openshell `d5cf596941d8254a1ea8960b598efdfb29cdfbcc98d30f10d2164c964115e10f`, kubernetes `a72bf38a2954f52d426f24a311e83ab3f95746d3caf1cadab5b68ac2ddf5ba02`, qwen3-tts `922abe45cc21fac6a42e1fa35cbb49a85c7674ee049e480cad98536c4d7cccc4`, qwen3-asr `14f08ebf0d2fca13852da478c7d815e069fc5ce8fcd46be9739d0b0f6ea22918`.

**CI (exact commits):** Foundry #41 all checks pass (incl. container smoke, desktop-shell-checks, dev-boot, i18n coverage); Foundry #42 pass; 6767 #25 all 54 passing checks pass (2 unrelated REPL/E2E timing flakes rerun; server-integration green after the response-shape test update); 6767 #26 pass (one REPL approval timing flake rerun).

**Live verification (recreated stacks on the digests above)**

- 6767 manifest: `build_commit = 95d6dae01e7aead4448291606e3e7be700cbab5f`, contract `sha256:49163937a591101eff02b922e776e6a5b00f9ad347c0bb24b10f8bd23fe3dda7` (unchanged), deployment `cubecloud-agent-full`.
- Console `workspaceProbe` → `contractDrift: none`.
- Live 6767 resolve with an unknown id returns `{"queued":false,"matched":false,"match_reason":"tombstoned"}`.
- Console image is `sha-62c1f51` (container image ID `sha256:09107dc9…e5bee`), healthy; browser smoke: 0 pageErrors, 0 consoleErrors, settings rendered.
- Live OpenViking: config saved (`apiKeyConfigured: true`), probe `reachable: true` at `host.docker.internal:1933`; OpenViking MCP broker available at `host.docker.internal:6787/mcp` with four tools; live `tools/call` for `openviking_health`/`list`/`search` returned non-error results from the upstream `/mcp`.
- Live Helix broker token persisted 0600 at `HERMES_HOME/desktop/helix-foundry-mcp-registration.json` and reused across the recreate.
- Note: the live OpenViking user key belongs to operator-hosted OpenViking (project `pacgate-ai-bundle`); the root key is refused for tenant data APIs (403) by OpenViking's own auth model, so a dedicated `cubecloud-foundry` admin user in account `default` is used and stored only in the local desktop config.

## Addendum — 2026-12-18 (UI polish): OpenViking registration gate + post-promote target

**Scope:** Foundry PR https://github.com/JZKK720/cubecloud-agentic-os/pull/46 (merge `335a3c44efdba89b9e7d9ef59c9da28a06202f05`) and pin PR #47 (merge `7bbb48a0fd229c2118e32ecbc7cca710ac417a59`).

- OpenViking MCP registration now uses the same review-then-confirm gate as Helix (target session + exact four-tool list shown before any write); cancel restores focus.
- After a successful editable-agent promotion, a `Use this session for integrations` button sets the target session in the panel (`WorkspaceConsole` wires `onUseSession`).
- OpenViking status block is an announced group with an `aria-label`; the panel keeps one `role="status"` region.
- The OpenViking URL field accepts a trailing slash, matching `saveOpenVikingPublicConfig`.
- i18n keys added for all 8 locales; coverage no drift; mojibake clean; typecheck clean; UI + a11y + audit-gate tests green (37 + 37).

**Published console image:** `ghcr.io/jzkk720/cubecloud-console-backend:sha-335a3c4@sha256:cc2491d5b9603e60c500d1584d54682b6a46e9c222617453ef0ab8996db7907c`. Live container recreated on that digest (healthy); browser smoke: 0 pageErrors, 0 consoleErrors, settings rendered.

## Addendum — 2026-12-18 (edgeless Chromium console kiosk)

**Scope:** Foundry PR https://github.com/JZKK720/cubecloud-agentic-os/pull/49 (merge `0be2ce66206e9876d9f9f22…`) and pin PR #50 (merge `12c60996…`).

The previously researched "Chromium app in Docker, no browser chrome" option is now shipped as a supported operator lane:

- `agent-desktop/console-kiosk/` — Debian-based image (`node:24-bookworm-slim@sha256:115c0283…`) running `chromium --app=http://127.0.0.1:6770 --kiosk` under Xvfb, with `x11vnc` + noVNC on loopback and a `socat` forwarder that maps in-container `127.0.0.1:6770` to the console service on the stack network. Non-root (`USER 1000:1000`); healthcheck turns healthy only once Chromium has a page target at `127.0.0.1:6770`.
- `compose.kiosk.yaml` — separate `cc-kiosk` Compose project that joins `cc_default` (core) / `cubecloud-stack_default` (full) as an **external** network. No service is added to `compose.stack.yaml`, so the stack orchestrator's exact service-set readiness check is unaffected. No credentials enter the kiosk; the operator signs in on the page.
- `scripts/console-kiosk.cjs` + `npm run kiosk:up|status|down` — preflight refuses a stopped stack; refuses destructive volume flags; maps core → `console-backend`, full → `pod`; only noVNC (`6080`) is published on `127.0.0.1`.
- CI: kiosk smoke step added to `console-container-smoke` (boots the image and asserts noVNC 200 + CDP page target); `publish-kiosk` job added to `container-publish` with a stub-console boot verify before pushing to GHCR.
- Docs: matching H2 section in `docs/handbook/OPERATIONS.md` and `OPERATIONS.zh-CN.md`.

**Published kiosk image (pinned in `compose.kiosk.yaml`):** `ghcr.io/jzkk720/cubecloud-console-kiosk:sha-0be2ce6@sha256:2806c2a851317aafcc511773d80116a288875a1d295df8bdffc02a58b553988e`.

**Verification**

- Local: `tests/console-kiosk.test.ts` 13 tests; `runtime-image-lock.test.ts` 5 tests (kiosk pin); full suite **3195 passed / 9 skipped**; typecheck clean; doc-pair, mojibake, i18n coverage, parity and audits clean.
- CI: PR #49 all checks pass, including the kiosk smoke in `console-container-smoke` (healthy after 2 attempts, noVNC 200, Chromium loaded the console). PR #50 all checks pass after the kiosk smoke was switched to a CI-only build tag (`docker compose build` rejects a digest-bearing tag).
- Container Publish: run for `0be2ce6` and `12c6099` both succeeded (both jobs), including the kiosk stub-console boot verify.
- Live: `node scripts/console-kiosk.cjs up full` on the running full stack → container on the pinned digest, `healthy`; CDP sign-in through the forwarded origin succeeded (`bootstrap ok`) and rendered the app shell (`Cubecloud Foundry`, nav + 25 buttons, `hasShim: true`); screenshot showed a fullscreen edgeless window (no tabs/address bar/toolbar); `stack` orchestrator status remains `cubecloud-stack`.
## Addendum — 2026-12-19 (gstack-review + Karpathy audit of round-trip semantics)

**Method:** gstack-review two-pass (SQL/data safety, race conditions, LLM trust boundary, shell injection, enum completeness; then async/sync, field-name safety, dead code, completeness gaps, time windows, type coercion, view, CI) over the Foundry ↔ 6767 round-trip boundary, plus a Karpathy pass (think-before-code, simplicity, surgical changes, goal-driven verification). Live verification ran against both stacks: 6767 `scripts/e2e_stack_audit.py` (40 checks, 0 failed, incl. L4 agent turn and L5 tool execution), 6767 voice round-trip, Foundry `console-backend/e2e-container.cjs` (44 passed, incl. an AG-UI turn `RUN_STARTED` → text → `RUN_FINISHED`), Foundry `browser-smoke.cjs` (PASS, 0 errors), and a live OpenViking promote → register → read-back sequence.

**Two real defects found and sealed (Foundry):**

1. **Tools screen showed a false OpenViking auth warning.** `loadWorkspace()`'s tail called the keyless `openvikingProbe()`, overwriting the config-aware `openvikingConfigProbe()` result from `loadOpenviking()` (it runs last, after several awaited calls). With a valid key configured, the card read "Reachable but the session inventory needs valid credentials (API key)" while the API returned `authNote: null`. Fix: `loadWorkspace()` delegates to `loadOpenviking()`. Regression test `tests/tools-openviking.test.tsx`. PR #52 → `7fcf841`.
2. **Approvals panel dropped an unmatched verdict.** 6767 answers 202 with `matched:false` (unknown/tombstoned id); the main process turns that into `success:false`, but `ApprovalsPanel` only checked `result.success && result.auditError` and reloaded — the row vanished with no explanation. Fix: render the failure (`role="alert"`), leave the inbox untouched; thrown calls surfaced too. New `approvalResolveFailed` key in all 8 locales. Regression test in `tests/workspace-console.test.tsx`. PR #53 → `bdf8690`.

**Pin:** PR #54 → `fc699c9` pins the console to the published digest `sha-bdf8690@sha256:437ea03802a1dd0167d14443529b1bf77e4c39939f4b46773851159754bd28fa` (`compose.console.yaml`, `compose.stack.yaml`, three lock tests). Live stack recreated onto it; console healthy; `e2e-container.cjs` 44/44; `browser-smoke.cjs` PASS.

**Round-trip evidence (live, after recreate):**

- Contract fingerprint: 6767 manifest `sha256:49163937…` / 20 ops / `build_commit 95d6dae`; Foundry `workspaceProbe` → `contractDrift: none`.
- Audit correlation: Foundry `actionId` pairs with 6767 `requestId` on every audited write; live unmatched resolve → `success:false`, `matched:false`, `matchReason:"tombstoned"`, audit row `result:"failure"` with the same `requestId`.
- OpenViking: Tools card reads "Reachable — 0 sessions" (no auth warning); promote → `agentBundlePromote` created an editable session (`mcp_servers_editable: true`); register → 6767 session agent shows `openviking` HTTP MCP server with a redacted bearer; audit rows `bundle.promote` + `openviking.mcp.list` + `openviking.mcp.create` all success.
- Shell-injection / data-safety scan of the round-trip modules: no `shell: true` interpolation; action ids and request ids validated against `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$` on both sides.
- Enum completeness: `matched`/`matchReason` flow through `GovernanceResolveResult` → audit rows; `ApprovalsPanel` now branches on `result.success` (was a gap).

**6767 note (no code change):** `GET /v1/agents` intentionally returns built-in agents only (`session_id IS NULL`), so a session-scoped promoted agent is reachable via its session/agent id but does not appear in the agent picker list; `mcp_servers_editable` is `true` on the session agent. Not a regression — `builtin_agents.py` documents the filter.

**Test totals:** Foundry full suite 3197 passed / 9 skipped (after both fixes); 6767 focused round-trip tests 51 passed; 6767 `tests/deploy` 305 passed. Local Windows full-suite failures on 6767 are pre-existing environmental (tmux/PTY native terminal, `NoConsoleScreenBufferError`, CRLF on `hello.txt`, `os.geteuid` on Windows, a pre-existing local CLI token) — none in the round-trip modules.

**Deliberately not classified as defects (do not "fix" later):** profile-less lifecycle adoption fail-closed; 202/tombstone semantics for unmatched elicitation; `GET /v1/agents` excluding session-scoped agents; the keyless `openvikingProbe` capability itself (still valid as a stateless health probe — it is simply no longer used by the Tools screen).
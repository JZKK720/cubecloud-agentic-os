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

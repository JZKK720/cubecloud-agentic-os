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

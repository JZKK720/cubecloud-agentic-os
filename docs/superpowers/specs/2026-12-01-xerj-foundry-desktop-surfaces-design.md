# 2026-12-01 — Xerj and Helix Foundry desktop surfaces

> **Status:** APPROVED FOR PLANNING — the operator was unavailable to answer
> the architecture choice and explicitly authorized the pragmatic option.
> Builder review is complete; no implementation began before the design was
> settled.

## 1. Why this exists

The product already contains the Xerj probe/MCP registration path and a
complete Helix Foundry read client, managed-app adapter, compose definition,
and renderer screen. They are not usable as first-class desktop surfaces:

- Xerj appears only as an MCP one-click install. Its URL and authorization
  header are stored in `desktop.json`, but the renderer cannot edit them.
- Helix Foundry appears as a read-only status card on Tools.
- The dedicated Foundry screen exists, but no Runtime Hub card, lazy import,
  `RuntimePane`, or `Layout` branch renders it.
- `startFoundry` and `stopFoundry` already implement safe compose lifecycle,
  but no IPC/preload method exposes them.
- The standalone `cubecloud-foundry` compose project and joined
  `cubecloud-stack` project are implemented, but discovery is hard-coded to
  the standalone project and the joined project does not publish a loopback
  API port for the Electron host process.

The goal is to make both implementations honestly selectable and usable from
Agent Desktop without converting the console into a general Docker
orchestrator.

## 2. Goals

1. Add **Xerj** and **Helix Foundry** cards to Runtime Hub navigation.
2. Make the existing Foundry screen reachable and upgrade it to show:
   - standalone, joined-stack, stopped, no-Docker, or conflicting state;
   - inventory, connector kinds, and ontologies;
   - operator-gated Start/Stop/Refresh/Open UI actions where supported.
3. Expose Foundry's existing safe lifecycle helpers to the Electron preload.
   Start uses `compose up -d --wait`; Stop uses `compose stop`. Never run
   `down`, and never delete a volume.
4. Add a Xerj pane that can:
   - read the current public configuration;
   - set a base URL;
   - set or clear an authorization header;
   - probe health and inventory;
   - install or re-register the `xerj mcp` entry;
   - never return an existing secret to the renderer.
5. Detect both `cubecloud-foundry` and `cubecloud-stack`. The desktop may
   manage the standalone project; a joined project is attach-only.
6. Keep the browser console honest:
   - it can read Xerj/Foundry state when the backing service is reachable;
   - Electron-only Docker actions return an explicit `desktopOnly` outcome
     instead of pretending to start anything.
7. Preserve current `cc` compose behavior. The joined stack remains a separate
   operator deployment, not an automatic replacement for `cc`.
8. Leave all existing tests and IPC parity gates green and add focused tests
   for the new paths.

## 3. Non-goals

- Not installing Xerj from the internet or executing a remote installer from
  the renderer.
- Not starting Xerj automatically or embedding Xerj in the console image.
- Not making Xerj or Helix Foundry core chat runtimes.
- Not having Agent Desktop switch, migrate, or stop the existing `cc`
  console/Vector/Loki project.
- Not teaching the generic ManagedApp registry to own every external compose
  project.
- Not adding connector creation, ontology mutation, or other Foundry write
  operations.
- Not changing IronClaw/OpenClaw removal or the core runtime catalog.

## 4. Anti-goals

These outcomes count as failure even if the UI appears to work:

- A green Foundry card based only on an HTTP 200 from port 3000. The port is
  not identity; Docker project/image checks remain authoritative.
- A browser-shell Start button that returns a success-shaped fallback when the
  kernel has no Docker client.
- Returning or logging the existing Xerj or Foundry secret.
- Starting the joined `cubecloud-stack` while `cc` still owns port 6770.
- Stopping a joined project from the standalone sidecar pane.
- Running `docker compose down`, `down -v`, deleting volumes, or recreating
  Foundry secrets.
- Adding Foundry as a fourth chat runtime or reclassifying Xerj as one.

## 5. Constraints verified during recon

| Constraint | Current evidence |
|---|---|
| Foundry backend implementation already exists | `src/main/helix-foundry.ts`, `src/main/managed-apps/helix-foundry.ts` |
| Foundry renderer already exists | `screens/Foundry/Foundry.tsx` |
| Foundry is unreachable from navigation | `RuntimePane` and `Layout.tsx` contain no `foundry` view |
| Safe lifecycle functions already exist | `startFoundry` and `stopFoundry` use `up --wait` and `stop` |
| Standalone project is detectable | `inspectFoundry` filters `cubecloud-foundry` |
| Joined project is not detectable by the Electron host path | inspection is hard-coded to the standalone project |
| Joined REST API is not published to the Electron host | `compose.stack.yaml` maps console/site ports but not Foundry API 18081 |
| Joined console has a token mount and API 8081 override | `compose.stack.yaml` sets `FOUNDRY_API_PORT=8081` and `FOUNDRY_TOKEN_FILE` |
| Xerj config functions already exist | `loadXerjAppConfig` / `saveXerjAppConfig` own the `desktop.json` block |
| Xerj probe and MCP registration already exist | `xerj-probe.ts`, `registerXerjMcpServer` |
| Xerj secret cannot be returned wholesale | `configSchema` masks configured secrets as `"(set)"` |
| Generic ManagedApps UI is intentionally read-only | `ManagedAppsPanel.tsx` renders state only |
| Container renderer includes main sources but no Docker CLI | `console-backend/Dockerfile` copies `src/main` and installs SSH only |
| Port 3000 is contended on the target machine | live probe returned 200 from a foreign service; Foundry's port selection and Docker identity checks are load-bearing |

## 6. Approaches considered

### A. Attach-only wiring (rejected)

Add the Xerj and Foundry panes, but require the operator to start Foundry and
edit configuration outside Agent Desktop.

Trade-off: smallest change, but it does not solve the stated usability gap;
Xerj still cannot be configured in the product and Foundry still has no
operator lifecycle.

### B. Full stack orchestration (rejected)

Let Agent Desktop stop `cc`, start `cubecloud-stack`, move volumes, select an
observability mode, and switch ports from one UI.

Trade-off: would provide one button for everything, but it turns the desktop
into a compose migration manager, risks the active console, and makes
rollback/observability ownership ambiguous.

### C. Managed standalone + joined attach (chosen)

Agent Desktop owns only the standalone `cubecloud-foundry` compose project.
It can detect a joined `cubecloud-stack` and read it, but never starts or
stops that project. Xerj receives a focused connection editor and existing
MCP installer; its binary/node remains external.

Trade-off: one manual step remains for joined-stack operators, while the
common standalone path becomes fully usable and reversible.

### Builder-check decisions

1. **One running project beats stopped residue.** `compose stop` intentionally
   leaves containers, so project presence alone is not a conflict. A running
   standalone plus stopped joined containers resolves to standalone, and vice
   versa. Two running projects are a conflict. If both are stopped, the pane
   reports the known projects as stopped and does not infer which deployment
   the operator intends; Start remains available for standalone only.
2. **Xerj base URL is origin-only.** The existing probe normalizes to
   `scheme + host`, so the new form rejects paths, query strings, and
   fragments. This avoids persisting a value that the probe interprets
   differently from the MCP process.
3. **The joined console receives its browser-visible Foundry URL explicitly.**
   `compose.stack.yaml` sets `FOUNDRY_SITE_URL` to the loopback host URL using
   `FOUNDRY_PORT`. The renderer may open that URL; lack of this value means
   `canOpen` is false rather than inventing a port.

## 7. Design

### 7.1 Runtime Hub and navigation

- Extend `RuntimePane` in `RuntimeHub/catalog.ts` with `xerj` and `foundry`.
- Add both panes to the Knowledge group with existing icon/style patterns.
- Add lazy imports and render branches in `Layout.tsx`.
- Let the existing runtime-pin mechanism expose either pane on the rail.
- Keep the Tools summary cards. They remain fast status mirrors; clicking the
  dedicated card is the detailed/operator path.

### 7.2 Xerj pane

Create `screens/Xerj/Xerj.tsx`.

State:

- current base URL;
- `authConfigured: boolean`;
- secret input value, initially empty;
- probe state and last inventory result;
- MCP registration state.

Actions:

- **Save connection**:
  - validate that the URL is an `http`/`https` origin with no path, query, or
    fragment;
  - save `baseUrl`;
  - only update `authHeader` when the operator enters a value or explicitly
    chooses Clear;
  - return a public snapshot that never includes the stored secret.
- **Test connection**:
  - use the saved URL/auth inside the main process, so the renderer never
    needs the Authorization header;
  - show reachable/version/cluster/index count/auth degradation.
- **Install/re-register MCP**:
  - call the existing idempotent `registerXerjMcpServer`.
- **Open MCP screen**:
  - navigate through the existing Runtime Hub destination; no duplicate
    registry UI.

Main/preload additions:

- `xerj-config-read`;
- `xerj-config-save`;
- existing `xerj-probe`;
- existing `register-xerj-mcp`.

The console backend receives equivalent read/save/probe routes. Its runtime
uses the configured base URL verbatim; if a host Xerj endpoint is intended,
the operator uses `host.docker.internal` rather than container loopback.

### 7.3 Foundry discovery model

Extend `FoundryDiscovery` without breaking existing callers:

- `project`: active project name;
- `deployment`: `"standalone" | "joined" | "none" | "conflict"`;
- `siteUrl: string | null`;
- `apiUrl: string | null`;
- `canStart`, `canStop`, and `canOpen` booleans;
- existing `state`, `containers`, `imagePinned`, `detail`, `error`, and
  `scannedAt`.

Discovery rules:

1. Inspect `cubecloud-foundry` and `cubecloud-stack` independently.
2. If neither has running services, return stopped/none while retaining which
   stopped projects are known.
3. If exactly one project has running Foundry services, use it even when the
   other project has stopped containers.
4. If both have running Foundry services, return conflict and disable
   lifecycle actions.
5. For standalone, recover the published site URL from Docker's published
   ports. If unavailable, fall back to the last successfully used port saved
   in a `helixFoundry` block in `desktop.json`, never to a blind port-3000
   assumption.
6. For standalone, use REST port 18081.
7. For joined, publish loopback `18081:8081` in `compose.stack.yaml` so the
   Electron host path can read the same API. The console inside the pod still
   uses 8081.
8. Inside a joined browser console with no Docker CLI, probe the internal
   readiness endpoint and label digest verification as compose-assured rather
   than directly observed.

### 7.4 Foundry pane and lifecycle

Upgrade the existing `Foundry.tsx`:

- Keep the read-only workspace/ontology/connector inventory.
- Add a status header showing deployment mode, active project, pinned-image
  verification, and site/API endpoints.
- Add Start, Stop, Open UI, and Refresh actions.
- Start is available only for `none`/stopped standalone state in Electron.
- Stop is available only when the active project is standalone in Electron.
- A joined project never receives Start/Stop controls.
- Browser console Start/Stop is disabled with the exact reason.
- Stop always maps to the existing `compose stop` helper.
- After an action, re-run discovery and inventory; never report success from
  the command alone if the resulting project state is still wrong.

The generic `ManagedApp.lifecycle()` remains null, preserving the existing
fabric-attach registry contract. These controls are an explicit
operator-owned compose surface in the dedicated Foundry pane, not an
unattended managed-app capability.

Main/preload additions:

- `helix-foundry-start`;
- `helix-foundry-stop`;
- existing `helix-foundry-inspect`;
- existing `helix-foundry-inventory`;
- existing Foundry read APIs.

The generic bridge implements Start/Stop as an explicit desktop-only result.
It never shells out from the console container.

### 7.5 Joined compose attach

Update `compose.stack.yaml` to add:

- loopback `18081:8081` on the `pod` service;
- a stable comment documenting that this is for Electron host attach, while
  the console continues to use loopback 8081 inside the shared netns;
- `FOUNDRY_SITE_URL=http://127.0.0.1:${FOUNDRY_PORT:-3900}` for the console
  to expose as an operator-visible Open UI action;
- no new public non-loopback port.

Do not merge Vector/Loki into this file in this change. That is a separate
stack-composition decision.

### 7.6 Persistence and secrets

- Xerj public fields and the last successfully detected standalone Foundry
  port are stored in `HERMES_HOME/desktop.json` through their owned blocks.
- Add `helixFoundry` to the canonical managed config blocks.
- Xerj `authHeader` is write-only from the renderer:
  - read returns `authConfigured`;
  - save accepts a new value or `clearAuth`;
  - IPC responses never contain the existing header.
- Foundry site token remains main-process-only or read from the mounted
  joined-stack secret file; it is never placed in React state or returned
  through preload.

## 8. Test strategy

### Main process

Extend `tests/helix-foundry.test.ts`:

- detect standalone only;
- detect joined only;
- report both as conflict;
- recover the published site port;
- choose the correct site container for token reads;
- preserve `stop`-without-`down`;
- preserve the cold-pull timeout.

Extend Xerj tests:

- save base URL;
- preserve an existing secret when no replacement is provided;
- explicitly clear a secret;
- reject invalid URL schemes;
- never include an existing secret in a public config snapshot;
- registration/probe remains idempotent.

### IPC/preload

- Every new invoke has one main handler.
- Runtime `HermesAPI` type declarations match.
- Console bridge classifies lifecycle actions as desktop-only.
- Dispatch-table/route-map/IPC audit remains green.

### Renderer

- Runtime catalog exposes `xerj` and `foundry` cards.
- Layout imports/renders both panes and supports pinning.
- Xerj pane renders current public config, validates, probes, and installs MCP.
- Foundry pane renders standalone running/stopped, joined attach-only,
  conflict, and no-Docker states.
- Start/Stop buttons never appear for joined mode.
- Secrets never appear in the DOM.

### End-to-end

- Unit/type/full Vitest.
- Container smoke to ensure no Electron/Docker action breaks the kernel.
- Electron UI smoke:
  - open Runtime, select Xerj, save/test/install;
  - start standalone Foundry on a free port;
  - refresh, inventory, open UI;
  - stop and verify volumes survive;
  - render joined/attached state when `compose.stack.yaml` is active.
- Repo gates: i18n, doc-pair, mojibake, skill counts, `git diff --check`.

## 9. Implementation boundaries

Expected touch points:

- `agent-desktop/src/main/helix-foundry.ts`
- `agent-desktop/src/main/managed-apps/helix-foundry.ts`
- `agent-desktop/src/main/managed-apps/config-blocks.ts`
- `agent-desktop/src/main/managed-apps/tools.ts`
- `agent-desktop/src/main/index.ts`
- `agent-desktop/src/preload/index.ts`
- `agent-desktop/src/preload/index.d.ts`
- `agent-desktop/console-backend/generic-bridge.ts`
- `agent-desktop/console-backend/dispatch-table.json`
- Runtime Hub catalog and `Layout.tsx`
- existing `Foundry.tsx`
- new `Xerj.tsx`
- focused main, preload, and renderer tests
- `compose.stack.yaml`
- i18n key files and directly related operator docs

## 10. Risks and responses

| Risk | Response |
|---|---|
| The browser shell cannot start Docker | Return an explicit desktop-only outcome and hide/disable the action with a reason |
| Both compose projects exist | Fail closed with conflict; do not start or stop either |
| 3000 belongs to another app | Determine identity from Docker project and digest; choose/persist a free port |
| Secret leakage | Main-process-only secret reads; public DTOs carry booleans/masks only |
| Joined stack lacks a host API route | Publish only `127.0.0.1:18081:8081` |
| Compose stop loses state | Use `stop`, never `down` or volume deletion |
| Renderer route drift | Add catalog/layout/preload/dispatch-table tests and run full parity gates |

## 11. Approval and next step

The chosen implementation is **managed standalone sidecar + joined attach**.
After builder review, the next step is a bite-sized implementation plan with
verification after each independently green task.

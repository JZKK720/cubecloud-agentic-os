# Xerj and Helix Foundry desktop surfaces

## Overview

Make Xerj and Helix Foundry first-class Runtime Hub panes. Xerj gains a
secret-safe connection editor, probe, and MCP registration flow; Helix
Foundry gains safe standalone compose lifecycle plus read-only attachment to a
joined `cubecloud-stack`. The existing `cc` console/Vector/Loki deployment
remains unchanged.

The design of record is
`docs/superpowers/specs/2026-12-01-xerj-foundry-desktop-surfaces-design.md`.

## Tasks

### Task 1: Add a green navigation skeleton for Xerj and Foundry
**Estimate:** 5 minutes

**Files:**
- Create: `agent-desktop/src/renderer/src/screens/Xerj/Xerj.tsx`
- Modify: `agent-desktop/src/renderer/src/screens/RuntimeHub/catalog.ts`
- Modify: `agent-desktop/src/renderer/src/screens/Layout/Layout.tsx`
- Modify: `agent-desktop/src/renderer/src/screens/Layout/Layout.test.tsx`

**Step 1: Add the regression test**

In `Layout.test.tsx`, add a catalog/navigation assertion:

```tsx
import { RUNTIME_CARDS } from "../RuntimeHub/catalog";

it("exposes Xerj and Helix Foundry through the Runtime Hub", () => {
  expect(RUNTIME_CARDS.map((card) => card.view)).toEqual(
    expect.arrayContaining(["xerj", "foundry"]),
  );
});
```

Run:

```powershell
cd agent-desktop
npm.cmd exec vitest run src/renderer/src/screens/Layout/Layout.test.tsx
```

Expected before implementation: one failure because neither view exists.

**Step 2: Create the no-op Xerj pane**

Create `screens/Xerj/Xerj.tsx`:

```tsx
export default function Xerj(): React.JSX.Element {
  return (
    <div className="screen xerj-root" data-testid="xerj-pane">
      <header className="xerj-header">
        <h1>Xerj</h1>
      </header>
    </div>
  );
}
```

Add `xerj` and `foundry` to the `RuntimePane` union. Add both to the
Knowledge group:

```ts
{ view: "xerj", icon: Database, titleKey: "xerj", descKey: "xerjDesc" },
{ view: "foundry", icon: Database, titleKey: "foundry", descKey: "foundryDesc" },
```

Use the existing icon set without introducing a dependency.

In `Layout.tsx`:

- lazy-import `Xerj.tsx`;
- lazy-import the existing `Foundry.tsx`;
- add both values to `View`;
- render each pane behind `visitedViews.has(...)`;
- preserve the existing pin and `goTo` behavior.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run src/renderer/src/screens/Layout/Layout.test.tsx
npm run typecheck
```

Expected: layout test passes and TypeScript reports no errors.

**Step 4: Commit**

```powershell
git add agent-desktop/src/renderer/src/screens/Xerj/Xerj.tsx agent-desktop/src/renderer/src/screens/RuntimeHub/catalog.ts agent-desktop/src/renderer/src/screens/Layout/Layout.tsx agent-desktop/src/renderer/src/screens/Layout/Layout.test.tsx
git commit -m "feat(runtime): expose Xerj and Foundry panes" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Define and implement standalone/joined Foundry selection
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/tests/helix-foundry.test.ts`
- Modify: `agent-desktop/src/main/helix-foundry.ts`

**Step 1: Add the failing cases**

Add Docker fixtures for:

```ts
const STANDALONE_PROJECT = "cubecloud-foundry";
const JOINED_PROJECT = "cubecloud-stack";
```

Add tests that assert:

- standalone-only running resolves to `deployment: "standalone"`;
- joined-only running resolves `project: "cubecloud-stack"` and
  `deployment: "joined"`.

**Step 2: Add the public shape and one-of-two implementation**

Compile the tests against this result shape:

```ts
type FoundryDeployment =
  | "standalone"
  | "joined"
  | "none"
  | "conflict";

interface FoundryDiscovery {
  deployment: FoundryDeployment;
  siteUrl: string | null;
  apiUrl: string | null;
  canStart: boolean;
  canStop: boolean;
  canOpen: boolean;
  knownProjects: string[];
}
```

In `helix-foundry.ts`, retain:

```ts
export const FOUNDRY_COMPOSE_PROJECT = "cubecloud-foundry";
export const FOUNDRY_JOINED_COMPOSE_PROJECT = "cubecloud-stack";
```

Inspect both project labels independently and choose a single running project.
Keep `state`, `containers`, `imagePinned`, `detail`, `error`, and `scannedAt`.

**Step 3: Verify green**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/helix-foundry.test.ts
```

Expected: one-project standalone and joined discovery pass.

**Step 4: Commit**

Commit the focused test and implementation together:

```powershell
git add agent-desktop/tests/helix-foundry.test.ts agent-desktop/src/main/helix-foundry.ts
git commit -m "feat(foundry): select standalone or joined project" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Handle stopped residue and dual-running Foundry conflicts
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/tests/helix-foundry.test.ts`
- Modify: `agent-desktop/src/main/helix-foundry.ts`
- Modify: `agent-desktop/src/main/managed-apps/helix-foundry.ts`

**Step 1: Add failing conflict/residue cases**

Add tests that assert:

- standalone running + joined stopped resolves to standalone;
- joined running + standalone stopped resolves to joined;
- both running resolves to `deployment: "conflict"`;
- a stopped project never creates a conflict by itself.

**Step 2: Resolve the state machine**

Use this decision table in `inspectFoundry`:

| Running standalone | Running joined | Result |
|---|---|---|
| no | no | none/stopped; retain known projects |
| yes | no | standalone |
| no | yes | joined |
| yes | yes | conflict; all lifecycle actions disabled |

Keep stopped container residue visible in `knownProjects`, but never let it
override a single running project.

**Step 3: Preserve the joined no-Docker probe**

When the Docker client is absent and internal readiness succeeds, return:

```ts
deployment: "joined"
project: FOUNDRY_JOINED_COMPOSE_PROJECT
canStart: false
canStop: false
canOpen: Boolean(process.env.FOUNDRY_SITE_URL)
```

Use `FOUNDRY_SITE_URL` only for `siteUrl`; do not infer it.

**Step 4: Verify green**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/helix-foundry.test.ts tests/managed-apps.test.ts
npm run typecheck
```

Expected: all focused tests pass and the managed-app roster remains capability
honest.

**Step 5: Commit**

```powershell
git add agent-desktop/tests/helix-foundry.test.ts agent-desktop/src/main/helix-foundry.ts agent-desktop/src/main/managed-apps/helix-foundry.ts
git commit -m "feat(foundry): resolve stopped and conflicting projects" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Recover Foundry URLs and the correct site token
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/tests/helix-foundry.test.ts`
- Modify: `agent-desktop/tests/managed-apps.test.ts`
- Modify: `agent-desktop/src/main/helix-foundry.ts`
- Modify: `agent-desktop/src/main/managed-apps/config-blocks.ts`

**Step 1: Add failing URL/token tests**

Add fixture rows with `Ports` values and assert:

```ts
expect(result.siteUrl).toBe("http://127.0.0.1:3900");
expect(result.apiUrl).toBe("http://127.0.0.1:18081");
```

Add token-selection tests:

- standalone -> `cubecloud-foundry-site-1`;
- joined -> `cubecloud-stack-site-1`;
- `FOUNDRY_TOKEN_FILE` still takes precedence and makes no Docker call.

**Step 2: Implement extraction**

Parse only loopback-published ports from Docker's `Ports` text. Extract the host
port for container port `3000/tcp`. Never infer `imagePinned`, project, or
identity from the listening port.

Persist the last successful standalone port through a `helixFoundry` managed
config block. If Docker's port is unavailable:

```ts
const saved = readAppBlock<HelixFoundryStoredConfig>("helixFoundry");
const siteUrl = saved?.sitePort
  ? `http://127.0.0.1:${saved.sitePort}`
  : null;
```

Add `"helixFoundry"` to `MANAGED_APP_CONFIG_BLOCKS`. Change `readSiteToken` to
accept an optional project or discover the active project, then select the
matching site container (`cubecloud-foundry-site-1` or
`cubecloud-stack-site-1`) when `FOUNDRY_TOKEN_FILE` is absent. Do not cache the
token.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/helix-foundry.test.ts
npm run typecheck
```

Expected: URL/token tests pass and no secret appears in a returned discovery.

**Step 4: Commit**

```powershell
git add agent-desktop/tests/helix-foundry.test.ts agent-desktop/tests/managed-apps.test.ts agent-desktop/src/main/helix-foundry.ts agent-desktop/src/main/managed-apps/config-blocks.ts
git commit -m "feat(foundry): recover site URL and project token" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: Expose Foundry lifecycle through a strict desktop IPC boundary
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/src/main/index.ts`
- Modify: `agent-desktop/src/preload/index.ts`
- Modify: `agent-desktop/src/preload/index.d.ts`
- Modify: `agent-desktop/console-backend/generic-bridge.ts`
- Modify: `agent-desktop/tests/ipc-handlers.test.ts`
- Modify: `agent-desktop/tests/preload-api-surface.test.ts`

**Step 1: Add failing API assertions**

Add:

```ts
expect(preloadMethods).toContain("helixFoundryStart");
expect(preloadMethods).toContain("helixFoundryStop");
expect(typeMethods).toContain("helixFoundryStart");
expect(typeMethods).toContain("helixFoundryStop");
```

**Step 2: Implement Electron handlers**

Register:

```ts
ipcMain.handle("helix-foundry-start", async () => startFoundry());
ipcMain.handle("helix-foundry-stop", async () => stopFoundry());
```

Expose corresponding preload methods with the existing `{ ok, detail, error? }`
outcome type.

Do not accept an arbitrary compose file, command, project, or URL from the
renderer.

**Step 3: Make the console bridge honest**

In `generic-bridge.ts`, both channels return:

```ts
{
  ok: false,
  desktopOnly: true,
  error: "Foundry lifecycle requires the Agent Desktop process with Docker access"
}
```

Do not spawn Docker in the container.

**Step 4: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/ipc-handlers.test.ts tests/preload-api-surface.test.ts tests/helix-foundry.test.ts
npm run typecheck
```

Expected: parity tests pass and no unhandled invoke is introduced.

**Step 5: Commit**

```powershell
git add agent-desktop/src/main/index.ts agent-desktop/src/preload/index.ts agent-desktop/src/preload/index.d.ts agent-desktop/console-backend/generic-bridge.ts agent-desktop/tests/ipc-handlers.test.ts agent-desktop/tests/preload-api-surface.test.ts
git commit -m "feat(foundry): expose operator-gated lifecycle IPC" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Add the Xerj public config boundary
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/src/main/managed-apps/tools.ts`
- Modify: `agent-desktop/tests/managed-apps.test.ts`
- Modify: `agent-desktop/tests/installer-mcp-mutate.test.ts`

**Step 1: Add failing config tests**

Test:

```ts
readXerjPublicConfig() === {
  baseUrl: "http://127.0.0.1:9200",
  authConfigured: false,
};
```

Then save:

- a valid origin;
- an invalid protocol;
- a path/query/fragment;
- a new secret;
- an omitted secret that preserves the old value;
- `clearAuth: true` that clears it.

Assert the public result never contains `authHeader`.

**Step 2: Implement**

Export:

```ts
export interface XerjPublicConfig {
  baseUrl: string;
  authConfigured: boolean;
}

export interface XerjConfigPatch {
  baseUrl?: string;
  authHeader?: string;
  clearAuth?: boolean;
}

export function readXerjPublicConfig(): XerjPublicConfig;
export function saveXerjPublicConfig(
  patch: XerjConfigPatch,
): { ok: boolean; config?: XerjPublicConfig; error?: string };
```

Normalize the URL with `normalizeXerjBaseUrl`. Before writing, reject the
raw URL when it has a pathname other than `/`, a search string, or a hash.
Preserve the secret unless replacement/clear was explicit.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/managed-apps.test.ts tests/installer-mcp-mutate.test.ts tests/xerj-probe.test.ts
npm run typecheck
```

Expected: config and registration tests pass with no secret in public output.

**Step 4: Commit**

```powershell
git add agent-desktop/src/main/managed-apps/tools.ts agent-desktop/tests/managed-apps.test.ts agent-desktop/tests/installer-mcp-mutate.test.ts
git commit -m "feat(xerj): add secret-safe public config" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 7: Expose Xerj config through main, preload, and kernel
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/src/main/index.ts`
- Modify: `agent-desktop/src/preload/index.ts`
- Modify: `agent-desktop/src/preload/index.d.ts`
- Modify: `agent-desktop/console-backend/generic-bridge.ts`
- Modify: `agent-desktop/tests/ipc-handlers.test.ts`
- Modify: `agent-desktop/tests/preload-api-surface.test.ts`

**Step 1: Add failing API assertions**

Assert `xerjConfigRead` and `xerjConfigSave` exist in preload and type
declarations.

**Step 2: Implement handlers**

Register:

```ts
ipcMain.handle("xerj-config-read", () => readXerjPublicConfig());
ipcMain.handle("xerj-config-save", (_event, patch) =>
  saveXerjPublicConfig(validateXerjPatchInput(patch)),
);
```

Validate the IPC object at the main-process boundary. Accept only `baseUrl`,
`authHeader`, and `clearAuth`; do not use an arbitrary object cast as trusted
input.

Add bridge cases that call the same helper functions. The secret remains only
in the main/kernel process.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/ipc-handlers.test.ts tests/preload-api-surface.test.ts tests/xerj-probe.test.ts
npm run typecheck
```

Expected: no main/preload mismatch and no type surface drift.

**Step 4: Commit**

```powershell
git add agent-desktop/src/main/index.ts agent-desktop/src/preload/index.ts agent-desktop/src/preload/index.d.ts agent-desktop/console-backend/generic-bridge.ts agent-desktop/tests/ipc-handlers.test.ts agent-desktop/tests/preload-api-surface.test.ts
git commit -m "feat(xerj): expose secret-safe connection IPC" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 8: Build the Xerj operator pane
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/src/renderer/src/screens/Xerj/Xerj.tsx`
- Create: `agent-desktop/src/renderer/src/screens/Xerj/Xerj.test.tsx`
- Modify: `agent-desktop/src/renderer/src/screens/Layout/Layout.tsx`

**Step 1: Add UI behavior tests**

Cover:

- public config loads without an auth value;
- invalid URL shows an inline error and does not call save;
- a valid URL + new auth value calls `xerjConfigSave`;
- leaving auth empty preserves the saved secret;
- Test connection renders reachable/unreachable inventory;
- Install calls `registerXerjMcp`.

**Step 2: Implement the pane**

Implement these visible sections:

1. connection status and last scan time;
2. base URL input;
3. authorization-header password input with a Clear saved auth action;
4. Save and Test buttons;
5. result rows for version, cluster status, index count, and auth note;
6. Install/re-register MCP action;
7. a button that calls the Runtime Hub navigation callback for `mcp`.

Use the component signature:

```tsx
export default function Xerj(props: {
  onOpenMcp?: () => void;
}): React.JSX.Element
```

In `Layout.tsx`, render:

```tsx
<Xerj onOpenMcp={() => goTo("mcp")} />
```

Never set the saved secret into component state or render it.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run src/renderer/src/screens/Xerj/Xerj.test.tsx
npm run typecheck
```

Expected: every action path passes and no rendered text contains the saved
secret fixture.

**Step 4: Commit**

```powershell
git add agent-desktop/src/renderer/src/screens/Xerj/Xerj.tsx agent-desktop/src/renderer/src/screens/Xerj/Xerj.test.tsx
git commit -m "feat(xerj): add operator connection pane" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 9: Upgrade the Foundry pane with safe operator controls
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/src/renderer/src/screens/Foundry/Foundry.tsx`
- Create: `agent-desktop/src/renderer/src/screens/Foundry/Foundry.test.tsx`

**Step 1: Add UI state tests**

Add cases for:

- standalone running -> Stop and Open UI visible;
- standalone stopped -> Start visible;
- joined running -> no Start/Stop, attach-only label;
- conflict -> all lifecycle actions disabled, no false running claim;
- no Docker -> exact reason;
- `desktopOnly` action -> explicit limitation message.

**Step 2: Implement**

Keep the existing workspace, ontology, and connector lists. Add:

- `loadDiscovery` calling `helixFoundryInspect`;
- conditional `helixFoundryInventory`;
- `start`, `stop`, `openExternal`, and refresh handlers;
- a state header showing deployment/project/image pin/site URL/API URL;
- Start/Stop only when `canStart`/`canStop`;
- Open only when `canOpen` and `siteUrl`.

After Start or Stop:

```ts
const result = await action();
setActionError(result.ok ? null : result.error ?? result.detail);
await refresh();
```

Never treat the action response alone as the final state.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run src/renderer/src/screens/Foundry/Foundry.test.tsx
npm run typecheck
```

Expected: all five state modes render honestly and action refreshes are
observed.

**Step 4: Commit**

```powershell
git add agent-desktop/src/renderer/src/screens/Foundry/Foundry.tsx agent-desktop/src/renderer/src/screens/Foundry/Foundry.test.tsx
git commit -m "feat(foundry): add lifecycle and attach controls" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 10: Publish the joined Foundry attach endpoints
**Estimate:** 5 minutes

**Files:**
- Modify: `compose.stack.yaml`

**Step 1: Add the loopback API mapping**

In the `pod` service, add:

```yaml
ports:
  - "127.0.0.1:8333:8333"
  - "127.0.0.1:18081:8081"
  - "127.0.0.1:${CONSOLE_PORT:-6770}:6770"
```

Keep the existing console and site ports loopback-only.

**Step 2: Publish the browser-visible site URL**

In the `console-backend` environment:

```yaml
FOUNDRY_SITE_URL: http://127.0.0.1:${FOUNDRY_PORT:-3900}
```

Keep the existing `FOUNDRY_API_PORT=8081` and mounted token for the joined
container path.

**Step 3: Verify**

```powershell
docker compose -f compose.stack.yaml config --quiet
docker compose -f compose.stack.yaml config --format json |
  ConvertFrom-Json |
  Select-Object -ExpandProperty services |
  Select-Object -ExpandProperty pod
```

Expected: config validation exits 0, pod publishes loopback 18081, and no
0.0.0.0 Foundry API port exists.

**Step 4: Commit**

```powershell
git add compose.stack.yaml
git commit -m "fix(foundry): expose joined stack for desktop attach" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 11: Add Runtime Hub labels and localized operator states
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/src/shared/i18n/locales/*/runtime.ts`
- Modify: `agent-desktop/src/shared/i18n/locales/*/foundry.ts`
- Modify: `agent-desktop/src/shared/i18n/locales/*/tools.ts`
- Modify: `agent-desktop/src/shared/i18n/locales/en/xerj.ts`
- Create equivalents for the remaining seven locales, or add Xerj keys to the
  locale's existing `tools.ts` module if that is the established pattern.

**Step 1: Add English keys first**

Add keys for:

- `runtime.xerj`, `runtime.xerjDesc`, `runtime.foundry`,
  `runtime.foundryDesc`;
- Foundry standalone/joined/stopped/conflict/no-Docker;
- Foundry Start/Stop/Open/Refresh actions;
- Xerj connection/test/save/install/clear-auth/result labels.

**Step 2: Keep every locale key-complete**

Copy the English structure into all eight locale trees. Do not leave raw
dotted keys. A translated or clearly marked English fallback is acceptable
only where the file's existing convention does that.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/i18n-key-existence.test.ts
cd ..
node scripts/check-i18n-coverage.cjs --strict
node scripts/check-doc-pair.cjs
node scripts/check-mojibake.cjs
```

Expected: strict coverage is clean and mojibake finds no new debt.

**Step 4: Commit**

```powershell
git add agent-desktop/src/shared/i18n/locales
git commit -m "feat(i18n): label Xerj and Foundry surfaces" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 12: Regenerate kernel routing artifacts safely
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/console-backend/dispatch-table.json`
- Modify: `agent-desktop/console-backend/generated-route-map.json`
- Modify: `agent-desktop/console-backend/ipc-channels.txt` if the generator owns it
- Modify: `agent-desktop/tests/console-backend-artifacts.test.ts`

**Step 1: Add artifact assertions**

Assert the generated route map contains:

- `xerjConfigRead`;
- `xerjConfigSave`;
- `helixFoundryStart`;
- `helixFoundryStop`.

**Step 2: Run and validate the generator**

First run the existing extraction/parity commands:

```powershell
cd agent-desktop
node console-backend/extract-dispatch-table.cjs
node console-backend/parity-check-v2.cjs
```

Do not keep generator output if parity fails. If it fails, hand-edit only the
new entries to match the existing preload method/channel pattern and preserve
all pre-existing capabilities.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/console-backend-artifacts.test.ts tests/console-managed-apps-seed.test.ts
```

Expected: all four routes are present and no previously seeded route is lost.

**Step 4: Commit**

```powershell
git add agent-desktop/console-backend agent-desktop/tests/console-backend-artifacts.test.ts
git commit -m "chore(kernel): register Xerj and Foundry control routes" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 13: Run the focused operator smoke
**Estimate:** 5 minutes

**Files:**
- Modify only if the smoke exposes a real defect.

**Step 1: Verify the Electron control path**

Start the desktop dev process with the normal local task and verify:

1. Runtime Hub shows Xerj and Helix Foundry.
2. Xerj saves a test URL, preserves/clears the masked secret, probes, and
   re-registers MCP.
3. Foundry's Start action selects a free port and starts only
   `cubecloud-foundry`.
4. Foundry renders ontologies/connectors when the stack is healthy.
5. Open UI opens the discovered loopback URL.
6. Stop leaves volumes and secrets intact.

**Step 2: Verify joined attach**

With the active `cc` stack stopped:

```powershell
docker compose -f compose.stack.yaml -p cubecloud-stack up -d --wait
```

Verify:

- `127.0.0.1:18081` is loopback-only;
- the Electron pane reports `deployment: joined`;
- Start/Stop is hidden;
- Foundry inventory renders;
- Open UI resolves to `127.0.0.1:3900`.

Stop the joined project without `down`, then restore the normal `cc`
console/Vector/Loki stack.

**Step 3: Run automated gates**

From repo root:

```powershell
npm run typecheck
npm run test --workspace cubecloud-agent-desktop
node scripts/check-i18n-coverage.cjs --strict
node scripts/check-doc-pair.cjs
node scripts/check-mojibake.cjs
git diff --check
```

Expected:

- at least one test file and at least one test run;
- 0 failures;
- all parity/locale/mojibake gates clean.

**Step 4: Commit any test-only repair**

```powershell
git add -A
git commit -m "test(runtime): verify Xerj and Foundry operator flows" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

If there are no repairs, do not create an empty commit.

---

### Task 14: Document the supported operator paths
**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/README.md`
- Modify: `agent-desktop/README.zh-CN.md`
- Modify: `README.i18n.md`
- Modify: `docs/RETIRED_AND_LEGACY.md` if this replaces a documented
  operator-only state

**Step 1: Update only product instructions**

Document:

- `Runtime → Xerj` configuration/probe/MCP install;
- `Runtime → Helix Foundry` standalone Start/Stop/Open;
- `compose.stack.yaml` as joined attach mode;
- the `cc` stack as separate from joined mode;
- Xerj and Foundry as support surfaces, not chat runtimes.

Do not claim automatic Xerj installation or joined-stack lifecycle.

**Step 2: Verify docs**

```powershell
node scripts/check-doc-pair.cjs
node scripts/check-i18n-coverage.cjs --strict
node scripts/check-mojibake.cjs
git diff --check
```

Expected: all documentation gates are clean.

**Step 3: Commit**

```powershell
git add agent-desktop/README.md agent-desktop/README.zh-CN.md README.i18n.md docs/RETIRED_AND_LEGACY.md
git commit -m "docs(runtime): explain Xerj and Foundry operator flows" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 15: Review the new IPC, secret, and compose boundary
**Estimate:** 5 minutes

**Files:**
- Modify only to resolve review findings.

**Step 1: Run the security review**

Run the repository's `security-review` workflow against the complete diff,
with focus on:

- Xerj authorization-header storage and IPC return shapes;
- Foundry token reads;
- the new compose lifecycle IPC;
- loopback-only `18081` exposure;
- renderer-origin and external-open behavior.

**Step 2: Fix material findings**

Resolve every Critical and High finding. If a Medium finding is intentionally
accepted, document the reason in the task report and add a regression test
where behavior can be asserted.

**Step 3: Verify**

```powershell
npm run typecheck
npm run test --workspace cubecloud-agent-desktop
git diff --check
```

Expected: 0 failures and no unresolved Critical/High security findings.

**Step 4: Commit**

```powershell
git add -A
git commit -m "fix(runtime): harden Xerj and Foundry surfaces" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

If review required no changes, do not create an empty commit.

---

### Task 16: Run the end-to-end acceptance gate
**Estimate:** 5 minutes

**Files:**
- No planned source edits.

**Step 1: Build and test the exact final tree**

```powershell
npm run typecheck
npm run test --workspace cubecloud-agent-desktop
npm run build
node agent-desktop/scripts/audit-smoke-safe.cjs
```

**Step 2: Verify the active container stack**

```powershell
docker compose -p cc -f compose.console.yaml -f compose.observability.yaml up -d
docker compose -p cc -f compose.console.yaml -f compose.observability.yaml ps
curl.exe -fsS http://127.0.0.1:6770/health
curl.exe -fsS http://127.0.0.1:9598/health
```

Expected: console, Vector, and Loki are healthy; `/health` reports the current
source revision; Xerj/Foundry route names are present.

**Step 3: Confirm repository state**

```powershell
git status --short --branch
git diff --check
```

Expected: clean working tree, no whitespace errors, and `main`/`origin/main`
matching once the task commits are pushed.

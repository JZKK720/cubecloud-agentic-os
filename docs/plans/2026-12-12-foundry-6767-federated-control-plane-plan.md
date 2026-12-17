# Foundry + 6767 Federated Control Plane UI Plan

> Status: awaiting operator approval before implementation
> Date: 2026-12-12
> Scope: Cubecloud Agentic OS, cubecloud-agent, and the existing UI at AI Workspace

## Overview

Evolve the existing AI Workspace screen into an operator control plane that makes
ownership, authority, contract health, and auditability visible before exposing
any new action. The implementation keeps cubecloud-agent at port 6767 as the
owner of sessions and execution, while Cubecloud Foundry remains the operator
seat for shared configuration, approvals, policy, and explicitly adopted
lifecycle control.

The first shipping slice is read-only. It adds the 6767 control manifest,
generated OpenAPI contract client, ownership ledger, capability matrix, and
contract-health UI without adding a generic mutation proxy. Later slices add
method-scoped auth, optional managed-compose adoption, a read-only Helix Foundry
MCP broker, and correlated audit history.

## Working roots

- Foundry repository:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os`
- 6767 repository:
  `D:\users\joeyzh\github-pr\cubecloud-agent`

## Product and design read

Reading this as a trust-first operator dashboard for technical and enterprise
admins, with a restrained dark-tech control-room language. Preserve the current
Cubecloud visual system and component vocabulary.

- Design variance: 4
- Motion intensity: 2
- Visual density: 7
- Accent: existing Cubecloud `--accent-text`
- Surfaces: existing semantic `--bg-*`, `--text-*`, `--border-*`, and
  `--radius-*` tokens
- Motion: state feedback only; no ambient animation
- Accessibility: WCAG AA, keyboard-first, `320px` minimum width
- Copy: plain operator language; no em dash; no "full control" claims

The UI must always answer four questions:

1. What service is connected?
2. Who owns this state?
3. What scope does Foundry hold?
4. What action created the visible state?

## UX direction

Keep the AI Workspace screen's route and primary navigation stable. Extend its
internal information architecture:

1. **Overview**
   - Reachability and version
   - Deployment identity and build
   - Auth mode
   - Lifecycle owner
   - Hermes runtime target
   - Workspace identity
   - Contract/live-spec health
2. **Access**
   - Existing device-grant identity flow
   - Granted and missing scopes
   - Method-level capability matrix
   - Consent and expiry
3. **Sessions and agents**
   - Existing read-only inventory
   - Owner labels and runner/host state
4. **Policies and approvals**
   - Existing governance views
   - Explicit approval owner and scope
5. **Lifecycle**
   - External attach
   - Local CLI
   - Managed Compose adoption
   - Start/stop only when adoption is proven
6. **Integrations**
   - Helix Foundry inventory
   - Read-only MCP broker state
   - Per-session registration status
7. **Audit**
   - Foundry action ID
   - 6767 request ID
   - Actor, target, scope, result, timestamp

The Overview is a dense ownership ledger, not a card wall. The new panels use
grouped rows, semantic status labels, and an existing action button. They do
not use generic metric cards, gradients, glass, or decorative status dots.

## Contract decisions

### 6767 control manifest

Add one read-only endpoint:

```text
GET /v1/control/manifest
```

Response properties:

```json
{
  "schema_version": 1,
  "server": {
    "name": "cubecloud-agent",
    "version": "0.18.17",
    "build_commit": "abcdef",
    "deployment_id": "cubecloud-agent-full"
  },
  "auth": {
    "enabled": false,
    "mode": "single-user",
    "delegated_scopes": []
  },
  "workspace": {
    "id": "stable-nonsecret-id",
    "label": "cubecloud-workspace"
  },
  "runtime": {
    "provider": "hermes",
    "base_url": "http://host.docker.internal:8642"
  },
  "lifecycle": {
    "owner": "docker-compose",
    "mode": "external-attach",
    "compose_project": "cubecloud-agent-full",
    "adoptable": true
  },
  "contract": {
    "openapi_version": "3.2.0",
    "openapi_hash": "sha256:...",
    "operation_count": 157
  },
  "capabilities": []
}
```

Rules:

- Never return credentials, token contents, full private filesystem paths,
  database URLs, or raw environment dumps.
- `deployment_id`, lifecycle mode, and compose project are explicit deployment
  configuration, not guessed from a container name.
- In local single-user mode the manifest remains read-only and available.
- In multi-user mode the manifest requires `console.read`.

### Generated client contract

The agent desktop consumes a checked-in generated operation registry. No route
string may be hand-typed in `cubecloud-agent-*.ts` for a route represented in
OpenAPI.

Generated file:

```text
agent-desktop/src/shared/workspace-contract.generated.ts
```

The generated registry exports:

```ts
export type WorkspaceOperation =
  | "controlManifest"
  | "listAgents"
  | "listSessions"
  | "listGovernanceSurfaces";

export interface WorkspaceOperationDefinition {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  scopes: readonly string[];
  readOnly: boolean;
}
```

### Delegated scopes

The existing delegated scope becomes method-aware:

| Scope | Allowed operations |
|---|---|
| `console.read` | health, info, manifest, runtime stack status |
| `workspace.sessions.read` | session list, snapshot, items |
| `workspace.agents.read` | agents, harnesses, runner status |
| `workspace.governance.read` | policies, registry, scheduled tasks, sharing |
| `workspace.governance.resolve` | resource-scoped elicitation verdict only |
| `workspace.mcp.manage` | explicit session-agent MCP registration only |
| `workspace.bundle.promote` | explicit one-way bundle promotion only |

Legacy `sessions` scope remains a compatibility alias for existing approved
clients. New Foundry grants request only the scopes above. The server must fail
closed on method/path/scope mismatch.

### Lifecycle modes

```ts
type WorkspaceLifecycleMode =
  | "external-attach"
  | "local-cli"
  | "managed-compose";

type WorkspaceLifecycleAction =
  | "inspect"
  | "adopt"
  | "start"
  | "stop"
  | "restart";
```

- Browser kernel at 6770: inspect only.
- Electron main process: may inspect and execute adopted local deployments.
- Operator CLI: authoritative owner for managed Compose transitions.
- No Docker socket is exposed to the renderer or browser kernel.
- Adoption requires compose path, exact project name, expected services,
  expected image references, and operator confirmation.

### Helix Foundry MCP broker

Create a narrow broker with three read-only tools:

```text
foundry_list_workspaces
foundry_list_ontologies
foundry_list_connector_kinds
```

The broker:

- keeps the Helix token in the main process;
- rejects arbitrary URL/path arguments;
- accepts a fixed workspace ID only after inventory validation;
- returns normalized inventory, never token or raw secret data;
- is bound loopback-only;
- is registered in a 6767 session only after explicit operator approval.

### Audit correlation

Every Foundry-initiated write or lifecycle action records:

```json
{
  "action_id": "uuid",
  "request_id": "uuid-or-null",
  "actor": "local-operator",
  "deployment_id": "cubecloud-agent-full",
  "action": "governance.resolve",
  "scope": "workspace.governance.resolve",
  "target": "session:...",
  "result": "success",
  "timestamp": "ISO-8601"
}
```

Foundry sends `X-Cubecloud-Action-Id` on 6767 mutations. 6767 validates its
shape, echoes it, logs it with `X-Request-Id`, and returns request IDs through
the existing stable result shapes. Secrets and message contents are never
logged.

## Not doing

- No merged chat lane.
- No generic proxy to all 6767 operations.
- No direct 6767 database or filesystem store access.
- No shared memory database or session cache.
- No direct Helix database access from 6767.
- No Docker socket in the 6770 browser kernel.
- No automatic two-way skill or agent synchronization.
- No live rewrite of 6767 `config.yaml`.
- No start/stop button for a Docker project that Foundry did not adopt.

## Dependency order

1. Manifest contract and server test.
2. Generated OpenAPI contract and client drift test.
3. Read-only Workspace Overview UI.
4. Method-scoped delegated auth.
5. Access and capability UI.
6. Explicit managed-compose adoption.
7. Lifecycle UI with truthful browser degradation.
8. Read-only Helix MCP broker.
9. Per-session MCP registration and integration UI.
10. Audit correlation and audit timeline.
11. Full responsive, accessibility, security, and live smoke gates.

## Tasks

### Task 1: Write the failing control-manifest server test

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agent\tests\server\test_control_manifest.py`

**Step 1: Create the red test**

```python
def test_control_manifest_is_public_read_only_inventory(
    app, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CUBECLOUD_DEPLOYMENT_ID", "appliance-test")
    monkeypatch.setenv("CUBECLOUD_LIFECYCLE_MODE", "external-attach")
    monkeypatch.setenv("CUBECLOUD_COMPOSE_PROJECT", "cubecloud-agent-full")

    response = app.get("/v1/control/manifest")

    assert response.status_code == 200
    body = response.json()
    assert body["schema_version"] == 1
    assert body["server"]["deployment_id"] == "appliance-test"
    assert body["lifecycle"]["mode"] == "external-attach"
    assert body["lifecycle"]["compose_project"] == "cubecloud-agent-full"
    assert body["auth"]["enabled"] is False
    assert body["workspace"]["id"]
    assert body["contract"]["openapi_hash"].startswith("sha256:")
```

**Step 2: Add the privacy assertion**

```python
def test_control_manifest_never_leaks_secret_or_private_path(app) -> None:
    body = app.get("/v1/control/manifest").json()
    serialized = json.dumps(body).lower()
    assert "database_url" not in serialized
    assert "api_key" not in serialized
    assert "refresh_token" not in serialized
    assert "/root/" not in serialized
```

**Step 3: Verify red**

Run:

```powershell
Set-Location D:\users\joeyzh\github-pr\cubecloud-agent
uv run pytest tests/server/test_control_manifest.py -q
```

Expected: one or both tests fail with `404` because the route is absent.

---

### Task 2: Add the manifest schema

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\schemas.py`

**Step 1: Add typed server, auth, workspace, runtime, lifecycle, contract, and capability models**

```python
class ControlCapability(BaseModel):
    id: str
    owner: str
    read_only: bool
    methods: list[str]
    path_prefixes: list[str]
    scopes: list[str]


class ControlManifest(BaseModel):
    schema_version: Literal[1]
    server: ControlServer
    auth: ControlAuth
    workspace: ControlWorkspace
    runtime: ControlRuntime
    lifecycle: ControlLifecycle
    contract: ControlContract
    capabilities: list[ControlCapability]
```

All nested models use explicit `str`, `bool`, and `list[str]` fields. No
`dict[str, Any]` response fragments are allowed.

**Step 2: Verify**

```powershell
uv run mypy cubecloud_agent/server/schemas.py
```

Expected: exit `0`.

---

### Task 3: Implement the manifest route

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\routes\control_manifest.py`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\app.py`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\openapi.json`

**Step 1: Build a pure manifest function**

```python
def build_control_manifest(
    *,
    environ: Mapping[str, str],
    server_version: str,
    build_commit: str | None,
    openapi_hash: str,
) -> ControlManifest:
    ...
```

The function reads only allowlisted environment keys:

```python
CUBECLOUD_DEPLOYMENT_ID
CUBECLOUD_LIFECYCLE_OWNER
CUBECLOUD_LIFECYCLE_MODE
CUBECLOUD_COMPOSE_PROJECT
CUBECLOUD_WORKSPACE_ID
CUBECLOUD_WORKSPACE_LABEL
HERMES_VOICE_URL
CUBECLOUD_AUTH_ENABLED
CUBECLOUD_LOCAL_SINGLE_USER
```

**Step 2: Mount the router**

Mount `create_control_manifest_router()` under `/v1` before the sessions
router. Add a `GET /control/manifest` operation tagged `control`.

**Step 3: Generate OpenAPI**

```powershell
Set-Location D:\users\joeyzh\github-pr\cubecloud-agent
uv run python scripts/dump_openapi.py
```

**Step 4: Verify green**

```powershell
uv run pytest tests/server/test_control_manifest.py -q
uv run pytest tests/server/test_openapi_drift.py -q
```

Expected: all tests pass and the generated spec contains
`/v1/control/manifest`.

---

### Task 4: Publish immutable deployment metadata from Compose

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.all-in-one.yaml`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.quickstart.yaml`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env.example`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agent\tests\deploy\test_control_manifest_compose.py`

**Step 1: Add explicit metadata**

```yaml
CUBECLOUD_DEPLOYMENT_ID: "${CUBECLOUD_DEPLOYMENT_ID:-cubecloud-agent-full}"
CUBECLOUD_LIFECYCLE_OWNER: "${CUBECLOUD_LIFECYCLE_OWNER:-docker-compose}"
CUBECLOUD_LIFECYCLE_MODE: "${CUBECLOUD_LIFECYCLE_MODE:-external-attach}"
CUBECLOUD_COMPOSE_PROJECT: "${COMPOSE_PROJECT_NAME:-cubecloud-agent-full}"
CUBECLOUD_WORKSPACE_ID: "${CUBECLOUD_WORKSPACE_ID:-cubecloud-local-workspace}"
CUBECLOUD_WORKSPACE_LABEL: "${CUBECLOUD_WORKSPACE_LABEL:-cubecloud-workspace}"
```

**Step 2: Verify**

```powershell
docker compose -f deploy\docker\docker-compose.all-in-one.yaml config > $null
docker compose -f deploy\docker\docker-compose.quickstart.yaml config > $null
uv run pytest tests\deploy\test_control_manifest_compose.py -q
```

Expected: both Compose configurations validate and no secret is added.

---

### Task 5: Write the generated-contract client tests

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-contract-generator.test.ts`

**Step 1: Create a red generator test**

```ts
it("generates a stable operation registry from OpenAPI", async () => {
  const source = JSON.stringify({
    openapi: "3.2.0",
    paths: {
      "/v1/control/manifest": {
        get: {
          operationId: "control_manifest_v1_control_manifest_get",
          "x-cubecloud-operation": "controlManifest",
          "x-cubecloud-scopes": ["console.read"],
        },
      },
    },
  });

  const generated = await generateWorkspaceContract(source);
  expect(generated).toContain('"controlManifest"');
  expect(generated).toContain('method: "GET"');
  expect(generated).toContain('path: "/v1/control/manifest"');
});
```

**Step 2: Verify red**

```powershell
Set-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop
npm.cmd exec vitest run tests/workspace-contract-generator.test.ts
```

Expected: import failure because the generator does not exist.

---

### Task 6: Implement the generated operation registry

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\resources\workspace-openapi.json`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\shared\workspace-contract.generated.ts`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\scripts\generate-workspace-contract.mjs`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\package.json`

**Step 1: Generate only allowlisted console operations**

The generator reads `x-cubecloud-operation` from OpenAPI and ignores operations
without that extension. It emits a frozen object:

```ts
export const WORKSPACE_OPERATIONS = Object.freeze({
  controlManifest: {
    method: "GET",
    path: "/v1/control/manifest",
    scopes: Object.freeze(["console.read"]),
    readOnly: true,
  },
});
```

**Step 2: Add scripts**

```json
"contract:workspace:generate": "node scripts/generate-workspace-contract.mjs",
"contract:workspace:check": "node scripts/generate-workspace-contract.mjs --check"
```

**Step 3: Add x-extensions to the 6767 OpenAPI**

Annotate only routes consumed by Foundry:

```python
openapi_extra={
    "x-cubecloud-operation": "controlManifest",
    "x-cubecloud-scopes": ["console.read"],
}
```

**Step 4: Verify**

```powershell
npm.cmd run contract:workspace:check
npm.cmd exec vitest run tests/workspace-contract-generator.test.ts
```

Expected: generated file matches the committed snapshot and all tests pass.

---

### Task 7: Refactor the probe to consume generated paths

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\shared\workspace-control.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\cubecloud-agent-probe.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\cubecloud-agent-probe.test.ts`

**Step 1: Add a red test**

```ts
it("reads the manifest through the generated operation registry", async () => {
  fetchMock.mockImplementation(async (input) => {
    if (String(input).endsWith(WORKSPACE_OPERATIONS.controlManifest.path)) {
      return jsonResponse(MANIFEST);
    }
    return jsonResponse({ status: "ok" });
  });

  const result = await probeCubecloudAgent();
  expect(result.manifest).toEqual(MANIFEST);
});
```

**Step 2: Add `manifest` and `contractDrift` to the result**

Do not remove `health`, `info`, or `stack`. Add optional fields for backward
compatibility:

```ts
manifest: WorkspaceControlManifest | null;
manifestRefused: boolean;
contractDrift: "none" | "unsupported" | "hash-mismatch";
```

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/cubecloud-agent-probe.test.ts
```

Expected: all probe tests pass; older servers without a manifest return
`contractDrift: "unsupported"` rather than failing reachability.

---

### Task 8: Carry the manifest through the existing probe contract

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\preload\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\preload\index.d.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\console-kernel.test.ts`

**Step 1: Reuse the existing workspace-probe channel**

Do not add another IPC channel. `workspaceProbe` already returns the manifest
because the probe module now owns the read.

**Step 2: Wire preload and declaration types**

Expose:

```ts
manifest: WorkspaceControlManifest | null;
manifestRefused: boolean;
contractDrift: WorkspaceContractDrift;
```

in `WorkspaceProbeResult` and the preload inline return type. The kernel seed
already delegates to `probeCubecloudAgent`, so no extra capability is added.

**Step 3: Add a kernel-shape test**

Assert the seeded `workspaceProbe` route preserves all three new fields and
never has a `workspace-control-manifest` duplicate capability.

**Step 4: Verify**

```powershell
npm.cmd exec vitest run tests/console-backend-artifacts.test.ts
npm.cmd exec vitest run tests/console-kernel.test.ts
npm.cmd run typecheck
```

Expected: parity passes, the browser and Electron shells receive the same probe
shape, and there is only one workspace manifest read channel.

---

### Task 9: Load manifest data in the Workspace hook

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\useWorkspaceConsoleData.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-console-data.test.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-console-honest.test.tsx`

**Step 1: Add failing hook assertions**

```ts
expect(result.current.manifest.status).toBe("ok");
expect(result.current.manifest.data?.server.deploymentId).toBe("test");
expect(result.current.manifest.data?.lifecycle.mode).toBe("external-attach");
```

**Step 2: Extend state without dropping existing outcomes**

Add:

```ts
manifest: ReadOutcome<WorkspaceControlManifest | null>;
```

The loader uses the resolved origin once and never infers ownership from a
port number or container name.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-console-data.test.tsx tests/workspace-console-honest.test.tsx
```

Expected: all existing honest-failure tests remain green.

---

### Task 10: Add the Ownership Ledger component

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\OwnershipLedger.tsx`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-console-ownership.test.tsx`

**Step 1: Create the red UI test**

```tsx
it("shows source ownership and does not present attach-only control as editable", () => {
  render(<OwnershipLedger manifest={MANIFEST} />);

  expect(screen.getByText("6767")).toBeTruthy();
  expect(screen.getByText("Sessions")).toBeTruthy();
  expect(screen.getByText("Read only")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /stop workspace/i })).toBeNull();
});
```

**Step 2: Implement the ledger**

Rows:

```text
Sessions and transcripts -> 6767 -> read
Agents and runners -> 6767 -> read, promote by approval
Models and providers -> Foundry/Hermes -> configure
Helix ontology -> Helix Foundry -> read
Lifecycle -> manifest owner -> inspect or adopt
```

Use semantic `<table>` on desktop and `<dl>`-like stacked rows at 320px through
container-query-aware CSS classes.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-console-ownership.test.tsx
```

Expected: pass without console errors.

---

### Task 11: Redesign the Overview around the manifest

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\OverviewPanel.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\WorkspaceConsole.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\useWorkspaceConsoleData.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\assets\main.css`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-console.test.tsx`

**Step 1: Replace the generic two-card overview**

The new order:

1. Connection status and resolved origin
2. Deployment identity
3. Contract health
4. Ownership Ledger
5. Scope summary
6. External-attach lifecycle explanation

**Step 2: Remove inline layout styles**

Use named classes such as:

```css
.workspace-control-header-actions
.workspace-control-summary-grid
.workspace-control-ledger
.workspace-control-contract-status
```

No arbitrary pixel values. Reuse `var(--space-*)`, `var(--text-*)`, and
`var(--radius-*)`.

**Step 3: Verify UI states**

```powershell
npm.cmd exec vitest run tests/workspace-console.test.tsx
```

Expected: reachable, unreachable, unsupported manifest, auth refusal, and
loading states all render with distinct labels.

---

### Task 12: Add method-aware delegated scope tests

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\tests\server\test_device_auth.py`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agent\tests\server\test_delegated_scopes.py`

**Step 1: Add red abuse cases**

```python
def test_console_read_scope_rejects_session_mutation(app, delegated_headers) -> None:
    assert app.get("/v1/sessions", headers=delegated_headers).status_code == 200
    assert app.post("/v1/sessions", headers=delegated_headers, json={}).status_code == 403


def test_governance_resolve_scope_rejects_delete(app, delegated_headers) -> None:
    assert app.delete(
        "/v1/sessions/session-1", headers=delegated_headers
    ).status_code == 403
```

**Step 2: Add a scope-token round-trip test**

```python
assert decoded["scope"] == "console.read workspace.sessions.read"
```

**Step 3: Verify red**

```powershell
uv run pytest tests/server/test_delegated_scopes.py -q
```

Expected: tests fail because current path-prefix rules accept every method.

---

### Task 13: Replace prefix-only delegated authorization

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\auth.py`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\routes\device_auth.py`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\device_grant_store.py`
- Create migration under:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\db\migrations\versions\`

**Step 1: Add a method-aware rule type**

```python
@dataclass(frozen=True)
class DelegatedAccessRule:
    scope: str
    methods: frozenset[str]
    path_pattern: re.Pattern[str]
```

**Step 2: Change the decision function signature**

```python
def delegated_request_allowed(method: str, path: str, scope: str) -> bool:
    granted = parse_scope(scope)
    return any(
        rule.scope in granted
        and method in rule.methods
        and rule.path_pattern.fullmatch(path)
        for rule in DELEGATED_ACCESS_RULES
    )
```

**Step 3: Persist consented scopes**

The grant store records the exact approved scope string. Consent UI displays the
scope descriptions. Refresh rotation preserves the same grant scope.

**Step 4: Preserve compatibility**

The legacy `sessions` scope maps to the current Slack session behavior. Foundry
never requests the alias.

**Step 5: Verify**

```powershell
uv run pytest tests/server/test_delegated_scopes.py -q
uv run pytest tests/server/test_device_auth.py -q
```

Expected: the abuse cases are denied and existing Slack/device tests remain
green.

---

### Task 14: Request only Foundry scopes during device authorization

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\workspace-client.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-client.test.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\IdentityPanel.tsx`

**Step 1: Add the client scope constant**

```ts
export const WORKSPACE_CONSOLE_SCOPES = [
  "console.read",
  "workspace.sessions.read",
  "workspace.agents.read",
  "workspace.governance.read",
  "workspace.governance.resolve",
] as const;
```

**Step 2: Send the scope list during authorization**

```ts
body: JSON.stringify({
  client_id: CLIENT_ID,
  scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
})
```

**Step 3: Render the consent scope summary**

IdentityPanel shows exactly what Foundry requested and never presents itself
as an admin grant.

**Step 4: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-client.test.ts tests/workspace-console.test.tsx
```

Expected: client-secret, rotation, per-origin isolation, and consent-copy tests
pass.

---

### Task 15: Add the Access and Scope Matrix UI

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\ScopeMatrix.tsx`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-scope-ui.test.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\WorkspaceConsole.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\IdentityPanel.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\shared\i18n\locales\en\workspaceConsole.ts`

**Step 1: Add a red UI test**

```tsx
it("distinguishes granted, missing, and unavailable scopes", () => {
  render(<ScopeMatrix manifest={MANIFEST} grantedScopes={["console.read"]} />);
  expect(screen.getByText("Granted")).toBeTruthy();
  expect(screen.getByText("Sign in")).toBeTruthy();
  expect(screen.getByText("Not supported by this server")).toBeTruthy();
});
```

**Step 2: Implement the matrix**

Columns: capability, read/write, scope, granted state, owner. The panel uses
text and icons; color is never the sole state signal.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-console*.test.tsx
```

Expected: no existing tab loses its honest failure behavior.

---

### Task 16: Write lifecycle ownership tests

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-lifecycle.test.ts`

**Step 1: Add red decision tests**

```ts
it("does not offer start for an external-attach deployment", () => {
  const result = resolveWorkspaceLifecycle(MANIFEST, null);
  expect(result.actions).toEqual(["inspect"]);
});

it("requires a matching adopted project before Compose control", () => {
  expect(() => resolveWorkspaceLifecycle(MANIFEST, {
    composeProject: "other-project",
  })).toThrow("deployment/project mismatch");
});
```

**Step 2: Verify red**

```powershell
npm.cmd exec vitest run tests/workspace-lifecycle.test.ts
```

Expected: import failure or missing lifecycle resolver.

---

### Task 17: Implement safe Compose adoption outside the kernel

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\scripts\workspace-lifecycle.cjs`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\workspace-lifecycle.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\managed-apps\workspace.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\console-backend\server.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-lifecycle.test.ts`

**Step 1: Define an adoption record**

```ts
interface WorkspaceAdoption {
  schemaVersion: 2;
  deploymentId: string;
  composeProject: string;
  composeFile: string;
  serviceImages: Record<string, string>;
  expectedServices: string[];
  expectedImages: string[];
  adoptedAt: string;
}
```

`serviceImages` is authoritative. The display arrays must be canonically
derived from it, every Compose config inspection must match the exact
service-to-image mapping, and running containers must report those exact
digest-pinned images. Legacy schema version 1 state is rejected and must be
re-adopted.

**Step 2: Implement fixed command execution**

The operator module accepts only:

```text
inspect
adopt
status
start
stop
restart
```

It builds `docker compose -p <project> -f <file> <action>` as an argv array.
It rejects:

- shell metacharacters,
- non-file compose paths,
- project mismatch,
- image mismatch,
- `down --volumes`,
- any request from the browser kernel.

The kernel's lifecycle capability degrades to `desktopOnly: true` and never
imports or calls the Docker command runner.

**Step 3: Return a structured desktop-only result**

```ts
{
  ok: false,
  desktopOnly: true,
  error: "Managed lifecycle is available in the desktop/operator CLI"
}
```

**Step 4: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-lifecycle.test.ts
node scripts\workspace-lifecycle.cjs --help
```

Expected: all validation cases pass; no Docker command executes without an
adoption record.

---

### Task 18: Add the Lifecycle panel and adoption confirmation

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\LifecyclePanel.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\WorkspaceConsole.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\preload\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\preload\index.d.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-lifecycle-ui.test.tsx`

**Step 1: Add a red browser-mode test**

```tsx
it("shows the operator command instead of a start button in browser mode", () => {
  render(<LifecyclePanel manifest={MANIFEST} status={EXTERNAL_STATUS} />);
  expect(screen.queryByRole("button", { name: /start workspace/i })).toBeNull();
  expect(screen.getByText(/desktop or operator CLI/i)).toBeTruthy();
});
```

**Step 2: Add a native operator confirmation**

The Electron IPC opens a native file picker for the Compose file and a native
confirmation dialog listing deployment ID, project, services, digest-pinned
images, data-volume policy, and rollback behavior. The renderer does not receive
the compose path before confirmation. The browser kernel renders an operator CLI
instruction and never exposes the adopt/start/stop controls.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-lifecycle-ui.test.tsx
```

Expected: browser mode and adopted-desktop mode render different, truthful
action sets.

---

### Task 19: Write the Helix broker contract tests

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\helix-foundry-mcp.test.ts`

**Step 1: Add red MCP tests**

```ts
it("exposes only the three read-only Foundry tools", async () => {
  const tools = await listMcpTools(server);
  expect(tools.map((tool) => tool.name)).toEqual([
    "foundry_list_workspaces",
    "foundry_list_ontologies",
    "foundry_list_connector_kinds",
  ]);
});

it("rejects arbitrary path access", async () => {
  await expect(callTool(server, "foundry_get", { path: "/secrets" }))
    .rejects.toThrow("unknown tool");
});
```

**Step 2: Verify red**

```powershell
npm.cmd exec vitest run tests/helix-foundry-mcp.test.ts
```

Expected: module absent or tool manifest missing.

---

### Task 20: Implement the read-only Helix MCP broker

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\mcp\helix-foundry-mcp-server.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\compose.stack.yaml`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\console-backend\server.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.all-in-one.yaml`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.quickstart.yaml`

**Step 1: Implement allowlisted dispatch**

The broker imports:

```ts
import {
  foundryWhoami,
  foundryListOntologies,
  foundryConnectorKinds,
} from "../helix-foundry";
```

No tool accepts token, URL, raw path, or connector credentials.
The broker mints one per-boot registration token and keeps it in console
memory. That token is attached only by the main-process registration client;
the renderer never receives or renders it.

**Step 2: Bind and publish only loopback**

The console serves the broker on `127.0.0.1` through the joined pod. A dedicated
port is explicitly published by the pod and documented in
`compose.stack.yaml`. The port is not exposed by `0.0.0.0`.
Both cubecloud-agent host Compose lanes add a fixed
`host.docker.internal:host-gateway` mapping so the registered URL is reachable
from runner containers on Docker Desktop.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/helix-foundry-mcp.test.ts
docker compose -f compose.stack.yaml -f compose.observability.yaml config > $null
```

Expected: only three tools exist and Compose preserves loopback-only
publication.

---

### Task 21: Register the broker in a selected 6767 session

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\workspace-helix-mcp.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\console-backend\server.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-helix-mcp.test.ts`

**Step 1: Add red client tests**

```ts
it("registers a read-only HTTP MCP server with a redacted token header", async () => {
  const result = await registerHelixMcp(BASE, SESSION_ID, auth);
  expect(result.ok).toBe(true);
  expect(fetchMock).toHaveBeenCalledWith(
    `${BASE}/v1/sessions/${SESSION_ID}/agent/mcp-servers`,
    expect.objectContaining({ method: "POST" }),
  );
});
```

**Step 2: Require explicit operator input**

The function receives an existing `sessionId`, broker URL, and operator-approved
correlation ID. It never selects a session silently.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-helix-mcp.test.ts
```

Expected: one registration write exists, 409 remains non-destructive, and no
token is present in the result.

---

### Task 22: Add the Helix integration UI

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\IntegrationsPanel.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\WorkspaceConsole.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\SessionsPanel.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-helix-ui.test.tsx`

**Step 1: Show the honest integration state**

- Broker unavailable
- Broker healthy
- Session not selected
- Ready to register
- Registered
- Registration refused by scope

**Step 2: Keep the action explicit**

The register button is disabled until a session is selected. The confirmation
names the three read-only tools and the session target.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-helix-ui.test.tsx
```

Expected: no session is auto-selected and no write happens during panel load.

---

### Task 23: Write audit correlation tests

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-audit.test.ts`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agent\tests\server\test_control_action_correlation.py`

**Step 1: Add red client-side audit tests**

```ts
it("records action and request IDs without secrets", async () => {
  await recordWorkspaceAction({
    actionId: "action-1",
    requestId: "request-1",
    action: "governance.resolve",
    target: "session:one",
    result: "success",
  });

  const row = await readWorkspaceAudit(1);
  expect(row[0]).not.toHaveProperty("accessToken");
  expect(row[0].actionId).toBe("action-1");
});
```

**Step 2: Add red server-header tests**

```python
response = app.get(
    "/health",
    headers={"X-Cubecloud-Action-Id": "action-123"},
)
assert response.headers["X-Cubecloud-Action-Id"] == "action-123"
assert response.headers["X-Request-Id"]
```

**Step 3: Verify red**

```powershell
npm.cmd exec vitest run tests/workspace-audit.test.ts
Set-Location D:\users\joeyzh\github-pr\cubecloud-agent
uv run pytest tests/server/test_control_action_correlation.py -q
```

Expected: missing audit module and absent echoed action header.

---

### Task 24: Implement audit correlation

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\workspace-audit.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\cubecloud-agent-governance.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\agent-bundle-compiler.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\workspace-helix-mcp.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\workspace-lifecycle.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agent\cubecloud_agent\server\app.py`

**Step 1: Implement bounded JSONL storage**

`workspace-audit.ts` writes one row to
`<HERMES_HOME>/desktop/audit/workspace-actions.jsonl`, rotates after the
configured line cap, and excludes secret-like keys.

**Step 2: Propagate IDs**

Every Foundry mutation includes:

```ts
{
  "X-Cubecloud-Action-Id": actionId,
}
```

The server validates the ID and echoes it, while generating and returning
`X-Request-Id`.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-audit.test.ts
uv run pytest tests/server/test_control_action_correlation.py -q
```

Expected: IDs correlate end to end and invalid action IDs are replaced or
rejected without breaking the request.

---

### Task 25: Add the Audit timeline UI

**Files:**
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\AuditPanel.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\WorkspaceConsole.tsx`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\screens\WorkspaceConsole\useWorkspaceConsoleData.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\main\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\preload\index.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\preload\index.d.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\console-backend\server.ts`
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-audit-ui.test.tsx`

**Step 1: Add a failing rendering test**

```tsx
it("shows the action/request correlation pair and result", () => {
  render(<AuditPanel rows={[AUDIT_ROW]} />);
  expect(screen.getByText("action-1")).toBeTruthy();
  expect(screen.getByText("request-1")).toBeTruthy();
  expect(screen.getByText("Success")).toBeTruthy();
});
```

**Step 2: Implement states**

Loading skeleton, empty state, failed audit read, and bounded timeline are all
explicit. No sensitive fields are rendered.
The browser and Electron shells read the same sanitized audit rows through
`workspaceAuditList`; no renderer path can open the JSONL file directly.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-audit-ui.test.tsx
```

Expected: pass with a keyboard-readable timeline and no hover-only content.

---

### Task 26: Run the frontend design pre-flight

**Files:**
- Modify:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\src\renderer\src\assets\main.css`
- Create:
  `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\tests\workspace-console-a11y.test.tsx`

**Step 1: Add breakpoint and semantic assertions**

Assert:

- tabs are horizontally scrollable and keyboard reachable at 320px;
- ownership rows do not require horizontal scrolling at 320px;
- all icon-only buttons have accessible names;
- all statuses include text labels;
- dialog focus enters and returns correctly;
- loading, error, empty, and unsupported states remain distinct.

**Step 2: Audit token usage**

```css
.workspace-control-* {
  /* use var(--space-*), var(--bg-*), var(--text-*), var(--border-*). */
}
```

Remove inline `style` props introduced by the old Workspace screen. No new
hex values, no `!important`, no em dash in visible strings.

**Step 3: Verify**

```powershell
npm.cmd exec vitest run tests/workspace-console-a11y.test.tsx
npm.cmd exec vitest run tests/workspace-console*.test.tsx
```

Expected: all focused UI tests pass at the mocked 320px layout and no axe
violations are reported.

---

### Task 27: Run repository-specific focused gates

**Files:**
- Verify only

**Step 1: Verify 6767**

```powershell
Set-Location D:\users\joeyzh\github-pr\cubecloud-agent
uv run pytest tests/server/test_control_manifest.py tests/server/test_delegated_scopes.py tests/server/test_device_auth.py tests/server/test_openapi_drift.py tests/server/test_control_action_correlation.py -q
uv run mypy cubecloud_agent/server
```

Expected: all tests pass and type checking reports `0 errors`.

**Step 2: Verify Foundry**

```powershell
Set-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop
npm.cmd exec vitest run tests/workspace-contract-generator.test.ts tests/cubecloud-agent-probe.test.ts tests/workspace-console*.test.tsx tests/workspace-lifecycle.test.ts tests/workspace-lifecycle-ui.test.tsx tests/helix-foundry-mcp.test.ts tests/workspace-helix-mcp.test.ts tests/workspace-helix-ui.test.tsx tests/workspace-audit.test.ts tests/workspace-audit-ui.test.tsx
npm.cmd run typecheck
```

Expected: focused suites report `Test Files > 0`, `Tests > 0`, and typecheck
reports no errors.

---

### Task 28: Run live round-trip smoke

**Files:**
- Verify only

**Step 1: Verify the live manifest**

```powershell
Invoke-RestMethod http://127.0.0.1:6767/v1/control/manifest |
  ConvertTo-Json -Depth 8
```

Expected: version, deployment ID, lifecycle mode, auth mode, runtime URL,
workspace identity, capability scopes, and OpenAPI hash are present; no secret
appears.

**Step 2: Verify the Foundry UI**

Open `http://127.0.0.1:6770`, navigate to AI Workspace, and confirm:

1. Overview resolves the same deployment ID as 6767.
2. Contract health shows `match`.
3. Scope Matrix shows no method the token cannot perform.
4. External lifecycle shows no start/stop button.
5. Helix integration remains read-only until explicit session selection.
6. An approval verdict produces one audit row with both action and request ID.

**Step 3: Verify 320px, keyboard, and dark/light themes**

Expected: no horizontal page scroll, no clipped action labels, all controls are
keyboard reachable, and status meaning remains visible without color.

---

## Security review gates

Before any auth, lifecycle, or Helix broker merge:

1. Delegated access is authorized by method, path, and scope.
2. No new endpoint broadens administrative access.
3. No renderer receives a Helix token, workspace token, or refresh token.
4. Compose adoption never accepts a shell string.
5. Browser-kernel requests cannot invoke Docker or filesystem lifecycle.
6. MCP tools reject arbitrary path and workspace arguments.
7. Audit records exclude secrets and sensitive message contents.
8. Dependency additions are reviewed and the native audit has no unmitigated
   critical/high runtime issue.
9. OpenAPI publishes security metadata and a typed contract for every new route.

## Definition of done

- The live 6767 manifest identifies one deployment and one lifecycle owner.
- The generated client matches the live contract without hand-typed route drift.
- Foundry cannot perform a method outside the granted scope.
- Browser 6770 never owns Docker lifecycle.
- Lifecycle actions exist only after explicit adoption and preserve volumes.
- Helix Foundry is available to 6767 only through three read-only tools.
- Every operator write and lifecycle action has correlated audit IDs.
- The Workspace screen remains capability-honest and distinguishes unsupported,
  unauthenticated, out-of-scope, unreachable, loading, empty, and healthy
  states.
- The UI passes keyboard, contrast, 320px, dark/light, and focused test gates.


# Operator stack modes: core console and full Agentic OS

## Overview

Add one supported operator command for a lightweight core stack and a joined
console + Helix Foundry stack. The implementation keeps both modes optional,
reuses the existing operator volumes, prevents simultaneous projects, and
proves the full console-to-Foundry-to-observability round-trip.

The design of record is
`docs/superpowers/specs/2026-12-02-operator-stack-modes-design.md`.

## Tasks

### Task 1: Add a no-op stack operator command surface

**Estimate:** 5 minutes

**Files:**
- Create: `scripts/agentic-os-stack.cjs`
- Create: `agent-desktop/tests/agentic-os-stack.test.ts`
- Modify: `package.json`

**Step 1: Add the failing CLI test**

In `agent-desktop/tests/agentic-os-stack.test.ts`, add:

```ts
const requireCjs = createRequire(import.meta.url);
const stack = requireCjs(
  join(__dirname, "..", "..", "scripts", "agentic-os-stack.cjs"),
) as {
  parseCli: (args: string[]) => { action: string; mode: string | null };
};

it("exposes the supported operator commands", () => {
  expect(stack.parseCli(["up", "core"])).toEqual({
    action: "up",
    mode: "core",
  });
  expect(stack.parseCli(["up", "full"])).toEqual({
    action: "up",
    mode: "full",
  });
  expect(stack.parseCli(["status"])).toEqual({
    action: "status",
    mode: null,
  });
});
```

Run:

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/agentic-os-stack.test.ts
```

Expected before implementation: the required file does not exist.

**Step 2: Create the CLI skeleton**

Create `scripts/agentic-os-stack.cjs` with:

```js
#!/usr/bin/env node
const { parseArgs } = require("node:util");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");

function usage() {
  return [
    "Usage: node scripts/agentic-os-stack.cjs <action> [core|full]",
    "Actions: up, down, status",
  ].join("\n");
}

function parseCli(args) {
  const action = args[0];
  const mode = args[1] ?? null;
  if (action === "status") {
    if (mode !== null) throw new Error("status does not accept a mode");
    return { action, mode: null };
  }
  if (!["up", "down"].includes(action)) {
    throw new Error(usage());
  }
  if (action === "down" && mode === null) {
    return { action, mode: null };
  }
  if (!["core", "full"].includes(mode)) throw new Error(usage());
  return { action, mode };
}

async function main() {
  const parsed = parseCli(process.argv.slice(2));
  console.log(JSON.stringify(parsed));
  return 0;
}

module.exports = { parseCli, usage, REPO_ROOT };
if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`[stack] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}
```

Add to root `package.json`:

```json
"stack:core": "node scripts/agentic-os-stack.cjs up core",
"stack:full": "node scripts/agentic-os-stack.cjs up full",
"stack:status": "node scripts/agentic-os-stack.cjs status",
"stack:down": "node scripts/agentic-os-stack.cjs down"
```

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/agentic-os-stack.test.ts
cd ..
node scripts/agentic-os-stack.cjs status
node scripts/agentic-os-stack.cjs up full
git diff --check
```

Expected: status and up print JSON only; no Docker process is started by the
skeleton.

**Step 4: Commit**

```powershell
git add scripts/agentic-os-stack.cjs agent-desktop/tests/agentic-os-stack.test.ts package.json
git commit -m "feat(stack): add operator command skeleton" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 2: Define mode and volume-state planning

**Estimate:** 5 minutes

**Files:**
- Modify: `scripts/agentic-os-stack.cjs`
- Modify: `agent-desktop/tests/agentic-os-stack.test.ts`

**Step 1: Add failing pure-state tests**

Add tests for:

- canonical Foundry family absent means create five volumes;
- complete family is accepted;
- partial family is refused;
- `cc_console-data` can be created independently;
- any legacy app volume causes refusal;
- `cubecloud-stack_loki-data` is ignored;
- running both core and full is a conflict;
- one active mode becomes `previousMode`.

**Step 2: Implement constants and pure planner**

Export:

```js
const CANONICAL_CONSOLE_VOLUME = "cc_console-data";
const CANONICAL_FOUNDRY_VOLUMES = [
  "cubecloud-foundry_secrets",
  "cubecloud-foundry_work",
  "cubecloud-foundry_storage",
  "cubecloud-foundry_mysql",
  "cubecloud-foundry_helix",
];
const LEGACY_FULL_APP_VOLUMES = [
  "cubecloud-stack_console-data",
  "cubecloud-stack_secrets",
  "cubecloud-stack_work",
  "cubecloud-stack_storage",
  "cubecloud-stack_mysql",
  "cubecloud-stack_helix",
];

function planVolumes(volumeNames) { /* pure */ }
function planSwitch(runningProjects, requestedMode) { /* pure */ }
```

`planVolumes` returns:

```js
{ ok: true, create: ["missing exact volume names"] }
```

or:

```js
{ ok: false, error: "partial canonical Foundry volume family", present, missing }
```

`planSwitch` returns:

```js
{ ok: true, previousMode: "core" | "full" | null, stopProjects: [] }
```

or a conflict result. Standalone Foundry is always in `stopProjects` when
switching.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/agentic-os-stack.test.ts
git diff --check
```

Expected: all planner cases pass.

**Step 4: Commit**

```powershell
git add scripts/agentic-os-stack.cjs agent-desktop/tests/agentic-os-stack.test.ts
git commit -m "feat(stack): plan mode and volume transitions" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 3: Build fixed Compose command descriptors

**Estimate:** 5 minutes

**Files:**
- Modify: `scripts/agentic-os-stack.cjs`
- Modify: `agent-desktop/tests/agentic-os-stack.test.ts`

**Step 1: Add command-plan tests**

Assert:

```ts
composeArgs("core", "down").toEqual([
  "compose",
  "-p",
  "cc",
  "-f",
  path.join(ROOT, "compose.console.yaml"),
  "-f",
  path.join(ROOT, "compose.observability.yaml"),
  "down",
]);
```

Full uses `cubecloud-stack` and `compose.stack.yaml`.
Standalone uses `cubecloud-foundry` and
`agent-desktop/resources/foundry/compose.yaml`.

Assert no command plan contains `-v`, `--volumes`, or shell text.

**Step 2: Implement command descriptors**

Export:

```js
const MODES = {
  core: { project: "cc", files: [...] },
  full: { project: "cubecloud-stack", files: [...] },
  standaloneFoundry: { project: "cubecloud-foundry", files: [...] },
};

function composeArgs(project, action, extra = []) { /* fixed argv */ }
```

`action` is constrained to `up`, `down`, `ps`, and `exec` internally. Reject
unknown actions; never build a shell command string.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/agentic-os-stack.test.ts
git diff --check
```

Expected: exact argv matches; destructive volume flags never appear.

**Step 4: Commit**

```powershell
git add scripts/agentic-os-stack.cjs agent-desktop/tests/agentic-os-stack.test.ts
git commit -m "feat(stack): define safe compose command plans" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 4: Make full-stack volumes reuse the existing state

**Estimate:** 5 minutes

**Files:**
- Modify: `compose.stack.yaml`
- Modify: `agent-desktop/tests/console-backend-artifacts.test.ts`

**Step 1: Add config assertions**

Extend the compose artifact test:

```ts
it("pins full-stack volumes to the canonical existing names", () => {
  expect(composeStack).toContain("name: cc_console-data");
  expect(composeStack).toContain("name: cubecloud-foundry_secrets");
  expect(composeStack).toContain("external: true");
});
```

Assert all five Foundry volumes and `console-data` appear as external volumes.

**Step 2: Update compose**

At the bottom of `compose.stack.yaml`:

```yaml
volumes:
  console-data:
    name: cc_console-data
    external: true
  secrets:
    name: cubecloud-foundry_secrets
    external: true
  work:
    name: cubecloud-foundry_work
    external: true
  storage:
    name: cubecloud-foundry_storage
    external: true
  mysql:
    name: cubecloud-foundry_mysql
    external: true
  helix:
    name: cubecloud-foundry_helix
    external: true
```

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/console-backend-artifacts.test.ts
cd ..
docker compose -f compose.stack.yaml -f compose.observability.yaml config --quiet
git diff --check
```

Expected: config validates; tests pin every external volume.

**Step 4: Commit**

```powershell
git add compose.stack.yaml agent-desktop/tests/console-backend-artifacts.test.ts
git commit -m "fix(stack): reuse canonical full-stack volumes" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 5: Align full-stack image, runtime, and provider environment

**Estimate:** 5 minutes

**Files:**
- Modify: `compose.stack.yaml`
- Modify: `agent-desktop/tests/console-backend-artifacts.test.ts`

**Step 1: Add assertions**

Pin:

- `ghcr.io/jzkk720/cubecloud-console-backend`
- `CONSOLE_PULL:-always`
- `CONSOLE_RUNTIME_BASE_URL`
- `HERMES_API_SERVER_KEY`
- every provider variable present in
  `agent-desktop/resources/foundry/compose.yaml`.

**Step 2: Update the console block**

Use the same image contract as core:

```yaml
image: ${CONSOLE_IMAGE:-ghcr.io/jzkk720/cubecloud-console-backend}:${CONSOLE_IMAGE_TAG:-edge}
pull_policy: ${CONSOLE_PULL:-always}
```

Add:

```yaml
CONSOLE_RUNTIME_BASE_URL: ${CONSOLE_RUNTIME_BASE_URL:-http://host.docker.internal:8642}
HERMES_API_SERVER_KEY: ${HERMES_API_SERVER_KEY:-}
```

Copy the complete standalone Foundry AI provider block: provider, key,
base URL, region, endpoint, API, context tokens, draft/ask/extract/verify
models.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/console-backend-artifacts.test.ts
cd ..
docker compose -f compose.stack.yaml -f compose.observability.yaml config --quiet
git diff --check
```

Expected: merged full config validates and all provider variables render.

**Step 4: Commit**

```powershell
git add compose.stack.yaml agent-desktop/tests/console-backend-artifacts.test.ts
git commit -m "fix(stack): align full runtime environment" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 6: Bound observability to both supported console projects

**Estimate:** 5 minutes

**Files:**
- Modify: `observability/vector.yaml`
- Modify: `agent-desktop/tests/console-backend-artifacts.test.ts`

**Step 1: Add failing filter assertions**

Assert the Vector source contains:

```yaml
include_containers:
  - "cc-console-backend-1"
  - "cubecloud-stack-console-backend-1"
```

Assert it does not contain an unbounded omit-all-filters form.

**Step 2: Update the filter**

Replace:

```yaml
include_containers: ["cc-console-backend-1"]
```

with the two exact supported names. Update comments and the `compose.observability.yaml` header to say it overlays both core and full.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/console-backend-artifacts.test.ts
cd ..
docker compose -p cc -f compose.console.yaml -f compose.observability.yaml config --quiet
docker compose -p cubecloud-stack -f compose.stack.yaml -f compose.observability.yaml config --quiet
git diff --check
```

Expected: both merged configs validate; Vector remains bounded.

**Step 4: Commit**

```powershell
git add observability/vector.yaml agent-desktop/tests/console-backend-artifacts.test.ts
git commit -m "fix(observability): follow both console stack modes" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 7: Implement volume setup and safe mode switching

**Estimate:** 5 minutes

**Files:**
- Modify: `scripts/agentic-os-stack.cjs`
- Modify: `agent-desktop/tests/agentic-os-stack.test.ts`

**Step 1: Add fake-runner I/O tests**

Use an injected runner:

```js
createOperator({ run, sleep, fetch, write })
```

Test:

- missing complete/empty family creates exact volumes;
- full up stops standalone and core before `up`;
- a target-mode conflict refuses;
- failed target start attempts rollback once;
- every down call omits `-v`.

**Step 2: Implement fixed Docker I/O**

Use `spawnSync("docker", argv, { stdio, cwd: REPO_ROOT })`.

Implement:

```js
function listVolumeNames()
function ensureVolumes(plan)
function activeProjects()
function stopProject()
function startMode()
function withRollback()
```

No command string or shell is used. `spawnSync` receives argv directly.

**Step 3: Implement user-facing commands**

- `up core/full`
- `down core/full/all`
- `status`

`up full` creates/validates volumes before `up`; `up core` does not create
Foundry volumes.

**Step 4: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/agentic-os-stack.test.ts
cd ..
node scripts/agentic-os-stack.cjs --help
git diff --check
```

Expected: planner/I/O tests pass and no real Docker is called during tests.

**Step 5: Commit**

```powershell
git add scripts/agentic-os-stack.cjs agent-desktop/tests/agentic-os-stack.test.ts
git commit -m "feat(stack): switch core and full modes safely" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 8: Add truthful full-mode readiness

**Estimate:** 5 minutes

**Files:**
- Modify: `scripts/agentic-os-stack.cjs`
- Modify: `agent-desktop/tests/agentic-os-stack.test.ts`

**Step 1: Add readiness tests**

Test that full readiness:

- requires console 200;
- requires Loki 200;
- requires Vector 200;
- requires every expected running service;
- executes the in-console Foundry probe;
- never prints the token;
- retries within a bounded timeout and then fails.

**Step 2: Implement readiness**

Add:

```js
async function waitForHttp(url, timeoutMs)
async function waitForServices(mode, composeFiles)
async function assertFoundryInsideConsole()
async function assertReady(mode)
```

The in-container probe uses fixed argv:

```text
docker compose ... exec -T console-backend
node -e <fixed script>
```

The fixed script:

- reads `FOUNDRY_TOKEN_FILE`;
- requests `http://127.0.0.1:${FOUNDRY_API_PORT}/v1/whoami`;
- prints only owner/workspace counts;
- exits non-zero on failure.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/agentic-os-stack.test.ts
git diff --check
```

Expected: success, timeout, secret-redaction, and exact-service cases pass.

**Step 4: Commit**

```powershell
git add scripts/agentic-os-stack.cjs agent-desktop/tests/agentic-os-stack.test.ts
git commit -m "feat(stack): prove full-mode round trip" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 9: Integrate the trusted local-image deploy path

**Estimate:** 5 minutes

**Files:**
- Modify: `agent-desktop/scripts/deploy-console.cjs`
- Modify: `agent-desktop/tests/click-path-coverage.test.ts` or create
  `agent-desktop/tests/deploy-console.test.ts`

**Step 1: Add a command-plan regression**

Assert `deploy-console.cjs` no longer contains:

```text
["compose", "-f", COMPOSE, "up", "-d", "--no-deps", "--force-recreate", SERVICE]
```

and delegates to:

```text
node scripts/agentic-os-stack.cjs up full
```

Assert the child env pins:

- `CONSOLE_IMAGE`
- `CONSOLE_IMAGE_TAG`
- `CONSOLE_PULL=build`.

**Step 2: Update deploy**

Keep host build, Docker build, image hash, host hash, and served hash checks.
Replace only step 3's direct Compose up with a spawn of the stack operator.

After the operator returns, the existing served-bundle polling still proves the
image that actually answered.

**Step 3: Verify**

```powershell
cd agent-desktop
npm.cmd exec vitest run tests/deploy-console.test.ts
npm run typecheck
git diff --check
```

Expected: build/deploy command contract passes; no route/TS drift.

**Step 4: Commit**

```powershell
git add agent-desktop/scripts/deploy-console.cjs agent-desktop/tests/deploy-console.test.ts
git commit -m "fix(deploy): route local image through full stack" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 10: Document and expose the two operator modes

**Estimate:** 5 minutes

**Files:**
- Modify: `.env.console.example`
- Modify: `compose.console.yaml` comments
- Modify: `compose.stack.yaml` comments
- Modify: `agent-desktop/README.md`
- Modify: `agent-desktop/README.zh-CN.md`
- Modify: `README.i18n.md`
- Modify: `docs/RETIRED_AND_LEGACY.md`

**Step 1: Replace ambiguous raw compose instructions**

Document:

```powershell
npm run stack:core
npm run stack:full
npm run stack:status
npm run stack:down
```

State:

- core and full are mutually exclusive;
- Foundry is optional at command level;
- full reuses `cc_console-data` and `cubecloud-foundry_*`;
- `stack:down` never uses `down -v`;
- raw Compose commands are low-level troubleshooting only.

Update English and Simplified Chinese. Update only their `README.i18n.md`
rows.

**Step 2: Update `.env.console.example`**

Document image/runtime variables used by both modes and the full-stack
`FOUNDRY_AI_*` pass-through. Do not put any secret value.

**Step 3: Verify**

```powershell
node scripts/check-doc-pair.cjs
node scripts/check-i18n-coverage.cjs --strict
node scripts/check-mojibake.cjs
git diff --check
```

Expected: docs/i18n/mojibake gates clean.

**Step 4: Commit**

```powershell
git add .env.console.example compose.console.yaml compose.stack.yaml agent-desktop/README.md agent-desktop/README.zh-CN.md README.i18n.md docs/RETIRED_AND_LEGACY.md
git commit -m "docs(stack): document core and full operator modes" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
```

---

### Task 11: Smoke-switch core → full with real state reuse

**Estimate:** 5 minutes for command start; waits may take longer

**Files:**
- Modify only if the smoke exposes a tightly coupled defect.

**Step 1: Start from core**

```powershell
npm run stack:core
npm run stack:status
```

Expected: `cc` console, Loki, and Vector healthy; full and standalone
Foundry absent.

**Step 2: Switch to full**

```powershell
npm run stack:full
npm run stack:status
```

Expected:

- core `cc` containers absent;
- full console and every required Foundry service running;
- Loki and Vector running in `cubecloud-stack`;
- operator output reports authenticated Foundry owner/workspace count;
- console `/health` includes Xerj and Foundry routes.

**Step 3: Verify real state reuse**

Before the full start, record:

```powershell
docker volume inspect cc_console-data
docker volume inspect cubecloud-foundry_secrets
```

After `stack:full`, verify the same volume names are mounted and all six
canonical volumes still exist.

**Step 4: Verify logs and UI**

Query Loki for a `cubecloud-stack-console-backend-1` event. Run the live
25-view Electron navigation smoke in staged mode and assert Xerj and Foundry
still render.

**Step 5: Return to core, then finish in full**

Run `npm run stack:core`, prove it is healthy, then run `npm run stack:full`
again. Leave the final machine in full mode because the operator asked for
the colocated full bundle.

**Step 6: Repair and commit only a smoke defect**

If a smoke failure is caused by this work, add the smallest test and fix in
the same task. Otherwise, do not create a commit.

---

### Task 12: Run security and final acceptance gates

**Estimate:** 5 minutes plus command time

**Files:**
- Modify only for review findings.

**Step 1: Security review**

Run the security-review workflow over `origin/main...HEAD`, focusing on:

- fixed Docker argv (no shell injection);
- non-destructive mode switching;
- external volume names;
- token use in the in-console Foundry readiness probe;
- redaction and error output;
- loopback port/public-origin behavior.

Resolve every Critical/High finding. Commit any fix.

**Step 2: Full source acceptance**

```powershell
npm run typecheck
cd agent-desktop
npm run test
node scripts/audit-smoke-safe.cjs
cd ..
npm run build
node scripts/check-i18n-coverage.cjs --strict
node scripts/check-doc-pair.cjs
node scripts/check-mojibake.cjs
git diff --check
```

Expected: >0 test files and >0 tests; 0 failures; all repository gates clean.

**Step 3: Push and wait for CI**

```powershell
git push origin main
gh run list --branch main --commit <HEAD> --limit 4
```

Require CI and Container Publish to pass.

**Step 4: Final runtime check**

```powershell
npm run stack:status
docker compose -p cubecloud-stack -f compose.stack.yaml -f compose.observability.yaml ps
```

Expected: final active project is `cubecloud-stack`, core `cc` is absent,
Foundry inventory is readable, console/Loki/Vector are healthy, and the
console image revision matches `HEAD`.

# Cubecloud Agentic OS Console and Foundry Upgrade Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fast-forward the Agentic OS checkout to `origin/main`, replace the stale local console build and 2026-11-02 Foundry pins with the exact GHCR release images validated on 2026-12-10, and prove both standalone and joined Compose modes remain reproducible without changing application data.

**Architecture:** Keep the existing operator boundary in `scripts/agentic-os-stack.cjs`. Pin release image references in both shipping Compose definitions, update the desktop's expected Foundry identity, and enforce the lock with Vitest. The data-bearing Foundry volume migration is intentionally executed by the separate runtime cutover plan, not by this source plan.

**Tech Stack:** TypeScript, Vitest 3.2.6, Node 22-compatible CommonJS/ESM code, Docker Compose v2, Electron 39, Helm-free local Docker, GHCR OCI image indexes.

## Global Constraints

- Source baseline after sync: `origin/main` at `94bc5cf025c82c1d302d3a22342ee77d0f1cf62b`.
- Product release: `2.10.98`.
- Console release image: `ghcr.io/jzkk720/cubecloud-console-backend:2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165`.
- Do not substitute the `edge` tag, the `latest` tag, or an unqualified local `cubecloud-console-backend:latest` for the release image in a shipping Compose definition.
- Preserve loopback-only published ports and the joined stack's shared network namespace.
- Keep `vitest` on `^3.2.6`; do not upgrade to Vitest 4.
- Keep Foundry telemetry disabled by default for the Cubecloud local-first deployment.
- Do not run `docker compose down -v`.
- Do not start a data-bearing Foundry upgrade until the backup and canary gates in the runtime cutover plan are green.

## Measured Baseline

- The current checkout is branch `probe/reconcile-2026-12-01`, 0 commits ahead and 108 commits behind `origin/main`.
- The fast-forward has no branch-only commits and no incoming-file collision with the current untracked files.
- The live joined console runs local image digest `d6a1a0260f09657da1067d60f43707142bed012607fad6c22b3edaa155cfbf90`, created 2026-11-04.
- The live 2.10.98 candidate is an exact GHCR digest and passed the container canary: 29 checks passed, 1 truthful runtime-auth skip, 0 failed.
- The live old console has no favicon or manifest, and its authenticated AG-UI request returns 404 for `/api/ag-ui/run`.
- The latest upstream Agentic OS CI run passed 215 test files, 2 skipped files, 2,451 tests, 15 skipped tests, the dev-boot gate, the container build/boot/serve gate, and the image publish workflow.
- The currently running Foundry release is site 0.1.2, backend 0.1.1, ontology-agent 0.1.0, and HelixDB 0.0.12.
- The Foundry target is site 0.1.10, backend 0.1.9, ontology-agent 0.1.6, and HelixDB 0.0.22.

## File Structure

- Modify `compose.console.yaml`: define the release-pinned console lane and keep the explicit build override.
- Modify `compose.stack.yaml`: define the release-pinned console plus the joined Foundry release pins.
- Modify `compose.observability.yaml`: pin the current Loki and Vector images without changing the validated pipeline versions.
- Modify `agent-desktop/resources/foundry/compose.yaml`: keep the standalone Foundry lane aligned with the joined release.
- Modify `agent-desktop/src/main/helix-foundry.ts`: make discovery expect the new site image identity.
- Modify `agent-desktop/tests/console-backend-artifacts.test.ts`: update the expected console default.
- Modify `agent-desktop/tests/deploy-console.test.ts`: preserve the explicit local-build lane while testing the pinned shipping default.
- Modify `agent-desktop/tests/helix-foundry.test.ts`: update the expected site identity where explicit old image strings appear.
- Create `agent-desktop/tests/runtime-image-lock.test.ts`: reject mutable or stale shipping image references.
- Modify `.env.console.example`: document release pinning and the `build` escape hatch.
- Modify `agent-desktop/README.md` and `docs/handbook/OPERATIONS.md` only where they describe console image selection or Foundry versions.

---

### Task 1: Fast-forwarding the source checkout

**Files:**
- Modify: Git HEAD and tracked files
- Read only: all untracked files already present under `.vscode/`, `agent-desktop/.design-audit/`, and `docs/plans/external-repos/`

**Interfaces:**
- Consumes: fetched `origin/main` at commit `94bc5cf025c82c1d302d3a22342ee77d0f1cf62b`
- Produces: a checkout with 0/0 divergence and the 108 incoming commits

- [ ] **Step 1: Record a pre-sync source baseline**

  Run from `D:\users\joeyzh\github-pr\cubecloud-agentic-os`:

  ```powershell
  git fetch origin main
  git --no-pager status --short --branch
  git rev-list --left-right --count HEAD...origin/main
  git rev-parse HEAD
  git rev-parse origin/main
  ```

  Expected: the divergence is `0 108`, HEAD is `7f101136359a0221ee1a93ef243cfec184bc8672`, and `origin/main` is `94bc5cf025c82c1d302d3a22342ee77d0f1cf62b`.

- [ ] **Step 2: Preserve the old runtime definition outside Git**

  ```powershell
  $backup = "D:\backups\cubecloud-runtime\2026-12-10-pre-sync"
  New-Item -ItemType Directory -Force $backup | Out-Null
  Copy-Item compose.stack.yaml "$backup\compose.stack.legacy.yaml"
  Copy-Item compose.console.yaml "$backup\compose.console.legacy.yaml"
  docker ps -a --no-trunc > "$backup\docker-ps-before.txt"
  docker image ls --digests > "$backup\docker-images-before.txt"
  docker volume ls > "$backup\docker-volumes-before.txt"
  ```

  Expected: each command exits 0 and the backup directory exists.

- [ ] **Step 3: Fast-forward without rebasing or merging a branch-only history**

  ```powershell
  git merge --ff-only origin/main
  ```

  Expected: Git reports `Fast-forward`.

- [ ] **Step 4: Verify the sync and preserve unrelated untracked files**

  ```powershell
  git rev-list --left-right --count HEAD...origin/main
  git --no-pager status --short --branch
  git --no-pager diff --exit-code
  ```

  Expected: divergence is `0 0`, tracked diff is empty, and any untracked design-audit or external-repo files remain untouched.

---

### Task 2: Adding the failing image-lock regression test

**Files:**
- Create: `agent-desktop/tests/runtime-image-lock.test.ts`
- Test: `agent-desktop/tests/runtime-image-lock.test.ts`

**Interfaces:**
- Consumes: the exact shipping Compose and expected-site files listed below
- Produces: a deterministic test that fails on mutable `edge`, `latest`, or unpinned database/storage images

- [ ] **Step 1: Write the failing test**

  ```typescript
  import { readFileSync } from "node:fs";
  import { join } from "node:path";
  import { describe, expect, it } from "vitest";

  const repoRoot = join(__dirname, "..", "..");

  const read = (relativePath: string): string =>
    readFileSync(join(repoRoot, relativePath), "utf8");

  const consoleTagAndDigest =
    "2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165";

  const exactPins = {
    console:
      "ghcr.io/jzkk720/cubecloud-console-backend:2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165",
    site:
      "ghcr.io/helixdb/foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea",
    foundry:
      "ghcr.io/helixdb/foundry:0.1.9@sha256:9d916ccc8bc1bfb4ec5cc8db4d8052c9374592e124b9161db400baec569e5e3f",
    agent:
      "ghcr.io/helixdb/ontology-agent:0.1.6@sha256:0265de731813903324ef805bb0c3d12c09d90b640af08cbef6025e094577191b",
    helix:
      "ghcr.io/helixdb/helixdb:v0.0.22@sha256:6fb507d4ae9ebd8bdcae0280a1ffb72fbd4a8614675b2a157bc8ec0bf538bfd0",
    storage:
      "chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882",
    mysql:
      "mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b",
    pause:
      "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a",
    loki:
      "grafana/loki:3.2.0@sha256:882e30c20683a48a8b7ca123e6c19988980b4bd13d2ff221dfcbef0fdc631694",
    vector:
      "timberio/vector:0.43.1-alpine@sha256:3677b6007e24e88a6b2a42f51c25fda27b6579e7c3b704fb63c770e5be06cd1a",
  } as const;

  describe("runtime image lock", () => {
    it("pins the console release in core and full modes", () => {
      const core = read("compose.console.yaml");
      const full = read("compose.stack.yaml");

      expect(core).toContain(`CONSOLE_IMAGE_TAG:-${consoleTagAndDigest}`);
      expect(full).toContain(`CONSOLE_IMAGE_TAG:-${consoleTagAndDigest}`);
      expect(core).not.toContain("CONSOLE_IMAGE_TAG:-edge");
      expect(full).not.toContain("CONSOLE_IMAGE_TAG:-edge");
    });

    it("pins the complete Foundry release in both Compose lanes", () => {
      for (const file of [
        "compose.stack.yaml",
        "agent-desktop/resources/foundry/compose.yaml",
      ]) {
        const text = read(file);
        for (const pin of [
          exactPins.site,
          exactPins.foundry,
          exactPins.agent,
          exactPins.helix,
          exactPins.storage,
          exactPins.mysql,
          exactPins.pause,
        ]) {
          expect(text, `${file} must contain ${pin}`).toContain(pin);
        }
      }
    });

    it("pins the observability overlay", () => {
      const text = read("compose.observability.yaml");
      expect(text).toContain(exactPins.loki);
      expect(text).toContain(exactPins.vector);
    });

    it("makes the desktop discovery identity match the site pin", () => {
      expect(read("agent-desktop/src/main/helix-foundry.ts")).toContain(
        exactPins.site,
      );
    });
  });
  ```

- [ ] **Step 2: Run the test to verify it fails**

  Run from `D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop`:

  ```powershell
  npm.cmd exec vitest run tests/runtime-image-lock.test.ts
  ```

  Expected: FAIL because the current Compose files still name `edge`, Foundry 0.1.2/0.1.1/0.1.0/v0.0.12, `mysql:8.0`, and unpinned SeaweedFS/pause.

---

### Task 3: Pinning the console and Foundry release images

**Files:**
- Modify: `compose.console.yaml`
- Modify: `compose.stack.yaml`
- Modify: `agent-desktop/resources/foundry/compose.yaml`
- Modify: `compose.observability.yaml`
- Modify: `agent-desktop/src/main/helix-foundry.ts`
- Modify: `agent-desktop/tests/console-backend-artifacts.test.ts`
- Modify: `agent-desktop/tests/deploy-console.test.ts`
- Modify: `agent-desktop/tests/helix-foundry.test.ts`

**Interfaces:**
- Consumes: the exact release digest matrix in `runtime-image-lock.test.ts`
- Produces: reproducible core/full/standalone Compose resolution and matching desktop discovery

- [ ] **Step 1: Replace the console defaults in both Compose lanes**

  In `compose.console.yaml` and `compose.stack.yaml`, use:

  ```yaml
  image: ${CONSOLE_IMAGE:-ghcr.io/jzkk720/cubecloud-console-backend}:${CONSOLE_IMAGE_TAG:-2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165}
  pull_policy: ${CONSOLE_PULL:-missing}
  ```

  Keep the CI/local build lane explicit by setting `CONSOLE_IMAGE=cubecloud-console-backend-ci`, `CONSOLE_IMAGE_TAG=smoke`, and `CONSOLE_PULL=build` in the source smoke job and in the local deploy script.

- [ ] **Step 2: Replace the `x-images` blocks**

  In `compose.stack.yaml` and `agent-desktop/resources/foundry/compose.yaml`, use:

  ```yaml
  x-images:
    site: &site-image ghcr.io/helixdb/foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea
    foundry: &foundry-image ghcr.io/helixdb/foundry:0.1.9@sha256:9d916ccc8bc1bfb4ec5cc8db4d8052c9374592e124b9161db400baec569e5e3f
    agent: &agent-image ghcr.io/helixdb/ontology-agent:0.1.6@sha256:0265de731813903324ef805bb0c3d12c09d90b640af08cbef6025e094577191b
    helix: &helix-image ghcr.io/helixdb/helixdb:v0.0.22@sha256:6fb507d4ae9ebd8bdcae0280a1ffb72fbd4a8614675b2a157bc8ec0bf538bfd0
  ```

- [ ] **Step 3: Pin the three non-GHCR infrastructure images**

  In the same two files, use:

  ```yaml
  image: registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a
  image: chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882
  image: mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b
  ```

  Keep SeaweedFS at upstream-compatible 4.47. Do not update it to 4.57 as part of the Foundry 0.1.10 adoption.

- [ ] **Step 4: Update desktop discovery**
- [ ] **Step 4: Pin the observability overlay**

  In `compose.observability.yaml`, use:

  ```yaml
  image: grafana/loki:3.2.0@sha256:882e30c20683a48a8b7ca123e6c19988980b4bd13d2ff221dfcbef0fdc631694
  image: timberio/vector:0.43.1-alpine@sha256:3677b6007e24e88a6b2a42f51c25fda27b6579e7c3b704fb63c770e5be06cd1a
  ```

  Keep the checked-in versions because this plan is an identity hardening pass; a Loki or Vector version migration needs a separate configuration compatibility test.

- [ ] **Step 5: Update desktop discovery**

  In `agent-desktop/src/main/helix-foundry.ts`, replace the site constant with:

  ```typescript
  export const FOUNDRY_SITE_IMAGE =
    "ghcr.io/helixdb/foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea";
  ```

  Replace test fixtures that spell the old site release directly, and keep `pinnedSiteDigest()` as the single digest parser used by discovery.

- [ ] **Step 6: Run the focused green suite**

  ```powershell
  npm.cmd exec vitest run tests/runtime-image-lock.test.ts tests/helix-foundry.test.ts tests/deploy-console.test.ts tests/console-backend-artifacts.test.ts
  ```

  Expected: all four files pass and the new image-lock test has 4 passing cases.

---

### Task 4: Adopting the compatible 0.1.10 runtime settings

**Files:**
- Modify: `compose.stack.yaml`
- Modify: `agent-desktop/resources/foundry/compose.yaml`
- Modify: `.env.console.example`
- Test: `agent-desktop/tests/helix-foundry.test.ts`

**Interfaces:**
- Consumes: the pinned Foundry 0.1.9/0.1.10/0.1.6/v0.0.22 images
- Produces: the current API/telemetry environment with Cubecloud's local-first defaults

- [ ] **Step 1: Add the site telemetry defaults**

  In the `site` service of both files, add:

  ```yaml
  FOUNDRY_TELEMETRY: ${FOUNDRY_TELEMETRY:-off}
  DO_NOT_TRACK: ${DO_NOT_TRACK:-1}
  ```

  Do not forward `GH_TOKEN` or `GITHUB_TOKEN` from the host. The joined console does not need the upstream star-prompt integration.

- [ ] **Step 2: Add the backend origin and API port settings**

  In the `foundry` service, add:

  ```yaml
  HELIX_LOCAL__SITE_ORIGIN: http://localhost:${FOUNDRY_PORT:-3000}
  HELIX_LOCAL__MCP_PORT: "8081"
  HELIX_FOUNDRY__REVIEWS__ADVISE__ENABLED: ${FOUNDRY_REVIEW_ADVICE:-false}
  HELIX_FOUNDRY__REVIEWS__ADVISE__MONTHLY_USD: ${FOUNDRY_REVIEW_ADVICE_MONTHLY_USD:-10}
  ```

  In `compose.stack.yaml`, retain the joined console's loopback topology and keep its explicit `FOUNDRY_PORT`/`CONSOLE_PORT` substitutions.

- [ ] **Step 3: Keep the graph telemetry and shared-namespace guards**

  Preserve these lines:

  ```yaml
  HELIX_TELEMETRY_LEVEL: "off"
  HELIX_GRPC_ADDR: "127.0.0.1:8089"
  ```

  Preserve the SeaweedFS `-volume.port=8087` flag and add:

  ```yaml
  stop_grace_period: 1m
  ```

  These are Cubecloud joined-stack compatibility guards; the upstream standalone compose may differ because it no longer shares every process in the same network namespace.

- [ ] **Step 4: Add regression assertions for the release settings**

  Add this test to `agent-desktop/tests/helix-foundry.test.ts`:

  ```typescript
  it("keeps the joined Foundry release local-first", () => {
    const compose = readFileSync(
      join(__dirname, "..", "..", "compose.stack.yaml"),
      "utf8",
    );

    expect(compose).toContain("FOUNDRY_TELEMETRY: ${FOUNDRY_TELEMETRY:-off}");
    expect(compose).toContain('HELIX_TELEMETRY_LEVEL: "off"');
    expect(compose).toContain('HELIX_GRPC_ADDR: "127.0.0.1:8089"');
    expect(compose).not.toContain("GH_TOKEN: ${GH_TOKEN:-}");
    expect(compose).not.toContain("GITHUB_TOKEN: ${GITHUB_TOKEN:-}");
  });
  ```

- [ ] **Step 5: Run the focused test**

  ```powershell
  npm.cmd exec vitest run tests/helix-foundry.test.ts
  ```

  Expected: PASS.

---

### Task 5: Updating operator documentation

**Files:**
- Modify: `.env.console.example`
- Modify: `agent-desktop/README.md`
- Modify: `docs/handbook/OPERATIONS.md`

**Interfaces:**
- Consumes: the exact pinned image refs and supported operator commands
- Produces: one documented release lane and one explicit local-build lane

- [ ] **Step 1: Update `.env.console.example`**

  Use this image block:

  ```dotenv
  # CONSOLE_IMAGE=ghcr.io/jzkk720/cubecloud-console-backend
  # CONSOLE_IMAGE_TAG=2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165
  # CONSOLE_PULL=missing
  # CONSOLE_HERMES_HOME=D:/users/joeyzh/github-pr/hermes-agent/data

  # Local image development only:
  # CONSOLE_IMAGE=cubecloud-console-backend
  # CONSOLE_IMAGE_TAG=local
  # CONSOLE_PULL=build
  ```

- [ ] **Step 2: Document the supported rollout**

  Add one short operational sequence:

  ```powershell
  npm.cmd run stack:status
  npm.cmd run stack:down
  npm.cmd run stack:full
  npm.cmd run stack:status
  ```

  State that raw Compose is troubleshooting-only and that `stack:down` must never be followed by `down -v`.

  State that the operator must adopt the same Hermes profile as the gateway:
  `CONSOLE_HERMES_HOME=D:/users/joeyzh/github-pr/hermes-agent/data`. A separate
  `cc_console-data` volume is allowed only for an intentionally isolated console.

- [ ] **Step 3: Run documentation gates**

  From the repository root:

  ```powershell
  node scripts/check-mojibake.cjs
  node scripts/check-doc-pair.cjs
  node scripts/check-i18n-coverage.cjs
  ```

  Expected: 0 U+FFFD, doc parity passes, and locale coverage passes.

---

### Task 6: Verifying the Agentic OS source plan

**Files:**
- Verify only

**Interfaces:**
- Consumes: all source changes from Tasks 1-5
- Produces: a green source baseline that is safe to hand to the volume cutover plan

- [ ] **Step 1: Validate every Compose definition**

  ```powershell
  $env:CONSOLE_IMAGE = "ghcr.io/jzkk720/cubecloud-console-backend"
  $env:CONSOLE_IMAGE_TAG = "2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165"
  $env:CONSOLE_PULL = "missing"
  docker compose -p cc-verify -f compose.console.yaml config --quiet
  docker compose -p cubecloud-stack-verify -f compose.stack.yaml -f compose.observability.yaml config --quiet
  docker compose -p cubecloud-foundry-verify -f agent-desktop\resources\foundry\compose.yaml config --quiet
  ```

  Expected: all three commands exit 0.

- [ ] **Step 2: Print and inspect resolved images**

  ```powershell
  docker compose -p cc-verify -f compose.console.yaml config --images | Sort-Object -Unique
  docker compose -p cubecloud-stack-verify -f compose.stack.yaml -f compose.observability.yaml config --images | Sort-Object -Unique
  ```

  Expected: the console line is the exact 2.10.98 digest pin, and no output line ends in `:edge` or `:latest`.

  ```powershell
  Remove-Item Env:CONSOLE_IMAGE -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_IMAGE_TAG -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_PULL -ErrorAction SilentlyContinue
  ```

- [ ] **Step 3: Run the desktop typecheck and full test suite**

  From `agent-desktop`:

  ```powershell
  npm.cmd run typecheck
  npm.cmd run test
  node scripts/audit-smoke-safe.cjs
  npm.cmd run verify:bundle
  ```

  Expected: typecheck exits 0, Vitest reports `Test Files > 0` and `Tests > 0`, IPC unknown channels are 0 or explicitly justified, and asar verification exits 0.

- [ ] **Step 4: Run the root docs gates**

  ```powershell
  node scripts/check-mojibake.cjs
  node scripts/check-skill-counts.cjs
  node scripts/check-doc-pair.cjs
  node scripts/check-i18n-coverage.cjs
  ```

  Expected: all four exit 0.

- [ ] **Step 5: Commit the source change**

  ```powershell
  git add compose.console.yaml compose.stack.yaml compose.observability.yaml .env.console.example agent-desktop/resources/foundry/compose.yaml agent-desktop/src/main/helix-foundry.ts agent-desktop/tests/runtime-image-lock.test.ts agent-desktop/tests/helix-foundry.test.ts agent-desktop/tests/deploy-console.test.ts agent-desktop/tests/console-backend-artifacts.test.ts agent-desktop/README.md docs/handbook/OPERATIONS.md
  git commit -m "chore(stack): pin current console and Foundry images" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
  ```

  Expected: commit succeeds. Include the required Co-authored-by trailer.

---

## Self-Review

1. **Spec coverage:** Source sync, console pin, Foundry pin, telemetry behavior, infrastructure pin, tests, docs, Compose validation, desktop tests, and immutable image verification all map to Tasks 1-6.
2. **Placeholder scan:** the plan contains no unspecified items, implementation descriptions, or omitted code.
3. **Type consistency:** the desktop constant, Compose site ref, digest test, and canary ref all use `foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea`.

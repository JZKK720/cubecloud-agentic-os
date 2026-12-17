# Finish the build end-to-end — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take the verified-local fixes to a published, pinned container image that a fresh machine can deploy, with CI proving it rather than a local build.

**Architecture:** The browser shell is compiled into `cubecloud-console-backend`, so a source fix reaches users only through an image. `container-publish.yml` turns a `main` push into `:edge` and a `v*` tag into `:<version>`, and `compose.stack.yaml` pulls that image. Everything below exists to move work across that boundary.

**Tech Stack:** electron-vite (renderer bundle), Node 24 `--experimental-strip-types` kernel, Docker Compose, GitHub Actions, GHCR.

**Spec:** the shipped behaviour is documented in `BRANDING_AND_LICENSE.md` (unreleased entry) and `agent-desktop/changelogs/2.10.96.md`.

## Global Constraints

- `agent-desktop` is NOT an npm workspace; always `cd agent-desktop` first, and use `npm.cmd` on Windows.
- Full suite must report `Test Files > 0` and `Tests > 0`; `passWithNoTests: true` makes a green exit prove nothing.
- Version is declared in exactly two manifests: root `package.json` and `agent-desktop/package.json`.
- Never `docker compose down -v`; volumes carry Foundry secrets, MySQL and workspace state.
- `/api/*` needs the short-lived `x-console-session` returned by a
  same-origin `POST /api/console/bootstrap`; `x-console-token` is
  bootstrap-only and cookies never authenticate. Console capability bodies
  are JSON **arrays**.

## Review Focus

- **`git clean` / branch switch before the commit lands.** The work lived only in the working tree for an hour. Now committed as `f3451c7`; a push is the only durable state.
- **A `:edge` deploy is not a pin.** `:edge` moves on every `main` push, so a later merge can silently change a "verified" host. Release tags exist to stop that.
- **Unvalidated args reach every handler.** A non-array JSON body makes `cap.handler(args)` throw inside the handler's own spread (`args[0]` on `{...}`), surfacing as a 500 that looks like a code defect.
- **Per-boot kernel token.** Unset `CONSOLE_KERNEL_BOOTSTRAP_TOKEN` means the token rotates on every recreate, so any script holding one breaks silently after a restart.
- **Local build vs registry image.** `deploy-console.cjs` builds locally and verifies the served bundle hash; it cannot tell you whether the *published* image is correct. Only a pull can.

---

### Task 1: Bump the version so the image can be pinned (DONE for code; version pending)

**Files:**
- Modify: `package.json` (version)
- Modify: `agent-desktop/package.json` (version)
- Create: `agent-desktop/changelogs/2.10.97.md`

**Interfaces:**
- Consumes: commit `f3451c7`.
- Produces: `2.10.97` in both manifests, consumed by Task 3's tag.

- [ ] **Step 1: Bump both manifests to 2.10.97**

Same value in both files; they are asserted equal by the release workflow.

- [ ] **Step 2: Write `agent-desktop/changelogs/2.10.97.md`**

Follow the 2.10.96 shape: `**Source:**`, `**Supersedes:**`, `**Release tag:**`, the bug, why the gates missed it, what changed, verification. Record the measured evidence: served icon `39649 → 29995`, retired glyph matches `>0 → 0`, `workspaceConsoleUrl` `null → http://host.docker.internal:6767`.

- [ ] **Step 3: Add the pin instruction**

The 2.10.96 notes end with an "Upgrading a deployed console" block. Repeat it with `CONSOLE_IMAGE_TAG=2.10.97`.

- [ ] **Step 4: Verify**

Run: `cd agent-desktop && npm run typecheck`
Expected: exit 0.

- [ ] **Step 5: Commit**

```bash
git add package.json agent-desktop/package.json agent-desktop/changelogs/2.10.97.md
git commit -m "chore(release): 2.10.97 -- canonical brand mark and resolved embed origin"
```

---

### Task 2: Get CI green on the branch, then merge to main

**Files:** none (CI only).

**Interfaces:**
- Consumes: Task 1's commit.
- Produces: green `ci.yml` run on `main`, which triggers `container-publish.yml` → `:edge`.

- [ ] **Step 1: Push the branch and open a PR**

```bash
git push -u origin fix/brand-mark-and-console-url
gh pr create --fill --base main
```

- [ ] **Step 2: Watch all seven CI jobs**

Run: `gh pr checks --watch`
Expected jobs: `check-skill-counts`, `check-doc-pair`, `check-mojibake`, `check-i18n-coverage`, `desktop-shell-checks`, `desktop-shell-dev-boot`, `console-container-smoke`.

- [ ] **Step 3: Treat `console-container-smoke` as the real gate**

That job builds the image from this commit, boots it, asserts `dataflowHealth` is in `/health` routes, and drives `/api/ag-ui/run` end to end. A green run there is the first proof the fix survives packaging — the local deploy proved a *local* build, not a CI one.

- [ ] **Step 4: Merge, then confirm `:edge` advanced**

```bash
gh pr merge --squash --delete-branch
gh run list --workflow=container-publish.yml --limit 3
```

Expected: a run on `main` succeeding. Confirm the digest moved:

```bash
docker pull ghcr.io/jzkk720/cubecloud-console-backend:edge
docker image inspect ghcr.io/jzkk720/cubecloud-console-backend:edge \
  --format '{{index .RepoDigests 0}}'
```

---

### Task 3: Prove the published artifact, on this machine and from scratch

**Files:**
- Modify: `.env` (operator file, untracked) — only if Step 4 is taken.

**Interfaces:**
- Consumes: Task 2's `:edge` (or Task 4's version tag).
- Produces: a console container running the *registry* image, not a local build.

- [ ] **Step 1: Recreate from the registry, not from source**

```bash
CONSOLE_PULL=always npm run stack:full
```

`CONSOLE_PULL=always` is the load-bearing part: the default in `.env` may be `build`, which would rebuild locally and prove nothing about the published image.

- [ ] **Step 2: Assert the served shell is the new one**

```bash
curl -s http://127.0.0.1:6770/icon.png -o /tmp/i.png && stat -c %s /tmp/i.png
```

Expected: `29995`. Anything near `39649` means a stale container or a stale tag.

- [ ] **Step 3: Assert the retired glyph is gone and the route resolves**

```bash
docker exec cubecloud-stack-console-backend-1 \
  sh -c "grep -rl 'M50.0,20.0' /app/out/renderer/assets/ | wc -l"
```

Expected: `0`.

```bash
TOK=$(docker exec cubecloud-stack-console-backend-1 cat /tmp/cubecloud-console/6770/operator-token)
SESSION=$(curl -sS -X POST http://127.0.0.1:6770/api/console/bootstrap \
  -H "x-console-token: $TOK" \
  -H 'origin: http://127.0.0.1:6770' \
  -H 'sec-fetch-site: same-origin' |
  node -e 'let d=""; process.stdin.on("data", c => d += c); process.stdin.on("end", () => process.stdout.write(JSON.parse(d).sessionToken))')
curl -s -X POST http://127.0.0.1:6770/api/console/workspaceConsoleUrl \
  -H "x-console-session: $SESSION" \
  -H 'origin: http://127.0.0.1:6770' \
  -H 'sec-fetch-site: same-origin' \
  -H 'content-type: application/json' -d '[ ]'
```

Expected: `"http://host.docker.internal:6767"` — not `null`.

- [ ] **Step 4: Optional — make the token stable for scripted use**

Unset `CONSOLE_KERNEL_BOOTSTRAP_TOKEN` rotates per boot. To drive the kernel from scripts across restarts, set it in `.env`:

```
CONSOLE_KERNEL_BOOTSTRAP_TOKEN=<32+ char random hex>
```

Then recreate. Do not commit `.env`.

---

### Task 4: Cut the pinned release tag

**Files:** none.

**Interfaces:**
- Consumes: green `main`.
- Produces: `ghcr.io/jzkk720/cubecloud-console-backend:2.10.97` and `:latest`, immutable.

- [ ] **Step 1: Tag and push**

```bash
git tag v2.10.97 && git push origin v2.10.97
```

- [ ] **Step 2: Confirm the versioned image exists**

```bash
docker pull ghcr.io/jzkk720/cubecloud-console-backend:2.10.97
```

- [ ] **Step 3: Point the deployment at the pin**

`.env`:

```
CONSOLE_IMAGE_TAG=2.10.97
CONSOLE_PULL=always
```

Then `npm run stack:full`. From here a `main` push cannot silently change this host.

- [ ] **Step 4: Verify the pin end to end**

Re-run Task 3 Steps 2 and 3. Expected identical results against the versioned tag.

---

### Task 5 (optional, hardening): stop a malformed body from looking like a code defect

**Files:**
- Modify: `agent-desktop/console-backend/registry.ts:399`
- Test: `agent-desktop/tests/console-capability-args.test.ts`

**Interfaces:**
- Consumes: `ConsoleRouteRegistry.get(name)`.
- Produces: a 400 for a non-array body instead of a 500 from the handler.

- [ ] **Step 1: Write the failing test**

Assert a handler that reads `args[0]` is never invoked when the body is `{}`, and that the response is `400` with a message naming the expected shape.

- [ ] **Step 2: Run it to see it fail**

`npm.cmd exec vitest run tests/console-capability-args.test.ts` — expected FAIL, currently a 500.

- [ ] **Step 3: Validate before dispatch**

After `JSON.parse`, require `Array.isArray(parsed)`; otherwise `400 { error: "body must be a JSON args array, e.g. [ ]" }`. Keep the existing `invalid JSON body` branch separate so the two failures stay distinguishable.

- [ ] **Step 4: Re-run, then the full suite**

`npm.cmd run test` — baseline is 216 files / 2461 tests (2455 passed, 6 skipped); expect the new file added and 0 failed.

- [ ] **Step 5: Regenerate artifacts and commit**

```bash
node console-backend/extract-route-map.cjs && node console-backend/extract-dispatch-table.cjs
git add -A && git commit -m "fix(kernel): reject a non-array capability body with 400"
```

---

## Out of scope (deliberate)

- **Making cubecloud-agent the default lane.** The Connection preset only sets gateway URL/copy; turn routing reads `runtime.provider`. Doing it properly needs a preset *plus* a resolver and adapter entry — a product decision, not a finishing step.
- **Foundry write operations.** `foundryGet` is read-only by design; connector creation needs its own acknowledged write path.
- **Electron installer.** Packaging is frozen behind `DESKTOP_BUILD_ENABLED`; the container is the delivery path.

## Verification summary

| # | Command | Green means |
|---|---|---|
| 2 | `gh pr checks --watch` | all 7 jobs pass, incl. container smoke + AG-UI run |
| 2 | `docker image inspect …:edge` | digest moved after merge |
| 3 | `stat -c %s /tmp/i.png` → `29995` | published shell carries the new icon |
| 3 | `grep -rl 'M50.0,20.0'` → `0` | retired glyph absent from the published bundle |
| 3 | `curl … workspaceConsoleUrl` | `http://host.docker.internal:6767`, not `null` |
| 4 | `docker pull …:2.10.97` | an immutable tag exists to pin |

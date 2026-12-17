# Runtime Stack Backup, Cutover, and E2E Verification Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the live Cubecloud Console, Hermes, AI Workspace, and Foundry stack to the exact source/image pins from the two source plans, migrate legacy `cubecloud-stack_*` volumes to the canonical `cubecloud-foundry_*` family after a clean migration rehearsal, and finish with a real cross-stack turn plus persistent-data checks.

**Architecture:** Preserve data before changing containers. Rehearse the Foundry 0.0.12 to 0.0.22 migration on restored copies of the five-volume set, because upstream marks this rewrite as forward-only. Deploy Hermes first, Workspace second, Console core third, and the joined full stack last. Every stage has an identity check, health check, and exact rollback point.

**Tech Stack:** Docker Desktop 29, Docker Compose 5, Windows PowerShell, local bind mounts, GHCR OCI indexes, Node 22, Python 3.12, Vitest, pytest.

## Global Constraints

- Complete `2026-12-10-agentic-os-console-foundry-upgrade.md` and `2026-12-10-owned-runtimes-image-lock.md` before this cutover.
- Do not start Foundry's new images against a volume without a verified backup of `secrets`, `mysql`, `storage`, `helix`, and `work` from the same stopped moment.
- Never test migration by mounting the live Foundry volumes into old and new versions at once.
- Never run `docker compose down -v` on the production project.
- The exact old live image refs and the new exact image refs must be recorded before recreation.
- Keep all backup paths outside Git. Protect the archive directory as user-only.
- Do not print token or `.env` values.
- A failed Foundry migration rolls back to restored old volumes plus the old images. Old images must never run on migrated volumes.
- OpenClaw, Raven, IronClaw, and Laya remain opt-in and do not block the owned runtime cutover when they are absent.

## Current Runtime Baseline

- Agentic OS checkout: 108 commits behind `origin/main` at cutover design time.
- Console live image: local digest `d6a1a0260f09657da1067d60f43707142bed012607fad6c22b3edaa155cfbf90`.
- Console route table: 327 routes; old shell lacks favicon, manifest, and AG-UI.
- Console profile mount: `C:/Users/joeyz/AppData/Local/hermes`, while Hermes serves `D:\users\joeyzh\github-pr\hermes-agent\data`.
- Exact console 2.10.98 canary: 345 routes; 29 checks passed, 1 truthful auth skip, 0 failed.
- Hermes live: source `8421742`, digest `a816ec5fae534bdad9ecef2f2d7cc1b7788817762a7ec47bd92fff6d0b2a4167`, health 200, version 0.23.5.
- Hermes target: source `251d267`, digest `a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a`.
- Workspace live: source release `v0.18.17`, server 0.18.17, 40/40 stack audit checks pass.
- Foundry live: site 0.1.2, backend 0.1.1, ontology-agent 0.1.0, HelixDB 0.0.12, all health checks green.
- Foundry target migration: site 0.1.10, backend 0.1.9, ontology-agent 0.1.6, HelixDB 0.0.22.
- The live project uses legacy volumes `cubecloud-stack_secrets`, `cubecloud-stack_work`, `cubecloud-stack_storage`, `cubecloud-stack_mysql`, and `cubecloud-stack_helix`.
- The operator refuses to run full mode while any legacy application volume exists and requires the canonical `cubecloud-foundry_*` family.
- Workspace L0-L7 baseline: 40/40 passed, including voice round-trip, a real agent turn, terminal execution, shared workspace artifact visibility, and AG-UI.
- Current live Hermes Weixin adapter reports repeated session-expired errors; treat this as a pre-existing platform-session condition and do not expose or rotate its token during the cutover.

## File and Data Structure

- `D:\backups\cubecloud-runtime\2026-12-10-cutover`: access-controlled host backup directory, never committed.
- `cubecloud-stack_*`: old live Foundry volume family.
- `cubecloud-foundry_*`: canonical Foundry volume family required by the supported operator.
- `cc_console-data`: canonical console volume; it is created for operator completeness while the upgraded console explicitly adopts `D:\users\joeyzh\github-pr\hermes-agent\data`.
- `D:\users\joeyzh\github-pr\hermes-agent\data`: Hermes bind-mounted profile and secrets.
- `C:\Users\joeyz\cubecloud-workspace`: shared Hermes/Workspace working tree.
- `cubecloud-agent-full_*`: Workspace persistent data volumes.

---

### Task 1: Capturing a no-secret preflight manifest

**Files:**
- Create outside the repo: `D:\backups\cubecloud-runtime\2026-12-10-cutover\preflight`
- Verify: all three repositories

**Interfaces:**
- Consumes: the live containers and source trees
- Produces: a record sufficient to identify source commits, image digests, Compose ownership, and volume names during rollback

- [ ] **Step 1: Create and protect the cutover directory**

  ```powershell
  $BackupRoot = "D:\backups\cubecloud-runtime\2026-12-10-cutover"
  New-Item -ItemType Directory -Force "$BackupRoot\preflight" | Out-Null
  icacls $BackupRoot /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F"
  ```

  Expected: the directory exists and only the current user receives inherited access.

- [ ] **Step 2: Record Git identities**

  ```powershell
  git -C D:\users\joeyzh\github-pr\cubecloud-agentic-os rev-parse HEAD > "$BackupRoot\preflight\agentic-os-head.txt"
  git -C D:\users\joeyzh\github-pr\cubecloud-agent rev-parse HEAD > "$BackupRoot\preflight\workspace-head.txt"
  git -C D:\users\joeyzh\github-pr\hermes-agent rev-parse HEAD > "$BackupRoot\preflight\hermes-head.txt"
  git -C D:\users\joeyzh\github-pr\cubecloud-agentic-os --no-pager status --short --branch > "$BackupRoot\preflight\agentic-os-status.txt"
  git -C D:\users\joeyzh\github-pr\cubecloud-agent --no-pager status --short --branch > "$BackupRoot\preflight\workspace-status.txt"
  git -C D:\users\joeyzh\github-pr\hermes-agent --no-pager status --short --branch > "$BackupRoot\preflight\hermes-status.txt"
  git -C D:\users\joeyzh\github-pr\cubecloud-agentic-os rev-parse HEAD > "$BackupRoot\preflight\agentic-os-image-pin-commit.txt"
  git -C D:\users\joeyzh\github-pr\cubecloud-agent rev-parse HEAD > "$BackupRoot\preflight\workspace-image-pin-commit.txt"
  git -C D:\users\joeyzh\github-pr\hermes-agent rev-parse HEAD > "$BackupRoot\preflight\hermes-image-pin-commit.txt"
  docker pull alpine:3.22
  ```

  Expected: files exist and source identities match the completed source plans.

- [ ] **Step 3: Record image and Compose identity without environment values**

  ```powershell
  docker ps -a --no-trunc > "$BackupRoot\preflight\containers.txt"
  docker image ls --digests > "$BackupRoot\preflight\images.txt"
  docker volume ls > "$BackupRoot\preflight\volumes.txt"
  docker inspect cubecloud-stack-console-backend-1 --format "{{.Config.Image}}|{{.Image}}" > "$BackupRoot\preflight\console-image.txt"
  docker inspect cubecloud-stack-console-backend-1 --format '{{range .Mounts}}{{.Destination}}={{.Source}}{{println}}{{end}}' > "$BackupRoot\preflight\console-mounts.txt"
  docker inspect hermes-gateway --format "{{.Config.Image}}|{{.Image}}" > "$BackupRoot\preflight\hermes-image.txt"
  docker inspect cubecloud-agent-full-cubecloud-agent-server-1 --format "{{.Config.Image}}|{{.Image}}" > "$BackupRoot\preflight\workspace-server-image.txt"
  ```

  Expected: all identities match the measured baseline section.

- [ ] **Step 4: Re-run the current health baseline**

  ```powershell
  Invoke-RestMethod http://127.0.0.1:6770/health
  Invoke-RestMethod http://127.0.0.1:6767/health
  Invoke-RestMethod http://127.0.0.1:8642/health
  Invoke-RestMethod http://127.0.0.1:18001/health
  Invoke-RestMethod http://127.0.0.1:18889/health
  ```

  Expected: every endpoint returns a successful JSON status.

- [ ] **Step 5: Record the representative Foundry data sample**

  In the UI, select one existing workspace, one existing document, and one existing ontology query. Record only non-secret identifiers, the expected owner/workspace count, and the expected representative result in:

  ```powershell
  New-Item -ItemType Directory -Force "$BackupRoot\preflight" | Out-Null
  $sample = [ordered]@{
    workspace = Read-Host "Existing workspace name"
    document = Read-Host "Existing document title"
    ontologyQuery = Read-Host "Existing read-only ontology query"
    expectedOwnerCount = 1
    expectedWorkspaceCount = [int](Read-Host "Current workspace count")
    expectedRepresentativeResult = Read-Host "Stable non-secret representative result"
  }
  $sample | ConvertTo-Json | Set-Content `
    "$BackupRoot\preflight\foundry-sample.json" `
    -Encoding utf8
  ```

  Expected: the JSON file contains no bearer token, connector credential, document body, or API key. The operator fills the five observed values from the live UI before backup.

---

### Task 2: Backing up all persistent state

**Files:**
- Create outside the repo: `D:\backups\cubecloud-runtime\2026-12-10-cutover\foundry\*`
- Create outside the repo: `D:\backups\cubecloud-runtime\2026-12-10-cutover\workspace\*`
- Create outside the repo: `D:\backups\cubecloud-runtime\2026-12-10-cutover\hermes-data\*`

**Interfaces:**
- Consumes: stopped production volumes
- Produces: tested archives that can restore the old runtime byte-for-byte

- [ ] **Step 1: Stop every state writer without deleting volumes**

  Use the saved pre-sync Compose file:

  ```powershell
  docker compose -p cubecloud-stack -f D:\backups\cubecloud-runtime\2026-12-10-pre-sync\compose.stack.legacy.yaml stop
  docker compose `
    -f D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.quickstart.yaml `
    -f D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.override.yml `
    -f D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.asr.yml `
    stop
  docker compose -f D:\users\joeyzh\github-pr\hermes-agent\docker-compose.upstream.yml stop
  docker ps --filter label=com.docker.compose.project=cubecloud-stack --format "{{.Names}} {{.Status}}"
  docker ps --filter label=com.docker.compose.project=cubecloud-agent-full --format "{{.Names}} {{.Status}}"
  docker ps --filter label=com.docker.compose.project=hermes-agent --format "{{.Names}} {{.Status}}"
  ```

  Expected: all three projects report `Exited` containers, and no command includes `down -v`.

- [ ] **Step 2: Archive the five Foundry volumes together**

  ```powershell
  $FoundryBackup = "$BackupRoot\foundry"
  New-Item -ItemType Directory -Force $FoundryBackup | Out-Null
  $FoundryVolumes = @(
    "cubecloud-stack_secrets",
    "cubecloud-stack_work",
    "cubecloud-stack_storage",
    "cubecloud-stack_mysql",
    "cubecloud-stack_helix"
  )
  foreach ($volume in $FoundryVolumes) {
    docker run --rm `
      -v "${volume}:/from:ro" `
      -v "${FoundryBackup}:/backup" `
      alpine:3.22 `
      sh -lc "tar -czf /backup/$volume.tar.gz -C /from ."
    if ($LASTEXITCODE -ne 0) { throw "Failed to archive $volume" }
  }
  foreach ($volume in $FoundryVolumes) {
    docker run --rm -v "${FoundryBackup}:/backup" alpine:3.22 `
      sh -lc "gzip -t /backup/$volume.tar.gz"
  }
  ```

  Expected: five archives exist and all `gzip -t` calls exit 0.

- [ ] **Step 3: Archive the Workspace state volumes**

  ```powershell
  $WorkspaceBackup = "$BackupRoot\workspace"
  New-Item -ItemType Directory -Force $WorkspaceBackup | Out-Null
  $WorkspaceVolumes = @(
    "cubecloud-agent-full_postgres-data",
    "cubecloud-agent-full_server-data",
    "cubecloud-agent-full_host-data",
    "cubecloud-agent-full_artifact-data",
    "cubecloud-agent-full_skills-data"
  )
  foreach ($volume in $WorkspaceVolumes) {
    docker run --rm `
      -v "${volume}:/from:ro" `
      -v "${WorkspaceBackup}:/backup" `
      alpine:3.22 `
      sh -lc "tar -czf /backup/$volume.tar.gz -C /from ."
    if ($LASTEXITCODE -ne 0) { throw "Failed to archive $volume" }
  }
  ```

  Expected: five Workspace state archives exist. Do not archive TTS/ASR model caches; they can be repulled.

- [ ] **Step 4: Copy the stopped Hermes profile and shared workspace**

  ```powershell
  robocopy D:\users\joeyzh\github-pr\hermes-agent\data "$BackupRoot\hermes-data" /MIR /R:2 /W:2
  if ($LASTEXITCODE -ge 8) { throw "Hermes profile copy failed" }
  robocopy C:\Users\joeyz\cubecloud-workspace "$BackupRoot\shared-workspace" /MIR /R:2 /W:2
  if ($LASTEXITCODE -ge 8) { throw "Workspace copy failed" }
  ```

  Expected: robocopy exits 0-7, which represent successful copy classifications.

---

### Task 3: Rehearsing the Foundry forward-only migration

**Files:**
- Verify only
- Temporary project: `cubecloud-foundry-canary`

**Interfaces:**
- Consumes: restored copies of the five old Foundry volume archives
- Produces: a migrated canary project with preserved owner/workspace data

- [ ] **Step 1: Create the canary volumes**

  ```powershell
  $CanaryVolumes = @(
    "cubecloud-foundry-canary_secrets",
    "cubecloud-foundry-canary_work",
    "cubecloud-foundry-canary_storage",
    "cubecloud-foundry-canary_mysql",
    "cubecloud-foundry-canary_helix"
  )
  foreach ($volume in $CanaryVolumes) {
    docker volume create $volume | Out-Null
  }
  ```

- [ ] **Step 2: Restore the old archives into the canary volumes**

  ```powershell
  $VolumeMap = @{
    "cubecloud-stack_secrets" = "cubecloud-foundry-canary_secrets"
    "cubecloud-stack_work" = "cubecloud-foundry-canary_work"
    "cubecloud-stack_storage" = "cubecloud-foundry-canary_storage"
    "cubecloud-stack_mysql" = "cubecloud-foundry-canary_mysql"
    "cubecloud-stack_helix" = "cubecloud-foundry-canary_helix"
  }
  foreach ($pair in $VolumeMap.GetEnumerator()) {
    $oldVolume = $pair.Key
    $newVolume = $pair.Value
    docker run --rm `
      -v "${newVolume}:/restore" `
      -v "$BackupRoot\foundry:/backup:ro" `
      alpine:3.22 `
      sh -lc "tar -xzf /backup/$oldVolume.tar.gz -C /restore"
    if ($LASTEXITCODE -ne 0) { throw "Failed to restore $oldVolume into $newVolume" }
  }
  ```

- [ ] **Step 3: Start the exact new standalone release on shifted ports**

  From `D:\users\joeyzh\github-pr\cubecloud-agentic-os`:

  ```powershell
  $env:FOUNDRY_PORT = "3901"
  $env:FOUNDRY_API_PORT = "18082"
  docker compose -p cubecloud-foundry-canary `
    -f agent-desktop\resources\foundry\compose.yaml `
    up -d --wait
  ```

  Expected: every service becomes running/healthy and `init-secrets` exits successfully with retained secrets, not regenerated secrets.

- [ ] **Step 4: Prove migration completed**

  ```powershell
  docker compose -p cubecloud-foundry-canary `
    -f agent-desktop\resources\foundry\compose.yaml `
    logs init-secrets
  docker compose -p cubecloud-foundry-canary `
    -f agent-desktop\resources\foundry\compose.yaml `
    ps
  docker exec cubecloud-foundry-canary-foundry-1 sh -lc `
    "curl -fsS http://127.0.0.1:8083/readyz >/dev/null && echo ready"
  Invoke-WebRequest -UseBasicParsing http://localhost:3901
  ```

  Expected: init-secrets says `kept` for existing secret files, readiness prints `ready`, and the site returns 200. Inspect Foundry logs for migration progress until no forward rewrite/load replay remains in progress.

- [ ] **Step 5: Verify preserved identity and workspace data**

  From the canary site container, call Foundry without printing the site token:

  ```powershell
  $whoamiProbe = @'
  const fs = require("node:fs");
  const token = fs.readFileSync("/secrets/site-token", "utf8").trim();
  fetch("http://pod:8081/v1/whoami", {
    headers: { authorization: `Bearer ${token}` }
  }).then(async (response) => {
    if (!response.ok) throw new Error(`whoami returned ${response.status}`);
    const body = await response.json();
    if (!body.user || !Array.isArray(body.workspaces)) {
      throw new Error("owner or workspace inventory missing");
    }
    console.log(JSON.stringify({
      ownerCount: 1,
      workspaceCount: body.workspaces.length
    }));
  }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
  '@
  docker exec cubecloud-foundry-canary-site-1 node -e $whoamiProbe
  ```

  Compare the counts with `$BackupRoot\preflight\foundry-sample.json`, then open the recorded document and run the recorded read-only ontology query in the canary UI. Write the result to the gate only after every comparison matches:

  ```powershell
  Set-Content "$BackupRoot\preflight\foundry-canary.pass" `
    -Encoding utf8 `
    -Value "owner, workspaces, document, and ontology sample verified"
  ```

- [ ] **Step 6: Stop the canary and retain production data unchanged**

  ```powershell
  docker compose -p cubecloud-foundry-canary `
    -f agent-desktop\resources\foundry\compose.yaml `
    stop
  Remove-Item Env:FOUNDRY_PORT -ErrorAction SilentlyContinue
  Remove-Item Env:FOUNDRY_API_PORT -ErrorAction SilentlyContinue
  ```

  Expected: production `cubecloud-stack_*` archives remain untouched and production Foundry is still stopped.

---

### Task 4: Deploying the new Hermes image

**Files:**
- Modify outside Git: `D:\users\joeyzh\github-pr\hermes-agent\.env`

**Interfaces:**
- Consumes: the exact `sha-251d267` digest
- Produces: healthy Hermes web/gateway containers on the same data bind mounts

- [ ] **Step 1: Replace the one image line without touching other env values**

  Use a PowerShell script that never prints file content:

  ```powershell
  $envFile = "D:\users\joeyzh\github-pr\hermes-agent\.env"
  $newPin = "ghcr.io/jzkk720/hermes-agent:sha-251d267@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a"
  $lines = Get-Content $envFile
  $found = $false
  $updated = $lines | ForEach-Object {
    if ($_ -match '^HERMES_FORK_IMAGE=') {
      $found = $true
      "HERMES_FORK_IMAGE=$newPin"
    } else {
      $_
    }
  }
  if (-not $found) { $updated += "HERMES_FORK_IMAGE=$newPin" }
  Set-Content -Path $envFile -Value $updated -Encoding utf8
  ```

- [ ] **Step 2: Pull and recreate through the supported compose file**

  ```powershell
  docker compose -f D:\users\joeyzh\github-pr\hermes-agent\docker-compose.upstream.yml pull
  docker compose -f D:\users\joeyzh\github-pr\hermes-agent\docker-compose.upstream.yml up -d --force-recreate
  ```

- [ ] **Step 3: Verify image identity, health, ports, and auth**

  ```powershell
  docker inspect hermes-gateway --format "{{.Config.Image}}|{{.Image}}"
  docker inspect hermes-web --format "{{.Config.Image}}|{{.Image}}"
  docker compose -f D:\users\joeyzh\github-pr\hermes-agent\docker-compose.upstream.yml ps
  Invoke-RestMethod http://127.0.0.1:8642/health
  Invoke-RestMethod http://127.0.0.1:9119/api/status
  node D:\users\joeyzh\github-pr\cubecloud-agentic-os\scripts\hermes-agent-attach.smoke.cjs
  ```

  Expected: both containers use the `a7bc6e` image ID, both are healthy, 8642 and 9119 answer, and the Hermes smoke exits 0.

- [ ] **Step 4: Verify authenticated model discovery without printing the key**

  ```powershell
  $key = (Get-Content D:\users\joeyzh\github-pr\hermes-agent\data\.env |
    Where-Object { $_ -match '^API_SERVER_KEY=' } |
    Select-Object -First 1) -replace '^API_SERVER_KEY=', ''
  $models = Invoke-RestMethod `
    -Uri http://127.0.0.1:8642/v1/models `
    -Headers @{ Authorization = "Bearer $key" }
  if (-not $models.data) { throw "Hermes returned no models" }
  Remove-Variable key, models
  ```

  Expected: command exits 0 and prints no token.

---

### Task 5: Recreating the AI Workspace on exact release digests

**Files:**
- Verify only: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker`

**Interfaces:**
- Consumes: the source plan's four GHCR pins and the upgraded Hermes runtime
- Produces: the same Workspace 0.18.17 data on immutable image identities

- [ ] **Step 1: Resolve and pull every image**

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker
  try {
    docker compose `
      -f docker-compose.quickstart.yaml `
      -f docker-compose.override.yml `
      -f docker-compose.asr.yml `
      config --quiet
    docker compose `
      -f docker-compose.quickstart.yaml `
      -f docker-compose.override.yml `
      -f docker-compose.asr.yml `
      pull
  } finally {
    Pop-Location
  }
  ```

- [ ] **Step 2: Recreate the project and remove the stale one-shot container**

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker
  try {
    docker compose `
      -f docker-compose.quickstart.yaml `
      -f docker-compose.override.yml `
      -f docker-compose.asr.yml `
      up -d --force-recreate --remove-orphans
  } finally {
    Pop-Location
  }
  ```

  Expected: the v0.18.14 `qwen3-asr-download` container is removed as an orphan, all active services are v0.18.17, and named data volumes are not recreated.

- [ ] **Step 3: Verify all service image IDs**

  ```powershell
  docker inspect cubecloud-agent-full-cubecloud-agent-server-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-agent-full-cubecloud-agent-host-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-agent-asr --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-agent-full-qwen3-tts-1 --format "{{.Config.Image}}|{{.Image}}"
  ```

  Expected: the four image IDs match `42e303f085c4`, `463b4239e9f7`, `bef1755d9ff9`, and `bb0b4f230ff4`.

- [ ] **Step 4: Run the fast Workspace audit**

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agent
  try {
    python scripts/e2e_stack_audit.py --skip-turn
  } finally {
    Pop-Location
  }
  ```

  Expected: all L0-L3 checks pass.

---

### Task 6: Promoting legacy Foundry volumes

**Files:**
- Modify only Docker volumes

**Interfaces:**
- Consumes: the completed backup and successful isolated migration canary
- Produces: canonical `cubecloud-foundry_*` volumes containing the old, not-yet-migrated bytes

- [ ] **Step 1: Reconfirm the canary gate**

  Verify this gate file before continuing:

  ```powershell
  $gate = @(
    (Test-Path "$BackupRoot\preflight\foundry-canary.pass"),
    (Test-Path "$BackupRoot\foundry\cubecloud-stack_secrets.tar.gz"),
    (Test-Path "$BackupRoot\foundry\cubecloud-stack_work.tar.gz"),
    (Test-Path "$BackupRoot\foundry\cubecloud-stack_storage.tar.gz"),
    (Test-Path "$BackupRoot\foundry\cubecloud-stack_mysql.tar.gz"),
    (Test-Path "$BackupRoot\foundry\cubecloud-stack_helix.tar.gz")
  )
  if ($gate -contains $false) { throw "Foundry backup or canary gate is incomplete" }
  ```

- [ ] **Step 2: Create the canonical volume family and restore from backup**

  ```powershell
  $CanonicalMap = @{
    "cubecloud-stack_secrets" = "cubecloud-foundry_secrets"
    "cubecloud-stack_work" = "cubecloud-foundry_work"
    "cubecloud-stack_storage" = "cubecloud-foundry_storage"
    "cubecloud-stack_mysql" = "cubecloud-foundry_mysql"
    "cubecloud-stack_helix" = "cubecloud-foundry_helix"
  }
  foreach ($pair in $CanonicalMap.GetEnumerator()) {
    docker volume create $pair.Value | Out-Null
    docker run --rm `
      -v "$($pair.Value):/restore" `
      -v "$BackupRoot\foundry:/backup:ro" `
      alpine:3.22 `
      sh -lc "tar -xzf /backup/$($pair.Key).tar.gz -C /restore"
    if ($LASTEXITCODE -ne 0) { throw "Failed to restore $($pair.Value)" }
  }
  docker volume create cc_console-data | Out-Null
  ```

- [ ] **Step 3: Remove only the exact legacy volumes after archive verification**

  This step is intentionally destructive and happens only after all five backup files passed `gzip -t` and the canary passed.

  ```powershell
  docker volume rm `
    cubecloud-stack_secrets `
    cubecloud-stack_work `
    cubecloud-stack_storage `
    cubecloud-stack_mysql `
    cubecloud-stack_helix
  ```

  Expected: each exact old volume is removed. If any command refuses, stop and find the remaining container mount instead of using force.

- [ ] **Step 4: Verify the operator volume plan is now usable**

  From `D:\users\joeyzh\github-pr\cubecloud-agentic-os`:

  ```powershell
  node -e "const s=require('./scripts/agentic-os-stack.cjs'); const o=require('child_process').execFileSync('docker',['volume','ls','--format','{{.Name}}'],{encoding:'utf8'}).trim().split(/\\r?\\n/); console.log(JSON.stringify(s.planVolumes(o)))"
  ```

  Expected: `{"ok":true,"create":[]}`.

---

### Task 7: Deploying the console and full joined stack

**Files:**
- Verify only

**Interfaces:**
- Consumes: canonical volumes, updated source, upgraded Hermes, upgraded Workspace
- Produces: the exact console 2.10.98 image joined to migrated Foundry 0.1.10

- [ ] **Step 1: Start core mode on the exact console release**

  Keep this PowerShell session open through Task 8:

  ```powershell
  $consoleEnvFile = "D:\users\joeyzh\github-pr\cubecloud-agentic-os\.env"
  $hermesKeyLine = Get-Content D:\users\joeyzh\github-pr\hermes-agent\data\.env |
    Where-Object { $_ -match '^API_SERVER_KEY=' } |
    Select-Object -First 1
  if (-not $hermesKeyLine) { throw "Hermes API_SERVER_KEY is missing" }
  $consoleSettings = [ordered]@{
    CONSOLE_IMAGE = "ghcr.io/jzkk720/cubecloud-console-backend"
    CONSOLE_IMAGE_TAG = "2.10.98@sha256:cba1a1b23dec05dcada8e603230e15815608f6f2b392c3500a64e85e402de165"
    CONSOLE_PULL = "missing"
    CONSOLE_HERMES_HOME = "D:/users/joeyzh/github-pr/hermes-agent/data"
    HERMES_API_SERVER_KEY = $hermesKeyLine -replace '^API_SERVER_KEY=', ''
  }
  $remaining = Get-Content $consoleEnvFile | Where-Object {
    $_ -notmatch '^(CONSOLE_IMAGE|CONSOLE_IMAGE_TAG|CONSOLE_PULL|CONSOLE_HERMES_HOME|HERMES_API_SERVER_KEY)='
  }
  $lines = @($remaining)
  foreach ($entry in $consoleSettings.GetEnumerator()) {
    $lines += "$($entry.Key)=$($entry.Value)"
  }
  Set-Content $consoleEnvFile $lines -Encoding utf8
  $env:CONSOLE_IMAGE = $consoleSettings.CONSOLE_IMAGE
  $env:CONSOLE_IMAGE_TAG = $consoleSettings.CONSOLE_IMAGE_TAG
  $env:CONSOLE_PULL = $consoleSettings.CONSOLE_PULL
  $env:CONSOLE_HERMES_HOME = $consoleSettings.CONSOLE_HERMES_HOME
  $env:HERMES_API_SERVER_KEY = $consoleSettings.HERMES_API_SERVER_KEY
  $consoleToken = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
  $env:CONSOLE_KERNEL_BOOTSTRAP_TOKEN = $consoleToken
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os
  try {
    npm.cmd run stack:core
    npm.cmd run stack:status
  } finally {
    Pop-Location
  }
  ```

  Expected: only project `cc` is active, and the console is healthy on loopback 6770.

- [ ] **Step 2: Run the console E2E with an operator token**

  ```powershell
  if ([string]::IsNullOrWhiteSpace($env:CONSOLE_KERNEL_BOOTSTRAP_TOKEN)) {
    throw "CONSOLE_KERNEL_BOOTSTRAP_TOKEN must remain set from Step 1"
  }
  $env:CONSOLE_E2E_EXPECT_TEXT = "1"
  node D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\console-backend\e2e-container.cjs
  Remove-Item Env:CONSOLE_E2E_EXPECT_TEXT -ErrorAction SilentlyContinue
  ```

  Expected: 30 checks pass and 0 fail because the production console receives the real Hermes key.

- [ ] **Step 3: Switch to full mode through the operator**

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os
  try {
    npm.cmd run stack:full
    npm.cmd run stack:status
  } finally {
    Pop-Location
  }
  ```

  Expected: the operator stops core safely, starts `cubecloud-stack`, reuses canonical state, waits for Foundry migration readiness, and reports full mode only after the readiness probes pass.

- [ ] **Step 4: Assert exact production identities**

  ```powershell
  docker inspect cubecloud-stack-console-backend-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-site-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-foundry-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-ontology-agent-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-helix-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-storage-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-mysql-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-loki-1 --format "{{.Config.Image}}|{{.Image}}"
  docker inspect cubecloud-stack-vector-1 --format "{{.Config.Image}}|{{.Image}}"
  $consoleMounts = docker inspect cubecloud-stack-console-backend-1 --format '{{range .Mounts}}{{.Destination}}={{.Source}}{{println}}{{end}}'
  if ($consoleMounts -notmatch '/data/hermes=D:\\users\\joeyzh\\github-pr\\hermes-agent\\data') {
    throw "Console is not attached to the Hermes profile"
  }
  ```

  Expected: every `.Config.Image` exactly matches the full tag+digest in the source plans. The platform manifest in `.Image` may differ by host architecture, so compare each full reference rather than hard-coding a platform manifest.

- [ ] **Step 5: Verify Foundry migration completion**

  ```powershell
  docker exec cubecloud-stack-foundry-1 sh -lc "curl -fsS http://127.0.0.1:8083/readyz >/dev/null && echo ready"
  Invoke-WebRequest -UseBasicParsing http://localhost:3900
  docker compose -p cubecloud-stack -f compose.stack.yaml -f compose.observability.yaml ps
  docker compose -p cubecloud-stack -f compose.stack.yaml -f compose.observability.yaml logs --since 30m foundry helix ontology-agent storage mysql
  ```

  Expected: readiness returns 200, the site returns 200, all required services are healthy, and logs contain no active migration failure, contract mismatch, or failed load replay.

---

### Task 8: Running the complete cross-stack E2E ladder

**Files:**
- Verify only

**Interfaces:**
- Consumes: all upgraded and migrated runtime components
- Produces: final release evidence or an explicit rollback trigger

- [ ] **Step 1: Run the complete Workspace audit**

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agent
  try {
    python scripts/e2e_stack_audit.py
  } finally {
    Pop-Location
  }
  ```

  Expected: 40/40 checks pass, including a real agent turn, tool execution, and artifact visibility.

- [ ] **Step 2: Run console E2E again against the joined stack**

  ```powershell
  $env:CONSOLE_E2E_URL = "http://127.0.0.1:6770"
  if ([string]::IsNullOrWhiteSpace($env:CONSOLE_KERNEL_BOOTSTRAP_TOKEN)) {
    throw "Run Task 7 and Task 8 in the same secured PowerShell session"
  }
  $env:CONSOLE_E2E_EXPECT_TEXT = "1"
  node D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop\console-backend\e2e-container.cjs
  Remove-Item Env:CONSOLE_E2E_URL -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_E2E_EXPECT_TEXT -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_KERNEL_BOOTSTRAP_TOKEN -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_IMAGE -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_IMAGE_TAG -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_PULL -ErrorAction SilentlyContinue
  Remove-Item Env:HERMES_API_SERVER_KEY -ErrorAction SilentlyContinue
  Remove-Item Env:CONSOLE_HERMES_HOME -ErrorAction SilentlyContinue
  Remove-Variable consoleToken, hermesKeyLine, consoleSettings -ErrorAction SilentlyContinue
  ```

  The token and API key stay only in the secured operator shell and container environment. Expected: 30 checks pass and 0 fail.

- [ ] **Step 3: Run the runtime smoke matrix**

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os
  try {
    node scripts/hermes-agent-attach.smoke.cjs
    node scripts/runtime-gateways.smoke.cjs
  } finally {
    Pop-Location
  }
  ```

  Expected: Hermes passes; OpenClaw and Raven are skipped while absent. Do not report the opt-in absences as regressions.

- [ ] **Step 4: Run Foundry data checks**

  Verify:

  - the owner and workspace count through the operator's authenticated probe;
  - an existing connector still decrypts and syncs;
  - an existing document opens;
  - an existing ontology query returns the same representative row as before.

  Do not merely check the site 200 response.

- [ ] **Step 5: Run release-local validation**

  Agentic OS:

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os\agent-desktop
  try {
    npm.cmd run typecheck
    npm.cmd run test
    node scripts/audit-smoke-safe.cjs
  } finally {
    Pop-Location
  }
  ```

  Workspace:

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agent
  try {
    uv run pytest tests/deploy -q
  } finally {
    Pop-Location
  }
  ```

  Hermes:

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\hermes-agent
  try {
    python scripts/check
  } finally {
    Pop-Location
  }
  ```

  Expected: every command exits 0 and Agentic OS Vitest reports nonzero test-file and test counts.

---

### Task 9: Rolling back safely

**Files:**
- Modify only local runtime state

**Interfaces:**
- Consumes: a failure at any E2E gate
- Produces: the previous runtime image/config/volume generation, restored as one coherent set

The reviewed source branches stay in place during runtime rollback. Reverting the
118 Agentic OS, 7 Workspace, or 4 Hermes implementation commits is intentionally
out of scope for a production recovery: the rollback is reproducible through
gitignored runtime pins, bind overrides, old image digests, and restored volumes,
and the source remains ready for a corrected redeploy.

At the start of a fresh PowerShell session, establish the backup root and
sanitize and pin the Docker client before any rollback Docker command. Keep the
Docker daemon controls in that same trusted context for every Task 9 step:

```powershell
$BackupRoot = "D:\backups\cubecloud-runtime\2026-12-10-cutover"
$DockerClientOverrideNames = @(
  "DOCKER_HOST"
  "DOCKER_CONTEXT"
  "DOCKER_CONFIG"
  "DOCKER_TLS_VERIFY"
  "DOCKER_CERT_PATH"
  "COMPOSE_PROJECT_NAME"
  "COMPOSE_FILE"
  "COMPOSE_PROFILES"
  "COMPOSE_ENV_FILES"
  "COMPOSE_DISABLE_ENV_FILE"
)
function Clear-DockerClientOverrides {
  foreach ($name in $DockerClientOverrideNames) {
    [Environment]::SetEnvironmentVariable($name, $null, "Process")
  }
}
function Assert-TrustedDockerClient {
  Clear-DockerClientOverrides
  docker context use desktop-linux *> $null
  if ($LASTEXITCODE -ne 0) {
    throw "Abort: failed to select the trusted desktop-linux Docker context"
  }
  $activeDockerContext = @(
    docker context show
  )
  if (
    $LASTEXITCODE -ne 0 -or
    $activeDockerContext.Count -ne 1 -or
    [string]$activeDockerContext[0] -cne "desktop-linux"
  ) {
    throw "Abort: Docker must use the desktop-linux context"
  }
  $dockerInfoJson = @(
    docker info --format '{{json .}}'
  )
  if ($LASTEXITCODE -ne 0 -or $dockerInfoJson.Count -ne 1) {
    throw "Abort: failed to inspect the trusted Docker daemon"
  }
  $dockerInfo = [string]$dockerInfoJson[0] | ConvertFrom-Json
  if ([string]$dockerInfo.Name -cne "docker-desktop") {
    throw "Abort: Docker daemon name must be docker-desktop"
  }
  if ([string]$dockerInfo.ServerVersion -cne "29.10.1") {
    throw "Abort: Docker daemon version must be 29.10.1"
  }
  if ([string]$dockerInfo.DockerRootDir -cne "/var/lib/docker") {
    throw "Abort: Docker daemon root must be /var/lib/docker"
  }
}
Assert-TrustedDockerClient
```

- [ ] **Step 1: Roll back Hermes if it alone failed**

  Replace `HERMES_FORK_IMAGE` and the root workspace binding with the exact
  rollback values without printing the remaining `.env` lines. Clear inherited
  `HERMES_FORK_IMAGE`, `POSTGRES_PASSWORD`, `CUBECLOUD_WORKSPACE_DIR`, and
  `API_SERVER_KEY` process values, along with every Docker/Compose selector,
  before the rewrite, before effective-config rendering, and before recreation.
  Use the explicit trusted workspace, explicit trusted data directory, explicit
  Hermes project directory, and the trusted root `.env` followed by `data\.env`.
  Capture the JSON without displaying it, assert the project, exact old image,
  all three loopback ports, and exactly one trusted data and workspace bind on
  each Hermes service. Privately compare each service's `API_SERVER_KEY` with the
  trusted `data\.env` value:

  ```powershell
  $hermesRoot = "D:\users\joeyzh\github-pr\hermes-agent"
  $trustedWorkspaceDirectory = "C:\Users\joeyz\cubecloud-workspace"
  $trustedDataDirectory = "D:\users\joeyzh\github-pr\hermes-agent\data"
  $envFile = Join-Path $hermesRoot ".env"
  $trustedEnvFile = Join-Path $trustedDataDirectory ".env"
  $composeFile = Join-Path $hermesRoot "docker-compose.upstream.yml"
  foreach ($requiredPath in @(
    $trustedWorkspaceDirectory,
    $trustedDataDirectory,
    $envFile,
    $trustedEnvFile,
    $composeFile
  )) {
    if (-not (Test-Path -LiteralPath $requiredPath)) {
      throw "Missing trusted Hermes rollback path: $requiredPath"
    }
  }
  $oldPin = "ghcr.io/jzkk720/hermes-agent@sha256:a816ec5fae534bdad9ecef2f2d7cc1b7788817762a7ec47bd92fff6d0b2a4167"
  $composeOverrideNames = @(
    "API_SERVER_KEY"
    "HERMES_FORK_IMAGE"
    "POSTGRES_PASSWORD"
    "CUBECLOUD_WORKSPACE_DIR"
  )
  function Clear-HermesRollbackOverrides {
    $overrideNames = @(
      $composeOverrideNames
      $DockerClientOverrideNames
    ) | Sort-Object -Unique
    foreach ($name in $overrideNames) {
      [Environment]::SetEnvironmentVariable($name, $null, "Process")
    }
  }
  Clear-HermesRollbackOverrides
  Assert-TrustedDockerClient

  $trustedApiServerKeyLines = @(
    Get-Content -LiteralPath $trustedEnvFile | Where-Object {
      $_.StartsWith("API_SERVER_KEY=", [StringComparison]::Ordinal)
    }
  )
  if ($trustedApiServerKeyLines.Count -ne 1) {
    throw "Expected exactly one trusted API_SERVER_KEY line, found $($trustedApiServerKeyLines.Count)"
  }
  $trustedApiServerKey = $trustedApiServerKeyLines[0].Substring(
    "API_SERVER_KEY=".Length
  )
  if ([string]::IsNullOrWhiteSpace($trustedApiServerKey)) {
    throw "The trusted API_SERVER_KEY value is empty"
  }

  $requiredRootValues = [ordered]@{
    HERMES_FORK_IMAGE = $oldPin
    CUBECLOUD_WORKSPACE_DIR = $trustedWorkspaceDirectory
  }
  $text = [IO.File]::ReadAllText($envFile)
  foreach ($entry in $requiredRootValues.GetEnumerator()) {
    $name = [string]$entry.Key
    $pattern = "(?m)^$([regex]::Escape($name))=.*$"
    $matches = [regex]::Matches($text, $pattern)
    if ($matches.Count -gt 1) {
      throw "Expected at most one $name line in the Hermes root .env, found $($matches.Count)"
    }
    $line = "$name=$($entry.Value)"
    if ($matches.Count -eq 0) {
      if (
        $text.Length -ne 0 -and
        -not $text.EndsWith("`n", [StringComparison]::Ordinal)
      ) {
        $text += "`n"
      }
      $text += "$line`n"
    } else {
      $text = [regex]::Replace($text, $pattern, $line, 1)
    }
  }
  [IO.File]::WriteAllText(
    $envFile,
    $text,
    [Text.UTF8Encoding]::new($false)
  )

  Clear-HermesRollbackOverrides
  $effectiveComposeJson = @(
    docker compose `
      -p hermes-agent `
      --project-directory $hermesRoot `
      --env-file $envFile `
      --env-file $trustedEnvFile `
      -f $composeFile `
      config --format json
  )
  if ($LASTEXITCODE -ne 0) {
    throw "Abort: failed to render the effective Hermes Compose configuration"
  }
  $effectiveCompose = (
    $effectiveComposeJson -join [Environment]::NewLine
  ) | ConvertFrom-Json
  if ([string]$effectiveCompose.name -ne "hermes-agent") {
    throw "Abort: effective Hermes Compose project must be hermes-agent"
  }

  function Assert-HermesPublishedPorts {
    param(
      [Parameter(Mandatory)]
      [object]$Service,
      [Parameter(Mandatory)]
      [string]$ServiceName,
      [Parameter(Mandatory)]
      [string[]]$ExpectedPorts
    )

    $actualPorts = @(
      $Service.ports | ForEach-Object {
        "$($_.host_ip):$($_.published):$($_.target):$($_.protocol)"
      }
    ) | Sort-Object
    $expectedPortsSorted = @($ExpectedPorts) | Sort-Object
    $portDifference = @(Compare-Object $expectedPortsSorted $actualPorts)
    if ($portDifference.Count -ne 0) {
      throw "Abort: effective Hermes $ServiceName ports are not exactly $($expectedPortsSorted -join ', ')"
    }
  }
  function Get-TrustedHermesPath {
    param([Parameter(Mandatory)][string]$Path)

    return [IO.Path]::GetFullPath($Path).TrimEnd(
      [char[]]@("\\", "/")
    )
  }
  function Assert-HermesRollbackMounts {
    param(
      [Parameter(Mandatory)]
      [object]$Service,
      [Parameter(Mandatory)]
      [string]$ServiceName
    )

    $expectedMountSources = [ordered]@{
      "/opt/data" = Get-TrustedHermesPath $trustedDataDirectory
      "/workspace" = Get-TrustedHermesPath $trustedWorkspaceDirectory
    }
    $rollbackMounts = @(
      $Service.volumes | Where-Object {
        [string]$_.target -in @($expectedMountSources.Keys)
      }
    )
    $trustedSourceMounts = @()
    foreach ($mount in @($Service.volumes)) {
      if ([string]$mount.type -ceq "bind") {
        $sourcePath = Get-TrustedHermesPath ([string]$mount.source)
        if ($sourcePath -in @($expectedMountSources.Values)) {
          $trustedSourceMounts += $mount
        }
      }
    }
    if (
      $rollbackMounts.Count -ne 2 -or
      $trustedSourceMounts.Count -ne 2
    ) {
      throw "Abort: effective Hermes $ServiceName must have exactly two trusted data/workspace mounts"
    }
    foreach ($entry in $expectedMountSources.GetEnumerator()) {
      $mounts = @(
        $rollbackMounts | Where-Object {
          [string]$_.target -ceq [string]$entry.Key
        }
      )
      if ($mounts.Count -ne 1 -or [string]$mounts[0].type -cne "bind") {
        throw "Abort: effective Hermes $ServiceName has the wrong $($entry.Key) bind shape"
      }
      $effectiveSource = Get-TrustedHermesPath ([string]$mounts[0].source)
      if ($effectiveSource -ine [string]$entry.Value) {
        throw "Abort: effective Hermes $ServiceName $($entry.Key) bind does not use the trusted source"
      }
    }
  }

  foreach ($serviceName in @("hermes-web", "hermes-gateway")) {
    $effectiveServiceProperty =
      $effectiveCompose.services.PSObject.Properties[$serviceName]
    if (-not $effectiveServiceProperty -or
      -not $effectiveServiceProperty.Value) {
      throw "Abort: effective Hermes service $serviceName is missing"
    }
    $effectiveService = $effectiveServiceProperty.Value
    $effectiveImage = [string]$effectiveService.image
    if ($effectiveImage -cne $oldPin) {
      throw "Abort: effective Hermes service $serviceName must use the exact rollback image $oldPin"
    }
    $effectiveEnvironment = $effectiveService.environment
    $effectiveApiServerKeyProperty =
      $effectiveEnvironment.PSObject.Properties["API_SERVER_KEY"]
    if (-not $effectiveApiServerKeyProperty) {
      throw "Abort: effective Hermes service $serviceName is missing API_SERVER_KEY"
    }
    if (
      [string]$effectiveApiServerKeyProperty.Value -cne $trustedApiServerKey
    ) {
      throw "Abort: effective Hermes service $serviceName API_SERVER_KEY does not match the trusted data/.env value"
    }
    Assert-HermesRollbackMounts `
      -Service $effectiveService `
      -ServiceName $serviceName
    if ($serviceName -eq "hermes-web") {
      Assert-HermesPublishedPorts `
        -Service $effectiveService `
        -ServiceName $serviceName `
        -ExpectedPorts @("127.0.0.1:9119:9119:tcp")
    } else {
      Assert-HermesPublishedPorts `
        -Service $effectiveService `
        -ServiceName $serviceName `
        -ExpectedPorts @(
          "127.0.0.1:8642:8642:tcp"
          "127.0.0.1:8644:8644:tcp"
        )
    }
  }
  Remove-Variable `
    trustedApiServerKey, `
    trustedApiServerKeyLines, `
    effectiveComposeJson, `
    effectiveCompose, `
    effectiveServiceProperty, `
    effectiveService, `
    effectiveEnvironment, `
    effectiveApiServerKeyProperty `
    -ErrorAction SilentlyContinue

  Clear-HermesRollbackOverrides
  docker compose `
    -p hermes-agent `
    --project-directory $hermesRoot `
    --env-file $envFile `
    --env-file $trustedEnvFile `
    -f $composeFile `
    up -d --force-recreate
  if ($LASTEXITCODE -ne 0) {
    throw "Abort: failed to recreate the Hermes rollback project"
  }
  ```

  Expected: Compose renders project `hermes-agent`; both Hermes services use the
  exact old `a816ec5fae53` digest pin; the only published Hermes ports are
  loopback `9119` for the web service and `8642`/`8644` for the gateway; each
  service has exactly one data bind to
  `D:\users\joeyzh\github-pr\hermes-agent\data` and one workspace bind to
  `C:\Users\joeyz\cubecloud-workspace`; and both effective `API_SERVER_KEY`
  values privately equal the trusted `data\.env` value without printing it.

- [ ] **Step 2: Roll back Workspace if its E2E failed**

  Discover every variable interpolated by the three Workspace Compose files,
  clear those process-scoped values plus `HERMES_API_KEY`,
  `CUBECLOUD_AUTH_PROVIDER`, `CUBECLOUD_AUTH_HEADER`, and every relevant
  `COMPOSE_*` selection variable, and then replace the gitignored Workspace
  `.env` with only the exact rollback values and allowlisted persistent runtime
  values. Do not retain unrelated lines from the upgraded `.env`. Keep
  `CUBECLOUD_BIND_ADDRESS` on loopback for the normal rollback path. If an
  operator intentionally chooses a non-loopback bind, first require
  `CUBECLOUD_AUTH_ENABLED=1`, `CUBECLOUD_LOCAL_SINGLE_USER=0`, and an
  authenticated TLS reverse proxy. That public exception also requires the
  verified `header` provider and the proxy's exact trusted identity header name;
  set `$validatedPublicAuthProvider` and `$validatedPublicAuthHeader` only
  after verifying both. If any requirement is not verified, abort before
  changing `.env` or recreating the project. For that exception, set
  `$authenticatedTlsReverseProxyReady` to `$true` only after the proxy has been
  verified. Leave the provider and header validation variables empty for the
  normal loopback rollback; any stale non-empty effective provider/header pair
  is rejected. Both effective-config rendering and recreation use the explicit
  Workspace `.env`, `cubecloud-agent-full` project, and `voice-asr` profile. The
  effective server `HERMES_API_KEY` must privately match the trusted value
  carried forward from that `.env`.

  ```powershell
  Assert-TrustedDockerClient
  $envFile = "D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env"
  $composeDirectory = Split-Path -Parent $envFile
  $composeFiles = @(
    (Join-Path $composeDirectory "docker-compose.quickstart.yaml")
    (Join-Path $composeDirectory "docker-compose.override.yml")
    (Join-Path $composeDirectory "docker-compose.asr.yml")
  )
  $composeEnvironmentNames = @(
    foreach ($composeFile in $composeFiles) {
      if (-not (Test-Path -LiteralPath $composeFile -PathType Leaf)) {
        throw "Missing Workspace Compose file: $composeFile"
      }
      $composeText = [IO.File]::ReadAllText($composeFile)
      foreach ($match in [regex]::Matches(
        $composeText,
        '\$\{([A-Za-z_][A-Za-z0-9_]*)'
      )) {
        $match.Groups[1].Value
      }
    }
  ) | Sort-Object -Unique
  $requiredComposeEnvironmentNames = @(
    "CUBECLOUD_BIND_ADDRESS",
    "CUBECLOUD_PUBLISHED_PORT",
    "EXISTING_QWEN_TTS_PUBLISH_HOST",
    "QWEN_TTS_PUBLISHED_PORT",
    "CUBECLOUD_WS_ALLOWED_ORIGINS",
    "CUBECLOUD_AUTH_ENABLED",
    "CUBECLOUD_LOCAL_SINGLE_USER",
    "HERMES_API_KEY",
    "CUBECLOUD_AUTH_PROVIDER",
    "CUBECLOUD_AUTH_HEADER"
  )
  $missingComposeEnvironmentNames = @(
    $requiredComposeEnvironmentNames | Where-Object {
      $composeEnvironmentNames -notcontains $_
    }
  )
  if ($missingComposeEnvironmentNames.Count -ne 0) {
    throw "Workspace Compose no longer exposes every required rollback override: $($missingComposeEnvironmentNames -join ', ')"
  }
  $composeOverrideNames = @(
    $composeEnvironmentNames
    "HERMES_API_KEY"
    "CUBECLOUD_AUTH_PROVIDER"
    "CUBECLOUD_AUTH_HEADER"
    "COMPOSE_PROJECT_NAME"
    "COMPOSE_FILE"
    "COMPOSE_PROFILES"
    "COMPOSE_ENV_FILES"
    "COMPOSE_DISABLE_ENV_FILE"
  ) | Sort-Object -Unique
  foreach ($name in $composeOverrideNames) {
    [Environment]::SetEnvironmentVariable($name, $null, "Process")
  }
  $oldValues = [ordered]@{
    CUBECLOUD_IMAGE = "ghcr.io/jzkk720/cubecloud-agent-server"
    CUBECLOUD_IMAGE_TAG = "v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338"
    CUBECLOUD_SERVER_IMAGE = "ghcr.io/jzkk720/cubecloud-agent-server:v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338"
    CUBECLOUD_HOST_IMAGE = "ghcr.io/jzkk720/cubecloud-agent-host"
    CUBECLOUD_HOST_IMAGE_TAG = "v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c"
    QWEN3_TTS_IMAGE = "ghcr.io/jzkk720/cubecloud-agent-qwen3-tts"
    QWEN3_TTS_TAG = "v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e"
    QWEN3_ASR_IMAGE = "ghcr.io/jzkk720/cubecloud-agent-qwen3-asr"
    QWEN3_ASR_TAG = "v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6"
    HERMES_IMAGE = "ghcr.io/jzkk720/hermes-agent"
    HERMES_IMAGE_TAG = "sha-8421742@sha256:a816ec5fae534bdad9ecef2f2d7cc1b7788817762a7ec47bd92fff6d0b2a4167"
    CUBECLOUD_BIND_ADDRESS = "127.0.0.1"
    CUBECLOUD_PUBLISHED_PORT = "6767"
    EXISTING_HERMES_PORT = "8642"
    EXISTING_OLLAMA_PORT = "11434"
    EXISTING_QWEN_TTS_PUBLISH_HOST = "127.0.0.1"
    QWEN_TTS_PUBLISHED_PORT = "18889"
    HOST_QWENTTS_WRAPPER_PORT = "8890"
    HOST_WORKSPACE_PATH = "C:\Users\joeyz\cubecloud-workspace"
    CUBECLOUD_AUTH_ENABLED = "0"
    CUBECLOUD_LOCAL_SINGLE_USER = "1"
    CUBECLOUD_AUTH_PROVIDER = ""
    CUBECLOUD_AUTH_HEADER = ""
    CUBECLOUD_WS_ALLOWED_ORIGINS = ""
  }
  $oldImageRefs = [ordered]@{
    "cubecloud-agent-server" = "ghcr.io/jzkk720/cubecloud-agent-server:v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338"
    "cubecloud-agent-host" = "ghcr.io/jzkk720/cubecloud-agent-host:v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c"
    "qwen3-tts" = "ghcr.io/jzkk720/cubecloud-agent-qwen3-tts:v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e"
    "qwen3-asr" = "ghcr.io/jzkk720/cubecloud-agent-qwen3-asr:v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6"
    "qwen3-asr-download" = "ghcr.io/jzkk720/cubecloud-agent-qwen3-asr:v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6"
  }
  $authenticatedTlsReverseProxyReady = $false
  $validatedPublicAuthProvider = $null
  $validatedPublicAuthHeader = $null
  $validatedPublicAuthPair = (
    $validatedPublicAuthProvider -eq "header" -and
    -not [string]::IsNullOrWhiteSpace($validatedPublicAuthHeader)
  )
  if ($oldValues.CUBECLOUD_BIND_ADDRESS -notin @("127.0.0.1", "::1")) {
    if (
      $oldValues.CUBECLOUD_AUTH_ENABLED -ne "1" -or
      $oldValues.CUBECLOUD_LOCAL_SINGLE_USER -ne "0" -or
      -not $authenticatedTlsReverseProxyReady -or
      -not $validatedPublicAuthPair -or
      $oldValues.CUBECLOUD_AUTH_PROVIDER -ne $validatedPublicAuthProvider -or
      $oldValues.CUBECLOUD_AUTH_HEADER -ne $validatedPublicAuthHeader
    ) {
      throw "Abort: a non-loopback rollback bind requires auth, non-single-user mode, an authenticated TLS reverse proxy, and validated provider/header values"
    }
  }
  if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
    throw "Workspace rollback requires the existing gitignored .env for persistent runtime values"
  }
  $existingEnvLines = @(Get-Content -LiteralPath $envFile)
  $persistentRuntimeValues = [ordered]@{
    POSTGRES_DB = $true
    POSTGRES_USER = $true
    POSTGRES_PASSWORD = $true
    HERMES_API_KEY = $true
    DASHSCOPE_API_KEY = $false
    FAL_KEY = $false
    IMAGE_GEN_PROVIDER = $false
    VIDEO_GEN_PROVIDER = $false
  }
  foreach ($entry in $persistentRuntimeValues.GetEnumerator()) {
    $prefix = "$($entry.Key)="
    $matchingLines = @(
      $existingEnvLines | Where-Object {
        $_.StartsWith($prefix, [StringComparison]::Ordinal)
      }
    )
    if ($matchingLines.Count -gt 1) {
      throw "Abort: expected at most one $($entry.Key) line in the Workspace .env"
    }
    if ($matchingLines.Count -eq 0) {
      if ($entry.Value) {
        throw "Abort: required persistent Workspace value $($entry.Key) is missing"
      }
      continue
    }
    $value = $matchingLines[0].Substring($prefix.Length)
    if ($entry.Value -and [string]::IsNullOrWhiteSpace($value)) {
      throw "Abort: required persistent Workspace value $($entry.Key) is empty"
    }
    $oldValues[$entry.Key] = $value
  }
  $trustedHermesApiKey = [string]$oldValues.HERMES_API_KEY
  $oldEnvLines = @(
    foreach ($entry in $oldValues.GetEnumerator()) {
      "$($entry.Key)=$($entry.Value)"
    }
  )
  Set-Content -LiteralPath $envFile -Value $oldEnvLines -Encoding utf8

  Push-Location $composeDirectory
  try {
    foreach ($name in $composeOverrideNames) {
      [Environment]::SetEnvironmentVariable($name, $null, "Process")
    }
    $effectiveComposeJson = docker compose `
      -p cubecloud-agent-full `
      --env-file "D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env" `
      --profile voice-asr `
      -f docker-compose.quickstart.yaml `
      -f docker-compose.override.yml `
      -f docker-compose.asr.yml `
      config --format json
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to render the effective Workspace Compose configuration"
    }
    $effectiveCompose = $effectiveComposeJson | ConvertFrom-Json
    if ([string]$effectiveCompose.name -ne "cubecloud-agent-full") {
      throw "Abort: effective Workspace Compose project must be cubecloud-agent-full"
    }
    if (-not $effectiveCompose.services.'qwen3-asr') {
      throw "Abort: effective Workspace qwen3-asr service is missing"
    }
    foreach ($serviceName in $oldImageRefs.Keys) {
      $effectiveServiceProperty = $effectiveCompose.services.PSObject.Properties[$serviceName]
      $expectedImage = $oldImageRefs[$serviceName]
      if (-not $effectiveServiceProperty -or
        -not $effectiveServiceProperty.Value) {
        throw "Abort: effective Workspace service $serviceName is missing"
      }
      $effectiveService = $effectiveServiceProperty.Value
      if ([string]$effectiveService.image -ne $expectedImage) {
        throw "Abort: effective Workspace service $serviceName does not use the old image reference $expectedImage"
      }
    }

    function Assert-ExactPublishedPort {
      param(
        [Parameter(Mandatory)]
        [string]$ServiceName,
        [Parameter(Mandatory)]
        [object]$Service,
        [Parameter(Mandatory)]
        [string]$HostIp,
        [Parameter(Mandatory)]
        [string]$PublishedPort,
        [Parameter(Mandatory)]
        [string]$TargetPort
      )

      $ports = @($Service.ports)
      if ($ports.Count -ne 1) {
        throw "Abort: effective Workspace $ServiceName must publish exactly one port"
      }
      $port = $ports[0]
      if ([string]$port.host_ip -ne $HostIp -or
        [string]$port.published -ne $PublishedPort -or
        [string]$port.target -ne $TargetPort -or
        [string]$port.protocol -ne "tcp") {
        throw "Abort: effective Workspace $ServiceName port must be tcp/${HostIp}:${PublishedPort}:$TargetPort"
      }
    }

    $effectiveServer = $effectiveCompose.services.'cubecloud-agent-server'
    $effectiveTts = $effectiveCompose.services.'qwen3-tts'
    $effectiveAsr = $effectiveCompose.services.'qwen3-asr'
    Assert-ExactPublishedPort `
      -ServiceName "cubecloud-agent-server" `
      -Service $effectiveServer `
      -HostIp $oldValues.CUBECLOUD_BIND_ADDRESS `
      -PublishedPort $oldValues.CUBECLOUD_PUBLISHED_PORT `
      -TargetPort "6767"
    Assert-ExactPublishedPort `
      -ServiceName "qwen3-tts" `
      -Service $effectiveTts `
      -HostIp "127.0.0.1" `
      -PublishedPort $oldValues.QWEN_TTS_PUBLISHED_PORT `
      -TargetPort "8889"
    Assert-ExactPublishedPort `
      -ServiceName "qwen3-asr" `
      -Service $effectiveAsr `
      -HostIp "127.0.0.1" `
      -PublishedPort "18001" `
      -TargetPort "8001"

    $effectiveAuthEnvironmentNames = @(
      "CUBECLOUD_AUTH_ENABLED",
      "CUBECLOUD_LOCAL_SINGLE_USER",
      "CUBECLOUD_AUTH_PROVIDER",
      "CUBECLOUD_AUTH_HEADER",
      "CUBECLOUD_WS_ALLOWED_ORIGINS"
    )
    foreach ($environmentName in $effectiveAuthEnvironmentNames) {
      $expectedValue = [string]$oldValues[$environmentName]
      $actualValue = [string]$effectiveServer.environment.$environmentName
      if ($actualValue -cne $expectedValue) {
        throw "Abort: effective Workspace rollback $environmentName does not match the exact rollback value"
      }
    }
    $effectiveHermesApiKeyProperty =
      $effectiveServer.environment.PSObject.Properties["HERMES_API_KEY"]
    if (-not $effectiveHermesApiKeyProperty) {
      throw "Abort: effective Workspace server is missing HERMES_API_KEY"
    }
    if ([string]$effectiveHermesApiKeyProperty.Value -cne $trustedHermesApiKey) {
      throw "Abort: effective Workspace server HERMES_API_KEY does not match the trusted .env value"
    }
    $effectiveServerPort = @($effectiveServer.ports)[0]
    $effectiveLoopback = (
      [string]$effectiveServerPort.host_ip -in @("127.0.0.1", "::1")
    )
    $effectiveAuthEnabled = (
      [string]$effectiveServer.environment.CUBECLOUD_AUTH_ENABLED -eq "1"
    )
    $effectiveLocalSingleUserDisabled = (
      [string]$effectiveServer.environment.CUBECLOUD_LOCAL_SINGLE_USER -eq "0"
    )
    $effectiveAuthProvider = (
      [string]$effectiveServer.environment.CUBECLOUD_AUTH_PROVIDER
    )
    $effectiveAuthHeader = (
      [string]$effectiveServer.environment.CUBECLOUD_AUTH_HEADER
    )
    $effectiveAuthProviderAbsent = (
      [string]::IsNullOrWhiteSpace($effectiveAuthProvider)
    )
    $effectiveAuthHeaderAbsent = (
      [string]::IsNullOrWhiteSpace($effectiveAuthHeader)
    )
    $effectiveWsOriginsAbsent = (
      [string]::IsNullOrWhiteSpace(
        [string]$effectiveServer.environment.CUBECLOUD_WS_ALLOWED_ORIGINS
      )
    )
    $validatedLoopbackRollback = (
      $effectiveLoopback -and
      -not $effectiveAuthEnabled -and
      -not $effectiveLocalSingleUserDisabled -and
      $effectiveAuthProviderAbsent -and
      $effectiveAuthHeaderAbsent -and
      $effectiveWsOriginsAbsent
    )
    $authenticatedPublicRollback = (
      -not $effectiveLoopback -and
      $effectiveAuthEnabled -and
      $effectiveLocalSingleUserDisabled -and
      $authenticatedTlsReverseProxyReady -and
      $validatedPublicAuthPair -and
      $effectiveAuthProvider -eq $validatedPublicAuthProvider -and
      $effectiveAuthHeader -eq $validatedPublicAuthHeader
    )
    if (-not ($validatedLoopbackRollback -or $authenticatedPublicRollback)) {
      throw "Abort: effective Workspace rollback must use clean provider/header overrides on loopback or validated provider/header values with enabled auth, disabled local-single-user mode, and a verified authenticated TLS proxy"
    }
    Remove-Variable trustedHermesApiKey
    foreach ($name in $composeOverrideNames) {
      [Environment]::SetEnvironmentVariable($name, $null, "Process")
    }
    docker compose `
      -p cubecloud-agent-full `
      --env-file "D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env" `
      --profile voice-asr `
      -f docker-compose.quickstart.yaml `
      -f docker-compose.override.yml `
      -f docker-compose.asr.yml `
      up -d --force-recreate
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: Workspace rollback recreation failed"
    }
  } finally {
    Pop-Location
  }
  ```

  Expected: every Compose-interpolated process variable, `HERMES_API_KEY`,
  `CUBECLOUD_AUTH_PROVIDER`, `CUBECLOUD_AUTH_HEADER`, and the relevant
  `COMPOSE_*` selectors are removed before `.env` is evaluated; `.env` contains
  only the exact rollback values and allowlisted persistent runtime values; both
  config and recreation use the explicit `.env`, project `cubecloud-agent-full`,
  and profile `voice-asr`; `qwen3-asr` is present; the server, host, TTS, ASR, and
  ASR downloader exactly match the old image references; server
  `127.0.0.1:6767`, TTS `127.0.0.1:18889`, and ASR `127.0.0.1:18001` are the
  only effective published ports for their services; the server
  `HERMES_API_KEY` exactly matches its trusted `.env` value without printing it;
  the effective auth provider/header/origin variables exactly match the loopback
  rollback values, or an explicit non-loopback branch passes the enabled-auth,
  non-single-user, validated-provider/header, and authenticated TLS-proxy
  checks; and all `cubecloud-agent-full_*` volumes remain. The upgraded source
  branch stays in place for a corrected redeploy.

- [ ] **Step 3: Roll back Console before Foundry migration**

  If the failure occurs before full mode migrates Foundry, clear every
  process-scoped variable interpolated by the core and observability Compose
  files plus every `COMPOSE_*` selector. Build a private rollback env file from
  exact trusted values instead of inheriting the production `.env` or the
  operator shell. The env file deliberately omits `CONSOLE_KERNEL_BOOTSTRAP_TOKEN`, so
  rollback does not persist the console's kernel bearer token. Render and
  validate the full effective configuration before recreation:

  ```powershell
  Assert-TrustedDockerClient
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os
  try {
    $composeFiles = @(
      (Join-Path (Get-Location) "compose.console.yaml")
      (Join-Path (Get-Location) "compose.observability.yaml")
    )
    $composeEnvironmentNames = @(
      foreach ($composeFile in $composeFiles) {
        if (-not (Test-Path -LiteralPath $composeFile -PathType Leaf)) {
          throw "Missing Console rollback Compose file: $composeFile"
        }
        $composeText = [IO.File]::ReadAllText($composeFile)
        foreach ($match in [regex]::Matches(
          $composeText,
          '\$\{([A-Za-z_][A-Za-z0-9_]*)'
        )) {
          $match.Groups[1].Value
        }
      }
    ) | Sort-Object -Unique
    $requiredComposeEnvironmentNames = @(
      "CONSOLE_IMAGE"
      "CONSOLE_IMAGE_TAG"
      "CONSOLE_PULL"
      "CONSOLE_HERMES_HOME"
      "CONSOLE_PORT"
      "CONSOLE_PUBLIC_ORIGIN"
      "CONSOLE_RUNTIME_BASE_URL"
      "CONSOLE_WORKSPACE_URL"
      "HERMES_API_SERVER_KEY"
      "CONSOLE_KERNEL_BOOTSTRAP_TOKEN"
    )
    $missingComposeEnvironmentNames = @(
      $requiredComposeEnvironmentNames | Where-Object {
        $composeEnvironmentNames -notcontains $_
      }
    )
    if ($missingComposeEnvironmentNames.Count -ne 0) {
      throw "Console rollback Compose no longer exposes every required override: $($missingComposeEnvironmentNames -join ', ')"
    }
    function Clear-ConsoleRollbackOverrides {
      $overrideNames = @(
        $composeEnvironmentNames
        ([Environment]::GetEnvironmentVariables("Process").Keys |
          Where-Object { $_ -like "COMPOSE_*" })
      ) | Sort-Object -Unique
      foreach ($name in $overrideNames) {
        [Environment]::SetEnvironmentVariable($name, $null, "Process")
      }
    }
    Clear-ConsoleRollbackOverrides

    $oldConsoleDigest =
      "sha256:d6a1a0260f09657da1067d60f43707142bed012607fad6c22b3edaa155cfbf90"
    $oldConsoleImage = "cubecloud-console-backend:rollback-pre-2026-12-10"
    docker image tag $oldConsoleDigest $oldConsoleImage
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to tag the exact old console image"
    }
    $taggedOldConsoleDigest = @(
      docker image inspect $oldConsoleImage --format "{{.Id}}"
    )
    if (
      $LASTEXITCODE -ne 0 -or
      $taggedOldConsoleDigest.Count -ne 1 -or
      [string]$taggedOldConsoleDigest[0] -cne $oldConsoleDigest
    ) {
      throw "Abort: the rollback console tag does not resolve to the exact old image digest"
    }

    $trustedHermesEnvFile =
      "D:\users\joeyzh\github-pr\hermes-agent\data\.env"
    $trustedApiServerKeyLines = @(
      Get-Content -LiteralPath $trustedHermesEnvFile | Where-Object {
        $_.StartsWith("API_SERVER_KEY=", [StringComparison]::Ordinal)
      }
    )
    if ($trustedApiServerKeyLines.Count -ne 1) {
      throw "Expected exactly one trusted Hermes API_SERVER_KEY line, found $($trustedApiServerKeyLines.Count)"
    }
    $trustedApiServerKey = $trustedApiServerKeyLines[0].Substring(
      "API_SERVER_KEY=".Length
    )
    if ([string]::IsNullOrWhiteSpace($trustedApiServerKey)) {
      throw "The trusted Hermes API server key is empty"
    }

    $consoleRollbackEnv = Join-Path $BackupRoot "console-rollback.env"
    $rollbackValues = [ordered]@{
      CONSOLE_IMAGE = "cubecloud-console-backend"
      CONSOLE_IMAGE_TAG = "rollback-pre-2026-12-10"
      CONSOLE_PULL = "never"
      CONSOLE_HERMES_HOME = "D:\users\joeyzh\github-pr\hermes-agent\data"
      CONSOLE_PORT = "6770"
      CONSOLE_PUBLIC_ORIGIN = "http://127.0.0.1:6770"
      CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642"
      CONSOLE_WORKSPACE_URL = "http://host.docker.internal:6767"
      HERMES_API_SERVER_KEY = $trustedApiServerKey
    }
    $rollbackLines = @(
      foreach ($entry in $rollbackValues.GetEnumerator()) {
        "$($entry.Key)=$($entry.Value)"
      }
    )
    New-Item -ItemType Directory -Force $BackupRoot | Out-Null
    if (Test-Path -LiteralPath $consoleRollbackEnv) {
      Remove-Item -LiteralPath $consoleRollbackEnv -Force
    }
    New-Item -ItemType File -Path $consoleRollbackEnv | Out-Null
    $identity =
      [Security.Principal.WindowsIdentity]::GetCurrent()
    $owner = [Security.Principal.NTAccount]::new($identity.Name)
    $rollbackAcl = Get-Acl -LiteralPath $consoleRollbackEnv
    $rollbackAcl.SetAccessRuleProtection($true, $false)
    $rollbackAcl.SetOwner($owner)
    $rollbackAcl.AddAccessRule(
      [Security.AccessControl.FileSystemAccessRule]::new(
        $owner,
        [Security.AccessControl.FileSystemRights]::FullControl,
        [Security.AccessControl.AccessControlType]::Allow
      )
    )
    Set-Acl -LiteralPath $consoleRollbackEnv -AclObject $rollbackAcl
    [IO.File]::WriteAllLines(
      $consoleRollbackEnv,
      $rollbackLines,
      [Text.UTF8Encoding]::new($false)
    )
    $rollbackEnvironmentNames = @(
      $rollbackLines | ForEach-Object {
        $_.Substring(0, $_.IndexOf("="))
      }
    )
    $rollbackEnvironmentDifference = @(
      Compare-Object `
        (@($rollbackValues.Keys) | Sort-Object) `
        ($rollbackEnvironmentNames | Sort-Object)
    )
    if (
      $rollbackEnvironmentDifference.Count -ne 0 -or
      $rollbackEnvironmentNames -contains "CONSOLE_KERNEL_BOOTSTRAP_TOKEN"
    ) {
      throw "Abort: console-rollback.env contains values outside the trusted rollback allowlist"
    }

    function Get-EffectiveComposeService {
      param(
        [object]$Compose,
        [string]$ServiceName
      )
      $serviceProperty =
        $Compose.services.PSObject.Properties[$ServiceName]
      if (-not $serviceProperty -or -not $serviceProperty.Value) {
        throw "Abort: effective Console rollback service $ServiceName is missing"
      }
      return $serviceProperty.Value
    }
    function Get-EffectiveComposeEnvironment {
      param(
        [object]$Service,
        [string]$ServiceName,
        [string]$Name
      )
      $environmentProperty =
        $Service.environment.PSObject.Properties[$Name]
      if (-not $environmentProperty) {
        throw "Abort: effective Console rollback service $ServiceName is missing environment $Name"
      }
      return [string]$environmentProperty.Value
    }
    function Assert-EffectiveComposePort {
      param(
        [object]$Service,
        [string]$ServiceName,
        [string]$HostIp,
        [string]$Published,
        [string]$Target
      )
      $ports = @($Service.ports)
      if ($ports.Count -ne 1) {
        throw "Abort: effective Console rollback service $ServiceName must publish exactly one port"
      }
      $port = $ports[0]
      if (
        [string]$port.host_ip -cne $HostIp -or
        [string]$port.published -cne $Published -or
        [string]$port.target -cne $Target
      ) {
        throw "Abort: effective Console rollback service $ServiceName has the wrong published port"
      }
    }

    Clear-ConsoleRollbackOverrides
    $effectiveComposeJson = docker compose `
      -p cc `
      --env-file $consoleRollbackEnv `
      -f compose.console.yaml `
      -f compose.observability.yaml `
      config --format json
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to render the effective Console rollback configuration"
    }
    $effectiveCompose = (
      $effectiveComposeJson -join [Environment]::NewLine
    ) | ConvertFrom-Json
    if ([string]$effectiveCompose.name -cne "cc") {
      throw "Abort: effective Console rollback project must be cc"
    }
    $consoleService = Get-EffectiveComposeService `
      -Compose $effectiveCompose `
      -ServiceName "console-backend"
    $lokiService = Get-EffectiveComposeService `
      -Compose $effectiveCompose `
      -ServiceName "loki"
    $vectorService = Get-EffectiveComposeService `
      -Compose $effectiveCompose `
      -ServiceName "vector"
    if (
      [string]$consoleService.image -cne $oldConsoleImage -or
      [string]$consoleService.pull_policy -cne "never"
    ) {
      throw "Abort: effective Console rollback must use the exact local old image with pull disabled"
    }
    Assert-EffectiveComposePort `
      -Service $consoleService `
      -ServiceName "console-backend" `
      -HostIp "127.0.0.1" `
      -Published "6770" `
      -Target "6770"
    Assert-EffectiveComposePort `
      -Service $lokiService `
      -ServiceName "loki" `
      -HostIp "127.0.0.1" `
      -Published "3100" `
      -Target "3100"
    Assert-EffectiveComposePort `
      -Service $vectorService `
      -ServiceName "vector" `
      -HostIp "127.0.0.1" `
      -Published "9598" `
      -Target "9598"
    $expectedConsoleEnvironment = [ordered]@{
      CUBECLOUD_AGENT_URL = "http://host.docker.internal:6767"
      CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642"
      CONSOLE_PUBLIC_ORIGIN = "http://127.0.0.1:6770"
      HERMES_HOME = "/data/hermes"
      HERMES_API_SERVER_KEY = $trustedApiServerKey
    }
    foreach ($entry in $expectedConsoleEnvironment.GetEnumerator()) {
      $actualValue = Get-EffectiveComposeEnvironment `
        -Service $consoleService `
        -ServiceName "console-backend" `
        -Name ([string]$entry.Key)
      if ($actualValue -cne [string]$entry.Value) {
        throw "Abort: effective Console rollback environment $($entry.Key) is not the trusted value"
      }
    }
    $effectiveKernelToken = Get-EffectiveComposeEnvironment `
      -Service $consoleService `
      -ServiceName "console-backend" `
      -Name "CONSOLE_KERNEL_BOOTSTRAP_TOKEN"
    if (-not [string]::IsNullOrEmpty($effectiveKernelToken)) {
      throw "Abort: Console rollback must not persist a kernel token"
    }
    $hermesMounts = @(
      $consoleService.volumes | Where-Object {
        [string]$_.target -eq "/data/hermes"
      }
    )
    if (
      $hermesMounts.Count -ne 1 -or
      [string]$hermesMounts[0].type -cne "bind"
    ) {
      throw "Abort: Console rollback must have one shared Hermes bind mount"
    }
    $effectiveHermesHome =
      [IO.Path]::GetFullPath([string]$hermesMounts[0].source).TrimEnd(
        [char[]]@("\", "/")
      )
    $trustedHermesHome =
      [IO.Path]::GetFullPath(
        [string]$rollbackValues.CONSOLE_HERMES_HOME
      ).TrimEnd([char[]]@("\", "/"))
    if ($effectiveHermesHome -ine $trustedHermesHome) {
      throw "Abort: Console rollback does not use the shared Hermes home"
    }

    Remove-Variable `
      trustedApiServerKey, `
      trustedApiServerKeyLines, `
      rollbackValues, `
      rollbackLines, `
      expectedConsoleEnvironment, `
      effectiveComposeJson, `
      effectiveCompose, `
      consoleService, `
      actualValue, `
      entry `
      -ErrorAction SilentlyContinue
    Clear-ConsoleRollbackOverrides
    $taggedOldConsoleDigest = @(
      docker image inspect $oldConsoleImage --format "{{.Id}}"
    )
    if (
      $LASTEXITCODE -ne 0 -or
      $taggedOldConsoleDigest.Count -ne 1 -or
      [string]$taggedOldConsoleDigest[0] -cne $oldConsoleDigest
    ) {
      throw "Abort: the exact old Console image changed after effective-config validation"
    }
    docker compose `
      -p cc `
      --env-file $consoleRollbackEnv `
      -f compose.console.yaml `
      -f compose.observability.yaml `
      up -d --force-recreate
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to recreate the Console rollback project"
    }
  } finally {
    Remove-Variable `
      trustedApiServerKey, `
      trustedApiServerKeyLines, `
      rollbackValues, `
      rollbackLines, `
      expectedConsoleEnvironment, `
      effectiveComposeJson, `
      effectiveCompose, `
      consoleService, `
      actualValue, `
      entry `
      -ErrorAction SilentlyContinue
    Pop-Location
  }
  ```

  Expected: the private env contains only the trusted allowlisted rollback
  values and no kernel token; Compose renders project `cc`; the tagged local
  image resolves to the exact old `d6a1a0260f09` image both before and after the
  JSON gate; Console, Loki, and Vector publish only loopback
  `6770`/`3100`/`9598`; the runtime, workspace, and public-origin URLs are exact;
  `/data/hermes` is the shared Hermes bind mount; and the effective gateway key
  privately matches the trusted Hermes `data\.env` value. If full mode has
  already started the forward-only migration, do not use this console-only
  rollback; execute Step 4.

- [ ] **Step 4: Roll back a failed Foundry migration**

  Stop and remove the new full project without deleting volumes; never use a
  `down -v` or `down --volumes` form. Before any volume helper runs, inspect the
  local digest identities for Alpine `sha256:49340...`, Python `sha256:5b5fe...`,
  pause `sha256:ee652...`, SeaweedFS `sha256:ce9e...`, MySQL `sha256:7dc...`,
  and every exact old GHCR image. Run every helper with `--pull never` and
  `--network none`, using the verified local image ID. Before deleting any
  canonical Foundry volume, archive every post-migration
  `cubecloud-foundry_*` volume under `$BackupRoot\foundry-post-migration`,
  pass gzip integrity and SHA-256 manifest checks, and retain the archives.
  A failed archive or integrity check must abort while every canonical volume
  remains. Only after every archive passes may the exact canonical volumes be
  removed, the exact legacy volume names recreated, the five pre-upgrade
  archives restored with complete metadata, and the old Compose definition
  started with the old image set.

  ```powershell
  Assert-TrustedDockerClient

  $oldConsoleDigest =
    "sha256:d6a1a0260f09657da1067d60f43707142bed012607fad6c22b3edaa155cfbf90"
  $oldFoundryImage =
    "ghcr.io/helixdb/foundry:0.1.1@sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3"
  $oldFoundrySiteImage =
    "ghcr.io/helixdb/foundry-site:0.1.2@sha256:ce174be2db7e2b2a44380c5d7b54a936139461b6e57465bf93e1412babf8172a"
  $oldPauseImage =
    "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a"
  $oldOntologyImage =
    "ghcr.io/helixdb/ontology-agent:0.1.0@sha256:9d9f168d2db10c72c34ec2ca5873504cc812745a15a5ddcc202628f1f7a3b51a"
  $oldSeaweedImage =
    "chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882"
  $oldMysqlImage =
    "mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b"
  $oldHelixImage =
    "ghcr.io/helixdb/helixdb:v0.0.12@sha256:f22b50fdab8fadbf8b5a881e656f293fdf5c688bad018f503b8dbc2f0f29543d"

  function Get-TrustedLocalRollbackImage {
    param(
      [Parameter(Mandatory)]
      [string]$Reference,
      [Parameter(Mandatory)]
      [string]$ExpectedDigest
    )

    $imageMetadataJson = @(
      docker image inspect $Reference --format '{{json .}}'
    )
    if ($LASTEXITCODE -ne 0 -or $imageMetadataJson.Count -ne 1) {
      throw "Abort: exact local rollback image is missing: $Reference"
    }
    $imageMetadata = [string]$imageMetadataJson[0] | ConvertFrom-Json
    $matchingDigests = @(
      $imageMetadata.RepoDigests | ForEach-Object {
        $repoDigest = [string]$_
        $separator = $repoDigest.LastIndexOf("@")
        if ($separator -ge 0) {
          $repoDigest.Substring($separator + 1)
        }
      } | Where-Object {
        [string]$_ -ceq $ExpectedDigest
      } | Sort-Object -Unique
    )
    if ($matchingDigests.Count -ne 1) {
      throw "Abort: $Reference is not the trusted local digest $ExpectedDigest"
    }
    if ([string]::IsNullOrWhiteSpace([string]$imageMetadata.Id)) {
      throw "Abort: local rollback image has no image ID: $Reference"
    }
    return [pscustomobject]@{
      Id = [string]$imageMetadata.Id
      Digest = [string]$matchingDigests[0]
    }
  }

  $requiredLocalRollbackImages = [ordered]@{
    AlpineHelper = @{
      Reference =
        "alpine@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f"
      ExpectedDigest =
        "sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f"
    }
    PythonHelper = @{
      Reference =
        "python@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016"
      ExpectedDigest =
        "sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016"
    }
    Foundry = @{
      Reference = $oldFoundryImage
      ExpectedDigest = "sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3"
    }
    Site = @{
      Reference = $oldFoundrySiteImage
      ExpectedDigest = "sha256:ce174be2db7e2b2a44380c5d7b54a936139461b6e57465bf93e1412babf8172a"
    }
    Pause = @{
      Reference = $oldPauseImage
      ExpectedDigest = "sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a"
    }
    Ontology = @{
      Reference = $oldOntologyImage
      ExpectedDigest = "sha256:9d9f168d2db10c72c34ec2ca5873504cc812745a15a5ddcc202628f1f7a3b51a"
    }
    Seaweed = @{
      Reference = $oldSeaweedImage
      ExpectedDigest = "sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882"
    }
    Mysql = @{
      Reference = $oldMysqlImage
      ExpectedDigest = "sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b"
    }
    Helix = @{
      Reference = $oldHelixImage
      ExpectedDigest = "sha256:f22b50fdab8fadbf8b5a881e656f293fdf5c688bad018f503b8dbc2f0f29543d"
    }
  }
  $resolvedLocalRollbackImages = @{}
  foreach ($entry in $requiredLocalRollbackImages.GetEnumerator()) {
    $resolvedLocalRollbackImages[[string]$entry.Key] =
      Get-TrustedLocalRollbackImage `
        -Reference ([string]$entry.Value.Reference) `
        -ExpectedDigest ([string]$entry.Value.ExpectedDigest)
  }
  $alpineHelperImageId =
    [string]$resolvedLocalRollbackImages["AlpineHelper"].Id
  $pythonHelperImageId =
    [string]$resolvedLocalRollbackImages["PythonHelper"].Id
  $oldConsoleMetadataJson = @(
    docker image inspect $oldConsoleDigest --format '{{json .}}'
  )
  if ($LASTEXITCODE -ne 0 -or $oldConsoleMetadataJson.Count -ne 1) {
    throw "Abort: exact old Console image ID is unavailable locally"
  }
  $oldConsoleMetadata =
    [string]$oldConsoleMetadataJson[0] | ConvertFrom-Json
  if ([string]$oldConsoleMetadata.Id -cne $oldConsoleDigest) {
    throw "Abort: local Console image ID is not the exact pre-cutover image"
  }

  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os
  try {
    npm.cmd run stack:down
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to remove the new full project without volumes"
    }
  } finally {
    Pop-Location
  }
  docker ps -a --filter label=com.docker.compose.project=cubecloud-stack --format "{{.Names}}"
  if (docker ps -a --filter label=com.docker.compose.project=cubecloud-stack --format "{{.Names}}") {
    throw "cubecloud-stack still has container mount references"
  }
  $CanonicalFoundryVolumes = @(
    "cubecloud-foundry_secrets",
    "cubecloud-foundry_work",
    "cubecloud-foundry_storage",
    "cubecloud-foundry_mysql",
    "cubecloud-foundry_helix"
  )
  $FoundryPostMigrationBackup = "$BackupRoot\foundry-post-migration"
  New-Item `
    -ItemType Directory `
    -Force `
    -Path $FoundryPostMigrationBackup | Out-Null
  foreach ($volume in $CanonicalFoundryVolumes) {
    docker volume inspect $volume *> $null
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: canonical Foundry volume $volume is missing; no canonical volumes will be deleted"
    }
    $mountReferences = @(
      docker ps -a --filter "volume=$volume" --format "{{.Names}}"
    )
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to inspect canonical Foundry volume mounts for $volume"
    }
    if ($mountReferences.Count -ne 0) {
      throw "Abort: canonical Foundry volume $volume still has container mount references; no canonical volumes will be deleted"
    }
  }
  $canonicalBackupHashLines = @()
  foreach ($volume in $CanonicalFoundryVolumes) {
    $archiveName = "$volume.tar.gz"
    $archivePath = Join-Path $FoundryPostMigrationBackup $archiveName
    docker run --rm --pull never --network none `
      -v "${volume}:/from:ro" `
      -v "${FoundryPostMigrationBackup}:/backup" `
      $alpineHelperImageId `
      sh -lc "tar -czf /backup/$archiveName -C /from ."
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to archive canonical Foundry volume $volume; no canonical volumes will be deleted"
    }
    docker run --rm --pull never --network none `
      -v "${FoundryPostMigrationBackup}:/backup:ro" `
      $alpineHelperImageId `
      sh -lc "gzip -t /backup/$archiveName"
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: canonical Foundry archive $archiveName failed gzip integrity testing; no canonical volumes will be deleted"
    }
    $hash = (Get-FileHash `
      -LiteralPath $archivePath `
      -Algorithm SHA256
    ).Hash.ToLowerInvariant()
    $canonicalBackupHashLines += "$hash  $archiveName"
  }
  $hashManifest = Join-Path $FoundryPostMigrationBackup "SHA256SUMS"
  Set-Content `
    -LiteralPath $hashManifest `
    -Value $canonicalBackupHashLines `
    -Encoding ascii
  docker run --rm --pull never --network none `
    -v "${FoundryPostMigrationBackup}:/backup:ro" `
    $alpineHelperImageId `
    sh -lc "cd /backup && sha256sum -c SHA256SUMS"
  if ($LASTEXITCODE -ne 0) {
    throw "Abort: canonical Foundry archive SHA-256 verification failed; no canonical volumes will be deleted"
  }
  docker volume rm `
    cubecloud-foundry_secrets `
    cubecloud-foundry_work `
    cubecloud-foundry_storage `
    cubecloud-foundry_mysql `
    cubecloud-foundry_helix
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to delete the verified canonical Foundry volumes; do not begin legacy restore"
  }
  ```

  Restore every old archive into its matching legacy volume:

  ```powershell
  Assert-TrustedDockerClient
  $OldVolumes = @(
    "cubecloud-stack_secrets",
    "cubecloud-stack_work",
    "cubecloud-stack_storage",
    "cubecloud-stack_mysql",
    "cubecloud-stack_helix"
  )
  foreach ($volume in $OldVolumes) {
    docker volume create $volume | Out-Null
    $archive = "$BackupRoot\foundry\$volume.tar.gz"
    $python = @(
      'import os',
      'import pathlib',
      'import sys',
      'import tarfile',
      'archive = pathlib.Path(sys.argv[1])',
      'root = pathlib.Path(sys.argv[2]).resolve()',
      'with tarfile.open(archive, "r:gz") as bundle:',
      '    members = bundle.getmembers()',
      '    for member in members:',
      '        candidate = (root / member.name).resolve()',
      '        if candidate != root and root not in candidate.parents:',
      '            raise RuntimeError(f"unsafe archive path: {member.name}")',
      '    bundle.extractall(root, members=members, numeric_owner=True, filter="fully_trusted")',
      '    for member in sorted(members, key=lambda item: item.name.count("/"), reverse=True):',
      '        target = root / member.name',
      '        os.utime(target, (member.mtime, member.mtime), follow_symlinks=not member.issym())'
    ) -join "`n"
    docker run --rm --pull never --network none `
      -v "${volume}:/restore" `
      -v "${archive}:/backup/restore.tar.gz:ro" `
      $pythonHelperImageId `
      python -c $python /backup/restore.tar.gz /restore
    if ($LASTEXITCODE -ne 0) { throw "Failed to restore $volume with full metadata" }
  }
  ```

  The saved legacy Compose file predates the joined runtime-key wiring and the
  loopback `18081` API publication. Create a runtime-only, no-secret override
  beside the private rollback env file to restore those two runtime controls and
  force every legacy image to use the already-present local copy. Clear all
  process values consumed by the legacy Compose file and override, plus every
  `COMPOSE_*` selector, before writing the allowlisted env and before either
  Compose phase. Render and validate the complete legacy identity before `up`;
  the override does not replace source or any upgraded implementation:

  ```powershell
  Push-Location D:\users\joeyzh\github-pr\cubecloud-agentic-os
  try {
    Assert-TrustedDockerClient
    $repoRoot = (Get-Location).Path
    $legacyComposeFile =
      "D:\backups\cubecloud-runtime\2026-12-10-pre-sync\compose.stack.legacy.yaml"
    $foundryRollbackOverride =
      Join-Path $BackupRoot "foundry-rollback.override.yaml"
    $foundryRollbackEnv =
      Join-Path $BackupRoot "foundry-rollback.env"
    if (-not (Test-Path -LiteralPath $legacyComposeFile -PathType Leaf)) {
      throw "Missing saved legacy Foundry Compose definition"
    }
    New-Item -ItemType Directory -Force $BackupRoot | Out-Null
    $foundryRollbackOverrideText = @'
services:
  init-secrets:
    image: ghcr.io/helixdb/foundry:0.1.1@sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3
    pull_policy: never
  site:
    image: ghcr.io/helixdb/foundry-site:0.1.2@sha256:ce174be2db7e2b2a44380c5d7b54a936139461b6e57465bf93e1412babf8172a
    pull_policy: never
  pod:
    image: registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a
    pull_policy: never
    ports:
      - "127.0.0.1:18081:8081"
  foundry:
    image: ghcr.io/helixdb/foundry:0.1.1@sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3
    pull_policy: never
  ontology-agent:
    image: ghcr.io/helixdb/ontology-agent:0.1.0@sha256:9d9f168d2db10c72c34ec2ca5873504cc812745a15a5ddcc202628f1f7a3b51a
    pull_policy: never
  storage:
    image: chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882
    pull_policy: never
  mysql:
    image: mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b
    pull_policy: never
  helix:
    image: ghcr.io/helixdb/helixdb:v0.0.12@sha256:f22b50fdab8fadbf8b5a881e656f293fdf5c688bad018f503b8dbc2f0f29543d
    pull_policy: never
  console-backend:
    pull_policy: ${CONSOLE_PULL:?trusted rollback pull policy is required}
    environment:
      CONSOLE_PUBLIC_ORIGIN: ${CONSOLE_PUBLIC_ORIGIN:?trusted console origin is required}
      CONSOLE_RUNTIME_BASE_URL: ${CONSOLE_RUNTIME_BASE_URL:?trusted runtime URL is required}
      HERMES_API_SERVER_KEY: ${HERMES_API_SERVER_KEY:?trusted gateway key is required}
'@
    [IO.File]::WriteAllText(
      $foundryRollbackOverride,
      $foundryRollbackOverrideText,
      [Text.UTF8Encoding]::new($false)
    )
    $composeFiles = @(
      $legacyComposeFile
      $foundryRollbackOverride
    )
    $composeEnvironmentNames = @(
      foreach ($composeFile in $composeFiles) {
        if (-not (Test-Path -LiteralPath $composeFile -PathType Leaf)) {
          throw "Missing Foundry rollback Compose file: $composeFile"
        }
        $composeText = [IO.File]::ReadAllText($composeFile)
        foreach ($match in [regex]::Matches(
          $composeText,
          '(?<!\$)\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(?:[^}]*)\}|([A-Za-z_][A-Za-z0-9_]*))'
        )) {
          if ($match.Groups[1].Success) {
            $match.Groups[1].Value
          } else {
            $match.Groups[2].Value
          }
        }
      }
    ) | Sort-Object -Unique
    $requiredComposeEnvironmentNames = @(
      "CONSOLE_IMAGE"
      "CONSOLE_IMAGE_TAG"
      "CONSOLE_PULL"
      "CONSOLE_HERMES_HOME"
      "CONSOLE_PORT"
      "CONSOLE_PUBLIC_ORIGIN"
      "CONSOLE_RUNTIME_BASE_URL"
      "CONSOLE_WORKSPACE_URL"
      "HERMES_API_SERVER_KEY"
      "CONSOLE_KERNEL_BOOTSTRAP_TOKEN"
      "FOUNDRY_PORT"
      "FOUNDRY_LOCAL_TOKEN"
      "FOUNDRY_S3_SECRET"
      "FOUNDRY_MYSQL_PASSWORD"
      "FOUNDRY_CONNECTOR_KEY"
    )
    $missingComposeEnvironmentNames = @(
      $requiredComposeEnvironmentNames | Where-Object {
        $composeEnvironmentNames -notcontains $_
      }
    )
    if ($missingComposeEnvironmentNames.Count -ne 0) {
      throw "Legacy Foundry rollback Compose no longer exposes every required override: $($missingComposeEnvironmentNames -join ', ')"
    }
    function Clear-FoundryRollbackOverrides {
      $overrideNames = @(
        $composeEnvironmentNames
        $DockerClientOverrideNames
        ([Environment]::GetEnvironmentVariables("Process").Keys |
          Where-Object { $_ -like "COMPOSE_*" })
      ) | Sort-Object -Unique
      foreach ($name in $overrideNames) {
        [Environment]::SetEnvironmentVariable($name, $null, "Process")
      }
    }
    Clear-FoundryRollbackOverrides

    $oldConsoleDigest =
      "sha256:d6a1a0260f09657da1067d60f43707142bed012607fad6c22b3edaa155cfbf90"
    $oldConsoleImage = "cubecloud-console-backend:rollback-pre-2026-12-10"
    docker image tag $oldConsoleDigest $oldConsoleImage
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to tag the exact old Console image"
    }
    $taggedOldConsoleDigest = @(
      docker image inspect $oldConsoleImage --format "{{.Id}}"
    )
    if (
      $LASTEXITCODE -ne 0 -or
      $taggedOldConsoleDigest.Count -ne 1 -or
      [string]$taggedOldConsoleDigest[0] -cne $oldConsoleDigest
    ) {
      throw "Abort: the Foundry rollback Console tag does not resolve to the exact old image digest"
    }

    $trustedHermesEnvFile =
      "D:\users\joeyzh\github-pr\hermes-agent\data\.env"
    $trustedApiServerKeyLines = @(
      Get-Content -LiteralPath $trustedHermesEnvFile | Where-Object {
        $_.StartsWith("API_SERVER_KEY=", [StringComparison]::Ordinal)
      }
    )
    if ($trustedApiServerKeyLines.Count -ne 1) {
      throw "Expected exactly one trusted Hermes API_SERVER_KEY line, found $($trustedApiServerKeyLines.Count)"
    }
    $trustedApiServerKey = $trustedApiServerKeyLines[0].Substring(
      "API_SERVER_KEY=".Length
    )
    if ([string]::IsNullOrWhiteSpace($trustedApiServerKey)) {
      throw "The trusted Hermes API server key is empty"
    }

    $rollbackValues = [ordered]@{
      CONSOLE_IMAGE = "cubecloud-console-backend"
      CONSOLE_IMAGE_TAG = "rollback-pre-2026-12-10"
      CONSOLE_PULL = "never"
      CONSOLE_HERMES_HOME = "D:\users\joeyzh\github-pr\hermes-agent\data"
      CONSOLE_PORT = "6770"
      CONSOLE_PUBLIC_ORIGIN = "http://127.0.0.1:6770"
      CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642"
      CONSOLE_WORKSPACE_URL = "http://host.docker.internal:6767"
      HERMES_API_SERVER_KEY = $trustedApiServerKey
      FOUNDRY_PORT = "3900"
    }
    $rollbackLines = @(
      foreach ($entry in $rollbackValues.GetEnumerator()) {
        "$($entry.Key)=$($entry.Value)"
      }
    )
    if (Test-Path -LiteralPath $foundryRollbackEnv) {
      Remove-Item -LiteralPath $foundryRollbackEnv -Force
    }
    New-Item -ItemType File -Path $foundryRollbackEnv | Out-Null
    $identity =
      [Security.Principal.WindowsIdentity]::GetCurrent()
    $owner = [Security.Principal.NTAccount]::new($identity.Name)
    $rollbackAcl = Get-Acl -LiteralPath $foundryRollbackEnv
    $rollbackAcl.SetAccessRuleProtection($true, $false)
    $rollbackAcl.SetOwner($owner)
    $rollbackAcl.AddAccessRule(
      [Security.AccessControl.FileSystemAccessRule]::new(
        $owner,
        [Security.AccessControl.FileSystemRights]::FullControl,
        [Security.AccessControl.AccessControlType]::Allow
      )
    )
    Set-Acl -LiteralPath $foundryRollbackEnv -AclObject $rollbackAcl
    [IO.File]::WriteAllLines(
      $foundryRollbackEnv,
      $rollbackLines,
      [Text.UTF8Encoding]::new($false)
    )
    $rollbackEnvironmentNames = @(
      $rollbackLines | ForEach-Object {
        $_.Substring(0, $_.IndexOf("="))
      }
    )
    $rollbackEnvironmentDifference = @(
      Compare-Object `
        (@($rollbackValues.Keys) | Sort-Object) `
        ($rollbackEnvironmentNames | Sort-Object)
    )
    if (
      $rollbackEnvironmentDifference.Count -ne 0 -or
      $rollbackEnvironmentNames -contains "CONSOLE_KERNEL_BOOTSTRAP_TOKEN"
    ) {
      throw "Abort: foundry-rollback.env contains values outside the trusted rollback allowlist"
    }

    function Get-EffectiveComposeService {
      param(
        [object]$Compose,
        [string]$ServiceName
      )
      $serviceProperty =
        $Compose.services.PSObject.Properties[$ServiceName]
      if (-not $serviceProperty -or -not $serviceProperty.Value) {
        throw "Abort: effective Foundry rollback service $ServiceName is missing"
      }
      return $serviceProperty.Value
    }
    function Get-EffectiveComposeEnvironment {
      param(
        [object]$Service,
        [string]$ServiceName,
        [string]$Name
      )
      $environmentProperty =
        $Service.environment.PSObject.Properties[$Name]
      if (-not $environmentProperty) {
        throw "Abort: effective Foundry rollback service $ServiceName is missing environment $Name"
      }
      return [string]$environmentProperty.Value
    }

    Clear-FoundryRollbackOverrides
    $effectiveComposeJson = docker compose `
      -p cubecloud-stack `
      --project-directory $repoRoot `
      --env-file $foundryRollbackEnv `
      -f $legacyComposeFile `
      -f $foundryRollbackOverride `
      config --format json
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to render the effective Foundry rollback configuration"
    }
    $effectiveCompose = (
      $effectiveComposeJson -join [Environment]::NewLine
    ) | ConvertFrom-Json
    if ([string]$effectiveCompose.name -cne "cubecloud-stack") {
      throw "Abort: effective Foundry rollback project must be cubecloud-stack"
    }

    $oldFoundryImage =
      "ghcr.io/helixdb/foundry:0.1.1@sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3"
    $expectedImages = @{
      "init-secrets" = $oldFoundryImage
      "site" = "ghcr.io/helixdb/foundry-site:0.1.2@sha256:ce174be2db7e2b2a44380c5d7b54a936139461b6e57465bf93e1412babf8172a"
      "pod" = "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a"
      "foundry" = $oldFoundryImage
      "ontology-agent" = "ghcr.io/helixdb/ontology-agent:0.1.0@sha256:9d9f168d2db10c72c34ec2ca5873504cc812745a15a5ddcc202628f1f7a3b51a"
      "storage" = "chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882"
      "mysql" = "mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b"
      "helix" = "ghcr.io/helixdb/helixdb:v0.0.12@sha256:f22b50fdab8fadbf8b5a881e656f293fdf5c688bad018f503b8dbc2f0f29543d"
      "console-backend" = $oldConsoleImage
    }
    foreach ($serviceName in $expectedImages.Keys) {
      $service = Get-EffectiveComposeService `
        -Compose $effectiveCompose `
        -ServiceName $serviceName
      if (
        [string]$service.image -cne [string]$expectedImages[$serviceName] -or
        [string]$service.pull_policy -cne "never"
      ) {
        throw "Abort: effective Foundry rollback service $serviceName has a substituted image or pull policy"
      }
    }

    $siteService = Get-EffectiveComposeService `
      -Compose $effectiveCompose `
      -ServiceName "site"
    $podService = Get-EffectiveComposeService `
      -Compose $effectiveCompose `
      -ServiceName "pod"
    $consoleService = Get-EffectiveComposeService `
      -Compose $effectiveCompose `
      -ServiceName "console-backend"
    $sitePorts = @(
      $siteService.ports | ForEach-Object {
        "$($_.host_ip):$($_.published):$($_.target)"
      }
    )
    if (
      $sitePorts.Count -ne 1 -or
      $sitePorts[0] -cne "127.0.0.1:3900:3000"
    ) {
      throw "Abort: effective Foundry rollback site port is not loopback 3900"
    }
    $podPorts = @(
      $podService.ports | ForEach-Object {
        "$($_.host_ip):$($_.published):$($_.target)"
      }
    ) | Sort-Object
    $expectedPodPorts = @(
      "127.0.0.1:18081:8081"
      "127.0.0.1:6770:6770"
      "127.0.0.1:8333:8333"
    ) | Sort-Object
    $podPortDifference = @(
      Compare-Object $expectedPodPorts $podPorts
    )
    if ($podPortDifference.Count -ne 0) {
      throw "Abort: effective Foundry rollback pod ports are not exactly loopback 6770/18081/8333"
    }
    $servicesPublishingPorts = @(
      $effectiveCompose.services.PSObject.Properties | Where-Object {
        @($_.Value.ports).Count -ne 0
      } | ForEach-Object Name
    ) | Sort-Object
    $publishedServiceDifference = @(
      Compare-Object @("pod", "site") $servicesPublishingPorts
    )
    if ($publishedServiceDifference.Count -ne 0) {
      throw "Abort: effective Foundry rollback exposes ports from an unexpected service"
    }

    $expectedConsoleEnvironment = [ordered]@{
      CUBECLOUD_AGENT_URL = "http://host.docker.internal:6767"
      CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642"
      CONSOLE_PUBLIC_ORIGIN = "http://127.0.0.1:6770"
      HERMES_HOME = "/data/hermes"
      HERMES_API_SERVER_KEY = $trustedApiServerKey
      FOUNDRY_TOKEN_FILE = "/secrets-foundry/site-token"
    }
    foreach ($entry in $expectedConsoleEnvironment.GetEnumerator()) {
      $actualValue = Get-EffectiveComposeEnvironment `
        -Service $consoleService `
        -ServiceName "console-backend" `
        -Name ([string]$entry.Key)
      if ($actualValue -cne [string]$entry.Value) {
        throw "Abort: effective Foundry rollback Console environment $($entry.Key) is not the trusted value"
      }
    }
    $effectiveKernelToken = Get-EffectiveComposeEnvironment `
      -Service $consoleService `
      -ServiceName "console-backend" `
      -Name "CONSOLE_KERNEL_BOOTSTRAP_TOKEN"
    if (-not [string]::IsNullOrEmpty($effectiveKernelToken)) {
      throw "Abort: Foundry rollback must not persist a Console kernel token"
    }
    foreach ($serviceProperty in
      $effectiveCompose.services.PSObject.Properties) {
      $gatewayKeyProperty =
        $serviceProperty.Value.environment.PSObject.Properties["HERMES_API_SERVER_KEY"]
      if (
        $serviceProperty.Name -cne "console-backend" -and
        $gatewayKeyProperty -and
        -not [string]::IsNullOrEmpty([string]$gatewayKeyProperty.Value)
      ) {
        throw "Abort: a non-Console service receives the private Hermes gateway key"
      }
    }
    $privateFoundryEnvironmentNames = @(
      "FOUNDRY_LOCAL_TOKEN"
      "FOUNDRY_S3_SECRET"
      "FOUNDRY_MYSQL_PASSWORD"
      "FOUNDRY_CONNECTOR_KEY"
    )
    foreach ($serviceProperty in
      $effectiveCompose.services.PSObject.Properties) {
      foreach ($environmentName in $privateFoundryEnvironmentNames) {
        $environmentProperty =
          $serviceProperty.Value.environment.PSObject.Properties[$environmentName]
        if (
          $environmentProperty -and
          -not [string]::IsNullOrEmpty([string]$environmentProperty.Value)
        ) {
          throw "Abort: private Foundry key $environmentName leaked into Compose environment for $($serviceProperty.Name)"
        }
      }
    }

    $hermesMounts = @(
      $consoleService.volumes | Where-Object {
        [string]$_.target -eq "/data/hermes"
      }
    )
    if (
      $hermesMounts.Count -ne 1 -or
      [string]$hermesMounts[0].type -cne "bind"
    ) {
      throw "Abort: Foundry rollback must have one shared Hermes bind mount"
    }
    $effectiveHermesHome =
      [IO.Path]::GetFullPath([string]$hermesMounts[0].source).TrimEnd(
        [char[]]@("\", "/")
      )
    $trustedHermesHome =
      [IO.Path]::GetFullPath(
        [string]$rollbackValues.CONSOLE_HERMES_HOME
      ).TrimEnd([char[]]@("\", "/"))
    if ($effectiveHermesHome -ine $trustedHermesHome) {
      throw "Abort: Foundry rollback does not use the shared Hermes home"
    }

    $expectedLegacyVolumes = @{
      secrets = "cubecloud-stack_secrets"
      work = "cubecloud-stack_work"
      storage = "cubecloud-stack_storage"
      mysql = "cubecloud-stack_mysql"
      helix = "cubecloud-stack_helix"
    }
    foreach ($volumeName in $expectedLegacyVolumes.Keys) {
      $volumeProperty =
        $effectiveCompose.volumes.PSObject.Properties[$volumeName]
      if (
        -not $volumeProperty -or
        [string]$volumeProperty.Value.name -cne
          [string]$expectedLegacyVolumes[$volumeName]
      ) {
        throw "Abort: Foundry rollback volume $volumeName is not the restored legacy volume"
      }
    }
    $secretMountExpectations = @{
      "init-secrets" = @{
        Target = "/secrets"
        ReadOnly = $false
      }
      "site" = @{
        Target = "/secrets"
        ReadOnly = $true
      }
      "foundry" = @{
        Target = "/secrets"
        ReadOnly = $true
      }
      "storage" = @{
        Target = "/secrets"
        ReadOnly = $true
      }
      "mysql" = @{
        Target = "/secrets"
        ReadOnly = $true
      }
      "console-backend" = @{
        Target = "/secrets-foundry"
        ReadOnly = $true
      }
    }
    $servicesWithSecretMounts = @()
    foreach ($serviceProperty in
      $effectiveCompose.services.PSObject.Properties) {
      $secretMounts = @(
        $serviceProperty.Value.volumes | Where-Object {
          [string]$_.source -in @("secrets", "cubecloud-stack_secrets")
        }
      )
      if ($secretMounts.Count -eq 0) {
        continue
      }
      $serviceName = [string]$serviceProperty.Name
      $servicesWithSecretMounts += $serviceName
      if (
        -not $secretMountExpectations.ContainsKey($serviceName) -or
        $secretMounts.Count -ne 1
      ) {
        throw "Abort: unexpected service or mount shape receives the restored Foundry secrets"
      }
      $expectation = $secretMountExpectations[$serviceName]
      $secretMount = $secretMounts[0]
      if (
        [string]$secretMount.type -cne "volume" -or
        [string]$secretMount.target -cne [string]$expectation.Target -or
        [bool]$secretMount.read_only -ne [bool]$expectation.ReadOnly -or
        [string]$secretMount.source -notin @(
          "secrets",
          "cubecloud-stack_secrets"
        ) -or
        [string]$serviceProperty.Value.image -cne
          [string]$expectedImages[$serviceName]
      ) {
        throw "Abort: a substituted image or unsafe mount receives the restored Foundry secrets for $serviceName"
      }
    }
    $secretMountServiceDifference = @(
      Compare-Object `
        (@($secretMountExpectations.Keys) | Sort-Object) `
        ($servicesWithSecretMounts | Sort-Object)
    )
    if ($secretMountServiceDifference.Count -ne 0) {
      throw "Abort: effective Foundry rollback secret-mount service set changed"
    }

    Remove-Variable `
      trustedApiServerKey, `
      trustedApiServerKeyLines, `
      rollbackValues, `
      rollbackLines, `
      expectedConsoleEnvironment, `
      effectiveComposeJson, `
      effectiveCompose, `
      consoleService, `
      service, `
      serviceProperty, `
      gatewayKeyProperty, `
      environmentProperty, `
      actualValue, `
      entry `
      -ErrorAction SilentlyContinue
    Clear-FoundryRollbackOverrides
    $taggedOldConsoleDigest = @(
      docker image inspect $oldConsoleImage --format "{{.Id}}"
    )
    if (
      $LASTEXITCODE -ne 0 -or
      $taggedOldConsoleDigest.Count -ne 1 -or
      [string]$taggedOldConsoleDigest[0] -cne $oldConsoleDigest
    ) {
      throw "Abort: the exact old Console image changed after Foundry effective-config validation"
    }
    docker compose `
      -p cubecloud-stack `
      --project-directory $repoRoot `
      --env-file $foundryRollbackEnv `
      -f $legacyComposeFile `
      -f $foundryRollbackOverride `
      up -d
    if ($LASTEXITCODE -ne 0) {
      throw "Abort: failed to recreate the legacy Foundry rollback project"
    }
  } finally {
    Remove-Variable `
      trustedApiServerKey, `
      trustedApiServerKeyLines, `
      rollbackValues, `
      rollbackLines, `
      expectedConsoleEnvironment, `
      effectiveComposeJson, `
      effectiveCompose, `
      consoleService, `
      service, `
      serviceProperty, `
      gatewayKeyProperty, `
      environmentProperty, `
      actualValue, `
      entry `
      -ErrorAction SilentlyContinue
    Pop-Location
  }
  ```

  Expected: every post-migration `cubecloud-foundry_*` volume remains
  recoverable from a preserved, gzip-tested,
  `$BackupRoot\foundry-post-migration\SHA256SUMS`-verified archive before any
  canonical volume is deleted; an archive or hash failure keeps every
  canonical volume. After the gate passes, the private env contains only the
  trusted Console values plus `FOUNDRY_PORT=3900` and no kernel token. Compose
  renders project `cubecloud-stack`; the exact local old Console image and every
  digest-pinned old Foundry, pause, SeaweedFS, and MySQL image uses local
  pull-only policy; loopback ports are exactly
  `6770`, `3900`, `18081`, and `8333`; the runtime and workspace URLs and shared
  Hermes profile mount are exact; and the Console alone receives the private
  gateway key. The four private Foundry key variables are effective-empty, and
  the restored `cubecloud-stack_*` secret volume is mounted only by the
  allowlisted exact old images with the expected read-only boundaries. The old
  images therefore use the restored old-volume bytes. Do not start
  0.1.2/0.1.1/0.1.0/v0.0.12 against any migrated `cubecloud-foundry_*` volume.

- [ ] **Step 5: Verify rollback with the same health and data checks**

  Re-run Task 8 Steps 1-4. Rollback is complete only when health, turn execution, and data visibility match the preflight baseline.

---

## Completion Record

- [ ] Record the exact post-cutover source commits and image IDs in a new operational artifact outside Git.
- [ ] Record the Workspace audit count, expected to be 40/40.
- [ ] Record the console E2E count and every truthful skip.
- [ ] Record the Foundry owner/workspace/document/ontology checks without secrets.
- [ ] Retain the backup until the new stack has passed all checks for at least seven days.
- [ ] Remove only the named Foundry canary volumes after the seven-day verification window, not the production legacy archive set.

## Self-Review

1. **Spec coverage:** preflight, backups, migration rehearsal, Hermes, Workspace, legacy-volume promotion, Console, full stack, full E2E, security-sensitive secret handling, and rollback all have concrete tasks.
2. **Placeholder scan:** no backup path, volume, digest, source commit, or test command is represented by an unspecified value.
3. **Type consistency:** every new image digest in this plan matches its source plan, and every rollback instruction separates old image bytes from migrated volume bytes.

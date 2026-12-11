# Security Remediation Task 1 Report

## Status

Complete.

## Changes

- Changed the Workspace rollback bind to `127.0.0.1`.
- Added an abort gate for an intentional non-loopback rollback bind requiring
  `CUBECLOUD_AUTH_ENABLED=1`, `CUBECLOUD_LOCAL_SINGLE_USER=0`, and a verified
  authenticated TLS reverse proxy.
- Kept Task 9 limited to gitignored runtime pins, bind state, container
  recreation, and preserved volumes; source rollback behavior is unchanged.

## Checks

- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned, 0 new mojibake
  files.
- `git diff --check`: passed.

## Concerns

The TLS reverse proxy condition is an operator-verified procedural gate, not an
automated network probe; the plan defaults it to false and aborts before any
`.env` write or container recreation unless it is deliberately verified.

## Review follow-up

- Cleared process-scoped PowerShell overrides for the bind, both server auth
  modes, and all five Workspace image tags before reading or rewriting
  `deploy\docker\.env`.
- Restored the old Hermes workspace tag+digest alongside the four Workspace
  runtime pins so Compose cannot retain the upgraded image through an inherited
  `HERMES_IMAGE_TAG`.
- Added an effective `docker compose config --format json` gate over the
  Workspace server ports and environment before recreation. It accepts only
  loopback publication or the explicit authenticated TLS-proxy path with
  effective auth enabled and local-single-user mode disabled.

### Follow-up checks

- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- `git diff --check`: passed.

### Follow-up concern

The TLS reverse proxy remains an operator-verified prerequisite; the rollback
defaults that verification to false and the Compose JSON gate independently
rejects a non-loopback effective bind when the required effective security
settings are absent.

## Final security review follow-up

- Added `CUBECLOUD_AUTH_PROVIDER` and `CUBECLOUD_AUTH_HEADER` to the
  process-scoped Compose override cleanup alongside the existing auth mode
  variables.
- Extended the effective Compose gate so the default loopback rollback rejects
  non-empty provider/header overrides left in gitignored or layered
  configuration.
- Required the public rollback path to match an explicitly validated `header`
  provider and exact trusted header name, in addition to the existing auth,
  single-user, and TLS reverse-proxy gates.

### Final follow-up checks

- Static PowerShell parsing: passed; 45 dedented blocks parsed with 0 errors.
- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- `git diff --check`: passed.
- No Docker, Compose, container, volume, image, or live-environment operation
  was performed.

### Final follow-up concern

Provider selection and the trusted header name remain operator-verified inputs,
but the public branch now fails closed unless the effective Compose environment
exactly matches those validated values. The default loopback branch accepts no
non-empty provider/header override.

## Task 1 final review follow-up

- Cleared inherited `CUBECLOUD_SERVER_IMAGE`, `CUBECLOUD_IMAGE`,
  `CUBECLOUD_HOST_IMAGE`, `QWEN3_TTS_IMAGE`, `QWEN3_ASR_IMAGE`, `HERMES_IMAGE`,
  and `COMPOSE_PROJECT_NAME` alongside the bind, auth, and tag overrides before
  evaluating Workspace rollback configuration.
- Pinned both effective config rendering and recreation to the explicit
  `cubecloud-agent-full` Compose project.
- Extended the pre-recreation gate to require the effective project name and
  the exact old server, host, TTS, and ASR image references, in addition to the
  network and authentication checks.
- Kept rollback runtime-only: reviewed source branches remain unchanged, and
  rollback modifies only gitignored runtime pins and runtime state.

### Task 1 final review checks

- Static PowerShell parsing: passed; 46 dedented blocks parsed with 0 errors.
- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- `git diff --check`: passed.
- No Docker, Compose, container, volume, image, or live-environment operation
  was performed.

## Remaining Task 1 findings resolved

- Replaced the hard-coded rollback environment cleanup list with discovery of
  every `${VAR}` reference across the quickstart, local override, and ASR
  Compose files, then explicitly clears `COMPOSE_PROJECT_NAME` and
  `COMPOSE_PROFILES` from the process environment before evaluating Compose.
- Rebuilds the gitignored Workspace `.env` from only the exact rollback
  identity, bind, port, auth, and origin values plus an allowlist of persistent
  runtime values. The exact server, TTS, and ASR rollback bindings, provider,
  header, and allowed-origin values cannot be retained from stale `.env` lines.
- Renders and recreates with explicit `-p cubecloud-agent-full --profile
  voice-asr`, then validates effective Compose JSON before `up`: project name,
  ASR presence, all old image references, exact server/TTS/ASR host/port
  tuples, and all effective auth/origin variables. The non-loopback branch
  remains fail-closed behind enabled auth, disabled local-single-user mode,
  validated `header` identity, and an authenticated TLS reverse proxy.
- Before deleting canonical Foundry volumes, archives all five
  `cubecloud-foundry_*` volumes to `foundry-post-migration`, tests every gzip
  stream, verifies a persisted SHA-256 manifest, and only then permits volume
  deletion and legacy restore. Every pre-gate failure occurs before deletion.
- Preserved the runtime-only rollback model: reviewed source branches remain in
  place, and no source revert was introduced.

### Remaining-finding checks

- Compose-variable discovery: passed; 52 variables were discovered and every
  required published-port, origin, and auth variable was present.
- Effective Compose shape: passed in a read-only `config --format json` render;
  project `cubecloud-agent-full`, qwen3-asr presence, old service images, and
  exact loopback `6767`/`18889`/`18001` port tuples were confirmed.
- Static PowerShell parse/compile: passed; all 45 PowerShell blocks parsed and
  compiled with 0 errors.
- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- `git diff --check`: passed.
- No `up`, `down`, image, container, volume, or `.env` mutation was performed.

### Residual concern

The TLS reverse proxy and trusted header identity remain intentionally
operator-verified inputs. The default rollback uses loopback and the
non-loopback path fails before `.env` replacement or container recreation when
those validations are absent.

## Final Task 1 Hermes finding resolved

- Cleared inherited `HERMES_FORK_IMAGE`, `COMPOSE_PROJECT_NAME`,
  `COMPOSE_FILE`, `COMPOSE_PROFILES`, `CUBECLOUD_WORKSPACE_DIR`, and
  `POSTGRES_PASSWORD` process values before the Hermes `.env` rewrite and
  re-cleared the same values before effective config rendering and `up`.
- Required both effective Compose phases to use the explicit `hermes-agent`
  project and kept the rendered JSON captured in memory rather than exposing
  `.env` contents.
- Required the post-rewrite `docker compose -p hermes-agent ... config --format
  json` gate to find project `hermes-agent` and the exact old digest pin on both
  `hermes-web` and `hermes-gateway` before running `up`.
- Preserved the runtime-only rollback path and the existing Hermes `data/` bind
  mount.

### Hermes finding checks

- Static PowerShell parsing: passed; all 46 dedented blocks parsed with 0
  errors.
- `node scripts/check-mojibake.cjs`: passed with 0 new mojibake files.
- `git diff --check`: passed.
- No Docker, Compose, container, image, volume, `.env` mutation, or other
  live-environment operation was performed.

## Final Task 1 credential-precedence finding resolved

- Added `API_SERVER_KEY`, `COMPOSE_ENV_FILES`, and
  `COMPOSE_DISABLE_ENV_FILE` to the Hermes process-environment cleanup
  alongside `HERMES_FORK_IMAGE`, `COMPOSE_PROJECT_NAME`, `COMPOSE_FILE`, and
  `COMPOSE_PROFILES`, and re-clears all rollback overrides before both
  effective-config rendering and `up`.
- Reads the one non-empty trusted `API_SERVER_KEY` from
  `D:\users\joeyzh\github-pr\hermes-agent\data\.env` without printing it, uses
  `--env-file D:\users\joeyzh\github-pr\hermes-agent\.env` explicitly for both
  Compose phases, and aborts unless `hermes-web` and `hermes-gateway` each
  resolve the same key in captured JSON before recreation.
- Extended Workspace cleanup to explicitly include `HERMES_API_KEY`,
  `CUBECLOUD_AUTH_PROVIDER`, `CUBECLOUD_AUTH_HEADER`, `COMPOSE_FILE`,
  `COMPOSE_ENV_FILES`, and `COMPOSE_DISABLE_ENV_FILE` in addition to every
  interpolated image, port, bind, and auth variable; the cleanup runs before
  `.env` evaluation and again before each Compose phase.
- Uses
  `--env-file D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env`
  explicitly for Workspace config and `up`, then privately requires the
  effective server `HERMES_API_KEY` to equal the non-empty value carried
  forward from that trusted file before recreation.

### Credential-precedence checks

- Static PowerShell parsing: passed; all 46 dedented blocks parsed with 0
  errors.
- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- `git diff --check`: passed.
- No Docker, Compose, container, image, volume, `.env`, or other
  live-environment operation was performed.

## Final Task 1 Console and legacy Foundry findings resolved

- Console rollback now discovers every variable interpolated by
  `compose.console.yaml` and `compose.observability.yaml`, clears those values
  and every process-scoped `COMPOSE_*` selector before evaluation and `up`,
  and writes a user-only `$BackupRoot\console-rollback.env` from an allowlist.
  The file carries the exact local old image/tag, `pull=never`, shared Hermes
  profile, loopback Console/observability values, runtime/workspace URLs, and
  the private `HERMES_API_SERVER_KEY` read from Hermes `data\.env`; it never
  carries a kernel token.
- Console rollback renders captured JSON with the explicit `cc` project and
  private env file. It validates the exact tagged old image digest, local-only
  pull policy, loopback ports, trusted URLs/origin, shared profile bind, and
  private gateway key before recreation.
- Foundry rollback now applies a runtime-only override outside Git to the saved
  legacy Compose file. The override restores the missing loopback `18081`
  publication and Console runtime/key wiring while forcing every legacy service
  to use local images only. It never changes a reviewed source branch.
- The private `$BackupRoot\foundry-rollback.env` contains the same trusted
  Console values plus `FOUNDRY_PORT=3900` and `CONSOLE_PORT=6770`. The effective
  JSON gate requires the exact old Console/Foundry images, `cubecloud-stack`
  project, `6770`/`3900`/`18081`/`8333` loopback tuples, shared profile,
  private gateway key, empty Foundry key environment, exact restored legacy
  volume names, and an allowlisted secret-mount/image map before `up`.
- Source reversion remains out of scope: both rollback paths alter only local
  runtime state, private backup artifacts, image tags, and container
  configuration.

### Console and Foundry rollback checks

- Static PowerShell parsing: passed; all 45 dedented blocks parsed and
  compiled with 0 errors.
- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- Secret-pattern scan: passed; 0 common credential patterns in added lines.
- `git diff --check`: passed.
- No Docker, Compose, container, image, volume, `.env`, secret-file, or other
  live-environment operation was performed.

## Final rollback-plan Docker-control review resolved

- Task 9 now clears every listed Docker/Compose client selector before Docker
  use, pins `desktop-linux`, and fails unless the daemon reports
  `docker-desktop`, server `29.10.1`, and root `/var/lib/docker`.
- Hermes rollback now binds the explicit trusted workspace and data paths,
  clears image/database/workspace/API-key process overrides, renders with the
  explicit Hermes project plus root and data env files, and validates the exact
  old image, loopback `8642`/`8644`/`9119` ports, two trusted bind mounts per
  service, and private API key identity before recreation.
- Foundry rollback now inspects Alpine and Python only by complete
  `repository@sha256:<64 hex>` references, requires exact digest equality for
  every helper and old service image, and executes the verified immutable image
  IDs. Every helper runs with `--pull never --network none`; the runbook also
  pins the legacy service images, sanitizes every Compose interpolation
  variable, and validates the private env, `cubecloud-stack` project, ports,
  runtime URLs, profile mount, and gateway key before `up`.
- The rollback remains runtime-only: reviewed source branches stay in place and
  no volume-deleting `down` operation was added.

### Final rollback-plan checks

- Static PowerShell parsing: passed; all 7 Task 9 blocks parsed with 0 errors.
- Task 9 static rollback-control audit: passed, including helper isolation and
  the absence of source-revert or volume-deleting `down` commands.
- `node scripts/check-mojibake.cjs`: passed; 1406 files scanned and 0 new
  mojibake files.
- `git diff --check`: passed.
- No Docker, Compose, container, image, volume, `.env`, or other live runtime
  operation was performed.

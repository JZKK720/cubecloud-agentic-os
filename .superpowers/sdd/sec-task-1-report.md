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

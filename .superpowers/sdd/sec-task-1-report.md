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

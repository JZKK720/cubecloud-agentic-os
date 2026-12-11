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

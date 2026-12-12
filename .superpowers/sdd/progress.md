# SDD progress - runtime stack upgrade

## Workspaces

- Agentic OS: `D:\users\joeyzh\github-pr\cubecloud-runtime-upgrade-worktrees\agentic-os`
  - Branch: `feat/runtime-stack-upgrade-2026-12-10`
  - Base: `94bc5cf025c82c1d302d3a22342ee77d0f1cf62b`
  - Plan seed: `c71da7b564086c95f62ed014470788e1d297c5e3`
- AI Workspace: `D:\users\joeyzh\github-pr\cubecloud-runtime-upgrade-worktrees\cubecloud-agent`
  - Branch: `feat/runtime-image-lock-2026-12-10`
  - Base: `5b65b5f43f6d896b20e81b072fdbff9f693f34fa`
- Hermes: `D:\users\joeyzh\github-pr\cubecloud-runtime-upgrade-worktrees\hermes-agent`
  - Branch: `chore/runtime-image-lock-2026-12-10`
  - Base: `251d267244b82c0ffffb000a9de7de454f865e84`

## Execution

- Preflight: complete. Agentic OS worktree starts at origin/main 0/0; Workspace baseline
  is 111 deploy tests passing. Agentic OS latest-main typecheck/full suite passed.
  Hermes `scripts/check` has two unrelated pre-existing no-tmp findings in old plan
  docs; Docker Compose validation passed. This baseline defect is not part of the
  implementation.
- Agentic OS Task 1: complete — isolated branch `feat/runtime-stack-upgrade-2026-12-10`
  starts at `94bc5cf`, with plan seed `c71da7b`.
- Agentic OS Task 2: pending.
- Agentic OS Task 3: pending.
- Agentic OS Task 4: pending.
- Agentic OS Task 5: pending.
- Agentic OS Task 6: pending.
- Owned Runtimes Task 1: pending.
- Owned Runtimes Task 2: pending.
- Owned Runtimes Task 3: pending.
- Owned Runtimes Task 4: pending.
- Owned Runtimes Task 5: pending.
- Owned Runtimes Task 6: pending.
- Cutover Task 1: pending.
- Cutover Task 2: pending.
- Cutover Task 3: pending.
- Cutover Task 4: pending.
- Cutover Task 5: pending.
- Cutover Task 6: pending.
- Cutover Tasks 7-8: pending as one secured-shell operation.
- Cutover Task 9: pending.
- Whole-branch review: pending.
- Finish branch: pending.

## Notes

- Agentic OS Tasks 2-3 are one TDD review unit.
- Owned Runtimes Tasks 1-2 are one TDD review unit.
- Cutover Tasks 7-8 are one secured-shell review unit because their console token
  and Hermes API key must remain in the same PowerShell process.
- The original Agentic OS checkout remains untouched on `probe/reconcile-2026-12-01`.
- The original AI Workspace checkout remains on `main` with its untracked rollback marker.
- The original Hermes checkout retains its two loopback edits and untracked operator files.
- Never remove the five legacy Foundry volumes until encrypted backups and the migration canary both pass.
Agentic OS Tasks 2-3: complete (commits c71da7b5..d4563474, review clean).
Agentic OS Task 4: complete (commits d4563474..650919ff, review clean).
Agentic OS Task 5: complete (commits 4bfd0f4..c533f66, review clean).
Agentic OS Task 6: complete (HEAD c533f66e, independent verification PASS).
Owned Runtimes Tasks 1-2: complete (Workspace commits 5b65b5f..a5c9c8f plus 6f4c15d normalization, review clean).
Owned Runtimes Task 3: complete (commit b484d289, review clean).
Owned Runtimes Task 4: complete (commit 6f49a049, review clean).
Owned Runtimes Task 5: complete (Hermes commits 3242a65..575362a, review clean).
Owned Runtimes Task 6: complete with unrelated Hermes-wide baseline blocker (0 overlap with changed paths; task-local verification PASS).
Cutover Task 1: complete (three original repos at approved heads; independent verification PASS).
Cutover Task 2: complete (17 containers stopped, 10/10 archives, independent verification PASS).
Cutover Task 3: complete (Foundry canary migration and data checks PASS).
Cutover Task 4: complete (Hermes target + auth + /api/health health fix; independent verification PASS).
Cutover Task 5: complete (Workspace exact images and 22/22 E2E; verification PASS).
Cutover Task 6: complete (canonical volume restore 555/555, independent verification PASS).
Cutover Tasks 7-8: complete (joined stack 40/40 + 30/30; independent review PASS).
Cutover Task 9: complete (runtime-safe rollback runbook dry validation PASS).
Security Task 1: complete (rollback Docker/context/env/image/credential precedence hardened; exact helper digests fixed; independent security review PASS with 0 findings).

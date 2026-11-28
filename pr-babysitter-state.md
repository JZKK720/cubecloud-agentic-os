# PR Babysitter State — cubecloud-agentic-os

Last run: 2026-11-28 (manual, L1 report-only). No scheduler wired.
Note: findings below are a snapshot — re-check `gh pr view` before acting.

## Watched PRs

### PR #17 — fix(officecli): close containment gaps found in adversarial review
- Branch: `fix/officecli-containment-adversarial` -> `main` (2 files, +119/-10)
- Scope: `agent-desktop/src/main/officecli.ts` + `tests/officecli.test.ts`. `src/main/**` is human-review territory under this pattern.
- Checks at time of writing: `desktop-shell-checks` FAILED (run log not yet retrievable — run in progress); i18n / doc-pair / mojibake / skill-counts / dev-boot / Container smoke passed; Windows packaging pending.
- Required-check policy: unknown (repo has no branch protection) — never assuming satisfied.
- Unresolved review threads: none yet (no review requested).
- Human decision: **not merged** — CI must be green and a human must read the containment change.

## Escalated (human required)

- PR #17 — touches `agent-desktop/src/main/officecli.ts`, the OfficeCLI path-containment code path. Security-adjacent; treat as human review. Do not auto-fix or auto-merge.

## Resolved (last 14d, merged)

- PR #11 EverOS v2 client — merged 2026-11-28 (`2b295b9`). Copilot threads replied to and resolved.
- PR #12 OfficeCLI/Copilot review fixes — merged 2026-11-28 (`c27290e`). Containment hardening (`/etc[0]`, balanced brackets, FS-root denylist, quote-aware tokenizer) shipped here.
- PR #13 loop L1 report-only scaffold — merged 2026-11-28 (`d445f5f`).
- PR #14 i18n gate rewrite — merged 2026-11-28 (`b052d76`).
- PR #15 graphify review doc — merged 2026-11-28.
- PR #16 skills layout migration — merged 2026-11-28 (`7b222c6`).
- PRs #1–#10 review threads: replied to and resolved in the PR #12 sweep (19/19), plus the 2026-11-28 re-review sweep (19 threads, all replied and resolved).

## Open items not owned by this loop

- L1 → L2 promotion: **not authorized**. L2 would allow one minimal fix per run under the constraints in `loop-constraints.md`. Needs an explicit human decision plus at least one more observed clean L1 run.
- EverOS live retrieval quality and the OfficeCLI adversarial review are tracked outside the loop; see `docs/plans/2026-11-28-everos-live-verification.md`.

---
Run log: see `loop-run-log.md`

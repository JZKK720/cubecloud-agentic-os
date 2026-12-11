# Runtime Upgrade Security Remediation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox syntax for tracking.

**Goal:** Remove every security finding from the final runtime-upgrade review without weakening the green production stack: keep rollback loopback-only, make service image selection immutable, remove Hermes default credentials, and deny open unauthenticated messaging.

**Architecture:** Keep secrets in gitignored runtime `.env` files generated at install/rotation time. Compose and tests must reject mutable tag overrides or unsafe non-loopback/unauthenticated combinations. The live cutover stays on the exact image set while source branches gain the hardening and the operator applies a coordinated credential rotation.

**Tech Stack:** Docker Compose, Python/pytest, PowerShell, Node, GitHub Actions YAML, GHCR OCI digests.

## Global Constraints

- Never commit API keys, dashboard passwords, signing secrets, bot tokens, or `.env` contents.
- Preserve loopback host publication: `127.0.0.1:6767`, `:8642`, `:8644`, `:9119`, `:6770`, `:3900`, `:18081`.
- A non-loopback Workspace bind must fail unless `CUBECLOUD_AUTH_ENABLED=1` and `CUBECLOUD_LOCAL_SINGLE_USER=0`.
- Shipping Workspace image defaults use one full-reference variable per service with a tag and digest.
- Hermes API and dashboard startup require generated credentials; no known fallback.
- Messaging defaults to disabled/allowlist, never open/all-users.
- Preserve the exact production image identities already proven by E2E.

## Task 1: Fix the rollback network guard

**Files:**
- Modify: `docs/superpowers/plans/2026-12-10-runtime-stack-cutover.md`

- [x] Replace rollback `CUBECLOUD_BIND_ADDRESS=0.0.0.0` with `127.0.0.1`.
- [x] State that any later public bind requires auth-enabled, single-user-disabled, and an authenticated TLS proxy.
- [x] Run `node scripts/check-mojibake.cjs` and `git diff --check`.

## Task 2: Make Workspace image and bind overrides fail closed

**Files:**
- Modify: `deploy/docker/docker-compose.quickstart.yaml`
- Modify: `deploy/docker/docker-compose.all-in-one.yaml`
- Modify: `deploy/docker/docker-compose.yaml`
- Modify: `deploy/docker/docker-compose.asr.yml`
- Modify: `deploy/docker/docker-compose.override.yml`
- Modify: `deploy/docker/public-bootstrap/docker-compose.yml`
- Modify: `deploy/docker/.env.example`
- Modify: `deploy/docker/.env.all-in-one`
- Modify: `deploy/docker/public-bootstrap/.env.starter`
- Modify: `scripts/update_versions.py`
- Modify: `tests/deploy/test_image_pins.py`
- Modify: `tests/deploy/test_compose_image_lockstep.py`
- Modify: `tests/deploy/test_cold_deploy.py`
- Modify: `tests/deploy/test_update_versions.py`
- Modify: `.github/workflows/release.yml`

**TDD requirements:**

- [ ] Add a test that renders Compose with legacy `CUBECLOUD_IMAGE_TAG` values and proves they cannot change the effective service image.
- [ ] Add a test that every first-party service resolves from a full `*_IMAGE_REF` variable with an exact `tag@sha256`.
- [ ] Add a one-shot `security-guard` service using the same application image. It exits 1 unless the bind is loopback or auth is enabled and local-single-user is disabled.
- [ ] Make every Workspace server depend on successful guard completion.
- [ ] Update the version tool with a strict runtime-version mode used by the release workflow: a release cannot pass if a first-party image tag differs from the requested release.
- [ ] Keep the current published `v0.18.17` digests unchanged.
- [ ] Run `uv run pytest tests/deploy -q`, Ruff, cold deploy static/pull, Compose config with the old env variables, and `git diff --check`.

## Task 3: Remove Hermes default credentials and open messaging

**Files:**
- Modify: `docker-compose.yml`
- Modify: `docker-compose.upstream.yml`
- Modify: `docker-compose.windows.yml`
- Modify: `docker/hermes-config.yaml`
- Modify: `docker/hermes-env.example`
- Create: `docker/generate-secrets.sh`
- Modify: `docker/deploy.sh`
- Modify: `.github/skills/api-server-setup/SKILL.md`
- Create: `tests/deploy/test_hermes_security_defaults.py`

**TDD requirements:**

- [ ] Add a test that rejects:
  - a static `API_SERVER_KEY` compose fallback;
  - dashboard `password_hash` or signing `secret` in tracked config;
  - `GATEWAY_ALLOW_ALL_USERS=true`;
  - `WEIXIN_ALLOW_ALL_USERS=1`;
  - `dm_policy: open`.
- [ ] Remove the static API/dashboard fallback credentials.
- [ ] Require generated `API_SERVER_KEY`, `HERMES_DASHBOARD_BASIC_AUTH_USERNAME`, `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD`, and `HERMES_DASHBOARD_BASIC_AUTH_SECRET` from the gitignored env file.
- [ ] Add `docker/generate-secrets.sh` with an idempotent default mode and explicit rotate mode. It writes unique values without printing them.
- [ ] Make `docker/deploy.sh` call the generator and fail if required credentials are absent.
- [ ] Set Weixin `dm_policy: disabled`, `group_policy: disabled`, `WEIXIN_ALLOW_ALL_USERS=0`, and no global allow-all by default.
- [ ] Run the targeted canonical Hermes test, Compose config tests, `bash -n`, and `git diff --check`.

## Task 4: Rotate and redeploy live security state

**Files:**
- Modify outside Git:
  - `D:\users\joeyzh\github-pr\hermes-agent\data\.env`
  - `D:\users\joeyzh\github-pr\hermes-agent\data\config.yaml`
  - `D:\users\joeyzh\github-pr\cubecloud-agentic-os\.env`
  - `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env`

- [ ] Generate a new Hermes API key, dashboard password, and signing secret.
- [ ] Set Weixin and global allow-all flags false/disabled.
- [ ] Update `data/config.yaml` to remove the old password hash/secret and enforce disabled messaging.
- [ ] Copy the new API key privately into the AOS Console and Workspace env files.
- [ ] Recreate Hermes, Workspace, and only the Console backend; preserve every data volume.
- [ ] Repeat the Hermes/Workspace full E2E and console 30-check gate.
- [ ] Run unauthenticated negative checks on the Hermes API/dashboard and Workspace 6767; require 401/redirect and loopback-only publication.

## Task 5: Security re-review

- [ ] Re-run the security-review agent on all four final diff packages and the live cutover state.
- [ ] Resolve every Critical/High/Medium finding or document a user-accepted residual risk with code evidence.
- [ ] Keep the production stack running and all existing E2E gates green.

## Self-Review

- Spec coverage: all five findings map to a task.
- No placeholder or known-default credential is accepted.
- The rollback rule cannot widen unauthenticated exposure.
- Runtime rotation is idempotent and keeps secrets outside Git.

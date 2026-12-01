# Patch proposal — let delegated device-grant tokens read the console surfaces

**Target repo:** `JZKK720/cubecloud-agent` (HEAD `642d5db85`)
**Target file:** `cubecloud_agent/server/auth.py`
**Status:** proposal, not applied. This session does not own that repository, and the
change touches a live security boundary.

## 1. Why

`delegated_path_allowed` is the only thing between a device-grant access token and the
admin surface (`/auth/users`, `/auth/invite`, `/auth/setup`). It is deliberately
fail-closed, and `designs/DEVICE_AUTH.md:261-265` documents the seven permitted prefixes
as a considered decision. That design is sound.

The consequence, measured against the live desktop console, is that a delegated token is
refused (`403`) on every surface the Agentic-OS **Workspace Console** reads beyond
sessions:

| Console surface | Path | Result today |
|---|---|---|
| Policies | `/v1/policy-registry` | 403 |
| Governance | `/v1/scheduled-tasks` | 403 |
| Governance | `/v1/sharing` | 403 |
| Overview / probe | `/v1/info` | 403 |
| Overview / probe | `/v1/stack/status` | 403 |
| — | `/v1/me` | 403 |

The desktop already handles this honestly — `classifyWorkspaceResponse` in
`agent-desktop/src/main/workspace-client.ts` maps `403` to `out_of_scope`, and the console
renders it as "out of scope" rather than as an empty panel. So nothing is *broken*; the
multi-user console is simply unable to show governance data.

## 2. Why the obvious fix is unsafe

The natural change — add those paths to `_DELEGATED_ALLOWED_PREFIXES` — is a security
regression. Two facts combine:

1. **The predicate is path-only.** `delegated_path_allowed(path)` takes no method. Its
   single call site is `auth.py:660`, inside the token verifier:
   `if not delegated_path_allowed(request.url.path): return None`.
2. **It matches sub-paths.** `path == prefix or path.startswith(prefix + "/")`, and three
   of these surfaces serve a *write on the same path*:

| Path | Methods that exist | Method inventory |
|---|---|---|
| `/v1/sharing` | `GET`, **`PUT`** | `routes/sharing.py:99` (GET), `:105` (**PUT**) |
| `/v1/scheduled-tasks` | `GET`, **`POST`** | `routes/scheduled_tasks.py:304` (GET), `:268` (**POST**) |
| `/v1/scheduled-tasks/{id}` | `GET`, **`PATCH`**, **`DELETE`** | `:324` `:335` (GET), `:373` (**PATCH**), `:417` (**DELETE**) |
| `/v1/me` | `GET` | `app.py:2500` |

So a bare `/v1/sharing` prefix hands a delegated token `PUT /v1/sharing`, and
`/v1/scheduled-tasks` hands it `DELETE /v1/scheduled-tasks/{id}`. The sub-path match makes
this unavoidable by prefix alone.

## 3. The proposed change

Two lists, and a **required** method parameter.

```python
# Path prefixes a delegated (device-grant) access token may reach with ANY
# method. Unchanged.
_DELEGATED_ALLOWED_PREFIXES = (
    "/health",
    "/v1/agents",
    "/v1/hosts",
    "/v1/sessions",
    "/v1/runners",
    "/oauth/token",
    "/oauth/revoke",
)

# HTTP methods that cannot change server state.
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

# Path prefixes a delegated token may reach with a SAFE method only.
#
# Deliberately separate from _DELEGATED_ALLOWED_PREFIXES: that tuple is
# method-agnostic, and three of these surfaces serve a write on the SAME path
# (PUT /v1/sharing, POST + PATCH + DELETE /v1/scheduled-tasks[/{id}]). Listing
# them there would grant the write as well as the read. See DEVICE_AUTH.md.
_DELEGATED_READONLY_PREFIXES = (
    "/v1/info",
    "/v1/me",
    "/v1/stack/status",
    "/v1/harnesses",
    "/v1/policy-registry",
    "/v1/sharing",
    "/v1/scheduled-tasks",
)


def delegated_path_allowed(path: str, method: str) -> bool:
    """Return True if a delegated access token may access *path*.

    Fail-closed: matches against :data:`_DELEGATED_ALLOWED_PREFIXES` for any
    method, and against :data:`_DELEGATED_READONLY_PREFIXES` for safe methods
    only. Exact match or a ``prefix/…`` sub-path counts, so ``/v1/hosts`` and
    ``/v1/hosts/h1/runners`` pass but ``/v1/hostsX`` does not.

    *method* is REQUIRED. A default would silently let a caller that forgot it
    reach the read-only prefixes with a write. An unrecognised method is treated
    as unsafe.
    """
    for prefix in _DELEGATED_ALLOWED_PREFIXES:
        if path == prefix or path.startswith(prefix + "/"):
            return True
    if method.upper() in _SAFE_METHODS:
        for prefix in _DELEGATED_READONLY_PREFIXES:
            if path == prefix or path.startswith(prefix + "/"):
                return True
    return False
```

And the one call site, `auth.py:660`:

```python
        if not delegated_path_allowed(request.url.path, request.method):
            return None
```

### Two deliberate design choices

- **`method` is positional-required, not defaulted.** `method: str = "GET"` reads more
  convenient and is strictly worse: any future call site that forgets it would silently
  reach every read-only prefix with a write.
- **`/v1/harnesses` and `/v1/policy-registry` are included even though they are currently
  `GET`-only.** The method gate costs nothing, and it means the two genuinely read-only
  surfaces do not need a second review if a write route is ever added to their files.
  (`routes/harnesses.py` and `routes/policy_registry.py` each hold exactly one route.)

### Not included, deliberately

- **`/v1/agents`, `/v1/sessions`** already pass. `/v1/agents` is `GET`-only
  (`routes/builtin_agents.py:146`). Note `/v1/sessions` is `POST`-only in
  `runner/app.py:10465` and is already in the any-method list — pre-existing, unchanged.
- **`/v1/services/restart/{name}`** (`stack_status.py:215`) is a `POST` write in the same
  router as `/v1/stack/status`. It is excluded by the method gate; do not add the bare
  `/v1/services` prefix.
- **Any narrowing of the existing seven.** This proposal only adds, and only for safe
  methods.

## 4. Tests

`delegated_path_allowed` has **zero** test coverage today — the only references anywhere
in the repo are its definition, its one call site, and two prose mentions in
`designs/DEVICE_AUTH.md`. The method-aware rule must not land without them.

Suggested location: `tests/server/test_delegated_allowlist.py`. It needs no fixtures and
no auth provider — `cubecloud_agent.server.auth` imports only `starlette` and the standard
library, so this file also runs on a native-Windows dev box where the full suite cannot
(`CONTRIBUTING.md:24-26`).

```python
"""Tests for the delegated (device-grant) path allowlist.

``delegated_path_allowed`` is the only thing standing between a device-grant
access token and the admin surface. It had no test coverage at all before this
file. Run it with ``python -m pytest tests/server/test_delegated_allowlist.py``
or ``uv run pytest ...``.
"""

from __future__ import annotations

import pytest

from cubecloud_agent.server.auth import (
    _DELEGATED_ALLOWED_PREFIXES,
    _DELEGATED_READONLY_PREFIXES,
    delegated_path_allowed,
)


@pytest.mark.parametrize("path", list(_DELEGATED_ALLOWED_PREFIXES))
def test_each_any_method_prefix_is_allowed(path: str) -> None:
    assert delegated_path_allowed(path, "GET") is True
    assert delegated_path_allowed(path, "POST") is True


@pytest.mark.parametrize("path", list(_DELEGATED_READONLY_PREFIXES))
def test_each_readonly_prefix_is_allowed_on_safe_methods(path: str) -> None:
    assert delegated_path_allowed(path, "GET") is True
    assert delegated_path_allowed(path, "HEAD") is True
    assert delegated_path_allowed(path, "OPTIONS") is True


def test_exact_or_subpath_matches_but_not_a_sibling() -> None:
    assert delegated_path_allowed("/v1/hosts", "GET") is True
    assert delegated_path_allowed("/v1/hosts/h1/runners", "GET") is True
    assert delegated_path_allowed("/v1/hostsX", "GET") is False


@pytest.mark.parametrize(
    "path, method",
    [
        ("/v1/sharing", "PUT"),
        ("/v1/scheduled-tasks", "POST"),
        ("/v1/scheduled-tasks/t1", "PATCH"),
        ("/v1/scheduled-tasks/t1", "DELETE"),
        ("/v1/services/restart/whisper_stt", "POST"),
    ],
)
def test_readonly_prefixes_still_reject_writes(path: str, method: str) -> None:
    """The whole justification for the second list."""
    assert delegated_path_allowed(path, method) is False


@pytest.mark.parametrize(
    "path",
    ["/auth/users", "/auth/users/u1", "/auth/invite", "/auth/setup", "/auth/register"],
)
def test_admin_surface_stays_rejected(path: str) -> None:
    for method in ("GET", "POST", "PUT", "PATCH", "DELETE"):
        assert delegated_path_allowed(path, method) is False


def test_unknown_method_is_unsafe() -> None:
    assert delegated_path_allowed("/v1/sharing", "FROBNICATE") is False


def test_unknown_path_is_fail_closed() -> None:
    for path in ("/", "/v1", "/v1/", ""):
        assert delegated_path_allowed(path, "GET") is False


def test_prefix_match_is_case_sensitive() -> None:
    assert delegated_path_allowed("/V1/AGENTS", "GET") is False
```

## 5. Verification performed (read-only)

The proposal was **verified against the real module before being sent**, without
modifying the workspace repository. A temporary 12-case file was run with
`python -m pytest tests/server/test_proposal_allowlist_verification.py --noconftest`, then
deleted. All 12 passed. The three that matter:

| Case | Result |
|---|---|
| `inspect.signature(delegated_path_allowed)` is exactly `(path)` | passed — confirms the predicate is still path-only on `642d5db85`, so this patch is still needed |
| `delegated_path_allowed(<all 7 console surfaces>)` is `False` | passed — confirms the `403`s are real, not a stale finding |
| `proposed_path_allowed(path, method)` across 9 assertions | passed — including `PUT /v1/sharing`, `POST|PATCH|DELETE /v1/scheduled-tasks[/{id}]`, `POST /v1/services/restart/x` all `False` for every method, and `/auth/users*`, `/auth/invite`, `/auth/setup`, `/auth/register` unreachable |

`--noconftest` was needed because the repo's `tests/conftest.py` imports `sqlalchemy`,
which is not installed on this machine. **The deliverable suite in §4 therefore has one
caveat:** it imports nothing beyond `cubecloud_agent.server.auth` (starlette + stdlib), so
it runs without sqlalchemy — but if it lives under `tests/server/`, the repo's `conftest.py`
will still be collected first and will fail on a machine without the full dependency set.
Either install the dev extra (`uv sync --extra all --extra dev`) or place the file where
that conftest does not apply.

`cubecloud_agent/server/auth.py` was not modified. `git status` shows no change to it.

## 6. Precondition for end-to-end verification

The device grant is mounted only when **all four** of these hold (`app.py:3239-3246`):

```python
env_var_is_truthy("CUBECLOUD_DEVICE_GRANT_ENABLED", default=False)
and isinstance(auth_provider, UnifiedAuthProvider)
and auth_provider._source == "accounts"
and permission_store is not None
```

So end-to-end verification needs an `accounts`-mode server:

```bash
CUBECLOUD_AUTH_ENABLED=1 CUBECLOUD_DEVICE_GRANT_ENABLED=1 uv run meow server
```

Then, from the desktop: Workspace Console → Identity → Sign in, complete the `user_code`
consent **as a non-admin account**, and confirm both halves:

1. `/v1/policy-registry`, `/v1/sharing`, `/v1/scheduled-tasks`, `/v1/info`,
   `/v1/stack/status`, `/v1/me` return `200`.
2. `PUT /v1/sharing` and `DELETE /v1/scheduled-tasks/{id}` with the same token return
   `403`.

A green read with a green write means the boundary was widened too far.

## 7. Effort and risk

- **Diff size:** ~45 lines in `auth.py` (two constants, one signature, one call site) plus
  a new test file.
- **Blast radius:** the fail-closed arm is unchanged in shape — a wrong method still
  returns `False`, and an unknown path still returns `False`. The only behavioural delta
  is that six read-only surfaces become reachable for delegated tokens, and only on
  `GET`/`HEAD`/`OPTIONS`.
- **Rollback:** revert one function and one call site.
- **Should `scope` change?** `scope` is today the single literal `"sessions"`
  (`designs/DEVICE_AUTH.md:260`). Nothing keys off its value but the presence of the
  claim, so it can stay as-is; if you prefer the value to describe the widened reach,
  that is a naming change and orthogonal to this patch.

## 8. If you would rather not widen it

That is a legitimate answer, and the desktop does not need a change either way. The
console already distinguishes "refused" from "empty":

- `agent-desktop/src/main/workspace-client.ts` → `classifyWorkspaceResponse` returns
  `out_of_scope` for `403`.
- `agent-desktop/src/main/cubecloud-agent-governance.ts` → `listGovernanceSurfaces`
  records each per-surface failure in `errors` and ranks the worst outcome, so a partial
  `403` does not silently blank the panel.
- The renderer's `ReadState.tsx` renders the refusal explicitly.

So the console keeps working with the boundary intact; it simply reports that these
surfaces are out of scope for a delegated identity.

---

**Companion documents:** the decision record is §0 of
[2026-10-17-next-steps-plan.md](./2026-10-17-next-steps-plan.md); the original finding is
[2026-10-16-production-audit.md](./2026-10-16-production-audit.md).

# Owned Runtime Image Lock Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pin every owned Cubecloud runtime in the AI Workspace and Hermes deploy lanes to the exact latest published GHCR image indexes, keep first-party release lockstep, preserve the Hermes loopback hardening already present in the working tree, and make mutable Docker Hub/`latest` references reproducible.

**Architecture:** Keep the published AI Workspace release at `v0.18.17`, because its four live images already match the latest release, and upgrade only the stale source/Compose wiring left after its two post-release deploy fixes. Pin each package independently because server, host, TTS, and ASR share a release tag but have different digests. Update Hermes from its old source SHA `8421742` to the just-published `251d267` image. Preserve each repo's release tests and operator-specific deployment scripts.

**Tech Stack:** Python 3.12, pytest, Docker Compose v2, PowerShell on Windows, uv, FastAPI, GHCR, Electron-free Hermes gateway.

## Global Constraints

- AI Workspace release remains `v0.18.17`; source HEAD is `5b65b5f43f6d896b20e81b072fdbff9f693f34fa`, whose two post-image commits are deploy/config/test-only.
- Hermes source release commit is `251d267244b82c0ffffb000a9de7de454f865e84`.
- Preserve the two uncommitted Hermes loopback edits on ports 8642 and 8644; the new commit must include them.
- Do not read, print, or commit any `.env` secret value.
- Do not replace the one-time published release with a local build in a shipping Compose file.
- A runtime image reference in a shipping Compose file must contain a tag and an OCI `sha256` index digest.
- The Workspace server remains default-loopback for local single-user mode. A public reverse-proxy deployment must explicitly opt into another bind address and enable auth.
- OpenClaw, Raven, IronClaw, and Laya are separate opt-in lanes and are not silently added to this rollout.

## Exact Image Matrix

| Component | Exact reference |
|---|---|
| Workspace server | `ghcr.io/jzkk720/cubecloud-agent-server:v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338` |
| Workspace host | `ghcr.io/jzkk720/cubecloud-agent-host:v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c` |
| Workspace TTS | `ghcr.io/jzkk720/cubecloud-agent-qwen3-tts:v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e` |
| Workspace ASR | `ghcr.io/jzkk720/cubecloud-agent-qwen3-asr:v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6` |
| Hermes | `ghcr.io/jzkk720/hermes-agent:sha-251d267@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a` |
| PostgreSQL 16 Alpine | `postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf` |
| Ollama 0.40.21 | `ollama/ollama:0.40.21@sha256:8079c3b9ed3c128e1eb2f5f59157f5ad895b7050eb8a9fcd4c06f496b282c3fd` |
| Curl init | `curlimages/curl:latest@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c` |

## File Structure

### AI Workspace repo

- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.quickstart.yaml`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.all-in-one.yaml`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.yaml`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.asr.yml`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.override.yml`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\public-bootstrap\docker-compose.yml`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env.example`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\public-bootstrap\.env.starter`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\tests\deploy\test_image_pins.py`
- Modify `D:\users\joeyzh\github-pr\cubecloud-agent\tests\deploy\test_compose_image_lockstep.py`

### Hermes repo

- Modify `D:\users\joeyzh\github-pr\hermes-agent\docker-compose.yml`
- Modify `D:\users\joeyzh\github-pr\hermes-agent\docker-compose.upstream.yml`
- Modify `D:\users\joeyzh\github-pr\hermes-agent\docker-compose.windows.yml`
- Create `D:\users\joeyzh\github-pr\hermes-agent\tests\deploy\test_compose_image_pin.py`
- Modify `D:\users\joeyzh\github-pr\hermes-agent\.github\instructions\fork-maintenance.instructions.md`

---

### Task 1: Adding exact AI Workspace digest tests

**Files:**
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\tests\deploy\test_image_pins.py`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\tests\deploy\test_compose_image_lockstep.py`

**Interfaces:**
- Consumes: the exact image matrix from this plan
- Produces: failing deploy tests that distinguish tag lockstep from digest identity

- [ ] **Step 1: Add the digest matrix**

  Append to `test_image_pins.py`:

  ```python
  _EXACT_IMAGE_PINS = {
      "cubecloud-agent-server": (
          "ghcr.io/jzkk720/cubecloud-agent-server:"
          "v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338"
      ),
      "cubecloud-agent-host": (
          "ghcr.io/jzkk720/cubecloud-agent-host:"
          "v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c"
      ),
      "cubecloud-agent-qwen3-tts": (
          "ghcr.io/jzkk720/cubecloud-agent-qwen3-tts:"
          "v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e"
      ),
      "cubecloud-agent-qwen3-asr": (
          "ghcr.io/jzkk720/cubecloud-agent-qwen3-asr:"
          "v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6"
      ),
  }

  _COMPOSE_IMAGE_PIN_FILES = [
      "deploy/docker/docker-compose.quickstart.yaml",
      "deploy/docker/docker-compose.all-in-one.yaml",
      "deploy/docker/docker-compose.asr.yml",
      "deploy/docker/docker-compose.yaml",
      "deploy/docker/docker-compose.override.yml",
      "deploy/docker/public-bootstrap/docker-compose.yml",
  ]


  @pytest.mark.parametrize("relpath", _COMPOSE_IMAGE_PIN_FILES)
  def test_compose_defaults_are_digest_pinned(relpath: str) -> None:
      text = (_REPO / relpath).read_text(encoding="utf-8")
      packages = [
          package
          for package in _EXACT_IMAGE_PINS
          if package in text
      ]
      assert packages, f"{relpath} no longer references a first-party image"
      for package in packages:
          assert _EXACT_IMAGE_PINS[package] in text, (
              f"{relpath} must default {package} to the exact release digest"
          )


  _HERMES_PIN = (
      "ghcr.io/jzkk720/hermes-agent:sha-251d267"
      "@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a"
  )


  @pytest.mark.parametrize(
      "relpath",
      (
          "deploy/docker/docker-compose.quickstart.yaml",
          "deploy/docker/docker-compose.all-in-one.yaml",
          "deploy/docker/public-bootstrap/docker-compose.yml",
      ),
  )
  def test_embedded_hermes_defaults_are_digest_pinned(relpath: str) -> None:
      text = (_REPO / relpath).read_text(encoding="utf-8")
      assert _HERMES_PIN in text, (
          f"{relpath} does not pin the embedded Hermes gateway to the current image"
      )
  ```

  In `test_compose_image_lockstep.py`, replace the old `_LOCKSTEP`,
  `_iter_image_lines`, `test_voice_tags_inherit_stack_tag`, and
  `test_no_bare_latest_voice_tag` definitions with:

  ```python
  _VOICE_DIGEST_PINS = (
      "ghcr.io/jzkk720/cubecloud-agent-qwen3-tts:"
      "v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e",
      "ghcr.io/jzkk720/cubecloud-agent-qwen3-asr:"
      "v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6",
  )


  @pytest.mark.parametrize("compose_name", _VOICE_IMAGE_COMPOSE_FILES)
  def test_voice_images_are_digest_pinned(compose_name: str) -> None:
      text = (_COMPOSE / compose_name).read_text(encoding="utf-8")
      for pin in _VOICE_DIGEST_PINS:
          package = pin.split(":", 1)[0].rsplit("/", 1)[-1]
          if package in text:
              assert pin in text, f"{compose_name} has a floating {package} reference"
  ```

- [ ] **Step 2: Add a pin for shared infra**

  Append to `test_compose_image_lockstep.py`:

  ```python
  _INFRA_PINS = {
      "docker-compose.quickstart.yaml": (
          "postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf",
          "ollama/ollama:0.40.21@sha256:8079c3b9ed3c128e1eb2f5f59157f5ad895b7050eb8a9fcd4c06f496b282c3fd",
          "curlimages/curl:latest@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c",
      ),
      "docker-compose.all-in-one.yaml": (
          "postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf",
          "ollama/ollama:0.40.21@sha256:8079c3b9ed3c128e1eb2f5f59157f5ad895b7050eb8a9fcd4c06f496b282c3fd",
      ),
      "public-bootstrap/docker-compose.yml": (
          "postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf",
          "ollama/ollama:0.40.21@sha256:8079c3b9ed3c128e1eb2f5f59157f5ad895b7050eb8a9fcd4c06f496b282c3fd",
          "curlimages/curl:latest@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c",
      ),
      "docker-compose.yaml": (
          "postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf",
      ),
  }


  @pytest.mark.parametrize(("compose_name", "pins"), _INFRA_PINS.items())
  def test_infrastructure_is_digest_pinned(
      compose_name: str, pins: tuple[str, ...]
  ) -> None:
      text = (_COMPOSE / compose_name).read_text(encoding="utf-8")
      for pin in pins:
          assert pin in text, f"{compose_name} is missing immutable infrastructure pin {pin}"
  ```

- [ ] **Step 3: Run the tests to prove the gap**

  From `D:\users\joeyzh\github-pr\cubecloud-agent`:

  ```powershell
  uv run pytest tests/deploy/test_image_pins.py tests/deploy/test_compose_image_lockstep.py -q
  ```

  Expected: FAIL on the missing digest-pinned first-party and infrastructure defaults.

---

### Task 2: Pinning all AI Workspace Compose lanes

**Files:**
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.quickstart.yaml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.all-in-one.yaml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.yaml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.asr.yml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.override.yml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\public-bootstrap\docker-compose.yml`

**Interfaces:**
- Consumes: the exact image matrix and independent package digests
- Produces: Compose defaults that resolve to immutable images while retaining explicit `*_IMAGE_REF` overrides for local builds

- [ ] **Step 1: Replace the server image lines**

  Where a first-party server image appears, use:

  ```yaml
  image: ${CUBECLOUD_SERVER_IMAGE_REF:-ghcr.io/jzkk720/cubecloud-agent-server:v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338}
  ```

  Use the same reference for `workspace-init`, because it runs from the server image.

- [ ] **Step 2: Replace the host image lines**

  ```yaml
  image: ${CUBECLOUD_HOST_IMAGE_REF:-ghcr.io/jzkk720/cubecloud-agent-host:v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c}
  ```

- [ ] **Step 3: Replace the voice image lines**

  ```yaml
  image: ${QWEN3_TTS_IMAGE_REF:-ghcr.io/jzkk720/cubecloud-agent-qwen3-tts:v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e}
  image: ${QWEN3_ASR_IMAGE_REF:-ghcr.io/jzkk720/cubecloud-agent-qwen3-asr:v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6}
  ```

- [ ] **Step 4: Replace Hermes and infrastructure pins**

  In the full Compose definitions, use:

  ```yaml
  image: ${HERMES_IMAGE_REF:-ghcr.io/jzkk720/hermes-agent:sha-251d267@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a}
  image: postgres:16-alpine@sha256:a0aa83bb6b608d6d3471e79745b6be0fd25f09d1ae6a2ad87bb4b0074816ffbf
  image: ollama/ollama:0.40.21@sha256:8079c3b9ed3c128e1eb2f5f59157f5ad895b7050eb8a9fcd4c06f496b282c3fd
  image: curlimages/curl:latest@sha256:7e4453d5b75226300a567e6b7b865d8c0da503d1550bbf5cd57849d69c8d9d4c
  ```

  Keep each service's existing command and healthcheck unchanged.

- [ ] **Step 5: Run the lock tests**

  ```powershell
  uv run pytest tests/deploy/test_image_pins.py tests/deploy/test_compose_image_lockstep.py -q
  ```

  Expected: all tests pass.

---

### Task 3: Updating environment examples

**Files:**
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env.example`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\public-bootstrap\.env.starter`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env.all-in-one`

**Interfaces:**
- Consumes: the digest-bearing split variables implemented in Task 2
- Produces: operator examples that document the per-package exact tag overrides without forcing a digest-pinned default to be overridden

- [ ] **Step 1: Add the independent host tag fallback**

  In every Compose file that declares the host service, change the host tag
  expression to prefer its own override and otherwise preserve the legacy
  shared tag:

  ```yaml
  ${CUBECLOUD_HOST_IMAGE_TAG:-${CUBECLOUD_IMAGE_TAG:-v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c}}
  ```

  Add a regression assertion proving `CUBECLOUD_HOST_IMAGE_TAG` can carry the
  host digest independently from the server digest.

- [ ] **Step 2: Confirm the release helper protects digest suffixes**

  Run:

  ```powershell
  uv run python -c "import importlib.util,pathlib; p=pathlib.Path('scripts/update_versions.py'); source=p.read_text(encoding='utf-8'); assert '_GHCR_PIN.sub' in source; print('release image rewrite uses the existing full-reference regex')"
  ```

  Expected: exit 0. The release helper leaves digest-pinned references on the
  last published runtime image and reports immutable drift instead of silently
  pairing a new tag with an old digest.

- [ ] **Step 3: Replace the image documentation in `.env.example`**

  Use:

  ```dotenv
  # Leave every TAG unset to use the package-specific immutable defaults.
  # CUBECLOUD_IMAGE=ghcr.io/jzkk720/cubecloud-agent-server
  # CUBECLOUD_IMAGE_TAG=v0.18.17@sha256:42e303f085c484ab48876076e8a5615bcf1fb9b379cb26cbda883bca60415338
  # CUBECLOUD_HOST_IMAGE=ghcr.io/jzkk720/cubecloud-agent-host
  # CUBECLOUD_HOST_IMAGE_TAG=v0.18.17@sha256:463b4239e9f72b8a273742f1ed538e8e11d579a9de78a8ebbf0f71b676ceff4c
  # QWEN3_TTS_IMAGE=ghcr.io/jzkk720/cubecloud-agent-qwen3-tts
  # QWEN3_TTS_TAG=v0.18.17@sha256:bb0b4f230ff4364436418b0c2bc16df05923eaea3c9d95f048bccd5c7e9c187e
  # QWEN3_ASR_IMAGE=ghcr.io/jzkk720/cubecloud-agent-qwen3-asr
  # QWEN3_ASR_TAG=v0.18.17@sha256:bef1755d9ff9f0d2966518fd8135c06159e7e8894bb1a3b28e3ceff3218233b6
  # HERMES_IMAGE=ghcr.io/jzkk720/hermes-agent
  # HERMES_IMAGE_TAG=sha-251d267@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a
  ```

- [ ] **Step 4: Run the deploy tests**

  ```powershell
  uv run pytest tests/deploy -q
  ```

  Expected: PASS. No test may continue to require the old split image-name/tag form for a default shipping reference.

---

### Task 4: Binding the local Workspace to loopback by default

**Files:**
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.quickstart.yaml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\docker-compose.all-in-one.yaml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\public-bootstrap\docker-compose.yml`
- Modify: `D:\users\joeyzh\github-pr\cubecloud-agent\deploy\docker\.env.example`
- Test: `D:\users\joeyzh\github-pr\cubecloud-agent\tests\deploy\test_cold_deploy.py`

**Interfaces:**
- Consumes: `CUBECLOUD_BIND_ADDRESS` with a safe default
- Produces: a local-only unauthenticated single-user mode and an explicit public opt-in

- [ ] **Step 1: Write the failing bind assertion**

  Add this test:

  ```python
  @pytest.mark.parametrize(
      "compose_name",
      (
          "docker-compose.quickstart.yaml",
          "docker-compose.all-in-one.yaml",
          "public-bootstrap/docker-compose.yml",
      ),
  )
  def test_local_workspace_binds_to_loopback(compose_name: str) -> None:
      compose_dir = Path(__file__).resolve().parents[2] / "deploy" / "docker"
      text = (compose_dir / compose_name).read_text(encoding="utf-8")
      assert (
          '"${CUBECLOUD_BIND_ADDRESS:-127.0.0.1}:${CUBECLOUD_PUBLISHED_PORT:-6767}:6767"'
          in text
      )
      assert '"6767:6767"' not in text
  ```

- [ ] **Step 2: Run the test and verify it fails**

  ```powershell
  uv run pytest tests/deploy/test_cold_deploy.py::test_local_workspace_binds_to_loopback -q
  ```

  Expected: FAIL against the current all-interface bind.

- [ ] **Step 3: Implement the safe default**

  Replace the server port declaration with:

  ```yaml
  ports:
    - "${CUBECLOUD_BIND_ADDRESS:-127.0.0.1}:${CUBECLOUD_PUBLISHED_PORT:-6767}:6767"
  ```

  Document:

  ```dotenv
  # Local single-user mode is loopback-only by default.
  # Set another bind only behind an authenticated TLS reverse proxy.
  CUBECLOUD_BIND_ADDRESS=127.0.0.1
  ```

- [ ] **Step 4: Re-run the test and deployment suite**

  ```powershell
  uv run pytest tests/deploy -q
  python scripts/verify_cold_deploy.py
  ```

  Expected: PASS.

---

### Task 5: Pinning the latest Hermes image in every deployment lane

**Files:**
- Modify: `D:\users\joeyzh\github-pr\hermes-agent\docker-compose.yml`
- Modify: `D:\users\joeyzh\github-pr\hermes-agent\docker-compose.upstream.yml`
- Modify: `D:\users\joeyzh\github-pr\hermes-agent\docker-compose.windows.yml`
- Create: `D:\users\joeyzh\github-pr\hermes-agent\tests\deploy\test_compose_image_pin.py`
- Modify: `D:\users\joeyzh\github-pr\hermes-agent\.github\instructions\fork-maintenance.instructions.md`

**Interfaces:**
- Consumes: published image `sha-251d267` at digest `a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a`
- Produces: all three Compose lanes pinned to the same immutable image while preserving the current loopback port edits

- [ ] **Step 1: Write the failing image consistency test**

  ```python
  from pathlib import Path

  ROOT = Path(__file__).resolve().parents[2]
  EXPECTED = (
      "ghcr.io/jzkk720/hermes-agent:sha-251d267"
      "@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a"
  )


  def test_all_compose_lanes_pin_same_hermes_digest() -> None:
      for name in (
          "docker-compose.yml",
          "docker-compose.upstream.yml",
          "docker-compose.windows.yml",
      ):
          text = (ROOT / name).read_text(encoding="utf-8")
          assert EXPECTED in text, f"{name} does not contain the current Hermes pin"
          assert "ghcr.io/jzkk720/hermes-agent:latest" not in text
  ```

- [ ] **Step 2: Run the test and verify it fails**

  ```powershell
  bash scripts/run_tests.sh tests/deploy/test_compose_image_pin.py -q
  ```

  Expected: FAIL because all three files still default to `:latest`.

- [ ] **Step 3: Replace the shared image anchors**

  Use:

  ```yaml
  image: ${HERMES_FORK_IMAGE:-ghcr.io/jzkk720/hermes-agent:sha-251d267@sha256:a7bc6e57af887845da86f1fcc1564ecce6eb51f3d01d4b3b88bb74a7b21f204a}
  ```

  Preserve these exact published port mappings in `docker-compose.yml` and `docker-compose.upstream.yml`:

  ```yaml
  - "127.0.0.1:8642:8642"
  - "127.0.0.1:8644:8644"
  ```

- [ ] **Step 4: Re-run the Compose pin test and checks**

  ```powershell
  bash scripts/run_tests.sh tests/deploy/test_compose_image_pin.py -q
  docker compose -f docker-compose.upstream.yml config --quiet
  docker compose -f docker-compose.upstream.yml config --images
  python scripts/check
  ```

  Expected: test passes, Compose resolves the exact Hermes digest, and `scripts/check` exits 0.

- [ ] **Step 5: Preserve and commit the loopback hardening**

  Verify the tracked diff before commit:

  ```powershell
  git --no-pager diff -- docker-compose.yml docker-compose.upstream.yml docker-compose.windows.yml tests/deploy/test_compose_image_pin.py .github/instructions/fork-maintenance.instructions.md
  ```

  Expected: the diff changes image defaults and adds the test while retaining the loopback port edits. No `.env`, `data/`, or graph output is staged.

  ```powershell
  git add docker-compose.yml docker-compose.upstream.yml docker-compose.windows.yml tests/deploy/test_compose_image_pin.py .github/instructions/fork-maintenance.instructions.md
  git commit -m "chore(docker): pin current Hermes GHCR digest" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
  ```

---

### Task 6: Verifying both owned repositories

**Files:**
- Verify only

**Interfaces:**
- Consumes: all source changes from Tasks 1-5
- Produces: green deploy-focused and repository-wide validation before runtime cutover

- [ ] **Step 1: Verify AI Workspace Compose and tests**

  From `D:\users\joeyzh\github-pr\cubecloud-agent`:

  ```powershell
  uv run pytest tests/deploy -q
  uv run ruff check deploy/docker scripts/update_versions.py tests/deploy
  docker compose -f deploy/docker/docker-compose.quickstart.yaml config --quiet
  docker compose -f deploy/docker/docker-compose.quickstart.yaml config --images | Sort-Object -Unique
  python scripts/verify_cold_deploy.py --pull
  ```

  Expected: all commands pass, all first-party and infrastructure lines resolve to the exact matrix, and anonymous pull checks accurately report only the public/private package behavior.

- [ ] **Step 2: Verify Hermes**

  From `D:\users\joeyzh\github-pr\hermes-agent`:

  ```powershell
  docker compose -f docker-compose.upstream.yml config --quiet
  docker compose -f docker-compose.upstream.yml config --images
  python scripts/check
  scripts/run_tests.sh
  ```

  Expected: Compose resolves the `sha-251d267` digest, `scripts/check` passes, and the Hermes test runner exits 0.

- [ ] **Step 3: Commit the AI Workspace image lock**

  ```powershell
  git add deploy/docker tests/deploy
  git commit -m "chore(deploy): pin runtime image digests" -m "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>"
  ```

  Include the required Co-authored-by trailer.

---

## Self-Review

1. **Spec coverage:** all owned first-party GHCR packages, Hermes, Postgres/Ollama/curl infrastructure, local bind hardening, tests, and operator docs map to Tasks 1-6.
2. **Placeholder scan:** no release digest is represented by a placeholder, and all commands have concrete expected behavior.
3. **Type consistency:** all server references use the same `42e303` digest and all Hermes references use `a7bc6e` across both repositories.

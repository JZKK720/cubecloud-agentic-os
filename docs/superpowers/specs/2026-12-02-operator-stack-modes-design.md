# 2026-12-02 — Operator stack modes: core console and full Agentic OS

> **Status:** APPROVED FOR PLANNING. The operator explicitly approved:
> “keep Foundry optional at the operator-command level, but colocate it with
> cc in the single-project full stack when enabled.”

## 1. Why this exists

The repository currently has three related but independent deployment
definitions:

- `compose.console.yaml` starts the `cc` console kernel.
- `compose.observability.yaml` adds Vector and Loki for `cc`.
- `compose.stack.yaml` starts the console inside the Helix Foundry pod
  namespace, which is the only topology where the browser console has a
  truthful Foundry token and API round-trip.

The operator must currently understand project names, merge files, stop one
project before another, and reason about separate state volumes. Starting
`cc` and `cubecloud-foundry` independently does not create a complete
browser-shell round-trip because the console container has no Docker access,
no shared Foundry token, and no in-container path to the standalone Foundry
API.

## 2. Intent

Expose two first-class operator modes:

```text
core
  cc console + Vector + Loki

full
  console + Helix Foundry pod + Vector + Loki
  all in one cubecloud-stack Compose project
```

Foundry remains optional because it is absent from core mode. When the
operator enables full mode, Foundry is not a side-by-side project: it is
colocated with the console in `cubecloud-stack`.

## 3. Goals

1. Add one supported command for starting each mode:
   - `npm run stack:core`
   - `npm run stack:full`
2. Add one status/down command:
   - `npm run stack:status`
   - `npm run stack:down`
3. Switching modes must be intentional and safe:
   - stop the other mode with `down`, never `down -v`;
   - refuse ambiguous/running conflicts;
   - never delete or recreate persistent volumes as part of switching.
4. Full mode must include observability:
   - `cubecloud-stack` console, Foundry services, Vector, and Loki;
   - one successful command must start the complete round-trip.
5. Full mode must reuse existing operator state:
   - `cc_console-data`;
   - `cubecloud-foundry_secrets`;
   - `cubecloud-foundry_work`;
   - `cubecloud-foundry_storage`;
   - `cubecloud-foundry_mysql`;
   - `cubecloud-foundry_helix`.
6. If the state volumes do not exist on a fresh machine, the operator command
   creates them before Compose starts. The command does not copy, mutate, or
   expose their contents.
7. Full mode must use the published console image (`:edge` by default), not
   require a local Electron build.
8. The health gate must prove:
   - console `/health`;
   - Foundry service and site health;
   - authenticated Foundry `/v1/whoami` through the published loopback port;
   - Loki readiness;
   - Vector health.
9. The standalone Foundry desktop action and `agent-desktop` lifecycle remain
   valid for Electron operator use. It is not the full browser bundle.

### Builder-check decisions

1. **Legacy full-state ambiguity fails closed.** The operator script treats a
   legacy application family (`cubecloud-stack_console-data`,
   `cubecloud-stack_secrets`, `cubecloud-stack_work`,
   `cubecloud-stack_storage`, `cubecloud-stack_mysql`,
   `cubecloud-stack_helix`) as an ambiguous migration. It ignores
   `cubecloud-stack_loki-data` because that is observability history, not app
   state. Any legacy app-volume presence causes `up full` to refuse when the
   canonical family is absent or partial, and it also refuses if both legacy
   and complete canonical families exist. A future explicit migration command
   may adopt the legacy family; this operator task does not guess.
   The independent console volume `cc_console-data` may be created if missing.
   The five-volume Foundry family must be either wholly absent or complete.
   A 1-4 partial Foundry family is refused, especially if `secrets` is
   missing. A complete standalone Foundry family plus a missing console
   volume is safe: the script creates only `cc_console-data`.
2. **Readiness proves the console's own Foundry path.** The host script does
   not trust a host-side token test alone. It runs a bounded Node probe inside
   `console-backend`, reads `FOUNDRY_TOKEN_FILE`, and calls the in-pod
   `127.0.0.1:8081/v1/whoami`. No token is printed.
3. **Standalone teardown is fixed and verified.** `cubecloud-foundry` is
   stopped by `docker compose -p cubecloud-foundry -f
   agent-desktop/resources/foundry/compose.yaml down`. The command verifies
   no project container remains; it never passes `-v`.
4. **`deploy-console.cjs` remains the trusted local-build verifier.** It keeps
   its bundle-hash checks, then delegates deployment to `up full` with an
   explicitly local `cubecloud-console-backend:latest` / `CONSOLE_PULL=build`
   environment. It no longer calls `up --no-deps` directly.
5. **Switching is transactional at the mode level.** If exactly one mode is
   active, the script stops it, starts the requested mode, and attempts one
   rollback to the previous mode if startup/readiness fails. If both modes
   are active, it refuses with a conflict. If a `down`/readiness command
   cannot restore state, it exits non-zero with the exact next command to run.
6. **Full mode preserves standalone provider configuration.** The joined
   Foundry environment forwards the same `FOUNDRY_AI_*` variables as the
   standalone compose file, including region, endpoint, API, context token
   limits, and extract/verify model variables.

## 4. Non-goals

- Not embedding Hermes into Docker; the console still attaches to the
  operator's host or remote runtime gateway.
- Not making Foundry part of the core-only console mode.
- Not preserving two active console projects at once.
- Not adding a Foundry profile to the default `cc` command.
- Not auto-running `up-full` from the desktop renderer.
- Not changing the existing `Helix Foundry` ManagedApp contract from
  fabric-attach.
- Not exposing console, Foundry, Loki, or Vector on non-loopback host
  interfaces.

## 5. Anti-goals

These are release-blocking failures:

- Running `cc` and `cubecloud-stack` at the same time on port 6770.
- Switching modes with `down -v`.
- Losing console, Foundry secret, connector, database, or work-state volumes.
- Reporting full mode healthy when the console cannot authenticate to the
  Foundry API.
- Starting a local image when the operator requested the published `:edge`
  image.
- Allowing Vector to become an unbounded machine-wide log collector.
- Treating the standalone `cubecloud-foundry` project as the browser
  container's secret/network bridge.

## 6. Constraints verified during recon

| Constraint | Evidence |
|---|---|
| Existing core project is `cc` | `compose.console.yaml` + `compose.observability.yaml` |
| Existing joined project is `cubecloud-stack` | `compose.stack.yaml` top-level `name` |
| Joined console already has Foundry token/API wiring | `FOUNDRY_TOKEN_FILE`, `FOUNDRY_API_PORT=8081` |
| Joined console default image is local `latest` | `compose.stack.yaml` console image block |
| Joined console does not set Hermes runtime URL/key | no `CONSOLE_RUNTIME_BASE_URL` or `HERMES_API_SERVER_KEY` in full stack |
| Vector currently filters only `cc-console-backend-1` | `observability/vector.yaml` |
| Existing data is in old project-prefixed volumes | live `cc_console-data`, `cc_loki-data`, `cubecloud-foundry_*` |
| Docker Compose reuses explicitly named existing volumes | measured with a local named-volume probe; data survived project recreation |
| Desktop standalone lifecycle uses stop, never down | `src/main/helix-foundry.ts` |
| Existing `deploy-console.cjs` already assumes joined topology | it targets `compose.stack.yaml` |

## 7. Approaches considered

### A. Cross-project attach overlay (rejected)

Keep `cc` and `cubecloud-foundry` as two Compose projects, then mount the
Foundry secrets volume and published API into the console.

Trade-off: smallest apparent diff, but couples volume names, project names,
host ports, and token files across project boundaries. It also requires
publishing a Foundry health surface or changing discovery semantics. This is
the fragile topology the joined stack was created to remove.

### B. Always-on unified stack (rejected)

Put all Foundry services into `compose.console.yaml` and always start them.

Trade-off: simple commands, but every console-only operator pays for MySQL,
SeaweedFS, HelixDB, the ontology agent, and Foundry even when unused. Startup
becomes slower and the failure domain grows unnecessarily.

### C. Two-mode operator commands with joined full stack (chosen)

Keep the core Compose definition and make `compose.stack.yaml` the full
bundle. Add a Node operator script that owns switching, named-volume
reuse, and readiness checks.

Trade-off: a small operator layer is introduced, but it preserves lightweight
core mode and gives full mode a single, truthful round-trip.

## 8. Design

### 8.1 Operator CLI

Create `scripts/agentic-os-stack.cjs`.

Supported forms:

```text
node scripts/agentic-os-stack.cjs up core
node scripts/agentic-os-stack.cjs up full
node scripts/agentic-os-stack.cjs status
node scripts/agentic-os-stack.cjs down core
node scripts/agentic-os-stack.cjs down full
node scripts/agentic-os-stack.cjs down
```

Root package scripts:

```text
stack:core
stack:full
stack:status
stack:down
```

The script:

1. runs only fixed `docker` / `docker compose` commands;
2. never interpolates unvalidated user text into a shell;
3. never uses `down -v`;
4. does not print tokens or secret-file contents;
5. exits non-zero if Docker, volume setup, Compose, or readiness fails.

### 8.2 Mode switching

`up core`:

1. stop/remove `cubecloud-stack` containers with Compose `down`;
2. stop/remove `cubecloud-foundry` containers with Compose `down`;
3. start:
   - `compose.console.yaml`
   - `compose.observability.yaml`
4. wait for console, Loki, and Vector.

If standalone Foundry is still active, `up core` stops it too so the operator
does not leave an unsupported “core browser plus separate Foundry” topology.

`up full`:

1. stop/remove `cc` core containers with Compose `down`;
2. stop/remove standalone `cubecloud-foundry` containers with Compose `down`;
3. ensure the six legacy named volumes exist;
4. start:
   - `compose.stack.yaml`
   - `compose.observability.yaml`
5. wait for the complete stack and validate authenticated Foundry access.

`down` with no mode stops/removes core, full, and standalone Foundry
containers. Every down command preserves volumes.
Every down command preserves volumes.

### 8.3 Shared state volumes

`compose.stack.yaml` declares the console and Foundry volumes with stable
explicit names and `external: true`:

| Stack volume key | Existing volume name |
|---|---|
| `console-data` | `cc_console-data` |
| `secrets` | `cubecloud-foundry_secrets` |
| `work` | `cubecloud-foundry_work` |
| `storage` | `cubecloud-foundry_storage` |
| `mysql` | `cubecloud-foundry_mysql` |
| `helix` | `cubecloud-foundry_helix` |

The operator script runs `docker volume create <name>` for each missing
volume before full startup. This preserves the existing projects' state
without copying data and prevents `down -v` from deleting externally owned
volumes.

Loki may create a separate `cubecloud-stack_loki-data` volume. This is
observability history, not application state. If later migration is desired,
it is a separate task rather than a prerequisite for full-mode correctness.

### 8.4 Full-stack console image and runtime

Change `compose.stack.yaml` console defaults to match core:

- image `ghcr.io/jzkk720/cubecloud-console-backend:${CONSOLE_IMAGE_TAG:-edge}`;
- `pull_policy: ${CONSOLE_PULL:-always}`;
- `CONSOLE_RUNTIME_BASE_URL` defaults to
  `http://host.docker.internal:8642`;
- `HERMES_API_SERVER_KEY` passes through;
- `CONSOLE_PUBLIC_ORIGIN` follows the published console port.

Operators who are iterating may set `CONSOLE_PULL=build`.

### 8.5 Observability scope

Keep `compose.observability.yaml` as the common overlay. Vector must collect
only console services, not all Foundry/database logs:

- `cc-console-backend-1`
- `cubecloud-stack-console-backend-1`

The source remains bounded; do not remove `include_containers`.

The script starts the overlay in both modes. Loki and Vector remain
loopback-only. In full mode they share the `cubecloud-stack` Compose project.

### 8.6 Readiness

Core readiness:

- `GET http://127.0.0.1:<console>/health` returns `status: ok`;
- `GET http://127.0.0.1:9598/health` succeeds;
- `GET http://127.0.0.1:3100/ready` succeeds.

Full readiness adds:

- Foundry's `site`, `foundry`, MySQL, storage, and ontology agent are
  running/healthy according to `docker compose ps`;
- read the site token only in-process from `docker compose exec`;
- authenticated `GET http://127.0.0.1:18081/v1/whoami` succeeds;
- no secret appears in command output or logs.

### 8.7 Desktop behavior

No renderer redesign is required:

- standalone Foundry lifecycle remains an Electron-only path;
- a full browser stack is recognized as `cubecloud-stack`;
- the pane reports Joined / Attach-only;
- the operator script owns full-stack start/stop, while the Electron
  standalone action remains available in core/desktop-only use.

## 9. Tests

### Pure/unit tests

- Mode command plans select the expected Compose files and project.
- `up full` orders core/standalone shutdown before full startup.
- no command contains `down -v`.
- no command contains or emits a secret.
- volume names exactly match the six existing names.

### Compose tests

- full merged config validates with observability;
- every six shared volume is external and named;
- full console uses GHCR `:edge` by default;
- runtime URL/key pass through;
- all published ports remain loopback;
- Vector permits only the two console container names.

### End-to-end

1. Start core; console/Vector/Loki healthy.
2. Start full through the operator command.
3. Verify core is absent, full services are healthy, Foundry `whoami`
   succeeds, console serves the Xerj/Foundry routes, and Vector reaches Loki.
4. Stop full without `-v`.
5. Verify all six shared volumes still exist.
6. Return to core; verify console profile data is unchanged.

## 10. Risks

| Risk | Response |
|---|---|
| Full and core overlap during switch | Stop the previous project and wait before starting the next |
| Existing volume is absent | Create exact named volume before full up |
| Existing full project has partially-created volumes | External volume declaration preserves data; `ps`/health exposes partial state |
| Operator runs raw `compose.stack.yaml` without the script | Document script as canonical; fail honestly on missing external volumes |
| Hermes is unavailable | Stack is container-healthy but AI-turn validation reports runtime unavailable; do not claim a chat round-trip |
| Observability misses full console | Pin and test both accepted container names |

## 11. Left to the builder

- The exact console status JSON shape returned by the operator command.
- How much retry duration to give the first Foundry image pull, as long as it
  is bounded and cancellation exits non-zero.
- Whether `stack:down` accepts a mode argument or always stops both; the
  documented default must be safe.

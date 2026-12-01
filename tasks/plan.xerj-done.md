# Implementation Plan: XERJ Managed-App Integration (Agent Desktop)

## Overview
Integrate XERJ into Agent Desktop as a Tier-2 managed tool surface (not a runtime lane). The first increment adds discovery, health, inventory, and configuration through the existing managed-app contract, then validates through managed-app and TypeScript test gates.

## Architecture Decisions
- Add a dedicated probe module in main process (`xerj-probe.ts`) following the existing no-throw probe pattern used by OpenViking/WeKnora/workspace probes.
- Integrate XERJ through managed-app adapters (tools roster), not runtime-provider catalog, to preserve tier boundaries.
- Keep first slice read-oriented (discover/health/inventory/config) with optional lifecycle deferred unless needed by operator workflow.
- Reuse existing config-block isolation (`managed-apps/config-blocks.ts`) by adding a `xerj` owned block.

## Task List

### Phase 1: Foundation
- [ ] Task 1: Add `xerj-probe.ts` with normalized base URL, bounded fetch helpers, and stable result shape.
- [ ] Task 2: Add XERJ config block support and managed-app adapter wiring in `managed-apps/tools.ts`.
- [ ] Task 3: Register XERJ in `managed-apps/registry.ts` roster and expected IDs.

### Checkpoint: Foundation
- [ ] Contract compiles with no type errors for new adapter.
- [ ] Managed-app roster remains deterministic.

### Phase 2: Verification
- [ ] Task 4: Update managed-app tests for config-block list + registry expectations.
- [ ] Task 5: Add focused probe tests for XERJ module behavior (normalization, reachable/unreachable, auth-degraded inventory).

### Checkpoint: Core Features
- [ ] `vitest` targeted suites pass.
- [ ] `npm run typecheck` passes for node and renderer.

### Phase 3: Polish
- [ ] Task 6: Ensure naming and descriptions align with Agent Desktop conventions and existing card semantics.
- [ ] Task 7: Re-run targeted validation after any follow-up fixes.

### Checkpoint: Complete
- [ ] All acceptance criteria met.
- [ ] Integration is ready for user review and next-phase enhancements (MCP registration automation and optional lifecycle actions).

## Risks and Mitigations
| Risk | Impact | Mitigation |
|------|--------|------------|
| Probe blocks on hanging endpoints | High | Use bounded timeout + abort + race pattern from existing probes. |
| Cross-block config regressions | Medium | Add `xerj` to canonical config block list and keep writes via `writeAppBlock` only. |
| Registry drift breaks tests | Medium | Update `EXPECTED_MANAGED_APP_IDS` and managed-app snapshot tests together. |
| Wrong tier placement (runtime vs tools) | High | Keep integration strictly in managed-app/tool adapter path. |

## Open Questions
- Should lifecycle actions (`start/stop` via local `xerj` process) be included in this first slice or deferred to a follow-up?
- Should XERJ MCP registration be surfaced directly in this phase, or after managed-app base integration is stable?

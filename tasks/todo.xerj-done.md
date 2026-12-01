# XERJ Integration Tasks

## Task 1: Add Xerj probe module
**Description:** Create a main-process probe for XERJ endpoint health and basic inventory with bounded, no-throw semantics.

**Acceptance criteria:**
- [ ] `xerj-probe.ts` exports normalized URL helper and probe function.
- [ ] Probe handles unreachable endpoints without throwing.
- [ ] Probe returns stable shape for reachable + auth-degraded inventory.

**Verification:**
- [ ] Tests pass: targeted `vitest` for probe module.
- [ ] Build/typecheck succeeds for node process.

**Dependencies:** None  
**Files likely touched:** `agent-desktop/src/main/xerj-probe.ts`  
**Estimated scope:** S

---

## Task 2: Wire managed-app adapter
**Description:** Integrate XERJ into managed-app tools adapters with config support via isolated config block ownership.

**Acceptance criteria:**
- [ ] XERJ adapter appears in managed-app registry wiring path.
- [ ] Adapter exposes discover/health/inventory/config using managed-app contract.
- [ ] Config writes are isolated to `xerj` block only.

**Verification:**
- [ ] Managed-app tests pass for config isolation + adapter contract shape.
- [ ] Manual code inspection confirms no runtime-lane changes.

**Dependencies:** Task 1  
**Files likely touched:** `agent-desktop/src/main/managed-apps/tools.ts`, `agent-desktop/src/main/managed-apps/config-blocks.ts`  
**Estimated scope:** M

---

## Task 3: Register roster and expectations
**Description:** Register XERJ in the managed-app registry and keep expected ID roster in sync.

**Acceptance criteria:**
- [ ] XERJ added to registry creation order.
- [ ] `EXPECTED_MANAGED_APP_IDS` updated accordingly.
- [ ] No duplicate IDs or order regressions.

**Verification:**
- [ ] Managed-app roster tests pass.

**Dependencies:** Task 2  
**Files likely touched:** `agent-desktop/src/main/managed-apps/registry.ts`  
**Estimated scope:** S

---

## Task 4: Update tests
**Description:** Extend existing managed-app tests and add XERJ probe tests to cover normal and error paths.

**Acceptance criteria:**
- [ ] Managed-app config-block test includes `xerj`.
- [ ] Managed-app roster test includes `xerj`.
- [ ] Probe tests cover normalize + reachable + unreachable behavior.

**Verification:**
- [ ] Tests pass: `npm.cmd exec vitest run tests/managed-apps.test.ts tests/xerj-probe.test.ts`.

**Dependencies:** Tasks 1-3  
**Files likely touched:** `agent-desktop/tests/managed-apps.test.ts`, `agent-desktop/tests/xerj-probe.test.ts`  
**Estimated scope:** M

---

## Task 5: Validate integration
**Description:** Run targeted tests and TypeScript checks to verify no regression.

**Acceptance criteria:**
- [ ] Targeted tests are green.
- [ ] `npm run typecheck` passes in `agent-desktop`.
- [ ] No unrelated files modified.

**Verification:**
- [ ] Command output captured for test and typecheck runs.

**Dependencies:** Task 4  
**Files likely touched:** none (validation only)  
**Estimated scope:** XS

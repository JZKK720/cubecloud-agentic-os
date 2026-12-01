# Next Steps — decision-gated task list

> Companion to `tasks/plan.md`. Nothing here starts until the operator answers D1 and D2.

## DONE (this session, verified)

- [x] IPC audit gate now exits non-zero (was print-only) + guard test
- [x] `live-smoke.cjs` exits non-zero (was `process.exit(0)`) + negative-tested
- [x] `live-smoke.cjs` bundles modules (was MODULE_NOT_FOUND) — 10/10 live
- [x] `live-smoke.cjs` asserts result shape, not "server is down" — 10/10 live
- [x] `yamlScalar()` — one shared escaper for all 3 MCP writers + 2 tests
- [x] `readYamlScalar()` — MCP reader no longer truncates at first space + round-trip test
- [x] `hermes-harness` throws on error (was silent success) + 2 negative-tested tests
- [x] Harness registry test can actually fail (was `size >= 1`)
- [x] Runtime-provider id validated; unknown falls back to default
- [x] Stub adapters advertise honest capabilities
- [x] `applied: false` on label-only middleware
- [x] `isSupportedPlatform()` — Gateway IM toggles no longer silently lie + guard test
- [x] 163 orphaned `platform-core` tests now execute (second vitest project)
- [x] i18n key-existence guard over the English locale tree
- [x] Doctrine rule 1 corrected to describe the real transport state

---

## STEP 1 — D2-A: doctrine correction

- [x] Rewrite `2026-10-08-second-brain-doctrine.md` rule 1 (done — states the real two-transport state + Phase F exit condition)
- [x] Add "a gate that cannot fail is not a gate" to the standing rules
- [ ] **Operator review:** accept the corrected wording?

## STEP 2 — D1-A: WIRE (chosen) — all four slices done

- [x] **A1** — `resolveModelProvider()` in `models.ts`; wired into `addModel()` (normalizes the stored pair) and into the real dispatch point in `hermes.ts` (`HERMES_INFERENCE_PROVIDER`, placed after the custom-endpoint block so it is not clobbered). `ProviderRouter` itself stays unused — it needs a real `ProviderClient` per provider, which is a follow-on.
  - Tests: `tests/model-provider-routing.test.ts` (8) — incl. "does NOT misread OpenRouter `vendor/model`" and "does not treat a URL as a prefix"
- [x] **A2** — `MemoryService.restore()` implemented (it was missing from the plan's own contract) + `readMemoryService()` adapter hydrating from the real `MEMORY.md`; flat API and on-disk format unchanged.
  - Tests: `packages/platform-core/tests/memory-service.test.ts` (+3 restore cases), `tests/memory-service-adapter.test.ts` (5)
- [x] **A3** — `RunStore.restore()` implemented; `createDurableRunStore()` persists through an injected adapter, keeps run ids, and returns interrupted `running` runs to `pending`.
  - Tests: `tests/run-store-durable.test.ts` (8) — restart survival, re-claim after interruption, attempt count preserved, corrupt-snapshot tolerance, best-effort write failure
- [x] **A4** — `HarnessTurnInput.tools` added; `assertToolAllowed()` throws on a tool outside the allow-list; `swarm.ts` now builds its config via `createSubagentConfig()` so validation runs; `validateSubagentConfig` tightened from a write-tool deny-list to the read-only allow-list.
  - Tests: `packages/platform-core/tests/subagent.test.ts` (+4) — allow-list transmitted, write tool emitted → rejected (negative-tested), read tool allowed, validation tightened

### Not done in A3 (deliberate)

A **run worker** and an **enqueue hook in the chat path**. The desktop's chat is a streaming `sendMessage` path (`onChatChunk` → renderer), not a job queue; bolting a worker in would be invented behaviour. What A3 delivers is what "durable resume" actually required: the store survives a restart. Wiring a worker is a separate product decision.

## STEP 3 — Re-verify (done)

- [x] `npm run typecheck` → 0
- [x] `vitest` → **188 files / 2016 passed**, 0 failed (`Test Files` > 0)
- [x] `node scripts/audit-smoke-safe.cjs` → unknown 0, exit 0
- [x] `node scripts/live-smoke.cjs` → exit 0 (10/10)
- [x] `npm run verify:bundle` → 7/7
- [x] mojibake / skill-counts / doc-pair / i18n → all exit 0

## Finding — "Switch to local" was honest, but leaked an SSH tunnel

**Verdict on the button itself: NOT useless.** It performs a real transition —
`setConnectionConfig("local","","")` → `setConnectionMode("local")` → recheck —
and it is correctly gated (only rendered when `connectionMode !== "local"`). On
a *remote* connection it is the right control; on a local runtime the notice
never appears.

**The real bug it surfaced:** leaving **SSH** mode never stopped the SSH
tunnel. The `set-connection-config` handler persisted the new mode but left the
live `ssh -L <localPort>:127.0.0.1:<remotePort>` child process running, so a
forwarded port and an SSH connection outlived the session until app quit. The
only other stop paths were the manual "stop tunnel" button and before-quit.

- Fix: `if (existing.mode === "ssh" && mode !== "ssh") stopSshTunnel();` in the
  handler (`src/main/index.ts`), conditional so it never kills a tunnel the
  user still needs.
- Guard: `tests/connection-mode-tunnel-teardown.test.ts` (3 tests),
  **negative-tested** — removing the teardown fails it.

**Also verified as NOT bugs** (so they don't get "fixed" later):
- No stale-read risk: `getConnectionConfig()` is not cached, so the mode change
  is visible immediately to every consumer.
- `isRemoteMode()` returns true for both `remote` and `ssh`, while the notice
  banner uses `isRemoteOnlyMode()` (`remote` only) — that asymmetry is
  deliberate: over SSH the console has full local access via `ssh exec`.


## STEP 4 — Housekeeping (not blocking)

- [ ] Decide whether to merge the 39 local commits / 16-commit divergence with `origin/main` (operator call; AGENTS.md §3 forbids the agent doing it)
- [ ] CDP smoke (`ENABLE_CDP=1 CDP_PORT=9222 npm run dev` + `npm run smoke`) — needs a dev Electron
- [ ] Hermes (8642) / IronClaw (3231) operator smokes — need live gateways
- [ ] If provider-prefix routing becomes a committed feature: wire the real `ProviderRouter` (needs a `ProviderClient` per provider) and implement `hermes-harness.oneShot()` (still returns `""`)
- [ ] If durable resume becomes a committed feature: add the run worker + chat-path enqueue


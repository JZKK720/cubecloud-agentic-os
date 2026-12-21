# Swarm, Plans, Kanban and the MCP/CLI surfaces — setup + audit

How to set up **Swarm**, **Plans** and **Kanban**, and the current wiring
state of the named MCP/CLI integrations (Graphify, CodeGraph, EverOS,
Headroom, Xerj, OpenViking, Helix Foundry, AI Workspace).

Everything below was verified against the tree and the live machine; where a
surface is only partly wired, the gap is stated instead of hidden.

---

## 1. Swarm

Swarm spawns up to 5 concurrent read-only subagents through the **harness
router** (`createSwarmManager(router)` in `packages/platform-core/src/swarm.ts`).

- **What was broken (fixed):** `src/main/index.ts` built a stub router that
  yielded `subagent result: <message>` without calling any runtime, so every
  Swarm subagent reported a fabricated summary. It now uses the shared
  `getHarnessRegistry().router`, the same router chat uses.
- **Setup:** pick a runtime lane in Settings (Hermes is the default; ACP/Raven/
  DeepSeek Harness also work). Subagents inherit that lane's provider.
  Subagents are read-only by construction (`READ_ONLY_TOOLS`), max 5 concurrent.
- **Where:** Runtime hub → Workspace group → **Swarm**.
- **Verify:** create a subagent in Swarm; the result text must come from the
  active runtime (not a canned string).

## 2. Plans

Plans are local-only markdown → ordered steps, persisted under
`<profile>/plans/<id>/plan.json`.

- **Setup:** nothing to install. Compose markdown on the Plans screen, Parse,
  Save, then **Dispatch**.
- **Dispatch path:** the Dispatch button creates one Kanban task per step via
  the `hermes kanban` CLI (`kanbanCreateTask`), which is the same backend as
  the Kanban board below.
- **Verify:** `hermes kanban list --json` shows the tasks created by Dispatch.

## 3. Kanban

The Kanban backend is the **`hermes kanban` CLI** (SQLite-backed); `src/main/kanban.ts`
wraps it. The desktop board UI was deleted in `40f487e`, its replacement
(moo-tasks) was retired in `7bbe284`, and a later merge resurrected the
moo-tasks sidecar with no UI — so no board was reachable. It is now restored:

- **Backend:** `hermes kanban` (create/list/complete/block/assign/comment/…).
- **Desktop surface:** a **Kanban board panel** on the Plans screen (boards +
  status tabs + add/complete/block).
- **Setup:** run `hermes kanban init` once if the board DB does not exist.
- **IPC channels restored:** `kanban-list-boards`, `kanban-current-board`,
  `kanban-switch-board`, `kanban-create-board`, `kanban-remove-board`,
  `kanban-list-tasks`, `kanban-get-task`, `kanban-assign-task`,
  `kanban-complete-task`, `kanban-block-task`, `kanban-unblock-task`,
  `kanban-archive-task`, `kanban-specify-task`, `kanban-reclaim-task`,
  `kanban-comment-task` (plus the existing create/dispatch).
- **Plan → task sync:** `dispatchPlan` now remembers each step's Kanban task
  id on the plan (`Plan.taskIds`), and the Plans screen reads live board
  status through `plans-task-status` — so a dispatched step shows its real
  Kanban state instead of the dispatch-time string.
- **moo-tasks removed:** the orphaned sidecar (`moo-tasks-sidecar.ts`), its 6
  IPC channels, preload methods and typings are deleted — the Kanban board on
  the Plans screen is the one board.
- **Verify:** create a task on the panel; `hermes kanban list --json` shows it.

## 4. First-class ACP pairing

The desktop is an ACP client (`src/main/acp-client.ts` + `harnesses/acp-harness.ts`).
One list pairs every agent; the `acp` runtime lane drives it.

```yaml
# <HERMES_HOME>/config.yaml  (Windows: %LOCALAPPDATA%\hermes\config.yaml)
acp:
  agents:
    - name: Raven
      command: raven acp
    - name: Hermes
      command: hermes acp --accept-hooks
```

- Settings → Runtime lane → **ACP agent** (`runtime.provider = "acp"`).
- `runtime.acp_agent` narrows to a named entry (default: first).
- Wire protocol: `initialize → session/new → session/prompt`, streaming
  `session/update` (`agent_message_chunk`, `agent_thought_chunk`, `tool_call`,
  `tool_call_update`, `usage_update`), `session/cancel` on Stop.
- **Session reuse:** the adapter keeps one ACP connection per session key —
  the process and its `sessionId` survive across turns instead of a fresh
  spawn per turn. `resetSession`/`close` dispose it, and it re-handshakes
  lazily if the agent dies.
- **One pairing list, two readers:** the desktop reads `acp.agents` from its
  own `<HERMES_HOME>/config.yaml` **and** from `~/.cubecloud/config.yaml`
  (deduped by name), so pairing an agent once reaches both lanes.
- **Ownership (why the editor only writes the desktop list):** the
  coordination matrix §3.1 single-writer rule — enforced by a CI guard in
  `tests/cubecloud-agent-config.test.ts` — says the console **never modifies**
  the workspace's `config.yaml`. So the desktop writes only its own list
  (`writeAcpAgents`, `<HERMES_HOME>/config.yaml`).
- **Editing the cubecloud-agent list goes through cubecloud-agent's own CLI:**
  `cubecloud-agent acp-agent add|remove|list` (added to that repo's CLI; the
  interactive `setup` flow still edits the same `acp.agents` block). The
  desktop's Settings → **ACP pairing** shells out to that verb
  (`mutate-cubecloud-acp-agent` IPC) and reads the list via
  `cubecloud-agent acp-agent list --json`, so cubecloud-agent stays the single
  writer and the desktop never touches its config file.
- Verified live against `raven acp`: a real turn returns `session/update` +
  `stopReason`.

## 5. MCP/CLI integration status

| Surface | Wire state | Where |
|---|---|---|
| **Headroom** | MCP server started at boot + sidecar lifecycle + settings screen | `mcp/headroom-mcp-server.ts`, `headroom-*.ts`, Headroom screen |
| **CodeGraph** | runtime + CLI probe + MCP tool entry in the bundled registry | `codegraph*.ts`, `screens/Mcp/registry.ts` |
| **EverOS** | sidecar + v2 client + managed-app adapter | `everos*.ts`, `everos-sidecar.ts` |
| **Xerj** | probe + bundled MCP entry (disabled by default until the node is running) | `xerj-probe.ts`, `installer.ts` default MCP list |
| **OpenViking** | probe + MCP server + workspace-Helix MCP registration | `mcp/openviking-mcp-server.ts`, `workspace-helix-mcp.ts` |
| **Helix Foundry** | MCP broker started at boot + managed-app adapter | `mcp/helix-foundry-mcp-server.ts`, `managed-apps/helix-foundry.ts` |
| **Graphify** | managed-app adapter + probe + bundled MCP entry | `graphify-probe.ts`, `managed-apps/tools.ts`, `screens/Mcp/registry.ts` |
| **AI Workspace (cubecloud-agent)** | harness lane (session turns) + managed-app adapter + read-only session inventory | `harnesses/cubecloud-agent-harness.ts`, `managed-apps/workspace.ts` |

Default MCP servers are seeded once on first run (`ensureDefaultMcpServers`):
the commonly-useful ones enabled, the knowledge/search stack (xerj,
helix-foundry, firecrawl) seeded **disabled** until their backing service is
running — turn them on from the MCP screen after starting the service.

---

## Verified by

- `npm run typecheck` clean; full vitest suite green (after regenerating
  `console-backend/dispatch-table.json` and `generated-route-map.json`).
- `node scripts/audit-smoke-safe.cjs` — 0 uncategorized IPC channels.
- `node console-backend/parity-check-v2.cjs` — PARITY PASS.
- Live: `acp` lane against `raven acp`; `acp` config read resolves Raven +
  Hermes from the real `%LOCALAPPDATA%\hermes\config.yaml`.

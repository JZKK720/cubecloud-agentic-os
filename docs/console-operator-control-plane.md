# Console Operator Control Plane — scope

> Status: **implemented in this pass** — `console-mcp-server.ts` (6788) broker,
> console-dispatched read tools, operator prompts. The two "not yet" items at
> the end are deliberate.

## 1. What the Chat surface is

The Foundry `Chat` surface is the **operator assistant** for the console.
It configures, tunes and drives the console's control plane:

- runtime lanes (Hermes, Raven, cubecloud-agent, DeepSeek, ACP),
- Foundry workspaces and ontologies,
- plans (`plansList`, dispatch, step → kanban task sync),
- swarm subagents,
- MCP servers,
- approvals (the human-in-the-loop gate),
- kanban boards.

It is **not** a general chat room. The harness lanes already carry their own
chat purposes (Hermes chat, Raven self-evolving memory, AI Workspace sessions,
DeepSeek Harness). The operator assistant's job is the console.

## 2. Why a control-plane broker

A prompt alone cannot make the assistant an operator. The assistant reaches the
console only through tools. Today the console has **no broker for its own
control plane**:

- `helix-foundry-mcp-server.ts` (6785) brokers the **upstream Helix Foundry**
  REST surface (workspaces, ontologies, connector kinds) — read-only.
- `openviking-mcp-server.ts` (6787) brokers OpenViking — read-only.
- `headroom-mcp-server.ts` brokers Headroom compression — headroom only.
- `knowledge-tool-manifest` is an IPC manifest, not an MCP server.

None of these describe the *console* (runtime lanes, plans, swarm, MCP
inventory, approvals, kanban). So the operator assistant cannot act on the
console except by asking the operator to click.

The console broker closes that gap. It follows the exact auth/JSON-RPC pattern
of the existing brokers: a per-boot persisted registration token, a loopback
`/mcp` endpoint, `initialize` / `tools/list` / `tools/call`, and a
`tools/call` dispatcher. It reads only electron-free modules so the console
kernel (`console-backend/server.ts`) can host it without an electron import.

## 3. Tool surface (v1 — console control plane)

| Tool | Mutates? | Source |
| --- | --- | --- |
| `console_get_posture` | read | runtimes / plans / swarm / MCP / approvals |
| `console_list_runtimes` | read | `listRuntimeProviders()` |
| `console_list_mcp_servers` | read | `listMcpServers(profile)` |
| `console_list_approvals` | read | approval inbox |
| `console_list_plans` | read | `listPlans(profile)` |
| `console_list_kanban_boards` | read | `listBoards(profile)` |
| `console_list_kanban_tasks` | read | `listTasks(board, profile)` |
| `console_list_profiles` | read | `listProfiles()` |

Every tool is **read-only in v1**. The write tools (dispatch a plan, create a
swarm subagent, resolve an approval) are intentionally out of scope for this
pass: each of them is an operator-gated action the console already exposes
through its own UI, and a broker that can *do* them needs the approval gate
wired into the broker first. That is the next slice, not this one.

The broker is mounted on the same loopback pattern as the other brokers and
persists its registration token under
`<HERMES_HOME>/desktop/console-mcp-registration.json`.

Implementation: `agent-desktop/src/main/mcp/console-mcp-server.ts`. It is
started by both entries — the console kernel (`console-backend/server.ts`,
port `CONSOLE_MCP_PORT`, default 6788) and the Electron entry
(`src/main/index.ts`) — with `CONSOLE_MCP_PORT=0` as the kill switch. The
container publishes `127.0.0.1:6788` through the stack's `pod` service
(`compose.stack.yaml`), matching the Helix and OpenViking brokers. All eight
tools read through electron-free modules so
`tests/console-kernel-electron-free.test.ts` stays green.

## 4. How the assistant is scoped

- The **operator prompt layer** (`operatorPosture.ts`, `operatorBrief.tsx`,
  `slashCommands.ts`) is the semantics: the empty state says what the assistant
  works on, and its starting points name real control-plane surfaces.
- The **broker** is the capability: the assistant can read the console's real
  state through tools instead of guessing.
- The operator still owns every decision. The approval inbox remains the one
  human gate; nothing in this pass changes that.

## 5. Research grounding

Comparable consoles position the in-console assistant as an operator that acts
through the platform's own API/MCP with a scoped identity, not as a general
chat: Kubernetes operators deployed as a console plugin (KubeCopilot), a
control plane that governs agents/MCP servers/model endpoints as first-class
assets (MuleSoft, Microsoft Agent Controls), and the
Databricks/Palantir pattern of an assistant over governed surfaces.

## 6. Not yet (deliberate)

1. **Write tools** — dispatch, swarm-create, approval-resolve. Each needs the
   approval gate wired into the broker before it can mutate anything.
2. **A harness turn that mounts the console broker.** The broker is reachable
   and registered; wiring it into a specific harness lane (so a chat turn's
   tool list includes it) is a follow-up because each lane carries its own MCP
   supply (`registry.ts` maps `mcpServers` only for `deepseek-harness` today).

<p align="center">
  <img width="360" alt="Cubecloud" src="build/branding/cubecloud-logo.svg" />
</p>

# Cubecloud Foundry — the binary

> **This is the install + features doc for the desktop binary.** The
> agentic-OS monorepo README lives at
> [`../README.md`](../README.md); the master index for _what this is,
> why it is the way it is, and where to look next_ lives at
> [`../docs/HANDBOOK.md`](../docs/HANDBOOK.md).

Cubecloud Foundry is a native Electron desktop that gives one
operator a single control plane for **runtime choice**, **provider
choice**, **skills**, **memory**, **schedules**, and **optional code
intelligence** — without coupling the workflow to a hosted wrapper or
a single-vendor CLI.

**Latest release: [v2.10.87](https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.87)** —
Runtime consolidation (IronClaw and OpenClaw removed), the console kernel and
joined compose stack, Helix Foundry, Vector → Loki observability, and the CI
repairs that make the container image and Windows release artifacts publish.

## What the user sees

- A **runtime picker** on first launch — Hermes (default, port 8642),
  DeepSeek Harness (optional stdio lane), and Raven (optional 18792
  WebSocket-RPC attach lane with its own WebUI on 18793). Runtime choice
  and provider choice are separate decisions.
- A **provider layer** that talks to local providers (Ollama, LM
  Studio, vLLM, llama.cpp, any OpenAI-compatible endpoint) and remote
  APIs (OpenAI, Anthropic, Google Gemini, Azure OpenAI, OpenRouter,
  plus the operator's own gateway).
- A **Models page** that scans `127.0.0.1` for running local servers
  and surfaces one-click Ollama / LM Studio suggestions, with a
  per-card health dot refreshed on a 30-second probe interval.
- A **chat surface** with SSE streaming, Markdown rendering, syntax
  highlighting, and a token-usage footer.
- **Session management** — full-text search (SQLite FTS5), date-grouped
  history, resume and cross-conversation search.
- **Profile switching** — isolated per-profile providers, sessions,
  and state.
- **Swarm** screen (V2.10.78) — dispatch read-only subagents for
  research and analysis, with a live SVG topology graph showing agent
  status and message flow. Max 5 concurrent subagents.
- **Knowledge Vault** screen (V2.10.78) — user-visible, editable
  Markdown knowledge base with full-text search. Files are plain
  Markdown, editable in-app with a live preview.
- **IM Channel interface** (V2.10.78) — `Channel`/`ChannelRouter` types in
  `packages/platform-core` for Feishu, DingTalk, and WeCom. The desktop shows
  a read-only preview; the transport wiring is not in the app yet, so configure
  IM in Hermes itself.
- **Optional sidecars** — CodeGraph (semantic code intelligence),
  EverOS (memory + harness), Headroom (context compression) — all
  user-initiated, not silently installed.
- **Skill, memory, schedule, kanban, and plan** surfaces backed by
  inspectable JSON registries under the user's control.
- **Pre-bundled skills ecosystem** — 48 desktop-targeted skills
  ship inside the asar (measured from the packaged `app.asar`, not
  inferred; the earlier "28" was stale). The Skills →
  Browse tab shows them all. See
  [Skills ecosystem — 3 layers](#skills-ecosystem--3-layers) below.
- **Auto-updater** via `electron-updater` pointing at this repo's
  GitHub Releases feed.
- **i18n** — 8 locales wired through i18next.

## Preview

Every image below is a full-page capture from the current desktop
build. The gallery covers onboarding, runtime discovery, and every
major operator surface exposed in the sidebar.

<table>
<tr>
<td width="50%" align="center"><b>Welcome &amp; first-run</b><br/><img width="100%" alt="Welcome" src="previews/welcome.png" /></td>
<td width="50%" align="center"><b>Remote gateway attach</b><br/><img width="100%" alt="Remote gateway" src="previews/welcome-remote.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>SSH-tunnel handoff</b><br/><img width="100%" alt="SSH handoff" src="previews/welcome-ssh.png" /></td>
<td width="50%" align="center"><b>Runtime detection</b><br/><img width="100%" alt="Runtime detection" src="previews/runtime-detection.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Chat (SSE streaming)</b><br/><img width="100%" alt="Chat" src="previews/chat.png" /></td>
<td width="50%" align="center"><b>Sessions (SQLite FTS5)</b><br/><img width="100%" alt="Sessions" src="previews/sessions.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Profiles</b><br/><img width="100%" alt="Profiles" src="previews/agents.png" /></td>
<td width="50%" align="center"><b>Persona (legacy)</b><br/><img width="100%" alt="Persona" src="previews/persona.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Plans</b><br/><img width="100%" alt="Plans" src="previews/plans.png" /></td>
<td width="50%" align="center"><b>CodeGraph (optional sidecar)</b><br/><img width="100%" alt="CodeGraph" src="previews/codegraph.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>EverOS (optional sidecar)</b><br/><img width="100%" alt="EverOS" src="previews/everos.png" /></td>
<td width="50%" align="center"><b>Headroom (optional sidecar)</b><br/><img width="100%" alt="Headroom" src="previews/headroom.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Models (Ollama + LM Studio scan)</b><br/><img width="100%" alt="Models" src="previews/models.png" /></td>
<td width="50%" align="center"><b>Providers</b><br/><img width="100%" alt="Providers" src="previews/providers.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Skills</b><br/><img width="100%" alt="Skills" src="previews/skills.png" /></td>
<td width="50%" align="center"><b>Memory</b><br/><img width="100%" alt="Memory" src="previews/memory.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Tools</b><br/><img width="100%" alt="Tools" src="previews/tools.png" /></td>
<td width="50%" align="center"><b>Workspace</b><br/><img width="100%" alt="Workspace" src="previews/workspace.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Schedules</b><br/><img width="100%" alt="Schedules" src="previews/schedules.png" /></td>
<td width="50%" align="center"><b>Gateway</b><br/><img width="100%" alt="Gateway" src="previews/gateway.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>MCP</b><br/><img width="100%" alt="MCP" src="previews/mcp.png" /></td>
<td width="50%" align="center"><b>Settings</b><br/><img width="100%" alt="Settings" src="previews/settings.png" /></td>
</tr>
<tr>
<td width="50%" align="center"><b>Swarm (multi-agent)</b><br/><img width="100%" alt="Swarm" src="previews/swarm.png" /></td>
<td width="50%" align="center"><b>Knowledge Vault</b><br/><img width="100%" alt="Knowledge" src="previews/knowledge.png" /></td>
</tr>
</table>

## Skills ecosystem — 3 layers

The Skills surface draws from three independent skill trees, each
with a different lifecycle. None of them are duplicates — they exist
for different audiences and serve different purposes.

### Layer 1 — Desktop-bundled (48 skills, ships in the asar)

These are the 48 skills visible in **Skills → Browse**. They live at
`agent-desktop/.agents/skills/<name>/SKILL.md` inside the packaged binary,
so they are available offline from first launch.

The current bundle covers the surfaces the operator actually uses:

| Category              | Representative skills                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| Runtime and workflow  | `sp-plan`, `sp-execute`, `sp-debug`, `sp-verify`, `sp-finish-branch`                  |
| Autonomous execution  | `fable-mode`, `sp-parallel`, `sp-subagents`, `full-output-enforcement`                |
| Engineering practices | `karpathy-guidelines`, `po-tdd`, `po-diagnose`, `gstack-qa`, `gstack-investigate`      |
| Design and quality    | `design-taste-frontend`, `high-end-visual-design`, `industrial-brutalist-ui`           |
| Image and brand       | `brandkit`, `image-to-code`, `imagegen-frontend-mobile`, `imagegen-frontend-web`      |

The directory is the source of truth; the Browse tab reads the packaged
frontmatter rather than a hard-coded list.

### Layer 2 — Hermes-bundled (installed when the runtime is installed)

When the Hermes runtime is installed (first-run local install), the
desktop discovers the skills that ship inside the hermes-agent
repository at `<HERMES_REPO>/skills/<category>/<name>/SKILL.md`.
These appear in the Skills → Browse tab alongside the desktop-bundled
entries, tagged `source: "bundled"`. The count varies by Hermes
version; expect 100+ skills once the runtime is installed.

### Layer 3 — Monorepo developer-time (48 skills, source-only)

The root `.agents/skills/` tree holds 48 skills adapted
from 8 upstream repos. These are **not shipped in the
binary** — they exist in the source tree for contributors who run
Copilot / Claude Code / another agent inside this monorepo. The
desktop does not see them; they are the contributor's surface, not
the end user's.

The full per-skill breakdown is in the monorepo README under
["What ships in this repo"](../README.md#what-ships-in-this-repo).

## Install

The latest stable installer is **v2.10.87**, published at
<https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.87>.
Releases are **Windows-only**: the macOS and Linux build jobs were removed in
v2.10.82 rather than left failing, because they need notarization and signing
credentials the project does not have.
Older releases are listed on the
[Releases page](https://github.com/JZKK720/cubecloud-agentic-os/releases).
v0.6.0 and v0.6.1 are marked pre-release because they were built
from the now-retired `apps/desktop-shell/` wrapper tree; **use v2.10.87
or later**.

### Prerequisites

The desktop binary is self-contained — **no prerequisites are required
to install it.** On first launch, the user picks a connection mode:

| Mode                | What the desktop needs | What it installs automatically                                                                                              |
| ------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Local** (default) | Nothing pre-installed  | Runs the Hermes runtime installer, which bootstraps: Git, uv, Python 3.12+, Node.js, ripgrep, ffmpeg, Playwright + Chromium |
| **Remote**          | Nothing                | Just needs the gateway URL — no local install                                                                               |
| **SSH tunnel**      | Nothing                | Just needs SSH credentials + the remote gateway URL                                                                         |

**Windows:** PowerShell must be available (pre-installed on all modern
Windows). The installer is not code-signed — SmartScreen will warn on
first launch; click **More info** → **Run anyway**.

**macOS / Linux (local mode):** The Hermes installer needs `bash` + `curl`
(both pre-installed). For Playwright browser dependencies, it needs `sudo`
access — the desktop prompts for the admin password upfront.

### Windows

Download
`cubecloud-agent-desktop-2.10.87-setup.exe` from the
[v2.10.87 release](https://github.com/JZKK720/cubecloud-agentic-os/releases/tag/v2.10.87)
and run it. The NSIS installer is one-click per-user and registers
`cubecloud-agent-desktop` in Windows Programs and Features.

> **Windows users:** The installer is not code-signed. Windows
> SmartScreen will warn on first launch — click **More info** →
> **Run anyway**. Code signing is a known follow-up; see
> [`../docs/legal/COMMERCIAL_LICENSE.md`](../docs/legal/COMMERCIAL_LICENSE.md)
> for the OEM-build path that includes a corporate certificate.

For an installer-free option, download
`cubecloud-agent-desktop-2.10.87-portable.exe` instead — single-file
portable that runs without an install step.

### macOS / Linux

**Not part of a release.** `electron-builder` can produce macOS (`.dmg`) and
Linux (`.deb`, `.rpm`, `.AppImage`, `.snap`) targets, and `npm run build:mac` /
`npm run build:linux` still work locally if you supply your own signing
material. The release workflow builds **Windows only**: the macOS and Linux
jobs were removed in v2.10.82 because they required Apple notarization and Linux
signing credentials the project does not have, so every run failed at
"Build app" — which, together with a publish gate that could never be
satisfied, meant nothing shipped between v2.10.75 and v2.10.82.

### Optional components (user-installed, desktop discovers)

These are **not** required for a working desktop. The desktop discovers
them via PATH lookup and degrades gracefully if missing:

| Component     | Purpose                                              | Install                              | Local-first? |
| ------------- | ---------------------------------------------------- | ------------------------------------ | ------------ |
| **Docker**    | Discover supported runtime containers                | [Docker Desktop](https://docker.com) | ✅           |
| **DeepSeek Harness** | Optional stdio runtime                          | DeepSeek Harness installer            | ✅           |
| **Raven**     | Optional EverOS-backed attached lane                  | Raven's own installer                | ✅           |
| **CodeGraph** | Code-structure graph (optional sidecar)              | Install `codegraph` binary on PATH   | ✅           |
| **EverOS**    | Memory distill / cost watchdog / skill audit         | `pip install everos`                 | ✅           |
| **Headroom**  | Context compression proxy + MCP                      | `pip install headroom-ai[proxy]`     | ✅           |
| **Ollama**    | Local model server                                   | [ollama.com](https://ollama.com)     | ✅           |
| **LM Studio** | Local model server                                   | [lmstudio.ai](https://lmstudio.ai)   | ✅           |

### MCP servers (enable on demand from the MCP screen)

| MCP server           | Purpose                                    | Prerequisite                            | API key needed?                                          |
| -------------------- | ------------------------------------------ | --------------------------------------- | -------------------------------------------------------- |
| **Firecrawl**        | Web scrape, crawl, search, extract         | `npx -y firecrawl-mcp` (auto-download)  | ❌ Keyless tier for scrape/search; key for crawl/extract |
| **SkillSpector**     | Security scanner for AI agent skills       | `pip install 'skillspector[mcp]'`       | ❌ Static analysis by default; LLM pass is opt-in        |
| **OpenKnowledge**    | Markdown knowledge base + link graph       | `npx -y @inkeep/open-knowledge mcp`     | ❌ No key needed                                         |
| **Qdrant**           | Vector search                              | `docker run -p 6333:6333 qdrant/qdrant` | ❌ Local Docker needs no key                             |
| **Agent Reach**      | Headless internet research (13+ platforms) | `pip install agent-reach[mcp]`          | ❌ No key needed                                         |
| **GitHub**           | GitHub repos, issues, PRs                  | `GITHUB_PERSONAL_ACCESS_TOKEN`          | ✅                                                       |
| **Playwright**       | Browser automation                         | `npx -y @playwright/mcp`                | ❌                                                       |
| **Headroom (local)** | Context compression as MCP                 | Desktop must run Headroom sidecar       | ❌                                                       |

## How it works

On first launch, the app:

1. Asks whether you want to run the agent **locally** (the desktop
   spawns the runtime on `127.0.0.1:<port>`), connect to a
   **remote** gateway over HTTPS, or **SSH-tunnel** through a
   forwarded port.
2. **Local mode:** checks whether the chosen runtime is already
   running; if not, runs the official installer with dependency
   resolution and progress tracking.
3. **Remote / SSH mode:** prompts for the gateway URL and validates the
   selected runtime's transport contract — HTTPS/SSE for Hermes,
   WebSocket-RPC for Raven — then skips the local install.
4. Prompts for the **provider** (local model endpoint or remote API)
   and stores the credential in the per-profile credential pool.
5. Launches the main workspace once setup is complete.

Hermes chat runs through the default HTTP/SSE gateway at
`http://127.0.0.1:8642`. DeepSeek Harness is a child-process JSON-RPC
stdio runtime, not an HTTP gateway. Raven attaches to its WebSocket-RPC
gateway on 18792; it serves `/health`, `/auth`, and `/rpc`, so Raven's own
WebUI on 18793 is the interactive chat surface. Remote Hermes mode uses
the configured HTTPS or SSH-tunnel endpoint. The renderer only parses
the transports that the selected runtime actually exposes.

## Supported runtimes and providers

### Runtime providers (3)

| Runtime            | Role                                      | Endpoint                  | Integration mode   |
| ------------------ | ----------------------------------------- | ------------------------- | ------------------ |
| **Hermes**         | Default HTTP/SSE chat runtime             | 127.0.0.1:8642            | `native-core`      |
| **DeepSeek Harness** | Optional child-process stdio runtime     | JSON-RPC over `dsh --profile sdk` | `optional-stdio` |
| **Raven**          | Optional EverOS-backed attached lane      | WebSocket RPC :18792; WebUI :18793 | `optional-gateway` |

Hermes is the default chat path. DeepSeek Harness and Raven are optional
lanes with different transports; they are not OpenAI-compatible aliases
for Hermes.

### Provider types (loopback and remote)

- **Local / loopback:** Ollama, LM Studio, vLLM, llama.cpp, and any
  other OpenAI-compatible endpoint the user runs on
  `127.0.0.1`. The Models page (V2.10.60) scans for these and
  surfaces one-click suggestions.
- **Remote (HTTPS):** OpenAI, Anthropic, Google Gemini, Azure
  OpenAI, OpenRouter, and any other OpenAI-compatible API the
  operator configures.

Local server discovery is loopback-only by default; LAN hosts are
opt-in via the `extraHosts` argument in the renderer's
`scanLocalServers` call.

## Runtime support surfaces: Xerj and Helix Foundry

**Xerj and Helix Foundry remain support surfaces, not chat runtimes.**
They appear in the Runtime Hub for operator access, while the chat-runtime
catalog remains Hermes, DeepSeek Harness, and Raven.

### Xerj

1. Open **Runtime → Xerj**.
2. Set the **Base URL** (default:
   `http://127.0.0.1:9200`) and, when required, the
   **Authorization header**.
3. Select **Save connection**. Leaving the authorization field empty
   preserves a saved value; **Clear saved authorization** removes it.
4. Select **Test connection** to probe the configured service and inspect
   its version, cluster status, index count, and authorization note.
5. Select **Install / re-register MCP** to install or refresh the local
   `xerj mcp` entry with the saved connection settings, then use
   **Open MCP screen** to inspect it.

The Xerj binary and service are external to Cubecloud Foundry. The desktop
does not download, install, or start them; it only stores the connection
configuration, probes the running service, and registers the MCP command.
Install `xerj` on `PATH` and run the Xerj service separately before using
this surface.

### Helix Foundry

For the desktop-managed standalone deployment:

1. Make Docker available and open **Runtime → Helix Foundry**.
2. Select **Start** to start the bundled `cubecloud-foundry` compose
   project on a free loopback port.
3. Use **Open UI** after discovery reports the site endpoint.
4. Select **Stop** when finished. The desktop Stop action preserves the
   containers, volumes, and stored connector credentials.

The workspace, ontology, and connector inventory is read-only.

#### Operator-managed stack modes

The repository's npm stack commands are the authoritative operator interface.
For a supported full-stack rollout, capture status, stop the current mode,
start full mode, and verify the result:

```powershell
npm.cmd run stack:status
npm.cmd run stack:down
npm.cmd run stack:full
npm.cmd run stack:status
```

Core and full are mutually exclusive. `stack:core` starts the `cc` console,
Vector, and Loki without Foundry; `stack:full` starts the console, Helix
Foundry, Vector, and Loki together in `cubecloud-stack`. Foundry is therefore
optional at the command level: choose core to omit it, or full to enable the
colocated bundle. The operator stops the other active mode before switching
and refuses an ambiguous two-mode conflict.

Full mode reuses the canonical Foundry state instead of starting a parallel
copy: `cubecloud-foundry_secrets`, `cubecloud-foundry_work`,
`cubecloud-foundry_storage`, `cubecloud-foundry_mysql`, and
`cubecloud-foundry_helix`. `stack:down` removes the supported projects without
removing volumes. It must never be followed by `down -v`, so Foundry and
connector state remain intact.

Both modes read the root `.env`, whose shared image and runtime variables are
documented in `.env.console.example`. Full mode also passes the optional
`FOUNDRY_AI_*` provider settings through to Foundry; the tracked example
contains no secret values. The operator must point the console at the same
Hermes profile used by the gateway:

```dotenv
CONSOLE_HERMES_HOME=D:/users/joeyzh/github-pr/hermes-agent/data
```

A separate `cc_console-data` volume is allowed only for an intentionally
isolated console. Raw `docker compose` commands are troubleshooting-only and
are never a second supported operator interface.

When `cubecloud-stack` is active, **Runtime → Helix Foundry** reports the
deployment as **Joined / Attach-only**. The desktop-side attach can refresh
and read inventory; **Open UI** opens the external Foundry site, which is
outside that read-only attach. Start and Stop are hidden, and the desktop
does not start, stop, switch, or migrate the joined project or the separate
`cc` deployment.

## Optional sidecars (user-initiated, not bundled)

- **CodeGraph** (`pip install codegraph` + `codegraph init`) — semantic
  code-intelligence path. See
  [`../docs/CODEGRAPH-RUNTIME.md`](../docs/CODEGRAPH-RUNTIME.md).
- **EverOS** (`pip install everos`) — memory + harness sidecar. See
  [`../docs/EVEROS-SIDECAR.md`](../docs/EVEROS-SIDECAR.md).
- **Headroom** (`pip install headroom-ai`) — context-compression
  proxy. See
  [`../docs/agent-skills-bundle/HEADROOM.md`](../docs/agent-skills-bundle/HEADROOM.md)
  and the repo-authored workflow skill at
  [`../.github/skills/headroom-workflow/`](../.github/skills/headroom-workflow/).

None of these are required. The desktop is fully functional without
any of them; the integration is opt-in per user.

## Development

### Prerequisites

- Node.js 22 (matches the version pinned in `.github/workflows/ci.yml`)
- npm 10+ (ships with Node 22)
- Windows 10/11 for the NSIS / portable build targets
- A Unix-like shell for development mode (works on macOS, Linux,
  WSL)

### Install dependencies

```bash
cd agent-desktop
npm install
```

The install populates `agent-desktop/node_modules/` with the 930
runtime packages the desktop needs to ship. This is a **standalone
install** — the monorepo root does not own the desktop's `node_modules/`.

### Start the app in development mode

```bash
cd agent-desktop
npm run dev
```

`electron-vite dev` starts the Vite renderer with hot-reload, the
Electron main process with auto-restart, and the preload bridge.

### Run the focused test suite

```bash
cd agent-desktop
npm run test
```

The full suite is ~95 Vitest files. CI runs the three focused tests
that gate releases (`App.gateway.dom.test.tsx`,
`App.kanban.dom.test.tsx`, `runtimeSessions.test.ts`).

### Build the Windows installer

```bash
cd agent-desktop
npm run build:win
```

`electron-builder` produces the NSIS installer and the portable
executable in `agent-desktop/dist/`. Requires Windows.

### Verify the packaged asar

```bash
cd agent-desktop
npm run verify:bundle
```

This runs the `release-bundle.test.ts` suite, which asserts the asar
contains the expected `node_modules/`, `out/main/index.js`, and
`out/preload/index.js` entries and that the `BrowserWindow` /
`createWindow` / `whenReady` references are present.

## Where to look next

- **The agentic-OS monorepo README** —
  [`../README.md`](../README.md)
- **The master handbook** — [`../docs/HANDBOOK.md`](../docs/HANDBOOK.md)
  (one-screen tour)
- **The long-form per-topic deep dives** —
  [`../docs/handbook/`](../docs/handbook/) (architecture, development,
  operations)
- **The license / brand** — [`../LICENSE`](../LICENSE) and
  [`../BRANDING_AND_LICENSE.md`](../BRANDING_AND_LICENSE.md)
- **The live / scratch-pad / mirror index** —
  [`../docs/RETIRED_AND_LEGACY.md`](../docs/RETIRED_AND_LEGACY.md)
- **The skills ecosystem** —
  [`../.agents/skills/README.md`](../.agents/skills/README.md)
  (35 skills, mirrored to `~/.agents/skills/`)
- **The runtime orchestration deep-dive** —
  [`../docs/handbook/ARCHITECTURE.md`](../docs/handbook/ARCHITECTURE.md#runtime-orchestration-deep)
- **The Hermes attach smoke** —
  [`../docs/hermes-agent-attach.smoke.md`](../docs/hermes-agent-attach.smoke.md);
  optional runtimes are covered by the current runtime catalog and its
  orchestration tests.

## License

Cubecloud-original work is dual-licensed under your choice of
**AGPL-3.0-or-later, Apache-2.0, or MIT**. The inherited
`hermes-desktop` framework code that hosts the Cubecloud-original
modules remains hard-MIT. See [`../LICENSE`](../LICENSE) and
[`../BRANDING_AND_LICENSE.md`](../BRANDING_AND_LICENSE.md) for the
per-path breakdown and the per-version transition history.

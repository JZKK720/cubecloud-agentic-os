import { getPublicConnectionConfig } from "./config";
import { resolveCommandOnPath } from "./agent-clis";
import { readAcpAgents } from "./harnesses/acp-harness";
import { detectGatewayRuntime } from "./hermes";
import { checkInstallStatus } from "./installer";
import { getEnhancedPath } from "./homer";
import {
  RUNTIME_PROVIDER_CATALOG,
  type RuntimeProviderSnapshot,
} from "../shared/runtime-orchestration";

export async function listRuntimeProviders(): Promise<
  RuntimeProviderSnapshot[]
> {
  const installStatus = checkInstallStatus();  const connection = getPublicConnectionConfig();
  const currentRemoteRuntime =
    connection.mode === "remote" && connection.remoteUrl
      ? await detectGatewayRuntime(connection.remoteUrl)
      : null;

  return RUNTIME_PROVIDER_CATALOG.map((definition) => {
    switch (definition.id) {
      case "hermes": {
        return {
          definition,
          status: installStatus.installed ? "ready" : "available",
          available: true,
          detected: installStatus.installed,
          detectedCount: installStatus.installed ? 1 : 0,
          detectedPath: null,
          detectedCommand: null,
          currentConnectionMode:
            connection.mode === "local" || currentRemoteRuntime === "hermes"
              ? connection.mode
              : null,
          actions: [],
          summary: installStatus.installed
            ? `${definition.displayName} is installed and remains the default Cubecloud Foundry runtime.`
            : `${definition.displayName} is the default runtime and can be installed locally from onboarding.`,
          detail:
            connection.mode === "local"
              ? "Local runtime mode is active. Existing localhost, remote, and SSH attach flows remain available."
              : connection.mode === "ssh"
                ? "SSH tunnel mode is active. Hermes remains the native orchestrator even when the runtime is reached remotely."
                : "A remote gateway is active. Hermes local install remains available as the default fallback runtime.",
        } satisfies RuntimeProviderSnapshot;
      }
      case "raven": {
        const ravenCommand = resolveCommandOnPath("raven", getEnhancedPath());
        const ravenConnected = currentRemoteRuntime === "raven";
        return {
          definition,
          status: ravenConnected || ravenCommand ? "ready" : "available",
          available: true,
          detected: ravenConnected || !!ravenCommand,
          detectedCount: ravenConnected || ravenCommand ? 1 : 0,
          detectedPath: null,
          detectedCommand: ravenCommand,
          currentConnectionMode: ravenConnected ? connection.mode : null,
          actions: [
            {
              id: "scan-raven-gateway",
              kind: "scan",
              label: "Rescan",
              detail:
                "Probe http://127.0.0.1:18792/health and detect the Raven binary on PATH again.",
              primary: false,
            },
            {
              id: "open-install-guide",
              kind: "docs",
              label: ravenCommand ? "Open Raven install guide" : "Install Raven CLI",
              detail:
                "Open the upstream Raven install guide (raven.evermind.ai). The gateway attaches on port 18792; the WebUI served by `raven web` is a separate browser surface on 18793.",
              primary: !ravenCommand,
            },
          ],
          summary: ravenConnected
            ? `${definition.displayName} is attached on 18792 and can serve turns: its gateway is WebSocket RPC, which the desktop's Raven harness adapter drives directly (/rpc, turn.send).`
            : ravenCommand
              ? `${definition.displayName} CLI was detected on the current PATH; start \`raven serve --port 18792\` and attach it.`
              : `${definition.displayName} is optional. Install it externally when you want self-evolving memory; the gateway lane is already wired.`,
          detail:
            "Raven (EverMind) is Apache-2.0 and ships its own four built-in agents plus an Evolver. The desktop attaches to the headless gateway on port 18792, which is WebSocket RPC: it exposes /health ({\"ok\":true,\"service\":\"raven-serve\"}) and /rpc (turn.send, turn.subscribe, turn.cancel) but NO OpenAI-compatible /v1/chat/completions. The Raven harness adapter speaks /rpc directly, authenticated with the token raven serve writes to ~/.raven/serve.json. Raven needs a model provider configured (`raven onboard`) before a turn can run. Its own WebUI on 18793 is a separate interactive surface. Hermes remains the default runtime.",
        } satisfies RuntimeProviderSnapshot;
      }
      case "deepseek-harness": {
        // dsh is a child process launched per turn over stdio JSON-RPC, so
        // there is no gateway port to probe and no remote attach lane. The
        // only truthful signals are "is the package resolvable" and "is the
        // profile configured".
        const dshCommand = resolveCommandOnPath("dsh", getEnhancedPath());
        return {
          definition,
          status: dshCommand ? "ready" : "available",
          available: true,
          detected: !!dshCommand,
          detectedCount: dshCommand ? 1 : 0,
          detectedPath: null,
          detectedCommand: dshCommand,
          currentConnectionMode: null,
          actions: [
            {
              id: "open-install-guide",
              kind: "docs",
              label: dshCommand ? "Open DeepSeek Harness docs" : "Install DeepSeek Harness",
              detail:
                "DeepSeek Harness runs as `npx @deepseek-ai/dsh --profile sdk`, driven over stdio JSON-RPC. There is no gateway port and no remote attach: the desktop owns the child process for the duration of a turn.",
              primary: !dshCommand,
            },
          ],
          summary: dshCommand
            ? `${definition.displayName} CLI was detected on the current PATH and can serve turns over stdio.`
            : `${definition.displayName} is optional. It launches on demand through npx; no separate install step is required.`,
          detail:
            "DeepSeek Harness is a developer-preview, everything-is-a-plugin runtime built on Cordis. It exposes no OpenAI-compatible gateway — its inbound surface is the SDK wire protocol (JSON-RPC 2.0, newline-delimited, over stdio), which the desktop's harness adapter speaks directly. Model access is composed locally through dsh-llm-pi-ai: the default route is a loopback Ollama endpoint, with a hosted route optional. Hermes remains the default runtime.",
        } satisfies RuntimeProviderSnapshot;
      }
      case "acp": {
        const acpAgents = readAcpAgents();
        const acpDetected = acpAgents.length > 0;
        return {
          definition,
          status: acpDetected ? "ready" : "available",
          available: true,
          detected: acpDetected,
          detectedCount: acpAgents.length,
          detectedPath: null,
          detectedCommand: acpDetected ? acpAgents[0].command : null,
          currentConnectionMode: null,
          actions: [
            {
              id: "open-install-guide",
              kind: "docs",
              label: acpDetected
                ? "Open the ACP pairing guide"
                : "Configure an ACP agent",
              detail:
                "Add entries under `acp.agents` in config.yaml: { name, command }. The adapter spawns the command per turn.",
              primary: !acpDetected,
            },
          ],
          summary: acpDetected
            ? `${definition.displayName} lane is ready: ${acpAgents.length} configured agent(s) (${acpAgents
                .map((a) => a.name)
                .join(", ")}).`
            : `${definition.displayName} is optional. Add an agent under \`acp.agents\` in config.yaml to drive it over ACP.`,
          detail:
            "ACP (Agent Client Protocol) is the vendor-neutral stdio protocol for driving an agent process. The desktop is an ACP client: it spawns the configured agent per turn, runs initialize → session/new → session/prompt and maps session/update onto the shared harness deltas. Pair Raven (`raven acp`), Hermes (`hermes acp --accept-hooks`), or a cubecloud-agent `acp:<slug>` command through the same list.",
        } satisfies RuntimeProviderSnapshot;
      }
      case "cubecloud-agent": {
        // The workspace is a separate session server the desktop normally
        // only views. detectGatewayRuntime() classifies only the gateway
        // runtimes (hermes/raven), so there is no remote-runtime signal to
        // read here — detection is honest "not probed from this surface".
        return {
          definition,
          status: "available",
          available: true,
          detected: false,
          detectedCount: 0,
          detectedPath: null,
          detectedCommand: null,
          currentConnectionMode: null,
          actions: [
            {
              id: "open-install-guide",
              kind: "docs",
              label: "Open the Workspace console",
              detail:
                "The Workspace console shows the cubecloud-agent session inventory and its connection settings.",
              primary: true,
            },
          ],
          summary: `${definition.displayName} is optional. Point it at a running cubecloud-agent server (default port 6767) to use it as a runtime lane.`,
          detail:
            "AI Workspace is cubecloud-agent's session server. The desktop is a read-only viewer by default; selecting this lane lets Chat drive a workspace session (POST /v1/sessions, SSE /stream, /events) through the cubecloud-agent harness adapter. Hermes remains the default runtime.",
        } satisfies RuntimeProviderSnapshot;
      }
    }
  });
}
export type RuntimeProviderId =
  | "hermes"  | "raven"
  | "deepseek-harness"
  | "cubecloud-agent"
  | "acp";

export type TaskOrchestratorId = "hermes";

export type RuntimeProviderRole =
  | "primary-runtime"
  | "gateway-handoff"
  | "migration-source";

export type RuntimeIntegrationStatus = "current" | "optional" | "planned";

export type RuntimeOnboardingSurface = "welcome" | "setup" | "settings" | "none";

export type RuntimeConnectionMode =
  | "embedded-local"
  | "local-gateway"
  | "remote-gateway"
  | "ssh-tunnel"
  | "docker-gateway"
  | "migration-import";

export type TaskOrchestratorIntegrationMode =
  | "native-core"
  | "optional-runtime"
  | "optional-bridge";

export interface RuntimeProviderCapabilities {
  canInstallLocally: boolean;
  canAttachToExistingLocalGateway: boolean;
  canAttachToRemoteGateway: boolean;
  canAttachViaSshTunnel: boolean;
  canDiscoverViaDocker: boolean;
  canImportExistingState: boolean;
  canDiscoverLocalCli: boolean;
  exposesChatGateway: boolean;
  supportsTaskExecution: boolean;
  supportsWorkflowDispatch: boolean;
}

export interface RuntimeProviderDefinition {
  id: RuntimeProviderId;
  displayName: string;
  role: RuntimeProviderRole;
  integrationStatus: RuntimeIntegrationStatus;
  onboardingSurface: RuntimeOnboardingSurface;
  connectionModes: readonly RuntimeConnectionMode[];
  capabilities: RuntimeProviderCapabilities;
  preferredTaskOrchestratorIds: readonly TaskOrchestratorId[];
  notes: readonly string[];
}

export type RuntimeProviderRegistryStatus =
  | "ready"
  | "available"
  | "optional"
  | "unavailable"
  | "planned";

export type RuntimeProviderActionId =
  | "scan-docker-gateways"
  | "scan-raven-gateway"
  | "install-via-wsl"
  | "import-existing-state"
  | "open-install-guide";

export type RuntimeProviderActionKind = "scan" | "install" | "import" | "docs";

export interface RuntimeProviderAction {
  id: RuntimeProviderActionId;
  kind: RuntimeProviderActionKind;
  label: string;
  detail: string;
  primary: boolean;
}

export interface RuntimeProviderActionResult {
  success: boolean;
  message?: string;
  error?: string;
  payload?: unknown;
}

export interface RuntimeProviderSnapshot {
  definition: RuntimeProviderDefinition;
  status: RuntimeProviderRegistryStatus;
  available: boolean;
  detected: boolean;
  detectedCount: number;
  detectedPath: string | null;
  detectedCommand: string | null;
  currentConnectionMode: "local" | "remote" | "ssh" | null;
  actions: readonly RuntimeProviderAction[];
  summary: string;
  detail: string;
}

export interface TaskOrchestratorCapabilities {
  canManageAgents: boolean;
  canAssignTasks: boolean;
  canDispatchWorkflows: boolean;
  canMirrorExternalBacklogs: boolean;
  canBridgeExternalHarness: boolean;
  canReuseExistingRuntimeConnections: boolean;
}

export interface TaskOrchestratorDefinition {
  id: TaskOrchestratorId;
  displayName: string;
  integrationStatus: RuntimeIntegrationStatus;
  integrationMode: TaskOrchestratorIntegrationMode;
  compatibleRuntimeProviderIds: readonly RuntimeProviderId[];
  capabilities: TaskOrchestratorCapabilities;
  notes: readonly string[];
}

export type TaskOrchestratorRegistryStatus =
  | "ready"
  | "available"
  | "optional"
  | "planned";

export interface TaskOrchestratorSnapshot {
  definition: TaskOrchestratorDefinition;
  status: TaskOrchestratorRegistryStatus;
  available: boolean;
  detected: boolean;
  enabled: boolean;
  detectedCommand: string | null;
  summary: string;
  detail: string;
}

export const DEFAULT_RUNTIME_PROVIDER_ID: RuntimeProviderId = "hermes";

export const DEFAULT_TASK_ORCHESTRATOR_ID: TaskOrchestratorId = "hermes";

export const RUNTIME_PROVIDER_CATALOG = [
  {
    id: "hermes",
    displayName: "Hermes Agent",
    role: "primary-runtime",
    integrationStatus: "current",
    onboardingSurface: "welcome",
    connectionModes: [
      "embedded-local",
      "local-gateway",
      "remote-gateway",
      "ssh-tunnel",
    ],
    capabilities: {
      canInstallLocally: true,
      canAttachToExistingLocalGateway: true,
      canAttachToRemoteGateway: true,
      canAttachViaSshTunnel: true,
      canDiscoverViaDocker: true,
      canImportExistingState: false,
      canDiscoverLocalCli: true,
      exposesChatGateway: true,
      supportsTaskExecution: true,
      supportsWorkflowDispatch: true,
    },
    preferredTaskOrchestratorIds: ["hermes"],
    notes: [
      "Default Cubecloud Foundry runtime and gateway owner.",
      "Already has truthful onboarding for local install, existing localhost gateway attach, remote endpoint attach, and SSH tunnel attach.",
    ],
  },
  {
    id: "deepseek-harness",
    displayName: "DeepSeek Harness",
    role: "primary-runtime",
    integrationStatus: "optional",
    onboardingSurface: "settings",
    connectionModes: ["embedded-local", "local-gateway"],
    capabilities: {
      canInstallLocally: true,
      canAttachToExistingLocalGateway: false,
      canAttachToRemoteGateway: false,
      canAttachViaSshTunnel: false,
      canDiscoverViaDocker: true,
      canImportExistingState: false,
      canDiscoverLocalCli: true,
      // dsh exposes no OpenAI-compatible gateway: its inbound surface is the
      // SDK wire protocol over stdio. Declaring `exposesChatGateway` here
      // would be the exact capability lie the ManagedApp contract forbids.
      exposesChatGateway: false,
      supportsTaskExecution: true,
      supportsWorkflowDispatch: false,
    },
    preferredTaskOrchestratorIds: ["hermes"],
    notes: [
      "DeepSeek Harness is a Cordis-based, everything-is-a-plugin harness. It speaks JSON-RPC 2.0 over stdio via `dsh --profile sdk`, not HTTP.",
      "Model access goes through dsh-llm-pi-ai, mounted with a loopback OpenAI-compatible route (Ollama by default) — no cloud provider and no API key on the default path. A hosted route is something the operator adds deliberately.",
      "Marked developer preview upstream: the repo warns of compatibility-breaking changes, so the adapter pins the profile and treats frame drift as a CI-visible failure.",
      "Launch is a child process owned by the desktop, so the lifecycle is per-turn rather than a long-lived gateway.",
    ],
  },
  {
    id: "raven",
    displayName: "Raven",
    role: "primary-runtime",
    integrationStatus: "optional",
    onboardingSurface: "setup",
    connectionModes: ["local-gateway", "remote-gateway", "ssh-tunnel"],
    capabilities: {
      canInstallLocally: true,
      canAttachToExistingLocalGateway: true,
      canAttachToRemoteGateway: true,
      canAttachViaSshTunnel: true,
      canDiscoverViaDocker: false,
      canImportExistingState: false,
      canDiscoverLocalCli: true,
      exposesChatGateway: true,
      supportsTaskExecution: true,
      supportsWorkflowDispatch: true,
    },
    preferredTaskOrchestratorIds: ["hermes"],
    notes: [
      "Raven is EverMind's self-improving agent harness built on EverOS. It provides memory, SkillForge skills, Sentinel proactivity, and 12 messaging gateways.",
      "The desktop attaches to Raven's headless gateway on 18792. That gateway is WebSocket RPC, not an OpenAI-compatible HTTP surface: Raven serves `/health`, `/auth`, `/rpc` (263 RPC methods incl. `turn.send`) and the file/knowledge viewers, but no `/v1/chat/completions`. The desktop's Raven harness adapter speaks `/rpc` directly (system.hello → turn.subscribe → turn.send, authenticated with the token from `~/.raven/serve.json`), so Raven is a chat-capable lane once a model provider is configured (`raven onboard`). Its own WebUI on 18793 is a separate interactive surface.",
      "Raven is actively developed upstream (0.2.x, Apache-2.0). The runtime slot is activated as 'optional' — the desktop probes the 18792 gateway and auto-detects it when the gateway is running. Users choose Raven for self-evolving memory; Hermes remains the default.",
      "EverOS (already integrated as a Tier 2 support surface) is Raven's memory backend — the two are complementary, not redundant.",
    ],
  },
  {
    id: "cubecloud-agent",
    displayName: "AI Workspace (cubecloud-agent)",
    role: "primary-runtime",
    integrationStatus: "optional",
    onboardingSurface: "settings",
    connectionModes: ["local-gateway", "remote-gateway"],
    capabilities: {
      canInstallLocally: true,
      canAttachToExistingLocalGateway: true,
      canAttachToRemoteGateway: true,
      canAttachViaSshTunnel: false,
      canDiscoverViaDocker: true,
      canImportExistingState: false,
      canDiscoverLocalCli: true,
      exposesChatGateway: false,
      supportsTaskExecution: true,
      supportsWorkflowDispatch: false,
    },
    preferredTaskOrchestratorIds: ["hermes"],
    notes: [
      "AI Workspace is cubecloud-agent's session server (POST /v1/sessions, SSE /stream, /events). The desktop is normally a read-only viewer of it; the cubecloud-agent harness adapter is the one place a chat turn drives a session.",
      "The adapter creates a session when the desktop has none, opens the SSE stream before posting the user message, and maps response.output_text.delta, reasoning and tool items onto the shared harness deltas.",
      "It runs over the same origin/credential path the Workspace console already uses, so it needs no separate secret.",
    ],
  },
  {
    id: "acp",
    displayName: "ACP agent",
    role: "primary-runtime",
    integrationStatus: "optional",
    onboardingSurface: "settings",
    connectionModes: ["embedded-local"],
    capabilities: {
      canInstallLocally: false,
      canAttachToExistingLocalGateway: false,
      canAttachToRemoteGateway: false,
      canAttachViaSshTunnel: false,
      canDiscoverViaDocker: false,
      canImportExistingState: false,
      canDiscoverLocalCli: true,
      exposesChatGateway: false,
      supportsTaskExecution: true,
      supportsWorkflowDispatch: false,
    },
    preferredTaskOrchestratorIds: ["hermes"],
    notes: [
      "ACP (Agent Client Protocol) is the vendor-neutral stdio protocol for driving an agent process. The desktop is itself an ACP client: configure one or more agents under `acp.agents` in config.yaml and this lane spawns and drives them.",
      "One list pairs every agent: Raven (`raven acp`), Hermes (`hermes acp --accept-hooks`), or a cubecloud-agent `acp:<slug>` command. The adapter spawns the agent per turn and maps session/update onto the shared harness deltas.",
    ],
  },
] as const satisfies readonly RuntimeProviderDefinition[];

export const TASK_ORCHESTRATOR_CATALOG = [
  {
    id: "hermes",
    displayName: "Hermes Task Dispatch",
    integrationStatus: "current",
    integrationMode: "native-core",
    compatibleRuntimeProviderIds: ["hermes"],
    capabilities: {
      canManageAgents: true,
      canAssignTasks: true,
      canDispatchWorkflows: true,
      canMirrorExternalBacklogs: false,
      canBridgeExternalHarness: false,
      canReuseExistingRuntimeConnections: true,
    },
    notes: [
      "Hermes is the native task dispatch backend. The Plans screen's Dispatch button creates tasks via the Hermes CLI kanban subcommand.",
      "The board UI is provided by moo-tasks (agent-native kanban with 14 MCP tools). Hermes dispatch creates the tasks; moo-tasks provides the visual board.",
    ],
  },
] as const satisfies readonly TaskOrchestratorDefinition[];

export function getRuntimeProviderDefinition(
  id: RuntimeProviderId,
): RuntimeProviderDefinition {
  const provider = RUNTIME_PROVIDER_CATALOG.find((candidate) => candidate.id === id);

  if (!provider) {
    throw new Error(`Unknown runtime provider: ${id}`);
  }

  return provider;
}

export function getTaskOrchestratorDefinition(
  id: TaskOrchestratorId,
): TaskOrchestratorDefinition {
  const orchestrator = TASK_ORCHESTRATOR_CATALOG.find(
    (candidate) => candidate.id === id,
  );

  if (!orchestrator) {
    throw new Error(`Unknown task orchestrator: ${id}`);
  }

  return orchestrator;
}

/** Catalog entries that should be discovered as Docker containers.
 *
 *  Each entry maps a runtime provider id to the keywords we look for
 *  in a running container's name / image / compose-service plus the
 *  preferred published ports (highest priority first).
 *
 *  Driven by the orch catalog so adding a new Docker-discoverable
 *  runtime is a one-line change in `RUNTIME_PROVIDER_CATALOG`.
 */
export interface DockerDiscoverableRuntimeTarget {
  id: RuntimeProviderId;
  displayName: string;
  keywords: readonly string[];
  preferredPorts: readonly number[];
}

const DOCKER_DISCOVERY_TARGETS: Record<
  RuntimeProviderId,
  DockerDiscoverableRuntimeTarget
> = {
  hermes: {
    id: "hermes",
    displayName: "Hermes Agent",
    keywords: ["hermes-agent", "hermes_agent", "hermesagent", "hermes"],
    preferredPorts: [8741, 8742, 8281, 3000, 8080],
  },
  raven: {
    id: "raven",
    displayName: "Raven",
    keywords: ["raven", "evermind-raven"],
    preferredPorts: [18792, 18793, 3000, 8080],
  },
  "deepseek-harness": {
    id: "deepseek-harness",
    displayName: "DeepSeek Harness",
    keywords: ["deepseek-harness", "deepseek_harness", "dsh"],
    // dsh runs as a stdio child process; a containerised deployment exposes
    // no chat port, so these exist only so a container match can be reported
    // honestly rather than left undiscoverable.
    preferredPorts: [],
  },
  acp: {
    id: "acp",
    displayName: "ACP agent",
    keywords: ["acp"],
    preferredPorts: [],
  },
  "cubecloud-agent": {
    id: "cubecloud-agent",
    displayName: "AI Workspace (cubecloud-agent)",
    keywords: ["cubecloud-agent", "cubecloud_agent", "ai-workspace"],
    preferredPorts: [6767, 8000],
  },
};

/** Returns the subset of `RUNTIME_PROVIDER_CATALOG` whose
 *  `capabilities.canDiscoverViaDocker === true`, paired with the
 *  Docker-discoverable target definition (keywords + preferred ports).
 *
 *  Iteration order matches `RUNTIME_PROVIDER_CATALOG`, which is the
 *  human-meaningful precedence (Hermes first, then IronClaw, then
 *  OpenClaw). The renderer and the docker-scan main module both
 *  consume this list, so they cannot drift out of sync. */
export function listDockerDiscoverableRuntimes(): readonly DockerDiscoverableRuntimeTarget[] {
  return RUNTIME_PROVIDER_CATALOG.filter(
    (provider) => provider.capabilities.canDiscoverViaDocker,
  ).map((provider) => DOCKER_DISCOVERY_TARGETS[provider.id]);
}

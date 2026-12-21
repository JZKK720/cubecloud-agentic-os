// console-backend C0 — module seeding + boot.
//
// Seeds the kernel route registry from the already-Electron-free
// workspace-console module family and boots the HTTP server. Each
// capability maps 1:1 onto the desktop IPC channel it replaces (or,
// for the sessions family, the IPC channel that must be ADDED — the
// parity check found the sessions module shipped in V2.10.80 with
// module + tests but no IPC/preload wiring; C0 is its first caller).

import {
  probeCubecloudAgentWithAuthorization,
  resolveWorkspaceActionOrigin,
} from "../src/main/cubecloud-agent-probe.ts";
import {
  authorizationHeader,
  storedAuthorizationHeader,
} from "../src/main/workspace-client.ts";
import { resolveWorkspaceTarget } from "../src/main/workspace-target.ts";
import { startHelixFoundryMcpServer } from "../src/main/mcp/helix-foundry-mcp-server.ts";
import { startOpenVikingMcpServer } from "../src/main/mcp/openviking-mcp-server.ts";
import { startConsoleMcpServer } from "../src/main/mcp/console-mcp-server.ts";
import {
  getWorkspaceHelixMcpStatus,
  getWorkspaceOpenVikingMcpStatus,
  registerHelixMcp,
  registerOpenVikingMcp,
} from "../src/main/workspace-helix-mcp.ts";
import { workspaceAuditList } from "../src/main/workspace-audit.ts";
import {
  listWorkspaceSessions,
  getWorkspaceSessionSnapshot,
  listWorkspaceAgents,
} from "../src/main/cubecloud-agent-sessions.ts";
import {
  getWorkspaceSupervisorStatus,
  getWorkspaceSupervisorLogTail,
} from "../src/main/cubecloud-agent-supervisor.ts";
import {
  createConsoleServer,
  ConsoleRouteRegistry,
} from "./registry.ts";
import {
  resolveConsoleKernelBootstrapToken,
  storeConsoleKernelToken,
} from "./console-auth.ts";
import { createKernelAgUiRunHandler } from "./ag-ui-run.ts";
import { createHarnessAgUiSource } from "./ag-ui-harness-source.ts";
import { seedGovernance } from "./governance-seed.ts";
import {
  isConsoleChatEventChannel,
  stringifyConsoleJson,
  type ConsolePushSinks,
} from "./console-session.ts";
import { readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { HERMES_HOME, HERMES_PYTHON, HERMES_SCRIPT } from "../src/main/homer.ts";

/** Live push sinks: channel → client-bound SSE responses. */
export const pushSinks: ConsolePushSinks = new Map();

function actionOrigin(rawUrl: unknown): string {
  const target = resolveWorkspaceActionOrigin(
    rawUrl,
    resolveWorkspaceTarget().baseUrl,
  );
  if (!target.ok) throw new TypeError(target.error);
  return target.baseUrl;
}

/** Broadcast a push event to every connected browser shell — the
 *  desktop's `webContents.send` analog for the browser shell. */
export function broadcastKernelEvent(
  channel: string,
  payload: unknown,
  clientId?: string,
): void {
  const sinks = pushSinks.get(channel);
  if (!sinks) return;
  const requiresTarget =
    isConsoleChatEventChannel(channel) || clientId !== undefined;
  if (requiresTarget && !clientId) return;
  let frame: string;
  try {
    frame = `data: ${stringifyConsoleJson(payload)}\n\n`;
  } catch {
    return;
  }
  for (const sink of sinks) {
    if (
      sink.response.destroyed ||
      sink.response.writableEnded
    ) {
      sinks.delete(sink);
      continue;
    }
    if (requiresTarget && sink.clientId !== clientId) continue;
    try {
      sink.response.write(frame);
    } catch {
      sinks.delete(sink);
    }
  }
  if (sinks.size === 0 && pushSinks.get(channel) === sinks) {
    pushSinks.delete(channel);
  }
}
import { scanLocalServers, probeLocalModelHealth } from "../src/main/local-server-scan.ts";
import { diagnoseRemoteConnection, testRemoteConnection } from "../src/main/hermes.ts";

const PORT = Number(process.env.CONSOLE_KERNEL_PORT ?? 6770);
// Bind host: loopback by default (the desktop/dev shell only ever talks
// to 127.0.0.1). Containers must set CONSOLE_KERNEL_HOST=0.0.0.0 — a
// loopback bind is unreachable through a published port, so the
// forwarded :6770 would accept the connection and then reset it.
const HOST = process.env.CONSOLE_KERNEL_HOST?.trim() || "127.0.0.1";

async function main(): Promise<void> {
  const registry = new ConsoleRouteRegistry();

  const foundryMcpPort = Number(
    process.env.FOUNDRY_MCP_PORT?.trim() || 6786,
  );
  if (
    !Number.isInteger(foundryMcpPort) ||
    foundryMcpPort < 1 ||
    foundryMcpPort > 65_535
  ) {
    throw new Error(`invalid FOUNDRY_MCP_PORT: ${process.env.FOUNDRY_MCP_PORT}`);
  }
  const foundryMcpHostPort = Number(
    process.env.FOUNDRY_MCP_HOST_PORT?.trim() || foundryMcpPort,
  );
  if (
    !Number.isInteger(foundryMcpHostPort) ||
    foundryMcpHostPort < 1 ||
    foundryMcpHostPort > 65_535
  ) {
    throw new Error(
      `invalid FOUNDRY_MCP_HOST_PORT: ${process.env.FOUNDRY_MCP_HOST_PORT}`,
    );
  }
  const foundryMcpHost =
    process.env.FOUNDRY_MCP_HOST?.trim() || "0.0.0.0";
  await startHelixFoundryMcpServer({
    host: foundryMcpHost,
    port: foundryMcpPort,
    advertisedHost:
      process.env.FOUNDRY_MCP_ADVERTISED_HOST?.trim() ||
      "host.docker.internal",
    advertisedPort: foundryMcpHostPort,
  });
  console.log(
    `helix Foundry MCP broker listening on ${foundryMcpHost}:${foundryMcpPort}`,
  );

  // Read-only OpenViking MCP broker — second loopback broker on the console
  // kernel. Same shape as the Helix broker: it reads the OpenViking user API
  // key from the desktop config and proxies the four allowlisted read-only
  // tools to the configured `/mcp` endpoint. Enabled by default on 6787;
  // set OPENVIKING_MCP_PORT=0 to disable a lane that has no OpenViking.
  const openVikingMcpPortRaw = process.env.OPENVIKING_MCP_PORT?.trim();
  const openVikingMcpPort = Number(openVikingMcpPortRaw || 6787);
  if (
    !Number.isInteger(openVikingMcpPort) ||
    openVikingMcpPort < 0 ||
    openVikingMcpPort > 65_535
  ) {
    throw new Error(`invalid OPENVIKING_MCP_PORT: ${process.env.OPENVIKING_MCP_PORT}`);
  }
  const openVikingMcpHostPort = Number(
    process.env.OPENVIKING_MCP_HOST_PORT?.trim() || openVikingMcpPort,
  );
  if (
    !Number.isInteger(openVikingMcpHostPort) ||
    openVikingMcpHostPort < 1 ||
    openVikingMcpHostPort > 65_535
  ) {
    throw new Error(
      `invalid OPENVIKING_MCP_HOST_PORT: ${process.env.OPENVIKING_MCP_HOST_PORT}`,
    );
  }
  const openVikingMcpHost =
    process.env.OPENVIKING_MCP_HOST?.trim() || "0.0.0.0";
  if (openVikingMcpPort !== 0) {
    await startOpenVikingMcpServer({
      host: openVikingMcpHost,
      port: openVikingMcpPort,
      advertisedHost:
        process.env.OPENVIKING_MCP_ADVERTISED_HOST?.trim() ||
        "host.docker.internal",
      advertisedPort: openVikingMcpHostPort,
    });
    console.log(
      `OpenViking MCP broker listening on ${openVikingMcpHost}:${openVikingMcpPort}`,
    );
  }

  // Read-only console control-plane broker — the operator assistant's tool
  // surface over the console's own state (runtime lanes, plans, MCP inventory,
  // kanban, approvals). Read-only on purpose: write actions stay
  // operator-gated. Same shape as the two brokers above; disable with
  // CONSOLE_MCP_PORT=0 on a lane that does not want it.
  const consoleMcpPortRaw = process.env.CONSOLE_MCP_PORT?.trim();
  const consoleMcpPort = Number(consoleMcpPortRaw || 6788);
  if (
    !Number.isInteger(consoleMcpPort) ||
    consoleMcpPort < 0 ||
    consoleMcpPort > 65_535
  ) {
    throw new Error(`invalid CONSOLE_MCP_PORT: ${process.env.CONSOLE_MCP_PORT}`);
  }
  const consoleMcpHostPort = Number(
    process.env.CONSOLE_MCP_HOST_PORT?.trim() || consoleMcpPort,
  );
  if (
    !Number.isInteger(consoleMcpHostPort) ||
    consoleMcpHostPort < 1 ||
    consoleMcpHostPort > 65_535
  ) {
    throw new Error(
      `invalid CONSOLE_MCP_HOST_PORT: ${process.env.CONSOLE_MCP_HOST_PORT}`,
    );
  }
  const consoleMcpHost = process.env.CONSOLE_MCP_HOST?.trim() || "0.0.0.0";
  if (consoleMcpPort !== 0) {
    await startConsoleMcpServer({
      host: consoleMcpHost,
      port: consoleMcpPort,
      advertisedHost:
        process.env.CONSOLE_MCP_ADVERTISED_HOST?.trim() ||
        "host.docker.internal",
      advertisedPort: consoleMcpHostPort,
    });
    console.log(
      `Console control-plane MCP broker listening on ${consoleMcpHost}:${consoleMcpPort}`,
    );
  }

  // Row A (probe) — mirrors ipcMain.handle("workspace-probe"/"-url")
  registry.register({
    name: "workspaceProbe",
    ipcChannel: "workspace-probe",
    handler: async ([base]) => {
      const { resolveWorkspaceTarget } = await import(
        "../src/main/workspace-target.ts"
      );
      return probeCubecloudAgentWithAuthorization(
        base,
        storedAuthorizationHeader,
        resolveWorkspaceTarget().baseUrl,
      );
    },
  });
  registry.register({
    name: "workspaceProbeUrl",
    ipcChannel: "workspace-probe-url",
    handler: async () => {
      // Consult the resolver so an active SSH tunnel (or a persisted user
      // setting) is honored, instead of always reporting the env default.
      const { resolveWorkspaceTarget } = await import(
        "../src/main/workspace-target.ts"
      );
      return resolveWorkspaceTarget().baseUrl;
    },
  });
  registry.register({
    name: "workspaceConsoleUrl",
    ipcChannel: "workspace-console-url",
    handler: async () => {
      // Same resolution as the desktop, then clamped to the loopback
      // embed allow-list: an operator CUBECLOUD_AGENT_URL may be a
      // container DNS name that the hardened webview correctly refuses.
      const [{ resolveWorkspaceTarget }, { resolveWorkspaceConsoleUrl }] =
        await Promise.all([
          import("../src/main/workspace-target.ts"),
          import("../src/main/workspace-console.ts"),
        ]);
      const { normalizeWorkspaceOrigin, CUBECLOUD_AGENT_DEFAULT_URL } =
        await import("../src/main/cubecloud-agent-probe.ts");
      return resolveWorkspaceConsoleUrl(
        () => resolveWorkspaceTarget().baseUrl,
        normalizeWorkspaceOrigin,
        CUBECLOUD_AGENT_DEFAULT_URL,
      );
    },
  });

  // Row B (supervisor) — mirrors workspace-supervisor-* IPC
  registry.register({
    name: "workspaceSupervisorStatus",
    ipcChannel: "workspace-supervisor-status",
    handler: async () => getWorkspaceSupervisorStatus(),
  });
  registry.register({
    name: "workspaceSupervisorStart",
    ipcChannel: "workspace-supervisor-start",
    handler: async ([rawUrl]) => {
      actionOrigin(rawUrl);
      return {
        ok: false,
        blocked: true,
        desktopOnly: true,
        error: "Managed lifecycle is available in the desktop/operator CLI",
      };
    },
  });
  registry.register({
    name: "workspaceSupervisorStop",
    ipcChannel: "workspace-supervisor-stop",
    handler: async ([rawUrl]) => {
      actionOrigin(rawUrl);
      return {
        ok: false,
        blocked: true,
        desktopOnly: true,
        error: "Managed lifecycle is available in the desktop/operator CLI",
      };
    },
  });
  registry.register({
    name: "workspaceSupervisorLogTail",
    ipcChannel: "workspace-supervisor-log-tail",
    handler: async () => getWorkspaceSupervisorLogTail(),
  });

  // Row D/R1 (read-only sessions + reconciliation) — GET-only family.
  // NEW-WIRING: these have no desktop IPC channel yet (parity-check
  // finding); the ipcChannel field records the channel name the C1
  // desktop-side wire-up should use.
  // Resolve the workspace origin the same way the desktop does when a
  // caller passes no base: tunnel, then persisted setting, then env, then
  // the loopback default. Passing "" straight into new URL() throws.
  const resolveWorkspaceBase = (raw: unknown): string =>
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "")
      ? actionOrigin(null)
      : actionOrigin(raw);
  registry.register({
    name: "listWorkspaceSessions",
    ipcChannel: "workspace-sessions-list",
    handler: async ([base]) => {
      const target = resolveWorkspaceBase(base);
      return listWorkspaceSessions(target, {}, await authorizationHeader(target));
    },
  });
  registry.register({
    name: "getWorkspaceSessionSnapshot",
    ipcChannel: "workspace-session-snapshot",
    handler: async ([base, id]) => {
      const target = resolveWorkspaceBase(base);
      return getWorkspaceSessionSnapshot(
        target,
        String(id ?? ""),
        await authorizationHeader(target),
      );
    },
  });
  registry.register({
    name: "listWorkspaceAgents",
    ipcChannel: "workspace-agents-list",
    handler: async ([base]) => {
      const target = resolveWorkspaceBase(base);
      return listWorkspaceAgents(target, 100, await authorizationHeader(target));
    },
  });
  registry.register({
    name: "workspaceHelixMcpStatus",
    ipcChannel: "workspace-helix-mcp-status",
    handler: async () => getWorkspaceHelixMcpStatus(),
  });
  registry.register({
    name: "workspaceHelixMcpRegister",
    ipcChannel: "workspace-helix-mcp-register",
    handler: async ([base, sessionId]) => {
      const target = actionOrigin(base);
      return registerHelixMcp(
        target,
        typeof sessionId === "string" ? sessionId : "",
        await authorizationHeader(target),
      );
    },
  });
  registry.register({
    name: "workspaceAuditList",
    ipcChannel: "workspace-audit-list",
    handler: async ([limit]) =>
      workspaceAuditList(limit as number | undefined),
  });
  registry.register({
    name: "workspaceOpenvikingMcpStatus",
    ipcChannel: "workspace-openviking-mcp-status",
    handler: async () => getWorkspaceOpenVikingMcpStatus(),
  });
  registry.register({
    name: "workspaceOpenvikingMcpRegister",
    ipcChannel: "workspace-openviking-mcp-register",
    handler: async ([base, sessionId]) => {
      const target = actionOrigin(base);
      return registerOpenVikingMcp(
        target,
        typeof sessionId === "string" ? sessionId : "",
        await authorizationHeader(target),
      );
    },
  });

  // C1 (kernel home resolution): homer.ts is now the Electron-free
  // Hermes-home module that the repointed consumers import. The
  // kernel exposes its own resolved home as a self-describing,
  // read-only capability (top-import, not dynamic — homer must load
  // with the same env the kernel was booted from).
  registry.register({
    name: "kernelHome",
    ipcChannel: "kernel-home",
    handler: async () => ({
      success: true,
      hermesHome: HERMES_HOME,
      hermesPython: HERMES_PYTHON,
      hermesScript: HERMES_SCRIPT,
    }),
  });

  // `get-app-version` comes from Electron's app.getVersion(). The bridge marks
  // it desktopOnly, so the shim returned the degraded OBJECT where the preload
  // type says Promise<string>, and Settings rendered "[object Object]" in the
  // Desktop slot. The kernel *can* answer this: the container ships
  // package.json. Seed it here so the desktopOnly stub is skipped.
  registry.register({
    name: "getAppVersion",
    ipcChannel: "get-app-version",
    handler: async () => {
      try {
        const pkg = JSON.parse(
          readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"),
        ) as { version?: string };
        return pkg.version ?? "unknown";
      } catch {
        return "unknown";
      }
    },
  });

  // C1 (discovery family): local-LLM server scan + model health +
  // remote-connection diagnostics. Tier-2/3 surfaces the compose
  // browser console needs before any chat routing.
  registry.register({
    name: "scanLocalServers",
    ipcChannel: "scan-local-servers",
    handler: async ([extraHosts]) =>
      scanLocalServers({ extraHosts: Array.isArray(extraHosts) ? (extraHosts as string[]) : [] }),
  });
  registry.register({
    name: "probeLocalModelHealth",
    ipcChannel: "probe-local-model-health",
    handler: async ([baseUrl]) =>
      probeLocalModelHealth(typeof baseUrl === "string" ? baseUrl : ""),
  });
  registry.register({
    name: "diagnoseRemoteConnection",
    ipcChannel: "diagnose-remote-connection",
    handler: async ([rawUrl, expectedRuntime, apiKey]) =>
      diagnoseRemoteConnection(
        typeof rawUrl === "string" ? rawUrl : "",
        typeof expectedRuntime === "string"
          ? (expectedRuntime as Parameters<typeof diagnoseRemoteConnection>[1])
          : undefined,
        typeof apiKey === "string" ? apiKey : undefined,
      ),
  });
  registry.register({
    name: "testRemoteConnection",
    ipcChannel: "test-remote-connection",
    handler: async ([rawUrl, apiKey]) =>
      testRemoteConnection(
        typeof rawUrl === "string" ? rawUrl : "",
        typeof apiKey === "string" ? apiKey : undefined,
      ),
  });

  // Row G / R4 (governance relay) — the elicitation inbox, the ONE
  // verdict write, and the registry surfaces view (via governance-seed).
  seedGovernance(registry);

  // Phase B's ManagedApp framework — the 15-adapter registry. It was
  // built and tested but had no runtime consumer, so none of its
  // capabilities reached the kernel. Seed one health capability per
  // adapter (capability-honest, never-throw — the uniform read of the
  // contract). Runs BEFORE the generic bridge so the bridge's
  // already-present skip keeps these authoritative.
  const { seedManagedApps } = await import("./managed-apps-seed.ts");
  const managedAppSummary = await seedManagedApps(registry);
  console.log(
    `managed apps: +${managedAppSummary.registered} capabilities ` +
      `(${managedAppSummary.skipped} already seeded)`,
  );

  // Phase A — generic capability bridge: register every remaining
  // desktop IPC channel from dispatch-table.json (delegates call the
  // main modules directly; desktopOnly channels degrade; manual
  // channels hand-mapped or stable not-bridged shape). Hand seeds
  // above keep priority — the bridge skips channels already present.
  const { seedGenericBridge } = await import("./generic-bridge.ts");
  const bridgeSummary = await seedGenericBridge(registry, pushSinks);
  console.log(
    `generic bridge: +${bridgeSummary.registered} capabilities ` +
      `(${bridgeSummary.skipped} hand-seeded kept, ` +
      `${bridgeSummary.desktopOnly} desktopOnly, ${bridgeSummary.manual} manual)`,
  );

  // Renderer root resolves from THIS MODULE's location (console-backend/
  // → ../out/renderer), not process.cwd() — the kernel must serve the
  // browser shell regardless of which directory it was launched from
  // (async terminals/compose run from the repo root; docker from /app).
  // An operator override env var (CONSOLE_RENDERER_ROOT) wins for
  // non-standard build layouts.
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const rendererRoot =
    process.env.CONSOLE_RENDERER_ROOT?.trim() ||
    resolve(moduleDir, "..", "out", "renderer");

  // Transport security (see registry.ts). The kernel exposes the whole
  // preload bridge — including mutating methods — over HTTP, so a
  // cross-origin page the operator merely visits could drive-by invoke
  // it. The Origin check in the server closes that path; the token
  // additionally gates non-browser callers. The generated or configured
  // operator token is written to a console-private temporary path below,
  // never to the Hermes profile. A browser obtains it out of band and submits
  // it once to /api/console/bootstrap; the server returns an opaque browser
  // session that is used as `x-console-session` on all data and SSE routes.
  // Operator scripts follow the same bootstrap exchange. There is no way to
  // disable the gate: an empty or missing value falls back to a random
  // per-boot token.
  const configuredAuthToken =
    process.env.CONSOLE_KERNEL_BOOTSTRAP_TOKEN?.trim() || null;
  const authToken = resolveConsoleKernelBootstrapToken();
  // Optional hard expiry for the operator-supplied token, given as an
  // ISO-8601 timestamp (e.g. 2026-12-13T00:00:00Z). Bound the lifetime of a
  // long-lived credential instead of leaving it valid until the next edit.
  // A malformed value fails the boot loudly rather than silently running
  // with an unbounded token.
  const rawExpiry = process.env.CONSOLE_KERNEL_TOKEN_EXPIRES_AT?.trim();
  let authTokenExpiresAt: number | null = null;
  if (rawExpiry) {
    const parsed = Date.parse(rawExpiry);
    if (Number.isNaN(parsed)) {
      throw new Error(
        `CONSOLE_KERNEL_TOKEN_EXPIRES_AT is not a parseable date: ${JSON.stringify(rawExpiry)} (expected ISO-8601, e.g. 2026-12-13T00:00:00Z)`,
      );
    }
    authTokenExpiresAt = parsed;
  }
  const tokenGateEnabled = authToken.length > 0;
  const authTokenPath = storeConsoleKernelToken(HERMES_HOME, authToken, PORT);
  const publicOrigin =
    process.env.CONSOLE_PUBLIC_ORIGIN?.trim() || null;

  const server = createConsoleServer(registry, {
    rendererRoot,
    pushSinks,
    authToken: tokenGateEnabled ? authToken : null,
    authTokenExpiresAt,
    publicOrigin,
    // AG-UI is the kernel's *edge* protocol: an external client drives a
    // turn over SSE. Backed by the same harness router the desktop chat path
    // uses, so a run answers instead of returning NO_TURN_SOURCE. Wired here
    // so `POST /api/ag-ui/run` works in a real boot — an endpoint that only
    // exists inside a test is not a protocol.
    agUiRun: createKernelAgUiRunHandler(registry, {
      source: createHarnessAgUiSource(),
    }),
  });
  await new Promise<void>((resolve) => server.listen(PORT, HOST, resolve));
  console.log(`console-backend kernel listening on http://${HOST}:${PORT}`);
  console.log(`capabilities: ${registry.size}`);
  console.log(`console operator token stored at ${authTokenPath}`);
  console.log(
    `transport security: origin-check on; token gate ${tokenGateEnabled ? (authTokenExpiresAt !== null ? `on (expires ${new Date(authTokenExpiresAt).toISOString()})` : configuredAuthToken ? "on (configured)" : "on (per-boot)") : "off"}`,
  );

  // Last line of defence. Node >=15 turns an unhandled rejection (or an
  // uncaught throw inside a timer) into process exit; in a container that is
  // a silent crash loop behind a healthcheck, so the UI looks dead while
  // `docker ps` keeps reporting a fresh "Up". Log loudly, keep serving.
  process.on("unhandledRejection", (reason) => {
    console.error("[kernel] unhandled rejection:", reason);
  });
  process.on("uncaughtException", (err) => {
    console.error("[kernel] uncaught exception:", err);
  });
}

main().catch((err: unknown) => {
  console.error("console-backend failed to boot:", err);
  process.exitCode = 1;
});
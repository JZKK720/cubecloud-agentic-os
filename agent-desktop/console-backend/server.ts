// console-backend C0 — module seeding + boot.
//
// Seeds the kernel route registry from the already-Electron-free
// workspace-console module family and boots the HTTP server. Each
// capability maps 1:1 onto the desktop IPC channel it replaces (or,
// for the sessions family, the IPC channel that must be ADDED — the
// parity check found the sessions module shipped in V2.10.80 with
// module + tests but no IPC/preload wiring; C0 is its first caller).

import { probeCubecloudAgent } from "../src/main/cubecloud-agent-probe.ts";
import { authorizationHeader } from "../src/main/workspace-client.ts";
import {
  listWorkspaceSessions,
  getWorkspaceSessionSnapshot,
  listWorkspaceAgents,
} from "../src/main/cubecloud-agent-sessions.ts";
import {
  getWorkspaceSupervisorStatus,
  startWorkspaceSupervisor,
  stopWorkspaceSupervisor,
  getWorkspaceSupervisorLogTail,
} from "../src/main/cubecloud-agent-supervisor.ts";
import {
  createConsoleServer,
  ConsoleRouteRegistry,
} from "./registry.ts";
import { createKernelAgUiRunHandler } from "./ag-ui-run.ts";
import { createHarnessAgUiSource } from "./ag-ui-harness-source.ts";
import { seedGovernance } from "./governance-seed.ts";
import type { ServerResponse } from "http";
import { randomBytes } from "crypto";
import { readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { HERMES_HOME, HERMES_PYTHON, HERMES_SCRIPT } from "../src/main/homer.ts";

/** Live push sinks: channel → SSE response (C1 push transport). */
export const pushSinks = new Map<string, ServerResponse>();

/** Broadcast a push event to every connected browser shell — the
 *  desktop's `webContents.send` analog for the browser shell. */
export function broadcastKernelEvent(channel: string, payload: unknown): void {
  const sink = pushSinks.get(channel);
  if (!sink) return;
  try {
    sink.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch {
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

  // Row A (probe) — mirrors ipcMain.handle("workspace-probe"/"-url")
  registry.register({
    name: "workspaceProbe",
    ipcChannel: "workspace-probe",
    handler: async ([base]) => {
      const target = typeof base === "string" && base ? base : null;
      return probeCubecloudAgent(
        target,
        target ? await authorizationHeader(target) : null,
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
    handler: async ([options]) =>
      startWorkspaceSupervisor(
        options && typeof options === "object"
          ? (options as { port?: number })
          : undefined,
      ),
  });
  registry.register({
    name: "workspaceSupervisorStop",
    ipcChannel: "workspace-supervisor-stop",
    handler: async () => stopWorkspaceSupervisor(),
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
  const resolveWorkspaceBase = async (raw) => {
    if (typeof raw === "string" && raw.trim() !== "") return raw;
    const { resolveWorkspaceTarget } = await import(
      "../src/main/workspace-target.ts"
    );
    const { normalizeWorkspaceOrigin, CUBECLOUD_AGENT_DEFAULT_URL } =
      await import("../src/main/cubecloud-agent-probe.ts");
    return (
      normalizeWorkspaceOrigin(resolveWorkspaceTarget().baseUrl) ??
      CUBECLOUD_AGENT_DEFAULT_URL
    );
  };
  registry.register({
    name: "listWorkspaceSessions",
    ipcChannel: "workspace-sessions-list",
    handler: async ([base]) => {
      const target = await resolveWorkspaceBase(base);
      return listWorkspaceSessions(target, {}, await authorizationHeader(target));
    },
  });
  registry.register({
    name: "getWorkspaceSessionSnapshot",
    ipcChannel: "workspace-session-snapshot",
    handler: async ([base, id]) => {
      const target = await resolveWorkspaceBase(base);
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
      const target = await resolveWorkspaceBase(base);
      return listWorkspaceAgents(target, 100, await authorizationHeader(target));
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
  // additionally gates non-browser callers. The token is generated per
  // boot and delivered to the shim through /shim.js, so no renderer code
  // changes. An operator override (CONSOLE_KERNEL_TOKEN) wins for
  // multi-process setups. Note there is NO way to disable the gate: an
  // empty or missing value falls back to a random per-boot token, so an
  // external client must be given the value explicitly. Non-browser callers
  // present it in the `x-console-token` header.
  const authToken =
    process.env.CONSOLE_KERNEL_TOKEN?.trim() ||
    randomBytes(32).toString("hex");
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
  console.log(
    `transport security: origin-check on; token gate ${tokenGateEnabled ? (authTokenExpiresAt !== null ? `on (expires ${new Date(authTokenExpiresAt).toISOString()})` : "on (per-boot)") : "off"}`,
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
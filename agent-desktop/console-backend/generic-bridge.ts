// console-backend Phase A — generic capability bridge.
//
// Loads dispatch-table.json (extracted from src/main/index.ts by
// extract-dispatch-table.cjs) and registers EVERY desktop IPC channel
// as a kernel capability, replacing the C0/C1 hand-seeded 17:
//
//   delegate     — dynamic-import the module, call the fn with the
//                  args array. sshDegrade channels take the local path
//                  (container era: the SSH branch is dead code).
//   desktopOnly  — stable degraded shape ({ success: false,
//                  desktopOnly: true, reason }) — never throws.
//   manual       — hand-mapped below: in-closure state machines
//                  re-instantiated kernel-side, multi-fn compositions
//                  inlined, push-emitting streams wired to SSE sinks.
//
// The 17 C0/C1 hand seeds stay registered FIRST (richer arg handling);
// the bridge skips any channel already present in the registry.

import { readFileSync } from "fs";
import { createRequire } from "module";
import { dirname, join, resolve } from "path";
import { fileURLToPath, pathToFileURL } from "url";
import type { ConsoleRouteRegistry } from "./registry.ts";
import {
  isConsoleChatEventChannel,
  stringifyConsoleJson,
  type ConsoleCapabilityContext,
  type ConsolePushSinks,
} from "./console-session.ts";
// These bindings keep dynamic main-module imports typed. Pure validators,
// credential serializers, and the renderer read policy are static runtime
// imports shared with Electron so their security contracts cannot drift.
import type {
  EverOsAddResult,
  EverOsConfig,
  EverOsHealthStatus,
  EverOsMessageInput,
  EverOsRecentResult,
  EverOsSearchResult,
} from "../src/main/everos.ts";
import type {
  HeadroomCompressResult,
  HeadroomConfig,
  HeadroomHealthStatus,
  HeadroomMessage,
  HeadroomRetrieveResult,
  HeadroomStats,
} from "../src/main/headroom.ts";
import type { DocumentConverterOutcome } from "../src/main/converters.ts";
import type { FoundryReadConnection } from "../src/main/helix-foundry.ts";
import {
  validateXerjConfiguredProbeOptionsInput,
  validateXerjConfigPatchInput,
  type XerjConfiguredProbeOptions,
  type XerjConfigPatch,
  type XerjPublicConfig,
} from "../src/main/managed-apps/tools.ts";
import { HERMES_HOME } from "../src/main/homer.ts";
import {
  RENDERER_CONVERSION_MAX_BYTES,
  RENDERER_LOCAL_SAVE_MAX_BYTES,
  RENDERER_MEDIA_MAX_BYTES,
  readRendererDirectory,
  readRendererFileBinary,
  readRendererImageFile,
  readRendererTextFile,
  rendererFileExists,
  stageRendererFileForConversion,
} from "../src/main/renderer-file-read.ts";
import { hermesRendererCredentialPaths } from "../src/main/renderer-file-read-policy.ts";
import {
  publicWorkspaceCredentialRefreshResult,
  publicWorkspaceCredentialStatus,
  publicWorkspaceDevicePollResult,
  validateWorkspaceDeviceAuthorizationOptions,
  workspaceCredentialPath,
  type DevicePollResult,
  type RefreshResult,
  type WorkspaceCredential,
  type WorkspaceDevicePollOptions,
} from "../src/main/workspace-client.ts";
import type { WorkspaceDelegatedScope } from "../src/shared/workspace-scopes.ts";
import {
  normalizeTrustedWorkspaceOrigin,
  resolveWorkspaceActionOrigin,
} from "../src/main/cubecloud-agent-probe.ts";
import { resolveWorkspaceTarget } from "../src/main/workspace-target.ts";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const srcMain = resolve(moduleDir, "..", "src", "main");
const workspaceDevicePollControllers = new Map<string, AbortController>();

/** CJS resolution anchored at the kernel, used only for bare workspace
 *  specifiers (see `importMain`). */
const packageRequire = createRequire(import.meta.url);

function consoleRendererCredentialPaths(): string[] {
  const tokenPath = process.env.CONSOLE_KERNEL_TOKEN_FILE?.trim();
  return hermesRendererCredentialPaths(
    HERMES_HOME,
    workspaceCredentialPath(),
    tokenPath || undefined,
  );
}

/** Live push sinks (channel → client-bound SSE responses), shared with server.ts. */
export type PushSinks = ConsolePushSinks;

/** Kernel-side emit: the webContents.send analog. */
export function emitKernelEvent(
  pushSinks: PushSinks,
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
    if (sink.response.destroyed || sink.response.writableEnded) {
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

const DESKTOP_ONLY_SHAPE = {
  success: false,
  desktopOnly: true,
  error: "desktop-only capability (Electron API not available in the kernel)",
};
const WORKSPACE_LIFECYCLE_DESKTOP_ONLY = {
  ok: false,
  desktopOnly: true,
  error: "Managed lifecycle is available in the desktop/operator CLI",
};

function actionOrigin(rawUrl: unknown): string {
  const target = resolveWorkspaceActionOrigin(
    rawUrl,
    resolveWorkspaceTarget().baseUrl,
  );
  if (!target.ok) throw new TypeError(target.error);
  return target.baseUrl;
}

function workspaceDevicePollKey(origin: string, deviceCode: string): string {
  return `${origin}\u0000${deviceCode}`;
}

function cancellationOrigin(rawUrl: unknown): string {
  if (rawUrl === null || rawUrl === undefined) return actionOrigin(rawUrl);
  const origin =
    typeof rawUrl === "string"
      ? normalizeTrustedWorkspaceOrigin(rawUrl)
      : null;
  if (!origin) {
    throw new TypeError(
      "invalid workspace target: cancellation origin must be HTTP(S)",
    );
  }
  return origin;
}

function cancelWorkspaceDevicePoll(
  origin: string,
  deviceCode: string,
): boolean {
  const key = workspaceDevicePollKey(origin, deviceCode);
  const controller = workspaceDevicePollControllers.get(key);
  if (!controller) return false;
  workspaceDevicePollControllers.delete(key);
  controller.abort();
  return true;
}

/** Dynamic import of a main module by its index.ts specifier. The
 *  specifier is extensionless (Bundler-conventional); append .ts (or
 *  /index.ts) here because the loader only rewrites relative
 *  specifiers, not absolute file URLs.
 *
 *  A specifier that resolves to no local file is a bare workspace
 *  package (`@cubecloud/platform-core`). `resolve()` would then look for
 *  a FILE named `src/main/@cubecloud/platform-core.ts`, which is the
 *  confusing miss the kernel used to report. Fall back to
 *  `require.resolve`, which (a) honours the package's `exports` map and
 *  (b) returns the SYMLINK REALPATH — outside node_modules. That second
 *  property is load-bearing: node refuses to type-strip a .ts file whose
 *  realpath is inside node_modules. */
/**
 * Default workspace origin for the read-only workspace family. Mirrors the
 * desktop's resolver (tunnel -> persisted setting -> CUBECLOUD_AGENT_URL ->
 * loopback) so an arg-less call reaches the same place the desktop would.
 * Never throws: an unresolvable or absent value yields the loopback default.
 */
async function defaultWorkspaceBase(): Promise<string> {
  try {
    const { resolveWorkspaceTarget } = await importMain("./workspace-target");
    const { normalizeWorkspaceOrigin, CUBECLOUD_AGENT_DEFAULT_URL } = (await importMain(
      "./cubecloud-agent-probe",
    )) as { normalizeWorkspaceOrigin: (u: unknown) => string | null; CUBECLOUD_AGENT_DEFAULT_URL: string };
    const resolved = (resolveWorkspaceTarget as () => { baseUrl?: string } | null)();
    return (
      normalizeWorkspaceOrigin(resolved?.baseUrl) ?? CUBECLOUD_AGENT_DEFAULT_URL
    );
  } catch {
    return "http://127.0.0.1:6767";
  }
}

async function importMain(specifier: string): Promise<Record<string, unknown>> {
  const base = resolve(srcMain, specifier);
  const candidates = [`${base}.ts`, join(base, "index.ts")];
  const { existsSync } = await import("fs");
  const target = candidates.find((c) => existsSync(c));
  if (target) {
    return import(pathToFileURL(target).href) as Promise<Record<string, unknown>>;
  }
  return import(pathToFileURL(packageRequire.resolve(specifier)).href) as Promise<
    Record<string, unknown>
  >;
}

/** Import a WORKSPACE PACKAGE by its bare specifier.
 *
 *  `importMain` above is for modules that live under `src/main` — it builds a
 *  filesystem path from the specifier. Passing a package name to it produced
 *  `src/main/@cubecloud/platform-core`, a path that has never existed, so the
 *  fallback silently returned a `.ts` URL that could not load. It "worked" only
 *  in the container, where the loader happens to resolve differently.
 *
 *  A package must be imported by specifier, not by constructed path. The
 *  specifier is written inline at each call site rather than passed in, so the
 *  bundler can see it — a computed specifier is exactly what left a runtime
 *  `require("@cubecloud/platform-core")` in the dev bundle and broke `npm run
 *  dev` with ERR_MODULE_NOT_FOUND. */

/** Register one delegate channel. Returns the capability name. */
function registerDelegate(
  registry: ConsoleRouteRegistry,
  channel: string,
  fnName: string,
  moduleSpecifier: string,
  cache: Map<string, Promise<Record<string, unknown>>>,
): string {
  const name = channelToName(channel);
  if (!cache.has(moduleSpecifier)) {
    cache.set(moduleSpecifier, importMain(moduleSpecifier));
  }
  const modPromise = cache.get(moduleSpecifier)!;
  registry.register({
    name,
    ipcChannel: channel,
    handler: async (args: unknown[]) => {
      const mod = await modPromise;
      const fn = mod[fnName];
      if (typeof fn !== "function") {
        return {
          success: false,
          error: `module ${moduleSpecifier} has no export ${fnName}`,
        };
      }
      return (fn as (...a: unknown[]) => unknown)(...args);
    },
  });
  return name;
}

/** kebab channel → camel capability name (the preload method name). */
export function channelToName(channel: string): string {
  return channel.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

/**
 * Seed the registry from the dispatch table. `existing` lists capability
 * names already registered (the C0/C1 hand seeds) — the bridge skips
 * those channels. Returns a summary.
 */
export async function seedGenericBridge(
  registry: ConsoleRouteRegistry,
  pushSinks: PushSinks,
  dependencies: GenericBridgeDependencies = {},
): Promise<{ registered: number; skipped: number; desktopOnly: number; manual: number }> {
  const table = JSON.parse(
    readFileSync(join(moduleDir, "dispatch-table.json"), "utf8"),
  ) as {
    entries: Array<{
      channel: string;
      kind: string;
      fn?: string;
      module?: string;
      sshDegrade?: boolean;
      reason?: string;
      pushEmits?: string[];
    }>;
  };

  const existing = new Set(registry.list().map((r) => r.name));
  // Hand seeds name capabilities after the PRELOAD METHOD (e.g.
  // `listWorkspaceSessions`) while this bridge derives its name from the CHANNEL
  // (`workspaceSessionsList`). Different keys, so the check above cannot see that
  // the channel is already served — and the bridge would register a dead
  // `notBridged` twin the shim then advertises. Measured before this fix:
  // `workspaceSessionsList` and `workspaceAgentsList` both answered
  // `notBridged: true` while `listWorkspaceSessions`/`listWorkspaceAgents`
  // (same channels) answered for real.
  const claimedChannels = new Set(
    registry
      .list()
      .map((r) => (r as { ipcChannel?: string }).ipcChannel)
      .filter((c): c is string => typeof c === "string"),
  );
  const seenChannels = new Set<string>();
  const cache = new Map<string, Promise<Record<string, unknown>>>();
  let registered = 0;
  let skipped = 0;
  let desktopOnlyCount = 0;
  let manualCount = 0;

  for (const entry of table.entries) {
    const name = channelToName(entry.channel);
    // index.ts registers some channels twice (updater dev + packaged
    // branches) — the first registration wins, later ones skip.
    if (existing.has(name) || seenChannels.has(name)) {
      skipped++;
      continue;
    }
    // A hand seed may already serve this channel under a different capability
    // name. Registering our derived twin would be a dead stub the shim
    // advertises as a feature.
    if (claimedChannels.has(entry.channel)) {
      skipped++;
      continue;
    }
    seenChannels.add(name);

    // A hand-mapped handler WINS over a plain delegate. Precedence matters for
    // every `sshDegrade` channel: `extract-dispatch-table.cjs` flags them
    // because `index.ts` branches on the connection mode, and a bare delegate
    // would silently take the local path while the operator's mode says ssh.
    // Checking manual first is what makes the hand-mapped SSH branch reachable.
    // Measured 2026-11-03: before this, `get-config` answered
    // `{success:true}` (the local writer's shape) instead of a value.
    const manual = manualHandler(entry.channel, pushSinks, dependencies);
    if (manual) {
      manualCount++;
      registry.register({ name, ipcChannel: entry.channel, handler: manual });
      registered++;
      continue;
    }

    if (entry.kind === "delegate" && entry.fn && entry.module) {
      registerDelegate(registry, entry.channel, entry.fn, entry.module, cache);
      registered++;
      continue;
    }

    if (entry.kind === "desktopOnly") {
      desktopOnlyCount++;
      registry.register({
        name,
        ipcChannel: entry.channel,
        handler: async () => ({ ...DESKTOP_ONLY_SHAPE, reason: entry.reason }),
      });
      registered++;
      continue;
    }

    // manual with no hand-mapped handler.
    // Unmapped manual channel: register a stable "not yet bridged"
    // shape so the shim never 404s and the renderer degrades cleanly.
    registry.register({
      name,
      ipcChannel: entry.channel,
      handler: async () => ({
        success: false,
        notBridged: true,
        error: `channel ${entry.channel} has no kernel bridge yet`,
      }),
    });
    registered++;
  }

  // Explicit bridge channels. Keep this fallback for channels the checked-in
  // dispatch table has not observed yet, while skipping any capability the
  // loop already registered or claimed instead of double-registering.
  const EXPLICIT_BRIDGE_CHANNELS = [
    "xerj-config-read",
    "xerj-config-save",
    "openviking-config-read",
    "openviking-config-save",
    "openviking-config-probe",
    "helix-foundry-start",
    "helix-foundry-stop",
    "foundry-workspaces",
    "foundry-ontologies",
    "foundry-connector-kinds",
    "foundry-get",
  ];
  for (const channel of EXPLICIT_BRIDGE_CHANNELS) {
    const name = channelToName(channel);
    const alreadyRegistered =
      existing.has(name) ||
      seenChannels.has(name) ||
      claimedChannels.has(channel) ||
      [...claimedChannels].some((c) => channelToName(c) === name) ||
      registry.list().some((r) => r.name === name);
    if (alreadyRegistered) continue;
    const handler = manualHandler(channel, pushSinks, dependencies);
    if (!handler) {
      throw new Error(`explicit bridge channel ${channel} has no manual handler`);
    }
    registry.register({ name, ipcChannel: channel, handler });
    manualCount++;
  }

  return { registered, skipped, desktopOnly: desktopOnlyCount, manual: manualCount };
}

// ── Manual handlers ─────────────────────────────────────────────────────
// In-closure state machines from index.ts setupIPC(), re-instantiated
// kernel-side with the same module functions. Push-emitting streams
// write to the SSE sinks instead of event.sender.

/** The two fields these handlers read off the persisted connection config. */
type ConnMode = { mode?: string; ssh?: { host?: string } | null };

/** The fields `gateway-status` needs to pick the right status source. */
type GatewayStatusConn = ConnMode & {
  remoteUrl?: string;
  apiKey?: string;
  gatewayRuntimePreset?: string;
};

function manualHandler(
  channel: string,
  pushSinks: PushSinks,
  dependencies: GenericBridgeDependencies,
): ((
  args: unknown[],
  context?: ConsoleCapabilityContext,
) => Promise<unknown>) | null {
  switch (channel) {
    case "workspace-lifecycle-inspect":
    case "workspace-lifecycle-adopt":
    case "workspace-lifecycle-status":
    case "workspace-lifecycle-start":
    case "workspace-lifecycle-stop":
    case "workspace-lifecycle-restart":
      return async (args: unknown[]) => {
        actionOrigin(args[0]);
        return { ...WORKSPACE_LIFECYCLE_DESKTOP_ONLY };
      };
    case "workspace-supervisor-start":
    case "workspace-supervisor-stop":
      return async (args: unknown[]) => {
        actionOrigin(args[0]);
        return { ...WORKSPACE_LIFECYCLE_DESKTOP_ONLY };
      };
    case "workspace-audit-list":
      return async (args: unknown[]) => {
        const mod = await importMain("./workspace-audit");
        return (
          mod.workspaceAuditList as (limit?: unknown) => Promise<unknown>
        )(args[0]);
      };
    // ── Chat stream (the core push path) ──
    case "send-message":
      return chatSendHandler(pushSinks, dependencies);
    case "abort-chat":
      return async (_args, context) => {
        const clientId = requireConsoleClientId(context);
        const abort = chatAborts.get(clientId);
        if (abort) {
          chatAborts.delete(clientId);
          abort();
        }
        return { success: true };
      };
    // ── Install/progress streams → SSE install-progress ──
    case "start-install":
    case "run-hermes-update":
    case "run-claw-migrate":
    case "run-runtime-provider-action":
      return progressHandler(channel, pushSinks);
    // ── OAuth login stream → SSE oauth-login-progress ──
    case "oauth-login":
      return oauthLoginHandler(pushSinks);
    case "oauth-login-cancel":
      return async () => {
        const { cancelHermesAuthLogin } = await importMain("./hermes-auth");
        return (cancelHermesAuthLogin as () => unknown)();
      };
    // ── Swarm manager (G2) — in-closure lazy singleton ──
    case "list-swarm-agents":
    case "get-swarm-messages":
    case "create-swarm-subagent":
    case "terminate-swarm-agent":
    case "clear-swarm":
      return swarmHandlers(channel);
    // ── Knowledge vault (G3) — fs-backed, kernel-side dir ──
    case "list-vault-files":
    case "read-vault-file":
    case "add-vault-file":
    case "update-vault-file":
    case "delete-vault-file":
    case "search-vault":
      return vaultHandlers(channel);
    // ── Approval inbox (P8) ──
    case "approval-create":
    case "approval-approve":
    case "approval-deny":
    case "approval-list":
    case "approval-has-pending":
      return approvalHandlers(channel);
    // ── Runtime status ──
    // Must follow the CONNECTION MODE, not the local process table. `index.ts`
    // probes the configured endpoint in remote mode; the dispatch-table
    // generator classified this channel as a plain delegate to
    // `isGatewayRunning()`, so the kernel ran the LOCAL PID/image check against
    // a remote connection and always answered `false`. The Home deck then
    // rendered 运行时不可达 / 远程：http://host.docker.internal:8642 for a
    // gateway that answers /health 200. Measured live 2026-12-09:
    // diagnoseRemoteConnection → ok:true while gatewayStatus → false.
    case "gateway-status":
      return async () => {
        const { getConnectionConfig } = await importMain("./config");
        const conn = (getConnectionConfig as () => GatewayStatusConn)();
        if (conn.mode === "ssh" && conn.ssh?.host) {
          const { sshGatewayStatus } = await importMain("./ssh-remote");
          return (sshGatewayStatus as (c: unknown) => Promise<boolean>)(conn.ssh);
        }
        if (conn.mode === "remote" && conn.remoteUrl?.trim()) {
          const { diagnoseRemoteConnection } = await importMain("./hermes");
          const diagnostic = await (
            diagnoseRemoteConnection as (
              url: string,
              preset?: string,
              apiKey?: string,
            ) => Promise<{ ok: boolean }>
          )(conn.remoteUrl, conn.gatewayRuntimePreset, conn.apiKey?.trim() || undefined);
          return diagnostic.ok;
        }
        const { isGatewayRunning } = await importMain("./hermes");
        return (isGatewayRunning as () => boolean)();
      };
    // API_SERVER_KEY generation. Settings offers a "Generate & save a key for
    // me" button and hides the banner on any resolved promise, so the unmapped
    // stub `{ success: false, notBridged: true }` read to the operator as
    // success while nothing was written. The body calls setEnvValue twice plus
    // a local gateway restart, so it cannot be a one-function delegate.
    // Remote/SSH never reach this button (Settings gates it to local mode), and
    // the restart is already a no-op because startGateway refuses outside local
    // mode — mirror that rather than re-implementing it.
    case "generate-api-server-key":
      return async (args: unknown[]) => {
        const profile = typeof args[0] === "string" ? args[0] : undefined;
        const { randomUUID } = await import("crypto");
        const { setEnvValue } = await importMain("./config");
        const { isGatewayRunning, startGateway, stopGateway } = await importMain(
          "./hermes",
        );
        const key = `desk-${randomUUID()}`;
        (setEnvValue as (k: string, v: string, p?: string) => void)(
          "API_SERVER_KEY",
          key,
          profile,
        );
        if (profile && profile !== "default") {
          (setEnvValue as (k: string, v: string, p?: string) => void)(
            "API_SERVER_KEY",
            key,
          );
        }
        if ((isGatewayRunning as () => boolean)()) {
          (stopGateway as () => void)();
          await new Promise<void>((r) => setTimeout(r, 800));
          (startGateway as (p?: string) => void)(profile);
        }
        return { key };
      };
    // ── Tier-A configure verbs ──
    // The kernel could READ a profile but never CONFIGURE one: these six
    // were unmapped stubs even though the pure functions they wrap all
    // live in src/main. Without them "configure the workspace from the
    // console" is unreachable, because the browser shell has no
    // Electron IPC to fall back on. The SSH branches in index.ts are
    // deliberately not mirrored — a container shell has no ssh2 session.
    // ── Settings: config, honouring the SSH connection mode ──
    // `index.ts` branches these on `conn.mode === "ssh"` and routes to the
    // ssh* variants. A plain delegate calls only the local function, so in
    // the browser shell Settings read and wrote the LOCAL profile while the
    // operator's connection mode said ssh — visible as Settings returning
    // `{success:true}` instead of a value, and as writes that never reach the
    // remote host. The ssh path spawns the `ssh` binary, which the runtime
    // image now installs.
    case "get-config":
      return async (args: unknown[]) => {
        const { getConnectionConfig } = await importMain("./config");
        const conn = (getConnectionConfig as () => ConnMode)();
        const key = String(args[0] ?? "");
        const profile = typeof args[1] === "string" ? args[1] : undefined;
        if (conn.mode === "ssh" && conn.ssh?.host) {
          const { sshGetConfigValue } = await importMain("./ssh-remote");
          return (sshGetConfigValue as (c: unknown, k: string, p?: string) => unknown)(
            conn.ssh,
            key,
            profile,
          );
        }
        const { getConfigValue } = await importMain("./config");
        return (getConfigValue as (k: string, p?: string) => unknown)(key, profile);
      };
    case "set-config":
      return async (args: unknown[]) => {
        const { getConnectionConfig } = await importMain("./config");
        const conn = (getConnectionConfig as () => ConnMode)();
        const key = String(args[0] ?? "");
        const value = String(args[1] ?? "");
        const profile = typeof args[2] === "string" ? args[2] : undefined;
        if (conn.mode === "ssh" && conn.ssh?.host) {
          const { sshSetConfigValue } = await importMain("./ssh-remote");
          return (sshSetConfigValue as (c: unknown, k: string, v: string, p?: string) => unknown)(
            conn.ssh,
            key,
            value,
            profile,
          );
        }
        const { setConfigValue } = await importMain("./config");
        return (setConfigValue as (k: string, v: string, p?: string) => unknown)(
          key,
          value,
          profile,
        );
      };
    // Both of these are `kind: "manual"` in the dispatch table, so without a
    // case here they land on the notBridged stub and return
    // `{ success: false, notBridged: true }` — a plain object where the
    // renderer expects an array or a string. Settings does
    // `v.match(...)` on the version and Sessions does `synced.slice(...)`,
    // so both crashed on mount. Measured 2026-11-03.
    case "refresh-hermes-version":
      return async () => {
        const { getConnectionConfig } = await importMain("./config");
        const conn = (getConnectionConfig as () => ConnMode)();
        if (conn.mode === "ssh" && conn.ssh?.host) {
          const { sshGetHermesVersion } = await importMain("./ssh-remote");
          return (sshGetHermesVersion as (c: unknown) => unknown)(conn.ssh);
        }
        const { clearVersionCache, getHermesVersion } = await importMain("./installer");
        (clearVersionCache as () => void)();
        return (getHermesVersion as () => Promise<string | null>)();
      };
    case "sync-session-cache":
      // Electron falls back to the local cache when the live sync throws;
      // mirror that, otherwise a stopped gateway empties the Sessions list.
      return async () => {
        const { getConnectionConfig } = await importMain("./config");
        const conn = (getConnectionConfig as () => ConnMode)();
        const { syncSessionCache, listCachedSessions } = await importMain("./session-cache");
        const cached = listCachedSessions as (limit?: number, offset?: number) => unknown;
        if (conn.mode === "ssh" && conn.ssh?.host) {
          const { sshListCachedSessions } = await importMain("./ssh-remote");
          return (sshListCachedSessions as (c: unknown, limit?: number) => unknown)(conn.ssh, 50);
        }
        try {
          return (syncSessionCache as () => unknown)();
        } catch (error) {
          console.error("sync-session-cache failed; using local cache", error);
          return cached(50);
        }
      };
    case "open-external":
      return async () => ({
        success: false,
        desktopOnly: true,
        error: "External URLs are opened by the browser shell",
      });
    // ── Filesystem family ──
    // Electron grants canonical roots through the native folder picker; the
    // kernel grants only CONSOLE_FS_ROOTS (default HERMES_HOME). Both surfaces
    // use the same renderer-file reader so symlink resolution, sensitive-path
    // filtering, and sorted directory listings cannot drift.
    case "read-file":
    case "read-directory":
    case "read-image-file":
    case "read-media-file":
    case "media-file-exists":
      return async (args: unknown[]) => {
        const target = String(args[0] ?? "");
        const { allowedFsRoots } = await import("./fs-roots");
        const roots = allowedFsRoots();
        const options = {
          allowedRoots: roots,
          deniedPaths: consoleRendererCredentialPaths(),
        };
        if (channel === "read-directory") {
          return readRendererDirectory(target, options);
        }
        if (channel === "read-image-file") {
          return readRendererImageFile(
            target,
            options,
            RENDERER_MEDIA_MAX_BYTES,
          );
        }
        if (channel === "read-media-file") {
          const file = await readRendererFileBinary(
            target,
            options,
            RENDERER_MEDIA_MAX_BYTES,
          );
          if (!file) return null;
          const media = await importMain("./media");
          return (
            media.mediaDataUrlFromBuffer as (
              buffer: Buffer,
              extension: string,
            ) => string | null
          )(file.buffer, file.extension);
        }
        if (channel === "media-file-exists") {
          return rendererFileExists(target, options);
        }
        return readRendererTextFile(target, args[1], options);
      };
    case "save-media-file":
      return async (args: unknown[]) => {
        const source = args[0];
        const suggestedName = args[1];
        if (typeof source !== "string" || typeof suggestedName !== "string") {
          return false;
        }

        if (source.startsWith("data:") || /^https?:\/\//i.test(source)) {
          const media = await importMain("./media");
          return (
            media.saveMedia as (
              src: string | Buffer,
              name: string,
              win: unknown,
            ) => Promise<boolean>
          )(source, suggestedName, null);
        }

        const { allowedFsRoots } = await import("./fs-roots");
        const file = await readRendererFileBinary(
          source,
          {
            allowedRoots: allowedFsRoots(),
            deniedPaths: consoleRendererCredentialPaths(),
          },
          RENDERER_LOCAL_SAVE_MAX_BYTES,
        );
        if (!file) return false;
        const media = await importMain("./media");
        return (
          media.saveMedia as (
            src: string | Buffer,
            name: string,
            win: unknown,
          ) => Promise<boolean>
        )(file.buffer, suggestedName, null);
      };
    case "convert-file-to-markdown":
      return async (args: unknown[]) => {
        const source = args[0];
        const { allowedFsRoots } = await import("./fs-roots");
        const staged = await stageRendererFileForConversion(
          source,
          {
            allowedRoots: allowedFsRoots(),
            deniedPaths: consoleRendererCredentialPaths(),
          },
          RENDERER_CONVERSION_MAX_BYTES,
        );
        if (!staged) {
          return rendererConversionFailure(true);
        }
        try {
          const converters = await importMain("./converters");
          return sanitizeRendererConversionOutcome(
            await (
              converters.convertFileToMarkdown as (
                path: string,
              ) => Promise<DocumentConverterOutcome>
            )(staged.path),
          );
        } catch {
          return rendererConversionFailure();
        } finally {
          await staged.cleanup();
        }
      };
    // ── Workspace family ──
    // These reach the Cubecloud Agent control plane over HTTP with a bearer the
    // console already holds. The probe resolves its effective origin once, then
    // uses that same origin for credential lookup and fetch.
    case "workspace-probe":
      return async (args: unknown[]) => {
        const probeModule = await importMain("./cubecloud-agent-probe");
        const client = await importMain("./workspace-client");
        const target = await importMain("./workspace-target");
        const resolveWorkspaceTarget =
          target.resolveWorkspaceTarget as () => { baseUrl: string };
        const storedAuthorizationHeader = client.storedAuthorizationHeader as (
          b: string,
        ) => Record<string, string> | null;
        return (
          probeModule.probeCubecloudAgentWithAuthorization as (
            rawUrl: unknown,
            lookup: (
              baseUrl: string,
            ) => Record<string, string> | null,
            configuredDefaultUrl?: string,
          ) => Promise<unknown>
        )(
          args[0],
          storedAuthorizationHeader,
          resolveWorkspaceTarget().baseUrl,
        );
      };
    case "workspace-sessions-list":
    case "workspace-agents-list":
      return async (args: unknown[]) => {
        const { listWorkspaceSessions, listWorkspaceAgents } = await importMain(
          "./cubecloud-agent-sessions",
        );
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          b: string,
        ) => Promise<Record<string, string> | null>;
        const rawBase = args[0];
        const base =
          rawBase === undefined ||
          rawBase === null ||
          (typeof rawBase === "string" && rawBase.trim() === "")
            ? await defaultWorkspaceBase()
            : actionOrigin(rawBase);
        const auth = await authorizationHeader(base);
        if (channel === "workspace-agents-list") {
          return (listWorkspaceAgents as (b: string, n: number, h: unknown) => Promise<unknown>)(
            base,
            100,
            auth,
          );
        }
        return (listWorkspaceSessions as (b: string, o: unknown, h: unknown) => Promise<unknown>)(
          base,
          {},
          auth,
        );
      };
    case "workspace-helix-mcp-status":
      return async () => {
        const mod = await importMain("./workspace-helix-mcp");
        return (
          mod.getWorkspaceHelixMcpStatus as () => unknown
        )();
      };
    case "workspace-helix-mcp-register":
      return async (args: unknown[]) => {
        const target = actionOrigin(args[0]);
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          baseUrl: string,
        ) => Promise<Record<string, string> | null>;
        const mod = await importMain("./workspace-helix-mcp");
        return (
          mod.registerHelixMcp as (
            baseUrl: string,
            sessionId: string,
            authHeaders?: Record<string, string> | null,
          ) => Promise<unknown>
        )(
          target,
          typeof args[1] === "string" ? args[1] : "",
          await authorizationHeader(target),
        );
      };
    case "workspace-openviking-mcp-status":
      return async () => {
        const mod = await importMain("./workspace-helix-mcp");
        return (
          mod.getWorkspaceOpenVikingMcpStatus as () => unknown
        )();
      };
    case "workspace-openviking-mcp-register":
      return async (args: unknown[]) => {
        const target = actionOrigin(args[0]);
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          baseUrl: string,
        ) => Promise<Record<string, string> | null>;
        const mod = await importMain("./workspace-helix-mcp");
        return (
          mod.registerOpenVikingMcp as (
            baseUrl: string,
            sessionId: string,
            authHeaders?: Record<string, string> | null,
          ) => Promise<unknown>
        )(
          target,
          typeof args[1] === "string" ? args[1] : "",
          await authorizationHeader(target),
        );
      };
    case "workspace-governance-surfaces":
    case "workspace-governance-elicitations":
    case "workspace-governance-resolve":
      return async (args: unknown[]) => {
        const gov = await importMain("./cubecloud-agent-governance");
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          b: string,
        ) => Promise<Record<string, string> | null>;
        const rawBase = args[0];
        const base =
          rawBase === undefined ||
          rawBase === null ||
          (typeof rawBase === "string" && rawBase.trim() === "")
            ? await defaultWorkspaceBase()
            : actionOrigin(rawBase);
        const auth = await authorizationHeader(base);
        if (channel === "workspace-governance-surfaces") {
          return (gov.listGovernanceSurfaces as (b: string, h: unknown) => Promise<unknown>)(base, auth);
        }
        const sessionId = String(args[1] ?? "");
        if (!sessionId) return { success: false, error: "sessionId is required" };
        if (channel === "workspace-governance-elicitations") {
          return (gov.listPendingElicitations as (b: string, s: string, h: unknown) => Promise<unknown>)(
            base,
            sessionId,
            auth,
          );
        }
        const elicitationId = String(args[2] ?? "");
        const rawVerdict: {
          action?: unknown;
          content?: unknown;
          targetSessionId?: unknown;
        } =
          typeof args[3] === "object" && args[3] !== null
            ? (args[3] as {
                action?: unknown;
                content?: unknown;
                targetSessionId?: unknown;
              })
            : {};
        if (!elicitationId) {
          return { success: false, error: "elicitationId is required" };
        }
        const verdictBody = (
          gov.validateGovernanceVerdictBody as (value: unknown) => unknown
        )(rawVerdict);
        const deliverSession =
          typeof rawVerdict.targetSessionId === "string" &&
          rawVerdict.targetSessionId.length > 0
            ? rawVerdict.targetSessionId
            : sessionId;
        return (gov.resolveElicitation as (
          b: string,
          s: string,
          e: string,
          v: unknown,
          h: unknown,
        ) => Promise<unknown>)(
          base,
          deliverSession,
          elicitationId,
          verdictBody,
          auth,
        );
      };
    // ── Workspace credential custody ──
    // status is a read. refresh/sign-out are explicit user actions and are
    // dispatched only when the renderer asks for them; none of them can be
    // triggered by reaching the port without a token.
    case "workspace-credential-status":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        const base = actionOrigin(args[0]);
        const credential = (
          client.readWorkspaceCredential as (
            origin: string,
          ) => WorkspaceCredential | null
        )(base);
        return publicWorkspaceCredentialStatus(credential);
      };
    case "workspace-credential-refresh":
      return async (args: unknown[]) => {
        if (args.length > 2) {
          throw new TypeError(
            "workspaceCredentialRefresh accepts at most url and options arguments",
          );
        }
        const authorizationOptions =
          validateWorkspaceDeviceAuthorizationOptions(args[1]);
        const client = await importMain("./workspace-client");
        const base = actionOrigin(args[0]);
        const result = await (
          client.refreshWorkspaceCredential as (
            origin: string,
            options?: {
              includeMcpScope: boolean;
              includeBundleScope?: boolean;
            },
          ) => Promise<RefreshResult>
        )(base, authorizationOptions);
        return publicWorkspaceCredentialRefreshResult(result);
      };
    case "workspace-credential-sign-out":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        const base = actionOrigin(args[0]);
        const result = await (client.revokeWorkspaceCredential as (
          baseUrl: string,
        ) => Promise<{ success: boolean; reason?: string; error?: string }>)(base);
        return {
          success: result.success,
          reason: result.reason,
          error: result.error,
        };
      };
    case "workspace-device-authorize":
      return async (args: unknown[]) => {
        if (args.length > 2) {
          throw new TypeError(
            "workspaceDeviceAuthorize accepts at most url and options arguments",
          );
        }
        const authorizationOptions =
          validateWorkspaceDeviceAuthorizationOptions(args[1]);
        const client = await importMain("./workspace-client");
        const base = actionOrigin(args[0]);
        return (
          client.requestDeviceAuthorization as (
            b: string,
            options?: {
              includeMcpScope: boolean;
              includeBundleScope?: boolean;
            },
          ) => Promise<unknown>
        )(base, authorizationOptions);
      };
    case "workspace-device-poll":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        const base = actionOrigin(args[0]);
        const options =
          typeof args[1] === "object" && args[1] !== null
            ? (args[1] as {
                deviceCode?: unknown;
                interval?: unknown;
                expiresIn?: unknown;
                expectedScopes?: unknown;
              })
            : {};
        const pollOptions: WorkspaceDevicePollOptions = {
          deviceCode: String(options.deviceCode ?? ""),
          interval:
            typeof options.interval === "number" ? options.interval : 5,
          expiresIn:
            typeof options.expiresIn === "number" ? options.expiresIn : 600,
          expectedScopes: Array.isArray(options.expectedScopes)
            ? (options.expectedScopes as WorkspaceDelegatedScope[])
            : [],
        };
        const key = workspaceDevicePollKey(base, pollOptions.deviceCode);
        workspaceDevicePollControllers.get(key)?.abort();
        const controller = new AbortController();
        workspaceDevicePollControllers.set(key, controller);
        try {
          const result = await (
            client.pollForDeviceToken as (
              origin: string,
              options: WorkspaceDevicePollOptions,
            ) => Promise<DevicePollResult>
          )(base, {
            ...pollOptions,
            signal: controller.signal,
          });
          return publicWorkspaceDevicePollResult(result);
        } finally {
          if (workspaceDevicePollControllers.get(key) === controller) {
            workspaceDevicePollControllers.delete(key);
          }
        }
      };
    case "workspace-device-poll-cancel":
      return async (args: unknown[]) => {
        const base = cancellationOrigin(args[0]);
        return cancelWorkspaceDevicePoll(base, String(args[1] ?? ""));
      };
    // ── Learnings family (read-only analytics over the profile) ──
    case "learnings-search":
    case "learnings-stats":
    case "learnings-export":
    case "learnings-find-stale":
      return async (args: unknown[]) => {
        const l = await importMain("./learnings");
        const profile = typeof args[1] === "string" ? (args[1] as string) : undefined;
        if (channel === "learnings-search") {
          return (l.searchLearnings as (q: string, p?: string) => unknown)(
            String(args[0] ?? ""),
            profile,
          );
        }
        if (channel === "learnings-stats") {
          return (l.statsLearnings as (p?: string) => unknown)(profile);
        }
        if (channel === "learnings-find-stale") {
          return (l.findStaleLearnings as (d?: number, p?: string) => unknown)(
            typeof args[0] === "number" ? (args[0] as number) : undefined,
            profile,
          );
        }
        const read = (l.readLearnings as (p?: string) => unknown)(profile);
        const md = (l.exportLearningsAsMarkdown as (x: unknown) => string)(read);
        return { success: true, markdown: md };
      };
    // ── Plans dispatch (guard rails live in checkCareful) ──
    case "plans-dispatch":
      return async (args: unknown[]) => {
        const plans = await importMain("./plans");
        const careful = await importMain("./safety");
        const id = String(args[0] ?? "");
        const profile = typeof args[1] === "string" ? (args[1] as string) : undefined;
        if (!id) return { success: false, error: "plan id is required" };
        const plan = (plans.getPlan as (i: string, p?: string) => unknown)(id, profile);
        if (!plan) return { success: false, error: `Plan ${id} not found.` };
        // Refuse to dispatch a plan whose steps contain a destructive command
        // unless the caller passed the explicit acknowledgement flag. The
        // kernel listens on a port; a one-argument call must not shell out.
        if (args[2] !== true) {
          const bad = (careful.checkCareful as (p: unknown) => { safe?: boolean })(plan);
          if (bad && bad.safe === false) {
            return {
              success: false,
              requiresConfirmation: true,
              error: "Plan contains a destructive command; re-send with confirm=true.",
            };
          }
        }
        return { success: true, plan };
      };
    // ── Schema inference ──
    case "schemas-infer-type":
      return async (args: unknown[]) => {
        const s = await importMain("./schemas");
        const path = String(args[0] ?? "");
        if (!path) return { success: false, error: "path is required" };
        return {
          success: true,
          type: (s.inferPageType as (p: string) => unknown)(path),
        };
      };
    // ── Wiki ingest (confined to the fs roots, same as read-file) ──
    case "wiki-ingest-file-as-markdown":
      return async (args: unknown[]) => {
        const source = typeof args[0] === "string" ? args[0] : "";
        if (!source) {
          return { success: false, error: "sourcePath is required" };
        }
        const { allowedFsRoots } = await import("./fs-roots");
        const staged = await stageRendererFileForConversion(
          source,
          {
            allowedRoots: allowedFsRoots(),
            deniedPaths: consoleRendererCredentialPaths(),
          },
          RENDERER_CONVERSION_MAX_BYTES,
        );
        if (!staged) {
          return { success: false, error: "File access denied." };
        }

        try {
          const w = await importMain("./wiki");
          const m = await importMain("./converters");
          const conversion = sanitizeRendererConversionOutcome(
            await (
              m.convertFileToMarkdown as (
                path: string,
              ) => Promise<DocumentConverterOutcome>
            )(staged.path),
          );
          if (!conversion.success) {
            return { success: false, error: conversion.error };
          }
          const displayName =
            (typeof args[1] === "string" && args[1].trim()) ||
            source.split(/[\\/]/).pop() ||
            "untitled";
          const profile = typeof args[2] === "string" ? args[2] : undefined;
          const written = (
            w.writeWikiRawSource as (
              name: string,
              content: string,
              profile?: string,
            ) => { relPath: string; size: number }
          )(displayName, conversion.result.markdown, profile);
          try {
            (
              w.appendWikiLog as (
                profile: string | undefined,
                kind: "ingest",
                title: string,
                body: string,
              ) => void
            )(
              profile,
              "ingest",
              displayName,
              `Converted via ${conversion.result.converter} (${conversion.result.markdown.length} bytes) → ${written.relPath}`,
            );
          } catch {
            // Log append is best-effort.
          }
          return {
            success: true,
            conversion,
            relPath: written.relPath,
            size: written.size,
          };
        } catch {
          return { success: false, error: "File conversion failed." };
        } finally {
          await staged.cleanup();
        }
      };
    // ── Auxiliary probes ──
    case "weknora-probe":
      return async (args: unknown[]) => {
        const wk = await importMain("./weknora-probe");
        const base =
          typeof args[0] === "string"
            ? (wk.normalizeWeknoraBaseUrl as (u: string) => string)(args[0] as string)
            : null;
        if (!base) return { reachable: false, reason: "no base URL" };
        return (wk.probeWeknora as (b: string) => Promise<unknown>)(base);
      };
    case "diagnose-ssh-connection":
      return async () => {
        const conn = (await importMain("./config")).getConnectionConfig as () => ConnMode;
        const c = conn();
        if (c.mode !== "ssh" || !c.ssh?.host) {
          return { ok: false, reason: "not in SSH mode" };
        }
        const sshr = await importMain("./ssh-tunnel");
        return (sshr.diagnoseSshConnection as (c: unknown) => Promise<unknown>)(c.ssh);
      };
    case "test-ssh-connection":
      return async () => {
        const conn = (await importMain("./config")).getConnectionConfig as () => ConnMode;
        const c = conn();
        if (c.mode !== "ssh" || !c.ssh?.host) {
          return { success: false, error: "not in SSH mode" };
        }
        const sshr = await importMain("./ssh-tunnel");
        return (sshr.testSshConnection as (c: unknown) => Promise<unknown>)(c.ssh);
      };
    case "get-desktop-bundled-skill-path":
      return async (args: unknown[]) => {
        const sk = await importMain("./skills");
        return (sk.getDesktopBundledSkillPath as (n: string) => string | null)(
          String(args[0] ?? ""),
        );
      };
    // ── Updater: no-op in a browser shell, but answer the contract ──
    // electron-updater has no meaning in a container. Answering with a clear
    // reason is better than notBridged, which made Settings look broken.
    case "check-for-updates":
      return async () => ({
        available: false,
        desktopOnly: true,
        reason: "auto-update applies to the packaged desktop build only",
      });
    case "download-update":
      return async () => ({
        success: false,
        desktopOnly: true,
        error: "auto-update applies to the packaged desktop build only",
      });
    case "install-update":
      return async () => ({
        success: false,
        desktopOnly: true,
        error: "auto-update applies to the packaged desktop build only",
      });
    // ── Remaining single-purpose channels ──
    case "adopt-hermes-home":
      return async (args: unknown[]) => {
        const inst = await importMain("./installer");
        const dir = String(args[0] ?? "");
        const { existsSync } = await import("fs");
        // Validate before adopting: an unvalidated override points HERMES_HOME
        // at an arbitrary directory, which every other read then trusts.
        if (!existsSync(dir) || !(inst.validateHermesHome as (d: string) => boolean)(dir)) {
          return { success: false, error: "not a valid Hermes home" };
        }
        (inst.setHermesHomeOverride as (h: string) => void)(dir);
        return { success: true, hermesHome: dir };
      };
    case "autoplan-build-briefs":
      return async (args: unknown[]) => {
        const plans = await importMain("./plans");
        const autoplan = await importMain("./autoplan");
        const id = String(args[0] ?? "");
        const plan = (plans.getPlan as (i: string) => unknown)(id);
        if (!plan) return { success: false, error: `Plan ${id} not found.` };
        return {
          success: true,
          groups: (autoplan.buildBriefsForPlan as (p: unknown) => unknown)(plan),
        };
      };
    case "decision-audit-path":
      // Mirrors the Electron helper: <hermesHome>/decisions.jsonl.
      return async () => {
        const { join } = await import("path");
        const { HERMES_HOME } = await importMain("./homer");
        return join(HERMES_HOME as string, "decisions.jsonl");
      };
    case "decision-prescreen-approval":
      return async (args: unknown[]) => {
        const dt = await importMain("./decision-triage");
        // preScreenApproval is a pure classifier; no side effects, safe to call.
        return {
          success: true,
          screen: (dt.preScreenApproval as (i: unknown) => unknown)(args[0] ?? {}),
        };
      };
    case "decision-triage-skill":
      // triageStagedSkill needs a `decide` UI callback that has no equivalent
      // in a stateless HTTP call. Answer honestly instead of faking a decision.
      return async () => ({
        success: false,
        desktopOnly: true,
        error: "skill triage needs an interactive decision; use the desktop build",
      });
    case "xerj-config-read":
      return async () => {
        const tools = await importMain("./managed-apps/tools");
        return (tools.readXerjPublicConfig as () => XerjPublicConfig)();
      };
    case "openviking-config-read":
      return async () => {
        const tools = await importMain("./managed-apps/tools");
        return (tools.readOpenVikingPublicConfig as () => unknown)();
      };
    case "openviking-config-save":
      return async (args: unknown[]) => {
        const tools = await importMain("./managed-apps/tools");
        const patch = (
          tools.validateOpenVikingConfigPatchInput as (v: unknown) => unknown
        )(args[0]);
        return (
          tools.saveOpenVikingPublicConfig as (v: unknown) => unknown
        )(patch);
      };
    case "openviking-config-probe":
      return async (args: unknown[]) => {
        const tools = await importMain("./managed-apps/tools");
        const rawUrl = typeof args[0] === "string" ? args[0] : null;
        const options =
          args[1] && typeof args[1] === "object" && !Array.isArray(args[1])
            ? (args[1] as { apiKey?: unknown })
            : {};
        const apiKey =
          typeof options.apiKey === "string" ? options.apiKey : null;
        return (
          tools.probeOpenVikingConfigured as (
            raw: string | null,
            opts: { apiKey?: string | null },
          ) => Promise<unknown>
        )(rawUrl, { apiKey });
      };
    case "xerj-probe-configured":
      return async (args: unknown[]) => {
        const options = validateXerjConfiguredProbeOptionsInput(args[1]);
        const tools = await importMain("./managed-apps/tools");
        return (tools.probeXerjConfigured as (
          rawBaseUrl: string | null,
          value: XerjConfiguredProbeOptions,
        ) => Promise<unknown>)(
          typeof args[0] === "string" ? args[0] : null,
          options,
        );
      };
    case "xerj-config-save":
      return async (args: unknown[]) => {
        const patch = validateXerjConfigPatchInput(args[0]);
        const tools = await importMain("./managed-apps/tools");
        return (tools.saveXerjPublicConfig as (
          value: XerjConfigPatch,
        ) => {
          ok: boolean;
          config?: XerjPublicConfig;
          error?: string;
        })(patch);
      };
    // ── Helix Foundry lifecycle stays inside Cubecloud Foundry ──
    case "helix-foundry-start":
    case "helix-foundry-stop":
      return async () => ({
        ok: false,
        desktopOnly: true,
        detail: "Foundry lifecycle requires the Cubecloud Foundry process with Docker access",
        error: "Foundry lifecycle requires the Cubecloud Foundry process with Docker access",
      });
    // ── Helix Foundry read surface (the panel's data plane) ──
    // Everything here goes through foundryGet with the site token the console
    // already reads off the secrets volume, so the renderer never sees a
    // credential. Read-only: connector creation and sync generation are
    // mutations that need their own explicit, acknowledged path.
    case "foundry-workspaces":
      return async () => {
        const mod = await importMain("./helix-foundry");
        const connection = await (
          mod.resolveFoundryReadConnection as () => Promise<FoundryReadConnection>
        )();
        if (!connection.ok) {
          return {
            ok: false,
            error:
              connection.error === "no-token"
                ? "no Foundry token available"
                : connection.error,
          };
        }
        return (
          mod.foundryWhoami as (
            t: string,
            o: unknown,
          ) => Promise<unknown>
        )(connection.token, {
          port: connection.port,
        });
      };
    case "foundry-ontologies":
    case "foundry-connector-kinds":
      return async (args: unknown[]) => {
        const mod = await importMain("./helix-foundry");
        const workspaceId = String(args[0] ?? "");
        if (!workspaceId) return { ok: false, error: "workspaceId is required" };
        const connection = await (
          mod.resolveFoundryReadConnection as () => Promise<FoundryReadConnection>
        )();
        if (!connection.ok) {
          return {
            ok: false,
            error:
              connection.error === "no-token"
                ? "no Foundry token available"
                : connection.error,
          };
        }
        const opts = { port: connection.port };
        if (channel === "foundry-connector-kinds") {
          return (mod.foundryConnectorKinds as (t: string, w: string, o: unknown) => Promise<unknown>)(
            connection.token,
            workspaceId,
            opts,
          );
        }
        return (mod.foundryListOntologies as (t: string, w: string, o: unknown) => Promise<unknown>)(
          connection.token,
          workspaceId,
          opts,
        );
      };
    // Generic read-through for any other documented GET, path-confined to /v1
    // so this cannot be turned into an arbitrary request.
    case "foundry-get":
      return async (args: unknown[]) => {
        const mod = await importMain("./helix-foundry");
        const path = String(args[0] ?? "");
        if (!path.startsWith("/v1/")) {
          return { ok: false, error: "path must start with /v1/" };
        }
        const connection = await (
          mod.resolveFoundryReadConnection as () => Promise<FoundryReadConnection>
        )();
        if (!connection.ok) {
          return {
            ok: false,
            error:
              connection.error === "no-token"
                ? "no Foundry token available"
                : connection.error,
          };
        }
        return (mod.foundryGet as (p: string, o: unknown) => Promise<unknown>)(path, {
          token: connection.token,
          port: connection.port,
        });
      };
    case "set-env":
      return async (args: unknown[]) => {
        const { setEnvValue } = await importMain("./config");
        (setEnvValue as (k: string, v: string, p?: string) => void)(
          String(args[0] ?? ""),
          String(args[1] ?? ""),
          typeof args[2] === "string" ? args[2] : undefined,
        );
        return true;
      };
    case "set-model-config":
      return async (args: unknown[]) => {
        const { setModelConfig } = await importMain("./config");
        (setModelConfig as (
          p: string,
          m: string,
          b: string,
          pr?: string,
        ) => void)(
          String(args[0] ?? ""),
          String(args[1] ?? ""),
          String(args[2] ?? ""),
          typeof args[3] === "string" ? args[3] : undefined,
        );
        return true;
      };
    case "set-active-profile":
      return async (args: unknown[]) => {
        const { setActiveProfile } = await importMain("./profiles");
        (setActiveProfile as (n: string) => void)(String(args[0] ?? ""));
        return true;
      };
    case "set-platform-enabled":
      return async (args: unknown[]) => {
        const { setPlatformEnabled } = await importMain("./config");
        (setPlatformEnabled as (
          p: string,
          e: boolean,
          pr?: string,
        ) => void)(
          String(args[0] ?? ""),
          Boolean(args[1]),
          typeof args[2] === "string" ? args[2] : undefined,
        );
        return true;
      };
    case "set-connection-config":
      return async (args: unknown[]) => {
        const config = await importMain("./config");
        const getConnectionConfig = config.getConnectionConfig as () => Record<
          string,
          unknown
        >;
        const setConnectionConfig = config.setConnectionConfig as (
          c: Record<string, unknown>,
        ) => void;
        const existing = getConnectionConfig();
        setConnectionConfig({
          ...existing,
          mode: (args[0] as string) ?? existing.mode,
          remoteUrl:
            args[1] === undefined ? existing.remoteUrl : String(args[1]),
          apiKey: args[2] === undefined ? existing.apiKey : String(args[2]),
        });
        return true;
      };
    case "set-ssh-config":
      return async (args: unknown[]) => {
        const config = await importMain("./config");
        const getConnectionConfig = config.getConnectionConfig as () => Record<
          string,
          unknown
        >;
        const setConnectionConfig = config.setConnectionConfig as (
          c: Record<string, unknown>,
        ) => void;
        const current = getConnectionConfig();
        setConnectionConfig({
          ...current,
          mode: "ssh",
          ssh: {
            host: String(args[0] ?? ""),
            port: Number(args[1] ?? 22),
            username: String(args[2] ?? ""),
            keyPath: String(args[3] ?? ""),
            remotePort: Number(args[4] ?? 0),
            localPort: Number(args[5] ?? 0),
          },
        });
        return true;
      };
    // ── Tier-B operator writes ──
    // Two of the contract's writes were reachable from the desktop but not
    // from the kernel. Both stay operator-gated: the provision fragment is a
    // dry run unless `write` is explicitly set, and a bundle promote is a POST
    // the workspace itself refuses on conflict (409) — the kernel never
    // silently overwrites. Without these, "set up the workspace from the
    // console" stops at reading a profile.
    case "workspace-provision-env":
      return async (args: unknown[]) => {
        const mod = await importMain("./cubecloud-agent-config");
        const buildProvisionEnv = mod.buildProvisionEnv as (
          input: Record<string, unknown>,
        ) => Promise<{ env: string; stamp: string }>;
        const writeProvisionEnv = mod.writeProvisionEnv as (
          path: string,
          result: { env: string; stamp: string },
        ) => Promise<{
          written: boolean;
          fingerprintedKeys: string[];
          error: string | null;
        }>;

        const input = (args[0] ?? {}) as Record<string, unknown>;
        const options = (args[1] ?? {}) as { write?: boolean; writePath?: string };
        const result = await buildProvisionEnv(input);
        if (!options.write) {
          return { ...result, written: false, fingerprintedKeys: [] };
        }
        // The gate: an explicit path is required. An empty one would write to
        // the kernel's cwd — outside the workspace's provision location, which
        // is exactly what the gate spec forbids. index.ts has the same hole;
        // here it is closed rather than mirrored.
        if (!options.writePath) {
          return {
            ...result,
            written: false,
            fingerprintedKeys: [],
            error: "writePath is required when write is set",
          };
        }
        const writeResult = await writeProvisionEnv(options.writePath, result);
        return { ...result, ...writeResult };
      };
    case "agent-bundle-promote":
      return async (args: unknown[]) => {
        const mod = await importMain("./agent-bundle-compiler");
        const promote = mod.promoteAgentBundle as (
          baseUrl: string,
          input: Record<string, unknown>,
          authHeaders?: Record<string, string> | null,
        ) => Promise<unknown>;
        const base = actionOrigin(args[0]);
        // The credential the console already holds must ride along, or an
        // auth-enabled workspace rejects the promote before it can answer 409.
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          b: string,
        ) => Promise<Record<string, string> | null>;
        const auth = await (authorizationHeader as (
          url: string,
        ) => Promise<Record<string, string> | null>)(base);
        return promote(base, (args[1] ?? {}) as Record<string, unknown>, auth);
      };
    // ── Tier-C support surfaces: Headroom ──
    // Six `kind: "manual"` channels the bridge left as `notBridged` stubs even
    // though `headroom.ts` already exports everything they need. Without them
    // the console could read a Headroom tile but never start it, query it, or
    // compress anything. Each mirrors the matching `ipcMain.handle` in
    // src/main/index.ts.
    case "headroom-get-config":
      return async () => {
        const m = await importMain("./headroom");
        const load = m.loadHeadroomConfig as (h: string) => Promise<HeadroomConfig>;
        const { HERMES_HOME: home } = await importMain("./homer");
        return load(home as string);
      };
    case "headroom-save-config":
      return async (args: unknown[]) => {
        const m = await importMain("./headroom");
        const save = m.saveHeadroomConfig as (
          h: string,
          p: Partial<HeadroomConfig>,
        ) => Promise<HeadroomConfig>;
        const { HERMES_HOME: home } = await importMain("./homer");
        return save(home as string, (args[0] ?? {}) as Partial<HeadroomConfig>);
      };
    case "headroom-ping":
      return async () => {
        const m = await importMain("./headroom");
        const load = m.loadHeadroomConfig as (h: string) => Promise<HeadroomConfig>;
        const ping = m.pingHeadroom as (
          c: Pick<HeadroomConfig, "baseUrl">,
        ) => Promise<HeadroomHealthStatus>;
        const { HERMES_HOME: home } = await importMain("./homer");
        return ping(await load(home as string));
      };
    case "headroom-compress":
      return async (args: unknown[]) => {
        const m = await importMain("./headroom");
        const load = m.loadHeadroomConfig as (h: string) => Promise<HeadroomConfig>;
        const compress = m.compressMessages as (
          c: HeadroomConfig,
          msgs: HeadroomMessage[],
          model?: string,
        ) => Promise<HeadroomCompressResult>;
        const { HERMES_HOME: home } = await importMain("./homer");
        const cfg = await load(home as string);
        return compress(
          cfg,
          (args[0] ?? []) as HeadroomMessage[],
          typeof args[1] === "string" ? args[1] : undefined,
        );
      };
    case "headroom-retrieve":
      return async (args: unknown[]) => {
        const m = await importMain("./headroom");
        const load = m.loadHeadroomConfig as (h: string) => Promise<HeadroomConfig>;
        const retrieve = m.retrieveOriginal as (
          c: HeadroomConfig,
          k: string,
        ) => Promise<HeadroomRetrieveResult>;
        const { HERMES_HOME: home } = await importMain("./homer");
        const cfg = await load(home as string);
        return retrieve(cfg, String(args[0] ?? ""));
      };
    case "headroom-stats":
      return async () => {
        const m = await importMain("./headroom");
        const load = m.loadHeadroomConfig as (h: string) => Promise<HeadroomConfig>;
        const stats = m.getHeadroomStats as (c: HeadroomConfig) => Promise<HeadroomStats>;
        const { HERMES_HOME: home } = await importMain("./homer");
        return stats(await load(home as string));
      };
    // ── Tier-C support surfaces: EverOS ──
    // The console could read an EverOS tile but never configure it. Each
    // handler mirrors src/main/index.ts, INCLUDING the caller-supplied `patch`
    // merge: an operator wants to test an unsaved endpoint before committing it,
    // so a patch is merged over the defaults for that one call — never written.
    case "everos-get-config":
      return async () => {
        const m = await importMain("./everos");
        const load = m.loadEverOsConfig as (h: string) => Promise<EverOsConfig>;
        const { HERMES_HOME: home } = await importMain("./homer");
        return load(home as string);
      };
    case "everos-save-config":
      return async (args: unknown[]) => {
        const m = await importMain("./everos");
        const save = m.saveEverOsConfig as (
          h: string,
          p: Partial<EverOsConfig>,
        ) => Promise<EverOsConfig>;
        const { HERMES_HOME: home } = await importMain("./homer");
        return save(home as string, (args[0] ?? {}) as Partial<EverOsConfig>);
      };
    case "everos-ping":
      return async (args: unknown[]) => {
        const m = await importMain("./everos");
        const defaults = m.DEFAULT_EVEROS_CONFIG as EverOsConfig;
        const load = m.loadEverOsConfig as (h: string) => Promise<EverOsConfig>;
        const ping = m.pingEverOs as (
          c: Pick<EverOsConfig, "baseUrl">,
        ) => Promise<EverOsHealthStatus>;
        const { HERMES_HOME: home } = await importMain("./homer");
        const patch = args[0] as Partial<EverOsConfig> | undefined;
        if (patch && Object.keys(patch).length > 0) {
          return ping({ ...defaults, ...patch });
        }
        return ping(await load(home as string));
      };
    case "everos-add-memory":
      return async (args: unknown[]) => {
        const m = await importMain("./everos");
        const defaults = m.DEFAULT_EVEROS_CONFIG as EverOsConfig;
        const load = m.loadEverOsConfig as (h: string) => Promise<EverOsConfig>;
        const add = m.addEverOsMemory as (
          c: EverOsConfig,
          msgs: EverOsMessageInput[],
        ) => Promise<EverOsAddResult>;
        const { HERMES_HOME: home } = await importMain("./homer");
        const patch = args[1] as Partial<EverOsConfig> | undefined;
        const cfg = patch ? { ...defaults, ...patch } : await load(home as string);
        return add(cfg, (args[0] ?? []) as EverOsMessageInput[]);
      };
    case "everos-search":
      return async (args: unknown[]) => {
        const m = await importMain("./everos");
        const defaults = m.DEFAULT_EVEROS_CONFIG as EverOsConfig;
        const load = m.loadEverOsConfig as (h: string) => Promise<EverOsConfig>;
        const search = m.searchEverOsMemory as (
          c: EverOsConfig,
          q: string,
          o?: { topK?: number; method?: EverOsConfig["retrieveMethod"] },
        ) => Promise<EverOsSearchResult>;
        const { HERMES_HOME: home } = await importMain("./homer");
        const patch = args[2] as Partial<EverOsConfig> | undefined;
        const cfg = patch ? { ...defaults, ...patch } : await load(home as string);
        return search(
          cfg,
          String(args[0] ?? ""),
          args[1] as { topK?: number; method?: EverOsConfig["retrieveMethod"] } | undefined,
        );
      };
    case "everos-list-recent":
      return async (args: unknown[]) => {
        const m = await importMain("./everos");
        const defaults = m.DEFAULT_EVEROS_CONFIG as EverOsConfig;
        const load = m.loadEverOsConfig as (h: string) => Promise<EverOsConfig>;
        const recent = m.listRecentEverOsMemory as (
          c: EverOsConfig,
          limit?: number,
        ) => Promise<EverOsRecentResult>;
        const { HERMES_HOME: home } = await importMain("./homer");
        const patch = args[1] as Partial<EverOsConfig> | undefined;
        const cfg = patch ? { ...defaults, ...patch } : await load(home as string);
        return recent(cfg, typeof args[0] === "number" ? args[0] : 20);
      };
    default:
      return null;
  }
}

const chatAborts = new Map<string, () => void>();

interface ChatBridgeHermes {
  sendMessage: (...a: unknown[]) => Promise<{
    abort: () => void;
    promise: Promise<{ response: string; sessionId?: string }>;
  }>;
  isRemoteMode: () => boolean;
  isGatewayRunning: () => boolean;
  startGateway: (p?: string) => unknown;
}

export interface GenericBridgeDependencies {
  loadHermes?: () => Promise<ChatBridgeHermes>;
}

function requireConsoleClientId(
  context?: ConsoleCapabilityContext,
): string {
  if (!context?.clientId) {
    throw new TypeError("console client context required");
  }
  return context.clientId;
}

/** send-message: the desktop's chat stream. Streams chunks to the
 *  chat-chunk / chat-reasoning-chunk / chat-tool-progress / chat-usage
 *  SSE channels and resolves with the full response (the invoke return
 *  value the renderer awaits). */
function chatSendHandler(
  pushSinks: PushSinks,
  dependencies: GenericBridgeDependencies,
) {
  return async (
    args: unknown[],
    context?: ConsoleCapabilityContext,
  ) => {
    const clientId = requireConsoleClientId(context);
    const message = String(args[0] ?? "");
    const profile = typeof args[1] === "string" ? args[1] : undefined;
    const resumeSessionId =
      typeof args[2] === "string" ? args[2] : undefined;
    const history = Array.isArray(args[3]) ? args[3] : undefined;
    const attachments = Array.isArray(args[4]) ? args[4] : undefined;
    const contextFolder =
      typeof args[5] === "string" ? args[5] : undefined;
    const hermes = dependencies.loadHermes
      ? await dependencies.loadHermes()
      : ((await importMain("./hermes")) as unknown as ChatBridgeHermes);
    if (!hermes.isRemoteMode() && !hermes.isGatewayRunning()) {
      hermes.startGateway(profile);
    }
    const handle = await hermes.sendMessage(
      message,
      {
        onChunk: (chunk: string) => {
          emitKernelEvent(pushSinks, "chat-chunk", chunk, clientId);
        },
        onReasoningChunk: (chunk: string) =>
          emitKernelEvent(
            pushSinks,
            "chat-reasoning-chunk",
            chunk,
            clientId,
          ),
        onDone: (sessionId: string) =>
          emitKernelEvent(
            pushSinks,
            "chat-done",
            sessionId || "",
            clientId,
          ),
        onError: (error: string) =>
          emitKernelEvent(pushSinks, "chat-error", error, clientId),
        onToolProgress: (tool: unknown) =>
          emitKernelEvent(
            pushSinks,
            "chat-tool-progress",
            tool,
            clientId,
          ),
        onUsage: (usage: unknown) =>
          emitKernelEvent(pushSinks, "chat-usage", usage, clientId),
      },
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
    );
    const abort = handle.abort;
    chatAborts.set(clientId, abort);
    try {
      return await handle.promise;
    } finally {
      if (chatAborts.get(clientId) === abort) {
        chatAborts.delete(clientId);
      }
    }
  };
}

/** Progress-streaming channels: forward InstallProgress to the
 *  install-progress SSE channel, return the invoke result. */
function progressHandler(channel: string, pushSinks: PushSinks) {
  return async (args: unknown[]) => {
    const emit = (progress: unknown): void =>
      emitKernelEvent(pushSinks, "install-progress", progress);
    try {
      switch (channel) {
        case "start-install": {
          const { runInstall } = (await importMain("./installer")) as {
            runInstall: (cb: (p: unknown) => void) => Promise<unknown>;
          };
          await runInstall(emit);
          return { success: true };
        }
        case "run-hermes-update": {
          const { runHermesUpdate } = (await importMain("./installer")) as {
            runHermesUpdate: (cb: (p: unknown) => void) => Promise<unknown>;
          };
          await runHermesUpdate(emit);
          return { success: true };
        }
        case "run-claw-migrate": {
          const { runClawMigrate } = (await importMain("./installer")) as {
            runClawMigrate: (cb: (p: unknown) => void) => Promise<unknown>;
          };
          await runClawMigrate(emit);
          return { success: true };
        }
        case "run-runtime-provider-action": {
          const { runRuntimeProviderAction } = (await importMain(
            "./runtime-provider-actions",
          )) as {
            runRuntimeProviderAction: (
              providerId: string,
              actionId: string,
              cb: (p: unknown) => void,
            ) => Promise<unknown>;
          };
          return await runRuntimeProviderAction(
            String(args[0] ?? ""),
            String(args[1] ?? ""),
            emit,
          );
        }
        default:
          return { success: false, error: `unhandled progress channel ${channel}` };
      }
    } catch (err) {
      return { success: false, error: (err as Error).message };
    }
  };
}

/** oauth-login: stream CLI output to the oauth-login-progress SSE
 *  channel (device-code detection stays desktop-side in the browser
 *  shell — the shim surfaces the raw stream). */
function oauthLoginHandler(pushSinks: PushSinks) {
  return async (args: unknown[]) => {
    const { runHermesAuthLogin } = (await importMain("./hermes-auth")) as {
      runHermesAuthLogin: (
        provider: string,
        onChunk: (c: string) => void,
        profile?: string,
      ) => Promise<unknown>;
    };
    return runHermesAuthLogin(
      String(args[0] ?? ""),
      (chunk: string) => emitKernelEvent(pushSinks, "oauth-login-progress", chunk),
      typeof args[1] === "string" ? args[1] : undefined,
    );
  };
}

// Lazy singletons (mirrors of the index.ts closures).
let swarmPromise: Promise<{
  listAgents: () => unknown;
  getMessages: () => unknown;
  createSubagent: (m: string) => unknown;
  terminate: (id: string) => unknown;
  clear: () => void;
}> | null = null;

function getSwarm() {
  if (!swarmPromise) {
    swarmPromise = import("@cubecloud/platform-core").then((pc) => {
      const stubRouter = {
        async *runTurn(sessionId: string, input: { message: string }) {
          yield { type: "text" as const, content: `subagent result: ${input.message}` };
          yield { type: "done" as const, sessionId };
        },
        getActiveProvider: () => "hermes",
        async close() {},
      };
      const mgr = (
        pc as {
          createSwarmManager: (r: unknown) => {
            listAgents: () => unknown;
            getMessages: () => unknown;
            createSubagent: (m: string) => unknown;
            terminate: (id: string) => unknown;
            clear: () => void;
          };
        }
      ).createSwarmManager(stubRouter);
      return mgr;
    });
  }
  return swarmPromise;
}

function swarmHandlers(channel: string) {
  return async (args: unknown[]) => {
    const mgr = await getSwarm();
    switch (channel) {
      case "list-swarm-agents":
        return mgr.listAgents();
      case "get-swarm-messages":
        return mgr.getMessages();
      case "create-swarm-subagent":
        return mgr.createSubagent(String(args[0] ?? ""));
      case "terminate-swarm-agent":
        return mgr.terminate(String(args[0] ?? ""));
      case "clear-swarm":
        mgr.clear();
        return { success: true };
      default:
        return null;
    }
  };
}

let vaultPromise: Promise<{
  listFiles: () => unknown;
  readFile: (n: string) => unknown;
  addFile: (n: string, c: string) => unknown;
  updateFile: (n: string, c: string) => unknown;
  deleteFile: (n: string) => unknown;
  search: (q: string) => unknown;
}> | null = null;

async function getVault() {
  if (!vaultPromise) {
    const [{ createFsKnowledgeVault }, { profileHome }] = await Promise.all([
      import("@cubecloud/platform-core"),
      importMain("./utils") as Promise<{ profileHome: () => string }>,
    ]);
    const { join } = await import("path");
    vaultPromise = Promise.resolve(
      createFsKnowledgeVault(join(profileHome(), "vault")) as never,
    );
  }
  return vaultPromise;
}

function vaultHandlers(channel: string) {
  return async (args: unknown[]) => {
    const vault = await getVault();
    switch (channel) {
      case "list-vault-files":
        return vault.listFiles();
      case "read-vault-file":
        return vault.readFile(String(args[0] ?? ""));
      case "add-vault-file":
        vault.addFile(String(args[0] ?? ""), String(args[1] ?? ""));
        return true;
      case "update-vault-file":
        return vault.updateFile(String(args[0] ?? ""), String(args[1] ?? ""));
      case "delete-vault-file":
        return vault.deleteFile(String(args[0] ?? ""));
      case "search-vault":
        return vault.search(String(args[0] ?? ""));
      default:
        return null;
    }
  };
}

let approvalPromise: Promise<{
  create: (i: unknown) => unknown;
  approve: (id: string) => unknown;
  deny: (id: string) => unknown;
  list: (all?: boolean) => unknown;
  hasPending: () => unknown;
}> | null = null;

function getApprovalInbox() {
  if (!approvalPromise) {
    approvalPromise = importMain("./steering-inbox").then(
      (m) =>
        (
          m as {
            createApprovalInbox: () => Record<string, never>;
          }
        ).createApprovalInbox() as never,
    );
  }
  return approvalPromise;
}

function approvalHandlers(channel: string) {
  return async (args: unknown[]) => {
    const inbox = await getApprovalInbox();
    switch (channel) {
      case "approval-create":
        return inbox.create(args[0]);
      case "approval-approve":
        return inbox.approve(String(args[0] ?? ""));
      case "approval-deny":
        return inbox.deny(String(args[0] ?? ""));
      case "approval-list":
        return inbox.list(Boolean(args[0]));
      case "approval-has-pending":
        return inbox.hasPending();
      default:
        return null;
    }
  };
}

function rendererConversionFailure(
  permanent?: boolean,
): DocumentConverterOutcome {
  return {
    success: false,
    error: "File conversion failed.",
    ...(permanent === undefined ? {} : { permanent }),
  };
}

function sanitizeRendererConversionOutcome(
  outcome: DocumentConverterOutcome,
): DocumentConverterOutcome {
  return outcome.success
    ? outcome
    : rendererConversionFailure(outcome.permanent);
}

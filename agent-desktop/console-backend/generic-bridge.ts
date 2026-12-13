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
import type { ServerResponse } from "http";
// These bindings keep the kernel's dynamic main-module imports typed. The
// XERJ boundary validator is the one runtime import shared with the desktop.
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
import type { FoundryReadConnection } from "../src/main/helix-foundry.ts";
import {
  validateXerjConfiguredProbeOptionsInput,
  validateXerjConfigPatchInput,
  type XerjConfiguredProbeOptions,
  type XerjConfigPatch,
  type XerjPublicConfig,
} from "../src/main/managed-apps/tools.ts";

const moduleDir = dirname(fileURLToPath(import.meta.url));
const srcMain = resolve(moduleDir, "..", "src", "main");

/** CJS resolution anchored at the kernel, used only for bare workspace
 *  specifiers (see `importMain`). */
const packageRequire = createRequire(import.meta.url);

/** Live push sinks (channel → SSE response), shared with server.ts. */
export type PushSinks = Map<string, ServerResponse>;

/** Kernel-side emit: the webContents.send analog. */
export function emitKernelEvent(
  pushSinks: PushSinks,
  channel: string,
  payload: unknown,
): void {
  const sink = pushSinks.get(channel);
  if (!sink) return;
  try {
    sink.write(`data: ${JSON.stringify(payload)}\n\n`);
  } catch {
    pushSinks.delete(channel);
  }
}

const DESKTOP_ONLY_SHAPE = {
  success: false,
  desktopOnly: true,
  error: "desktop-only capability (Electron API not available in the kernel)",
};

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
    const manual = manualHandler(entry.channel, pushSinks);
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
    const handler = manualHandler(channel, pushSinks);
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
): ((args: unknown[]) => Promise<unknown>) | null {
  switch (channel) {
    // ── Chat stream (the core push path) ──
    case "send-message":
      return chatSendHandler(pushSinks);
    // Version refresh: index.ts's handler has an SSH branch plus a
    // cache-busting `clearVersionCache()` the generic delegate path cannot
    // express (a delegate calls the module function directly). Without this
    // the channel fell through to the "no kernel bridge yet" envelope, so
    // the renderer stored an error OBJECT where `string | null` was
    // promised and `v.match(...)` threw on every refresh. The SSH branch
    // is dead in the container (no ssh config), so take the local path.
    case "refresh-hermes-version":
      return async () => {
        const { clearVersionCache, getHermesVersion } = await importMain(
          "./installer",
        );
        (clearVersionCache as () => void)();
        return (getHermesVersion as () => unknown)();
      };
    case "abort-chat":
      return async () => {
        if (chatAbort) {
          chatAbort();
          chatAbort = null;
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
    // The Electron originals read any path the renderer hands them, with no
    // confinement at all: readFile(filePath) and readdir(dirPath) go straight
    // to fs. In Electron the renderer is our own bundle, so that was already
    // loose but contained. The kernel listens on HTTP, so "read whatever path
    // the caller names" would be a file-disclosure primitive for anything that
    // reaches the port. These handlers therefore confine reads to an explicit
    // root list (CONSOLE_FS_ROOTS, defaulting to HERMES_HOME) and reject
    // anything that resolves outside it, symlinks included.
    case "read-file":
    case "read-directory":
    case "read-image-file":
      return async (args: unknown[]) => {
        const target = String(args[0] ?? "");
        if (!target) return null; // the renderer treats null as "could not load"
        const { realpath, stat, readFile: readFileAsync, readdir } = await import("fs/promises");
        const { extname } = await import("path");
        const { allowedFsRoots, isInsideRoots } = await import("./fs-roots");
        const roots = allowedFsRoots();
        let resolved: string;
        try {
          // realpath collapses `..` AND resolves symlinks, so a link planted
          // inside the root cannot be used to walk out of it.
          resolved = await realpath(target);
        } catch {
          return null;
        }
        if (!isInsideRoots(resolved, roots)) {
          console.warn("[kernel] blocked filesystem read outside CONSOLE_FS_ROOTS");
          return null;
        }
        if (channel === "read-directory") {
          const entries = await readdir(resolved, { withFileTypes: true });
          return entries
            .map((e) => ({ name: e.name, isDirectory: e.isDirectory() }))
            .sort((a, b) =>
              a.isDirectory === b.isDirectory
                ? a.name.localeCompare(b.name)
                : a.isDirectory
                  ? -1
                  : 1,
            );
        }
        const info = await stat(resolved);
        if (!info.isFile()) return null;
        if (channel === "read-image-file") {
          const buffer = await readFileAsync(resolved);
          const ext = extname(resolved).toLowerCase().slice(1);
          const mime =
            ext === "png" ? "image/png"
            : ext === "jpg" || ext === "jpeg" ? "image/jpeg"
            : ext === "gif" ? "image/gif"
            : ext === "webp" ? "image/webp"
            : ext === "svg" ? "image/svg+xml"
            : null;
          if (!mime) return null;
          return `data:${mime};base64,${buffer.toString("base64")}`;
        }
        const limit = typeof args[1] === "number" ? (args[1] as number) : 102400;
        const buffer = await readFileAsync(resolved);
        return {
          content: buffer.subarray(0, limit).toString("utf-8"),
          truncated: buffer.length > limit,
        };
      };
    // ── Workspace family ──
    // These reach the Cubecloud Agent control plane over HTTP with a bearer the
    // console already holds. Each one resolves its origin through
    // normalizeWorkspaceOrigin and attaches authorizationHeader(baseUrl), which
    // is the same credential path server.ts uses for its get-only seeds.
    case "workspace-probe":
      return async (args: unknown[]) => {
        const { normalizeWorkspaceOrigin } = await importMain("./cubecloud-agent-probe");
        const { probeCubecloudAgent } = await importMain("./cubecloud-agent-probe");
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          b: string,
        ) => Promise<Record<string, string> | null>;
        const base = (normalizeWorkspaceOrigin as (u: unknown) => string | null)(
          typeof args[0] === "string" ? args[0] : null,
        );
        if (!base) return { reachable: false, status: null, reason: "unreachable" };
        return (probeCubecloudAgent as (b: string, h: unknown) => Promise<unknown>)(
          base,
          await authorizationHeader(base),
        );
      };
    case "workspace-sessions-list":
    case "workspace-agents-list":
      return async (args: unknown[]) => {
        const { normalizeWorkspaceOrigin } = await importMain("./cubecloud-agent-probe");
        const { listWorkspaceSessions, listWorkspaceAgents } = await importMain(
          "./cubecloud-agent-sessions",
        );
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          b: string,
        ) => Promise<Record<string, string> | null>;
        const resolved = (normalizeWorkspaceOrigin as (u: unknown) => string | null)(
          typeof args[0] === "string" && args[0].trim() !== "" ? args[0] : null,
        );
        const base = resolved ?? (await defaultWorkspaceBase());
        const auth = base ? await authorizationHeader(base) : null;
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
    case "workspace-governance-surfaces":
    case "workspace-governance-elicitations":
    case "workspace-governance-resolve":
      return async (args: unknown[]) => {
        const { normalizeWorkspaceOrigin } = await importMain("./cubecloud-agent-probe");
        const gov = await importMain("./cubecloud-agent-governance");
        const client = await importMain("./workspace-client");
        const authorizationHeader = client.authorizationHeader as (
          b: string,
        ) => Promise<Record<string, string> | null>;
        const resolved = (normalizeWorkspaceOrigin as (u: unknown) => string | null)(
          typeof args[0] === "string" && args[0].trim() !== "" ? args[0] : null,
        );
        const base = resolved ?? (await defaultWorkspaceBase());
        const auth = base ? await authorizationHeader(base) : null;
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
        const action = String(args[3] ?? "");
        if (!elicitationId || !action) {
          return { success: false, error: "elicitationId and action are required" };
        }
        return (gov.resolveElicitation as (
          b: string,
          s: string,
          e: string,
          v: unknown,
          h: unknown,
        ) => Promise<unknown>)(
          base,
          sessionId,
          elicitationId,
          { action },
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
        const origin = (client.workspaceCredentialPath as () => string)();
        const cred = (client.readWorkspaceCredential as (o: string) => {
          origin?: string;
          expiresAt?: number;
          tokenType?: string;
        } | null)(String(args[0] ?? ""));
        return {
          success: true,
          storePath: origin,
          signedIn: Boolean(cred),
          expiresAt: cred?.expiresAt ?? null,
        };
      };
    case "workspace-credential-refresh":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        return (client.refreshWorkspaceCredential as (b: string) => Promise<unknown>)(
          String(args[0] ?? ""),
        );
      };
    case "workspace-credential-sign-out":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        (client.clearWorkspaceCredential as (o: string) => void)(String(args[0] ?? ""));
        return { success: true };
      };
    case "workspace-device-authorize":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        return (client.requestDeviceAuthorization as (b: string) => Promise<unknown>)(
          String(args[0] ?? ""),
        );
      };
    case "workspace-device-poll":
      return async (args: unknown[]) => {
        const client = await importMain("./workspace-client");
        return (client.pollForDeviceToken as (b: string, o: unknown) => Promise<unknown>)(
          String(args[0] ?? ""),
          { deviceCode: String(args[1] ?? ""), interval: Number(args[2] ?? 5) },
        );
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
        const source = String(args[0] ?? "");
        if (!source) return { success: false, error: "sourcePath is required" };
        const { realpath } = await import("fs/promises");
        const { allowedFsRoots, isInsideRoots } = await import("./fs-roots");
        let resolved: string;
        try {
          resolved = await realpath(source);
        } catch {
          return { success: false, error: "source not found" };
        }
        if (!isInsideRoots(resolved, allowedFsRoots())) {
          console.warn("[kernel] blocked wiki ingest outside CONSOLE_FS_ROOTS");
          return { success: false, error: "source is outside the allowed roots" };
        }
        const w = await importMain("./wiki");
        const m = await importMain("./converters");
        const converted = await (m.convertFileToMarkdown as (p: string) => Promise<string>)(
          resolved,
        );
        const target = (w.writeWikiRawSource as (n: string, c: string) => string)(
          resolved.split(/[\\/]/).pop() ?? "source.txt",
          converted,
        );
        try {
          (w.appendWikiLog as (e: unknown) => void)({
            action: "ingest",
            detail: target,
            at: new Date().toISOString(),
          });
        } catch {
          /* log append is best-effort */
        }
        return { success: true, path: target };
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
        const { normalizeWorkspaceOrigin, CUBECLOUD_AGENT_DEFAULT_URL } =
          await importMain("./cubecloud-agent-probe");
        const normalize = normalizeWorkspaceOrigin as (
          raw?: string | null,
        ) => string | null;
        const fallback = CUBECLOUD_AGENT_DEFAULT_URL as string;
        const base =
          normalize(typeof args[0] === "string" ? args[0] : null) ?? fallback;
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

// Lazy singletons (mirrors of the index.ts closures).
let chatAbort: (() => void) | null = null;

/** send-message: the desktop's chat stream. Streams chunks to the
 *  chat-chunk / chat-reasoning-chunk / chat-tool-progress / chat-usage
 *  SSE channels and resolves with the full response (the invoke return
 *  value the renderer awaits). */
function chatSendHandler(pushSinks: PushSinks) {
  return async (args: unknown[]) => {
    const message = String(args[0] ?? "");
    const profile = typeof args[1] === "string" ? args[1] : undefined;
    const resumeSessionId =
      typeof args[2] === "string" ? args[2] : undefined;
    const history = Array.isArray(args[3]) ? args[3] : undefined;
    const attachments = Array.isArray(args[4]) ? args[4] : undefined;
    const contextFolder =
      typeof args[5] === "string" ? args[5] : undefined;
    const hermes = (await importMain("./hermes")) as {
      sendMessage: (...a: unknown[]) => Promise<{
        abort: () => void;
        promise: Promise<{ response: string; sessionId?: string }>;
      }>;
      isRemoteMode: () => boolean;
      isGatewayRunning: () => boolean;
      startGateway: (p?: string) => unknown;
    };
    if (!hermes.isRemoteMode() && !hermes.isGatewayRunning()) {
      hermes.startGateway(profile);
    }
    let fullResponse = "";
    const handle = await hermes.sendMessage(
      message,
      {
        onChunk: (chunk: string) => {
          fullResponse += chunk;
          emitKernelEvent(pushSinks, "chat-chunk", chunk);
        },
        onReasoningChunk: (chunk: string) =>
          emitKernelEvent(pushSinks, "chat-reasoning-chunk", chunk),
        onDone: (sessionId: string) =>
          emitKernelEvent(pushSinks, "chat-done", sessionId || ""),
        onError: (error: string) =>
          emitKernelEvent(pushSinks, "chat-error", error),
        onToolProgress: (tool: unknown) =>
          emitKernelEvent(pushSinks, "chat-tool-progress", tool),
        onUsage: (usage: unknown) =>
          emitKernelEvent(pushSinks, "chat-usage", usage),
      },
      profile,
      resumeSessionId,
      history,
      attachments,
      contextFolder,
    );
    chatAbort = handle.abort;
    return handle.promise;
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

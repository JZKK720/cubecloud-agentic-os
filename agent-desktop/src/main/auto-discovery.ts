/**
 * V2.10.67 — Auto-discovery module.
 *
 * Scans localhost for running runtime gateways (Hermes) by probing known ports in parallel. Uses the existing
 * `diagnoseRemoteConnection()` function — no new probe logic.
 *
 * The scan is intentionally simple:
 *   - Localhost HTTP probes only (no Docker API, no LAN)
 *   - 3-second timeout per port
 *   - All ports probed in parallel
 *   - Results ranked: healthy > auth-required > unreachable
 *
 * Security: the scan never sends credentials. It only probes
 * /health and /api/health endpoints. If a gateway requires auth
 * (401/403), it's reported as "auth-required" so the renderer
 * can prompt for a token.
 */

import { diagnoseRemoteConnection } from "./hermes";
import { getConnectionConfig } from "./config";
import type { GatewayRuntimePresetId } from "../shared/gateway-runtime-presets";
import {
  DEFAULT_LOCAL_GATEWAY_PORT,
} from "../shared/runtime-defaults";

export interface DiscoveredRuntime {
  url: string;
  runtime: GatewayRuntimePresetId;
  healthy: boolean;
  authRequired: boolean;
  statusCode: number | null;
  latencyMs: number;
}

export interface AutoDiscoveryResult {
  scannedAt: string;
  discovered: DiscoveredRuntime[];
  healthyCount: number;
  authRequiredCount: number;
}

/** Ports to probe for each runtime type. */
const SCAN_TARGETS: Array<{
  runtime: GatewayRuntimePresetId;
  port: number;
}> = [
  // Hermes — multiple known ports (8642 default, 8789 container).
  //
  // 8644 is deliberately NOT probed. On a standard Hermes host it is the
  // *webhook* receiver: it answers `/health` with 200
  // ({"status":"ok","platform":"webhook"}) but `/v1/models` with 404, so
  // there is no OpenAI-compatible surface there. Because
  // `diagnoseRemoteConnection` treats any `/health` 200 as a healthy
  // gateway, probing it advertised `host.docker.internal:8644` as a live
  // Hermes runtime and the first real chat turn then failed with a
  // "runtime unreachable" banner. See tests/auto-discovery.test.ts.
  { runtime: "hermes", port: DEFAULT_LOCAL_GATEWAY_PORT },
  { runtime: "hermes", port: 8789 },
];

/**
 * The host portion to probe, without a port.
 *
 * A container's `127.0.0.1` is the container itself, so probing loopback
 * finds nothing even when the host's gateways are up — the Connect door
 * was container-blind. The chat path already solves this via
 * `CONSOLE_RUNTIME_BASE_URL` (see `getApiUrlWithEnvOverride()` in
 * `hermes.ts`); discovery must honour the same override.
 *
 * Only the host is taken from the override: each scan target supplies its
 * own port, so a value like `http://host.docker.internal:8642` must
 * contribute `host.docker.internal`, not `host.docker.internal:8642`.
 *
 * SSH mode remains explicit; remote HTTP follows the same process override
 * precedence as the turn path.
 */
function getScanHostOverride(): string | null {
  const override = (process.env.CONSOLE_RUNTIME_BASE_URL || "").trim();
  if (!override || !/^https?:\/\//i.test(override)) return null;
  if (getConnectionConfig().mode === "ssh") return null;
  try {
    const url = new URL(override);
    if (!url.hostname) return null;
    return `${url.protocol}//${url.hostname}`;
  } catch {
    return null;
  }
}

/**
 * Origins to probe. The override wins when set; loopback is always
 * included so an in-container gateway is still found, and dedupe keeps a
 * host that resolves to loopback from being scanned twice.
 */
function getScanOrigins(): string[] {
  const override = getScanHostOverride();
  const origins = override ? [override, "http://127.0.0.1"] : ["http://127.0.0.1"];
  return Array.from(new Set(origins));
}

/**
 * Scan localhost for running runtime gateways.
 * Probes all known ports in parallel, returns results sorted
 * by health (healthy first, then auth-required, then unreachable).
 */
export async function scanLocalhostRuntimes(): Promise<AutoDiscoveryResult> {
  const scannedAt = new Date().toISOString();
  const origins = getScanOrigins();
  const targets = origins.flatMap((origin) =>
    SCAN_TARGETS.map((target) => ({ origin, ...target })),
  );

  const probes = targets.map(async (target) => {
    const url = `${target.origin}:${target.port}`;
    const startedAt = Date.now();

    try {
      const diagnostic = await diagnoseRemoteConnection(
        url,
        target.runtime,
        undefined, // no token — we're just probing
      );

      const latencyMs = Date.now() - startedAt;

      return {
        url,
        runtime: diagnostic.runtime ?? target.runtime,
        healthy: diagnostic.ok,
        authRequired: diagnostic.code === "auth",
        statusCode: diagnostic.statusCode,
        latencyMs,
      } satisfies DiscoveredRuntime;
    } catch {
      return {
        url,
        runtime: target.runtime,
        healthy: false,
        authRequired: false,
        statusCode: null,
        latencyMs: Date.now() - startedAt,
      } satisfies DiscoveredRuntime;
    }
  });

  const results = await Promise.all(probes);

  // Sort: healthy first (by latency), then auth-required, then unreachable
  const discovered = results.sort((a, b) => {
    if (a.healthy && !b.healthy) return -1;
    if (!a.healthy && b.healthy) return 1;
    if (a.authRequired && !b.authRequired) return -1;
    if (!a.authRequired && b.authRequired) return 1;
    return a.latencyMs - b.latencyMs;
  });

  return {
    scannedAt,
    discovered,
    healthyCount: discovered.filter((d) => d.healthy).length,
    authRequiredCount: discovered.filter((d) => d.authRequired).length,
  };
}
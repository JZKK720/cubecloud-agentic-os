// tool-surface adapters — wraps the probe/sidecar modules for the
// remaining managed apps: openviking, weknora, gbrain, headroom,
// codegraph, agent-reach, graphify, browser-harness, laya.
//
// Writes: sidecar lifecycle in local mode only (headroom);
// everything else read-only (rule 3). Config blocks: "openviking",
// "weknora", "xerj", "headroom" (the blocks in
// MANAGED_APP_CONFIG_BLOCKS this file touches).
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import {
  allowsOpenVikingApiKey,
  normalizeOpenVikingBaseUrl,
  probeOpenViking,
  OPENVIKING_DEFAULT_URL,
  type OpenVikingProbeResult,
} from "../openviking-probe";
import {
  probeWeknora,
  type WeknoraProbeResult,
} from "../weknora-probe";
import { firstAnswering } from "./endpoint-candidates";
import { probeGbrain } from "../gbrain-probe";
import {
  loadHeadroomConfig,
  saveHeadroomConfig,
  pingHeadroom,
  getHeadroomStats,
  type HeadroomConfig,
} from "../headroom";
import {
  getHeadroomSidecarStatus,
  startHeadroomSidecar,
  stopHeadroomSidecar,
  restartHeadroomSidecar,
} from "../headroom-sidecar";
import { probeAgentReach } from "../agent-reach";
import {
  discoverGraphify,
  runGraphifyVersion,
} from "../graphify-probe";
import {
  discoverBrowserHarness,
  runBrowserHarnessDoctor,
} from "../browser-harness";
import { probeLaya } from "../laya-probe";
import {
  allowsXerjAuthorizationHeader,
  normalizeXerjBaseUrl,
  probeXerj,
  XERJ_DEFAULT_URL,
  type XerjProbeOptions,
  type XerjProbeResult,
} from "../xerj-probe";
import {
  getCodeGraphCliStatus,
  type CodeGraphCliStatus,
} from "../codegraph";
import { HERMES_HOME } from "../homer";
import { readAppBlock, writeAppBlock } from "./config-blocks";
import {
  syncLifecycleFacade,
  type ManagedApp,
  type ManagedAppConfigSchema,
  type ManagedAppDiscovery,
  type ManagedAppHealth,
  type ManagedAppInventory,
} from "./contract";

// ── openviking / weknora config blocks ────────────────────────────

export interface OpenVikingAppConfig extends Record<string, unknown> {
  baseUrl: string;
  apiKey: string | null;
}

export interface OpenVikingPublicConfig {
  baseUrl: string;
  apiKeyConfigured: boolean;
}

export interface OpenVikingConfigPatch {
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
}

export interface WeknoraAppConfig extends Record<string, unknown> {
  baseUrl: string;
  apiKey: string | null;
  tenantId: string | null;
}

export interface XerjAppConfig extends Record<string, unknown> {
  baseUrl: string;
  authHeader: string | null;
}

export interface XerjPublicConfig {
  baseUrl: string;
  authConfigured: boolean;
}

export interface XerjConfigPatch {
  baseUrl?: string;
  authHeader?: string;
  clearAuth?: boolean;
}

export type XerjConfiguredProbeOptions = XerjProbeOptions;

export function validateXerjConfiguredProbeOptionsInput(
  input: unknown,
): XerjConfiguredProbeOptions {
  if (input === undefined || input === null) return {};
  if (
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null)
  ) {
    throw new TypeError("XERJ probe options must be an object");
  }

  const options = input as Record<string, unknown>;
  if (
    Reflect.ownKeys(options).some(
      (key) => typeof key !== "string" || key !== "authHeader",
    )
  ) {
    throw new TypeError("XERJ probe options contains unsupported fields");
  }
  if (
    Object.prototype.hasOwnProperty.call(options, "authHeader") &&
    options.authHeader !== null &&
    typeof options.authHeader !== "string"
  ) {
    throw new TypeError("XERJ authorization header must be a string or null");
  }

  return Object.prototype.hasOwnProperty.call(options, "authHeader")
    ? { authHeader: options.authHeader as string | null }
    : {};
}

export function validateXerjConfigPatchInput(
  input: unknown,
): XerjConfigPatch {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null)
  ) {
    throw new TypeError("XERJ config patch must be an object");
  }

  const patch = input as Record<string, unknown>;
  const allowedFields = new Set(["baseUrl", "authHeader", "clearAuth"]);
  if (
    Reflect.ownKeys(patch).some(
      (key) => typeof key !== "string" || !allowedFields.has(key),
    )
  ) {
    throw new TypeError("XERJ config patch contains unsupported fields");
  }

  const validated: XerjConfigPatch = {};
  if (Object.prototype.hasOwnProperty.call(patch, "baseUrl")) {
    if (typeof patch.baseUrl !== "string") {
      throw new TypeError("XERJ base URL must be a string");
    }
    validated.baseUrl = patch.baseUrl;
  }
  if (Object.prototype.hasOwnProperty.call(patch, "authHeader")) {
    if (typeof patch.authHeader !== "string") {
      throw new TypeError("XERJ authorization header must be a string");
    }
    validated.authHeader = patch.authHeader;
  }
  if (Object.prototype.hasOwnProperty.call(patch, "clearAuth")) {
    if (typeof patch.clearAuth !== "boolean") {
      throw new TypeError("XERJ clearAuth must be a boolean");
    }
    validated.clearAuth = patch.clearAuth;
  }
  return validated;
}

export function loadOpenVikingAppConfig(): OpenVikingAppConfig {
  const block = readAppBlock<Partial<OpenVikingAppConfig>>("openviking");
  return {
    baseUrl: block?.baseUrl ?? OPENVIKING_DEFAULT_URL,
    apiKey: block?.apiKey ?? null,
  };
}

export function saveOpenVikingAppConfig(
  patch: Partial<OpenVikingAppConfig>,
): OpenVikingAppConfig | null {
  return writeAppBlock<OpenVikingAppConfig>("openviking", patch);
}

export function validateOpenVikingConfigPatchInput(
  input: unknown,
): OpenVikingConfigPatch {
  if (
    input === null ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    (Object.getPrototypeOf(input) !== Object.prototype &&
      Object.getPrototypeOf(input) !== null)
  ) {
    throw new TypeError("OpenViking config patch must be an object");
  }
  const patch = input as Record<string, unknown>;
  const allowedFields = new Set(["baseUrl", "apiKey", "clearApiKey"]);
  if (
    Reflect.ownKeys(patch).some(
      (key) => typeof key !== "string" || !allowedFields.has(key),
    )
  ) {
    throw new TypeError("OpenViking config patch contains unsupported fields");
  }
  const validated: OpenVikingConfigPatch = {};
  if (Object.prototype.hasOwnProperty.call(patch, "baseUrl")) {
    if (typeof patch.baseUrl !== "string") {
      throw new TypeError("OpenViking base URL must be a string");
    }
    validated.baseUrl = patch.baseUrl;
  }
  if (Object.prototype.hasOwnProperty.call(patch, "apiKey")) {
    if (typeof patch.apiKey !== "string") {
      throw new TypeError("OpenViking API key must be a string");
    }
    validated.apiKey = patch.apiKey;
  }
  if (Object.prototype.hasOwnProperty.call(patch, "clearApiKey")) {
    if (typeof patch.clearApiKey !== "boolean") {
      throw new TypeError("OpenViking clearApiKey must be a boolean");
    }
    validated.clearApiKey = patch.clearApiKey;
  }
  return validated;
}

function toOpenVikingPublicConfig(
  config: OpenVikingAppConfig,
): OpenVikingPublicConfig {
  return {
    baseUrl:
      normalizeOpenVikingBaseUrl(config.baseUrl) ?? OPENVIKING_DEFAULT_URL,
    apiKeyConfigured: Boolean(config.apiKey?.trim()),
  };
}

export function readOpenVikingPublicConfig(): OpenVikingPublicConfig {
  return toOpenVikingPublicConfig(loadOpenVikingAppConfig());
}

export function saveOpenVikingPublicConfig(
  patch: OpenVikingConfigPatch,
): { ok: boolean; config?: OpenVikingPublicConfig; error?: string } {
  const current = loadOpenVikingAppConfig();
  const currentBaseUrl =
    normalizeOpenVikingBaseUrl(current.baseUrl) ?? OPENVIKING_DEFAULT_URL;
  let baseUrl = currentBaseUrl;

  if (patch.baseUrl !== undefined) {
    const raw = patch.baseUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return { ok: false, error: "OpenViking base URL must be a valid http(s) origin" };
    }
    if (
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      raw.includes("?") ||
      raw.includes("#") ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      return {
        ok: false,
        error:
          "OpenViking base URL must be an origin without credentials, path, query, or fragment",
      };
    }
    const normalized = normalizeOpenVikingBaseUrl(raw);
    if (!normalized) {
      return { ok: false, error: "OpenViking base URL must be a valid http(s) origin" };
    }
    baseUrl = normalized;
  }

  const hasKeyReplacement = Object.prototype.hasOwnProperty.call(
    patch,
    "apiKey",
  );
  const replacingKey = hasKeyReplacement && Boolean(patch.apiKey?.trim());
  if (
    baseUrl !== currentBaseUrl &&
    Boolean(current.apiKey?.trim()) &&
    !replacingKey &&
    patch.clearApiKey !== true
  ) {
    return {
      ok: false,
      error:
        "OpenViking API key must be explicitly replaced or cleared when the base origin changes",
    };
  }

  let apiKey = current.apiKey?.trim() ? current.apiKey : null;
  if (patch.clearApiKey === true) {
    apiKey = null;
  } else if (hasKeyReplacement && patch.apiKey?.trim()) {
    apiKey = patch.apiKey.trim();
  }
  if (apiKey && !allowsOpenVikingApiKey(baseUrl)) {
    return {
      ok: false,
      error: "OpenViking API keys require HTTPS or a loopback HTTP origin",
    };
  }

  const saved = writeAppBlock<OpenVikingAppConfig>("openviking", {
    baseUrl,
    apiKey,
  });
  if (!saved) {
    return { ok: false, error: "Unable to save OpenViking config" };
  }
  return { ok: true, config: toOpenVikingPublicConfig(saved) };
}

/** Probe the saved endpoint (or one the operator just typed) with the saved
 *  key, or a replacement key that has not been persisted yet. The key is
 *  never echoed back. */
export async function probeOpenVikingConfigured(
  rawBaseUrl: string | null | undefined = null,
  options: { apiKey?: string | null } = {},
): Promise<OpenVikingProbeResult> {
  const config = loadOpenVikingAppConfig();
  const baseUrl =
    normalizeOpenVikingBaseUrl(rawBaseUrl ?? config.baseUrl) ??
    OPENVIKING_DEFAULT_URL;
  const replacement =
    typeof options.apiKey === "string" ? options.apiKey.trim() : "";
  const configuredBaseUrl = normalizeOpenVikingBaseUrl(config.baseUrl);
  const apiKey =
    replacement ||
    (configuredBaseUrl !== null && baseUrl === configuredBaseUrl
      ? config.apiKey
      : null);
  return probeOpenViking(baseUrl, { apiKey });
}

export function loadWeknoraAppConfig(): WeknoraAppConfig {
  const block = readAppBlock<Partial<WeknoraAppConfig>>("weknora");
  return {
    baseUrl: block?.baseUrl ?? "",
    apiKey: block?.apiKey ?? null,
    tenantId: block?.tenantId ?? null,
  };
}

export function saveWeknoraAppConfig(
  patch: Partial<WeknoraAppConfig>,
): WeknoraAppConfig | null {
  return writeAppBlock<WeknoraAppConfig>("weknora", patch);
}

export function loadXerjAppConfig(): XerjAppConfig {
  const block = readAppBlock<Partial<XerjAppConfig>>("xerj");
  return {
    baseUrl: block?.baseUrl ?? XERJ_DEFAULT_URL,
    authHeader: block?.authHeader ?? null,
  };
}

export function saveXerjAppConfig(
  patch: Partial<XerjAppConfig>,
): XerjAppConfig | null {
  return writeAppBlock<XerjAppConfig>("xerj", patch);
}

function toXerjPublicConfig(config: XerjAppConfig): XerjPublicConfig {
  return {
    baseUrl: normalizeXerjBaseUrl(config.baseUrl) ?? XERJ_DEFAULT_URL,
    authConfigured: Boolean(config.authHeader?.trim()),
  };
}

export function readXerjPublicConfig(): XerjPublicConfig {
  return toXerjPublicConfig(loadXerjAppConfig());
}

function redactXerjProbeResult(
  result: XerjProbeResult,
  secrets: Array<string | null | undefined>,
): XerjProbeResult {
  const values = [
    ...new Set(
      secrets.filter(
        (secret): secret is string =>
          typeof secret === "string" && secret.length > 0,
      ),
    ),
  ];
  if (values.length === 0) return result;

  const redact = (value: string): string =>
    values.reduce(
      (safe, secret) => safe.split(secret).join("[redacted]"),
      value,
    );
  const redactNullable = (value: string | null): string | null =>
    value === null ? null : redact(value);

  return {
    ...result,
    baseUrl: redact(result.baseUrl),
    version: redactNullable(result.version),
    clusterStatus: redactNullable(result.clusterStatus),
    indexCount: result.indexCount,
    authNote: redactNullable(result.authNote),
    error: redactNullable(result.error),
    scannedAt: redact(result.scannedAt),
  };
}

export async function probeXerjConfigured(
  rawBaseUrl: string | null | undefined,
  options: XerjConfiguredProbeOptions = {},
): Promise<XerjProbeResult> {
  const config = loadXerjAppConfig();
  const baseUrl =
    normalizeXerjBaseUrl(rawBaseUrl ?? config.baseUrl) ?? XERJ_DEFAULT_URL;
  const configuredBaseUrl = normalizeXerjBaseUrl(config.baseUrl);
  const hasReplacement = Object.prototype.hasOwnProperty.call(
    options,
    "authHeader",
  );
  const authHeader = hasReplacement
    ? (options.authHeader ?? null)
    : configuredBaseUrl !== null && baseUrl === configuredBaseUrl
      ? config.authHeader
      : null;

  const result = await probeXerj(baseUrl, { authHeader });
  return redactXerjProbeResult(result, [config.authHeader, authHeader]);
}

export function saveXerjPublicConfig(
  patch: XerjConfigPatch,
): { ok: boolean; config?: XerjPublicConfig; error?: string } {
  const current = loadXerjAppConfig();
  const currentBaseUrl =
    normalizeXerjBaseUrl(current.baseUrl) ?? XERJ_DEFAULT_URL;
  let baseUrl = currentBaseUrl;

  if (patch.baseUrl !== undefined) {
    if (typeof patch.baseUrl !== "string") {
      return { ok: false, error: "XERJ base URL must be a string" };
    }

    const rawBaseUrl = patch.baseUrl.trim();
    let parsed: URL;
    try {
      parsed = new URL(rawBaseUrl);
    } catch {
      return { ok: false, error: "XERJ base URL must be a valid http(s) origin" };
    }

    if (
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      rawBaseUrl.includes("?") ||
      rawBaseUrl.includes("#") ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      return {
        ok: false,
        error:
          "XERJ base URL must be an origin without credentials, path, query, or fragment",
      };
    }

    const normalized = normalizeXerjBaseUrl(rawBaseUrl);
    if (!normalized) {
      return { ok: false, error: "XERJ base URL must be a valid http(s) origin" };
    }
    baseUrl = normalized;
  }

  const hasAuthReplacement = Object.prototype.hasOwnProperty.call(
    patch,
    "authHeader",
  );
  if (
    baseUrl !== currentBaseUrl &&
    Boolean(current.authHeader?.trim()) &&
    !hasAuthReplacement &&
    patch.clearAuth !== true
  ) {
    return {
      ok: false,
      error:
        "XERJ authorization header must be explicitly replaced or cleared when the base origin changes",
    };
  }

  let authHeader = current.authHeader;
  if (patch.clearAuth === true) {
    authHeader = null;
  } else if (hasAuthReplacement) {
    if (typeof patch.authHeader !== "string") {
      return { ok: false, error: "XERJ authorization header must be a string" };
    }
    authHeader = patch.authHeader.trim() || null;
  }

  if (
    Boolean(authHeader?.trim()) &&
    !allowsXerjAuthorizationHeader(baseUrl)
  ) {
    return {
      ok: false,
      error:
        "XERJ authorization headers require HTTPS or a loopback HTTP origin",
    };
  }

  const saved = writeAppBlock<XerjAppConfig>("xerj", { baseUrl, authHeader });
  if (!saved) {
    return { ok: false, error: "Unable to save XERJ config" };
  }

  return { ok: true, config: toXerjPublicConfig(saved) };
}

// ── HTTP-probe adapters (openviking, weknora) ─────────────────────

/** Probe one endpoint. The adapters need to re-probe per candidate, so the
 *  factory takes this instead of a zero-arg closure: a closure would have
 *  already chosen the URL before the candidate rule could run. */
type EndpointProbe = (
  url: string,
) => Promise<OpenVikingProbeResult | WeknoraProbeResult>;

/** One failure line that always names what was tried.
 *
 *  WeKnora answers `invalid or missing WeKnora base URL` for an empty config,
 *  which left the card reading "WeKnora not reachable at " - a sentence that
 *  trails off and points nowhere. When there is no usable URL, say that instead
 *  of leaving a blank. */
function describeFailure(
  label: string,
  url: string,
  result: { error: string | null },
): string {
  const why = result.error ? ` - ${result.error}` : "";
  if (!url) return `${label} has no usable endpoint configured${why}`;
  return `${label} not reachable at ${url}${why}`;
}

function httpProbeApp(
  id: string,
  label: string,
  probe: EndpointProbe,
  loadConfig: () => { baseUrl: string; apiKey: string | null },
  block: "openviking" | "weknora",
): ManagedApp {
  /** Probe the configured endpoint, then the Docker host-gateway alias.
   *
   *  The kernel's `127.0.0.1` is the container's own, so a service the operator
   *  started on their machine answers only through `host.docker.internal`.
   *  Measured 2026-11-24: openviking live on the host, `localhost:1933` ->
   *  fetch failed, `host.docker.internal:1933` -> 200, while the card said
   *  "TypeError: fetch failed". See endpoint-candidates.ts. */
  const probeWithCandidates = () => {
    const cfg = loadConfig();
    return firstAnswering(
      cfg.baseUrl,
      (url) => probe(url),
      (r) => r.reachable,
    );
  };

  return {
    id,
    label,
    mode: "fabric-attach",

    async discover(): Promise<ManagedAppDiscovery> {
      const { result, url } = await probeWithCandidates();
      return {
        state: result.reachable ? "found" : "not-found",
        // Name the endpoint, always. "TypeError: fetch failed" tells an operator
        // nothing about which host was tried, and with a candidate list there
        // can be more than one.
        detail: result.reachable
          ? `${label} reachable at ${url}`
          : describeFailure(label, url, result),
        scannedAt: result.scannedAt,
      };
    },

    async health(): Promise<ManagedAppHealth> {
      const { result, url } = await probeWithCandidates();
      return {
        ok: result.reachable,
        capabilities: ["inventory", "config"],
        detail: result.reachable ? `reachable at ${url}` : describeFailure(label, url, result),
        raw: result,
        scannedAt: result.scannedAt,
      };
    },

    async inventory(): Promise<ManagedAppInventory> {
      const { result, url } = await probeWithCandidates();
      return {
        ok: result.reachable,
        // Report the URL that answered, so the caller is not told it came from
        // an address that never replied.
        data: { ...result, baseUrl: url },
        error: result.reachable ? null : describeFailure(label, url, result),
      };
    },

    lifecycle() {
      // fabric-attach: the console never spawns these services.
      return null;
    },

    configSchema(): ManagedAppConfigSchema {
      const cfg = loadConfig();
      const fields: ManagedAppConfigSchema["fields"] = [
        { key: "baseUrl", label: `${label} URL`, type: "string", current: cfg.baseUrl },
        { key: "apiKey", label: "API key", type: "secret", current: cfg.apiKey ? "(set)" : null },
      ];
      if (block === "weknora") {
        fields.push({
          key: "tenantId",
          label: "Tenant id",
          type: "string",
          current: (cfg as WeknoraAppConfig).tenantId,
        });
      }
      return { block, fields };
    },

    governance() {
      return null;
    },
  };
}

export function createOpenVikingApp(): ManagedApp {
  return httpProbeApp(
    "openviking",
    "OpenViking",
    (url) => {
      const cfg = loadOpenVikingAppConfig();
      return probeOpenViking(url, { apiKey: cfg.apiKey });
    },
    loadOpenVikingAppConfig,
    "openviking",
  );
}

export function createWeknoraApp(): ManagedApp {
  return httpProbeApp(
    "weknora",
    "WeKnora",
    (url) => {
      const cfg = loadWeknoraAppConfig();
      return probeWeknora(url, {
        apiKey: cfg.apiKey,
        tenantId: cfg.tenantId,
      });
    },
    loadWeknoraAppConfig,
    "weknora",
  );
}

export function createXerjApp(): ManagedApp {
  return {
    id: "xerj",
    label: "XERJ",
    mode: "fabric-attach",

    async discover(): Promise<ManagedAppDiscovery> {
      const cfg = loadXerjAppConfig();
      const result = await probeXerj(cfg.baseUrl, {
        authHeader: cfg.authHeader,
      });
      return {
        state: result.reachable ? "found" : "not-found",
        detail: result.reachable
          ? `XERJ reachable at ${result.baseUrl}`
          : (result.error ?? "XERJ not reachable"),
        scannedAt: result.scannedAt,
      };
    },

    async health(): Promise<ManagedAppHealth> {
      const cfg = loadXerjAppConfig();
      const result: XerjProbeResult = await probeXerj(cfg.baseUrl, {
        authHeader: cfg.authHeader,
      });
      return {
        ok: result.reachable,
        capabilities: ["inventory", "config"],
        detail: result.reachable
          ? `cluster ${result.clusterStatus ?? "unknown"}, indices ${result.indexCount ?? "?"}`
          : (result.error ?? "unreachable"),
        raw: result,
        scannedAt: result.scannedAt,
      };
    },

    async inventory(): Promise<ManagedAppInventory> {
      const cfg = loadXerjAppConfig();
      const result = await probeXerj(cfg.baseUrl, {
        authHeader: cfg.authHeader,
      });
      return {
        ok: result.reachable,
        data: result,
        error: result.reachable ? null : (result.error ?? "inventory unavailable"),
      };
    },

    lifecycle() {
      return null;
    },

    configSchema(): ManagedAppConfigSchema {
      const cfg = loadXerjAppConfig();
      return {
        block: "xerj",
        fields: [
          { key: "baseUrl", label: "XERJ URL", type: "string", current: cfg.baseUrl },
          {
            key: "authHeader",
            label: "Authorization header",
            type: "secret",
            current: cfg.authHeader ? "(set)" : null,
          },
        ],
      };
    },

    governance() {
      return null;
    },
  };
}

// ── CLI-probe adapters (gbrain, agent-reach, graphify,
//    browser-harness, laya, codegraph) ─────────────────────────────

/** Shared facade for one-shot CLI probes: discover/health/inventory
 *  all read the same probe result; lifecycle/config/governance are
 *  unsupported (the desktop never spawns these — the runtime agent
 *  invokes them). */
function cliProbeApp(
  id: string,
  label: string,
  probe: () => unknown,
  isInstalled: (result: unknown) => boolean,
): ManagedApp {
  return {
    id,
    label,
    mode: "fabric-attach",

    async discover(): Promise<ManagedAppDiscovery> {
      const result = probe();
      const installed = isInstalled(result);
      return {
        state: installed ? "found" : "not-found",
        detail: installed
          ? `${label} detected on PATH`
          : `${label} not installed`,
        scannedAt: new Date().toISOString(),
      };
    },

    async health(): Promise<ManagedAppHealth> {
      const result = probe();
      const installed = isInstalled(result);
      return {
        ok: installed,
        capabilities: ["inventory"],
        detail: installed
          ? `${label} probe ok`
          : `${label} not installed`,
        raw: result,
        scannedAt: new Date().toISOString(),
      };
    },

    async inventory(): Promise<ManagedAppInventory> {
      const result = probe();
      const installed = isInstalled(result);
      return {
        ok: installed,
        data: result,
        error: installed ? null : "not installed",
      };
    },

    lifecycle() {
      return null;
    },

    configSchema() {
      return null;
    },

    governance() {
      return null;
    },
  };
}

export function createGbrainApp(): ManagedApp {
  return cliProbeApp(
    "gbrain",
    "GBrain",
    () => probeGbrain(),
    (r) => (r as { installed: boolean }).installed === true,
  );
}

export function createAgentReachApp(): ManagedApp {
  return cliProbeApp(
    "agent-reach",
    "Agent Reach",
    () => probeAgentReach(),
    (r) => (r as { installed: boolean }).installed === true,
  );
}

export function createGraphifyApp(): ManagedApp {
  return cliProbeApp(
    "graphify",
    "Graphify",
    () => {
      const discovery = discoverGraphify();
      if (discovery.installed) {
        return { installed: true, discovery, version: runGraphifyVersion() };
      }
      return discovery;
    },
    (r) => (r as { installed: boolean }).installed === true,
  );
}

export function createBrowserHarnessApp(): ManagedApp {
  return cliProbeApp(
    "browser-harness",
    "Browser Harness",
    () => {
      const discovery = discoverBrowserHarness();
      if (discovery.installed) {
        return { installed: true, discovery, doctor: runBrowserHarnessDoctor() };
      }
      return discovery;
    },
    (r) => (r as { installed: boolean }).installed === true,
  );
}

/** The default `laya-serve` origin — the endpoint the DM1/DM2 decision
 *  slots actually call (`src/main/index.ts`, `src/main/hermes.ts`). Kept in
 *  sync with the `agent.laya_base_url` config default. */
const LAYA_DEFAULT_SERVE_URL = "http://127.0.0.1:8000";

/** Probe the `laya-serve` HTTP endpoint the decision slots depend on.
 *
 *  Capability honesty (rule 1): the `laya` CLI being on PATH says nothing
 *  about whether decisions will work — the slots speak HTTP. Without this
 *  check the operator sees a green row while every decision silently
 *  abstains (fail-open), which is the exact bug class rule 1 bans.
 *
 *  Never throws: any transport failure resolves to `{ reachable: false }`. */
async function probeLayaServe(): Promise<{ reachable: boolean; detail: string }> {
  const base =
    process.env.LAYA_BASE_URL?.replace(/\/+$/, "") ?? LAYA_DEFAULT_SERVE_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal });
    return res.ok
      ? { reachable: true, detail: `laya-serve ok at ${base}` }
      : { reachable: false, detail: `laya-serve HTTP ${res.status} at ${base}` };
  } catch (err) {
    return {
      reachable: false,
      detail: `laya-serve unreachable at ${base} (${String(err).slice(0, 80)})`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Laya's decision engine is a *local* HTTP server but the console must
 *  never spawn fabric services (rule 4) — so this adapter is fabric-attach
 *  with a null lifecycle, and its health folds in the serve probe. */
export function createLayaApp(): ManagedApp {
  const base = cliProbeApp(
    "laya",
    "Laya",
    () => probeLaya(),
    (r) => (r as { installed: boolean }).installed === true,
  );

  return {
    ...base,

    async discover(): Promise<ManagedAppDiscovery> {
      const cli = probeLaya();
      if (!cli.installed) {
        return {
          state: "not-found",
          detail: cli.summary,
          scannedAt: new Date().toISOString(),
        };
      }
      const serve = await probeLayaServe();
      return {
        state: serve.reachable ? "found" : "auth-required",
        detail: serve.detail,
        scannedAt: new Date().toISOString(),
      };
    },

    async health(): Promise<ManagedAppHealth> {
      const cli = probeLaya();
      const serve = await probeLayaServe();
      return {
        // Both halves matter: CLI present to run it, serve reachable for
        // the decision slots to have any effect.
        ok: cli.installed && serve.reachable,
        capabilities: ["inventory"],
        detail: serve.detail,
        raw: { cli, serve },
        scannedAt: new Date().toISOString(),
      };
    },
  };
}

export function createCodeGraphApp(): ManagedApp {
  return {
    id: "codegraph",
    label: "CodeGraph",
    mode: "fabric-attach",

    async discover(): Promise<ManagedAppDiscovery> {
      const status: CodeGraphCliStatus = await getCodeGraphCliStatus();
      return {
        state: status.installed ? "found" : "not-found",
        detail: status.installed
          ? `CodeGraph CLI ${status.version ?? ""} at ${status.command ?? "PATH"}`
          : (status.error ?? "CodeGraph CLI not installed"),
        scannedAt: new Date().toISOString(),
      };
    },

    async health(): Promise<ManagedAppHealth> {
      const status = await getCodeGraphCliStatus();
      return {
        ok: status.installed,
        capabilities: ["inventory"],
        detail: status.installed
          ? `CLI ${status.version ?? "unknown"}`
          : (status.error ?? "not installed"),
        raw: status,
        scannedAt: new Date().toISOString(),
      };
    },

    async inventory(): Promise<ManagedAppInventory> {
      const status = await getCodeGraphCliStatus();
      return {
        ok: status.installed,
        data: status,
        error: status.installed ? null : "not installed",
      };
    },

    lifecycle() {
      return null;
    },

    configSchema() {
      return null;
    },

    governance() {
      return null;
    },
  };
}

// ── sidecar adapters (headroom) — local-spawn lifecycle ──

export function createHeadroomApp(): ManagedApp {
  return {
    id: "headroom",
    label: "Headroom",
    mode: "local-spawn",

    async discover(): Promise<ManagedAppDiscovery> {
      const cfg = await loadHeadroomConfig(HERMES_HOME);
      const health = await pingHeadroom(cfg);
      return {
        state: health.reachable ? "found" : "not-found",
        detail: health.reachable
          ? `Headroom proxy at ${cfg.baseUrl}`
          : (health.detail ?? "Headroom proxy not reachable"),
        scannedAt: health.scannedAt,
      };
    },

    async health(): Promise<ManagedAppHealth> {
      const cfg = await loadHeadroomConfig(HERMES_HOME);
      const health = await pingHeadroom(cfg);
      const capabilities: ManagedAppHealth["capabilities"] = [
        "inventory",
        "lifecycle",
        "config",
      ];
      return {
        ok: health.reachable,
        capabilities,
        detail: health.reachable ? "proxy reachable" : (health.detail ?? "unreachable"),
        raw: health,
        scannedAt: health.scannedAt,
      };
    },

    async inventory(): Promise<ManagedAppInventory> {
      const cfg = await loadHeadroomConfig(HERMES_HOME);
      const stats = await getHeadroomStats(cfg);
      return {
        ok: stats.success,
        data: stats,
        error: stats.success ? null : (stats.error ?? "stats unavailable"),
      };
    },

    lifecycle() {
      return syncLifecycleFacade(
        () => getHeadroomSidecarStatus(),
        () => startHeadroomSidecar(),
        () => stopHeadroomSidecar(),
      );
    },

    configSchema(): ManagedAppConfigSchema {
      return {
        block: "headroom",
        fields: [
          { key: "baseUrl", label: "Proxy URL", type: "string", current: null },
          { key: "mode", label: "Mode (audit|optimize)", type: "string", current: null },
          { key: "enabled", label: "Enabled", type: "boolean", current: null },
          { key: "apiKey", label: "API key", type: "secret", current: null },
        ],
      };
    },

    governance() {
      return null;
    },
  };
}

/** Headroom config save passthrough (single-writer: headroom.ts). */
export async function saveHeadroomAppConfig(
  patch: Partial<HeadroomConfig>,
): Promise<HeadroomConfig> {
  return saveHeadroomConfig(HERMES_HOME, patch);
}

/** Restart passthroughs for the sidecar panels (bypass the crash cap
 *  — operator-correct behavior). */
export function restartHeadroomSidecarApp(): void {
  restartHeadroomSidecar();
}
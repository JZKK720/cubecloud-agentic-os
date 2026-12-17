// cubecloud-agent (AI Workspace) probe — stateless HTTP client against the
// workspace server's public endpoints.
//
// Scope is contract row A of
// `docs/plans/2026-10-06-cubecloud-agent-integration-plan.md`:
//   GET /health            → availability (required)
//   GET /v1/info           → identity/version (optional; older builds 404)
//   GET /v1/stack/status   → component statuses (optional; desktop extras)
//   controlManifest        → generated control-plane inventory (optional)
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.
//
// Like `everos.ts` and `gbrain-probe.ts`, this module never throws: callers
// (IPC handlers, renderer cards) get a stable `reachable` shape and render
// state from it.

import {
  WORKSPACE_PROBE_AUTHORIZATION_TIMEOUT_MS,
  WORKSPACE_PROBE_REQUEST_TIMEOUT_MS,
} from "../shared/workspace-probe-timing";
import {
  WORKSPACE_CONTRACT_FINGERPRINT,
  WORKSPACE_CONTRACT_OPENAPI_VERSION,
  WORKSPACE_CONTRACT_OPERATION_COUNT,
  workspaceOperationPath,
} from "../shared/workspace-contract.generated";
import {
  parseWorkspaceControlManifest,
  type WorkspaceContractDrift,
  type WorkspaceControlManifest,
} from "../shared/workspace-control";
/** Per-request timeout for one probe call. Re-exported for existing callers;
 *  the value lives in the shared timing contract so the caller's own wait
 *  budget can be derived from it rather than drifting (see
 *  `src/shared/workspace-probe-timing.ts` for the bug that motivated this). */
export const CUBECLOUD_AGENT_PROBE_TIMEOUT_MS =
  WORKSPACE_PROBE_REQUEST_TIMEOUT_MS;

/** The workspace origin used when no explicit URL is supplied.
 *
 *  Defaults to loopback (the desktop/dev shell is always same-machine).
 *  Containers override it with `CUBECLOUD_AGENT_URL` — an OPERATOR-set
 *  value (compose host-gateway `http://host.docker.internal:6767`, or a
 *  fabric service DNS name), not user input, so it is trusted here. The
 *  USER-entered path is still loopback-only via `normalizeWorkspaceOrigin`. */
export const CUBECLOUD_AGENT_DEFAULT_URL =
  process.env.CUBECLOUD_AGENT_URL?.trim() || "http://127.0.0.1:6767";

export const WORKSPACE_CONTROL_CONTRACT_UNSUPPORTED_ERROR =
  "workspace control contract is unsupported";
export const WORKSPACE_CONTROL_CONTRACT_MISMATCH_ERROR =
  "workspace control contract does not match this build";

export interface CubecloudAgentHealthBody {
  status: string | null;
  body: unknown;
}

export type WorkspaceManifestRefusal =
  | "unauthenticated"
  | "out_of_scope";

export interface CubecloudAgentProbeResult {
  /** True when `/health` returned 2xx or an HTTP 401/403 refusal. */
  reachable: boolean;
  /** True only when the target could not be reached over the network.
   *  An HTTP refusal or protocol/contract failure is live, not offline. */
  transportUnreachable: boolean;
  baseUrl: string;
  health: CubecloudAgentHealthBody;
  /** Exact 401/403 classification returned by `/health`. */
  healthRefusal: WorkspaceManifestRefusal | null;
  /** Exact HTTP status returned by `/health`, when observed. */
  healthStatus: number | null;
  /** Parsed `/v1/info` when available; null on 404/parse failure. */
  info: {
    name?: string;
    version?: string;
    auth?: unknown;
    [key: string]: unknown;
  } | null;
  /** True when `/v1/info` was REFUSED (401/403) rather than absent. A server
   *  that is up but will not identify itself is a different operator problem
   *  from a server that does not implement the route — and both leave `info`
   *  null, so the distinction has to be carried explicitly. */
  infoRefused?: boolean;
  /** True when `/v1/stack/status` was refused (401/403) rather than missing. */
  stackRefused?: boolean;
  /** Parsed `/v1/stack/status` when available; null on 404/parse failure. */
  stack: unknown;
  /** Parsed control manifest when the endpoint is supported and valid. */
  manifest: WorkspaceControlManifest | null;
  /** True when the manifest endpoint returned 401/403. */
  manifestRefused: boolean;
  /** Exact 401/403 classification, independent of credential-store state. */
  manifestRefusal: WorkspaceManifestRefusal | null;
  /** HTTP status returned by the control-manifest request, when observed. */
  manifestStatus: number | null;
  /** Whether the live allowlisted operation contract matches this build. */
  contractDrift: WorkspaceContractDrift;
  /** Human-readable error (network failure, bad JSON) or null. */
  error: string | null;
  scannedAt: string;
}

/** Accepts `127.0.0.1:6767`, `http://127.0.0.1:6767/`, `localhost:6767`.
 *  Loopback hosts only, http only (the hardened-webview allow-list class).
 *  Returns null for anything else — callers must not probe arbitrary
 *  origins from a user-entered string. */
export function normalizeWorkspaceOrigin(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const candidate = /^https?:\/\//i.test(raw.trim())
    ? raw.trim()
    : `http://${raw.trim()}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (
    host !== "localhost" &&
    host !== "127.0.0.1" &&
    host !== "::1" &&
    host !== "[::1]"
  ) {
    return null;
  }
  return `${url.protocol}//${url.host}`;
}

/** Normalize an operator-owned workspace origin. Unlike renderer input, this
 *  may name a container DNS host (for example host.docker.internal) or use
 *  HTTPS. It still reduces the value to an origin before credentials are
 *  looked up or a request is sent. */
export function normalizeTrustedWorkspaceOrigin(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const trimmed = raw.trim();
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return `${url.protocol}//${url.host}`;
}

export type WorkspaceActionTargetResolution =
  | {
      ok: true;
      baseUrl: string;
      source: "explicit" | "configured-default";
    }
  | {
      ok: false;
      baseUrl: "";
      source: "explicit" | "configured-default";
      error: string;
    };

export type WorkspaceProbeTargetResolution = WorkspaceActionTargetResolution;

/**
 * Resolve an action's workspace origin before credential lookup or network
 * I/O. An absent target pins to the already-trusted target resolution.
 * Explicit input may name loopback, or the exact normalized configured target
 * that the UI received from the probe. Any other explicit origin fails closed.
 */
export function resolveWorkspaceActionOrigin(
  rawUrl: unknown,
  configuredTarget: string,
): WorkspaceActionTargetResolution {
  const normalizedConfigured = normalizeTrustedWorkspaceOrigin(configuredTarget);
  if (rawUrl === undefined || rawUrl === null) {
    return normalizedConfigured
      ? {
          ok: true,
          baseUrl: normalizedConfigured,
          source: "configured-default",
        }
      : {
          ok: false,
          baseUrl: "",
          source: "configured-default",
          error: "invalid workspace target: configured default is not an HTTP(S) origin",
        };
  }

  const loopbackOrigin =
    typeof rawUrl === "string" ? normalizeWorkspaceOrigin(rawUrl) : null;
  if (loopbackOrigin) {
    return { ok: true, baseUrl: loopbackOrigin, source: "explicit" };
  }

  const trustedOrigin =
    typeof rawUrl === "string"
      ? normalizeTrustedWorkspaceOrigin(rawUrl)
      : null;
  return trustedOrigin !== null && trustedOrigin === normalizedConfigured
    ? { ok: true, baseUrl: trustedOrigin, source: "explicit" }
    : {
        ok: false,
        baseUrl: "",
        source: "explicit",
        error:
          "invalid workspace target: explicit origin must be loopback HTTP or exactly match the configured target",
      };
}

/** Backward-compatible probe name for callers that predate action pinning. */
export function resolveWorkspaceProbeTarget(
  rawUrl: unknown,
  configuredDefaultUrl: string = CUBECLOUD_AGENT_DEFAULT_URL,
): WorkspaceProbeTargetResolution {
  return resolveWorkspaceActionOrigin(rawUrl, configuredDefaultUrl);
}

async function fetchJson(
  baseUrl: string,
  path: string,
  timeoutMs: number,
  authHeaders?: Record<string, string> | null,
): Promise<{
  ok: boolean;
  status: number | null;
  body: unknown;
  error: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await withTimeoutRace(
      (async () => {
        const response = await fetch(`${baseUrl}${path}`, {
          method: "GET",
          signal: controller.signal,
          headers: { accept: "application/json", ...(authHeaders ?? {}) },
        });
        const isJson = (response.headers.get("content-type") ?? "").includes(
          "application/json",
        );
        let body: unknown = null;
        if (isJson) {
          try {
            body = await response.json();
          } catch (err) {
            return {
              ok: false,
              status: response.status,
              body: null,
              error: `invalid JSON from ${path}: ${String(err)}`,
            };
          }
        } else {
          body = await response.text().catch(() => null);
        }
        return { ok: response.ok, status: response.status, body, error: null };
      })(),
      timeoutMs,
    );
  } catch (err) {
    return { ok: false, status: null, body: null, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** A hanging body/never-settling response must not leak unhandled
 *  rejections or block the probe: race every response read against the
 *  timeout so the probe always returns. */
function withTimeoutRace<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout after ${timeoutMs}ms`)),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function classifyWorkspaceContractDrift(
  manifest: WorkspaceControlManifest | null,
): WorkspaceContractDrift {
  if (manifest === null) return "unsupported";
  return manifest.contract.openapi_hash === WORKSPACE_CONTRACT_FINGERPRINT &&
    manifest.contract.openapi_version === WORKSPACE_CONTRACT_OPENAPI_VERSION &&
    manifest.contract.operation_count === WORKSPACE_CONTRACT_OPERATION_COUNT
    ? "none"
    : "hash-mismatch";
}

export function workspaceControlContractFailureError(
  manifestStatus: number | null,
  transportError: string | null,
  contractDrift: WorkspaceContractDrift,
): string {
  if (manifestStatus === null) {
    return transportError ?? "workspace control manifest is unreachable";
  }
  if (manifestStatus === 401) {
    return "workspace control manifest requires authentication";
  }
  if (manifestStatus === 403) {
    return "workspace control manifest is outside delegated scope";
  }
  if (
    manifestStatus === 404 ||
    manifestStatus === 405 ||
    manifestStatus === 501
  ) {
    return WORKSPACE_CONTROL_CONTRACT_UNSUPPORTED_ERROR;
  }
  if (manifestStatus >= 200 && manifestStatus < 300) {
    return contractDrift === "hash-mismatch"
      ? WORKSPACE_CONTROL_CONTRACT_MISMATCH_ERROR
      : WORKSPACE_CONTROL_CONTRACT_UNSUPPORTED_ERROR;
  }
  return `workspace control manifest failed with HTTP ${manifestStatus}`;
}

export interface WorkspaceControlContractVerification {
  allowed: boolean;
  manifest: WorkspaceControlManifest | null;
  contractDrift: WorkspaceContractDrift;
  error: string | null;
}

/** Fail-closed preflight for workspace mutations. This deliberately reads
 *  only the generated control-manifest operation and never probes stack
 *  status or any unrelated endpoint. */
export async function verifyWorkspaceControlContract(
  baseUrl: string,
  authHeaders?: Record<string, string> | null,
): Promise<WorkspaceControlContractVerification> {
  const base = baseUrl.replace(/\/+$/, "");
  let manifest: WorkspaceControlManifest | null = null;
  const response = await fetchJson(
    base,
    workspaceOperationPath("controlManifest"),
    CUBECLOUD_AGENT_PROBE_TIMEOUT_MS,
    authHeaders,
  );
  manifest = response.ok ? parseWorkspaceControlManifest(response.body) : null;

  const contractDrift = classifyWorkspaceContractDrift(manifest);
  if (contractDrift === "none") {
    return { allowed: true, manifest, contractDrift, error: null };
  }
  return {
    allowed: false,
    manifest,
    contractDrift,
    error: workspaceControlContractFailureError(
      response.status,
      response.error,
      contractDrift,
    ),
  };
}

function invalidWorkspaceProbeResult(error: string): CubecloudAgentProbeResult {
  return {
    reachable: false,
    transportUnreachable: false,
    baseUrl: "",
    health: { status: null, body: null },
    healthRefusal: null,
    healthStatus: null,
    info: null,
    stack: null,
    manifest: null,
    manifestRefused: false,
    manifestRefusal: null,
    manifestStatus: null,
    contractDrift: "unsupported",
    error,
    scannedAt: new Date().toISOString(),
  };
}

/** Probe one exact, already-resolved workspace origin. */
export async function probeCubecloudAgentAtOrigin(
  baseUrl: string,
  authHeaders?: Record<string, string> | null,
): Promise<CubecloudAgentProbeResult> {
  const scannedAt = new Date().toISOString();

  const healthProbe = async (): Promise<CubecloudAgentProbeResult> => {
    const health = await fetchJson(
      baseUrl,
      workspaceOperationPath("health"),
      CUBECLOUD_AGENT_PROBE_TIMEOUT_MS,
      authHeaders,
    );

    const healthStatus =
      health.ok && health.body && typeof health.body === "object"
        ? ((health.body as { status?: string }).status ?? "ok")
        : null;
    const healthRefusal: WorkspaceManifestRefusal | null =
      health.status === 401
        ? "unauthenticated"
        : health.status === 403
          ? "out_of_scope"
          : null;

    if (!health.ok) {
      return {
        reachable: healthRefusal !== null,
        transportUnreachable: health.status === null,
        baseUrl,
        health: { status: null, body: health.body },
        healthRefusal,
        healthStatus: health.status,
        info: null,
        stack: null,
        manifest: null,
        manifestRefused: false,
        manifestRefusal: null,
        manifestStatus: null,
        contractDrift: "unsupported",
        error: health.error ?? `health HTTP ${health.status ?? "unreachable"}`,
        scannedAt,
      };
    }

    // Identity, stack, and control-manifest probes are opportunistic — a lot
    // of workspace builds answer only /health, which still counts as attached.
    // On auth-enabled multi-user servers they share the delegated credential.
    const [info, stack, manifest] = await Promise.all([
      fetchJson(
        baseUrl,
        workspaceOperationPath("info"),
        CUBECLOUD_AGENT_PROBE_TIMEOUT_MS,
        authHeaders,
      ),
      fetchJson(
        baseUrl,
        workspaceOperationPath("stackStatus"),
        CUBECLOUD_AGENT_PROBE_TIMEOUT_MS,
        authHeaders,
      ),
      fetchJson(
        baseUrl,
        workspaceOperationPath("controlManifest"),
        CUBECLOUD_AGENT_PROBE_TIMEOUT_MS,
        authHeaders,
      ),
    ]);

    const infoParsed =
      info.ok && info.body && typeof info.body === "object"
        ? (info.body as NonNullable<CubecloudAgentProbeResult["info"]>)
        : null;
    const stackParsed = stack.ok ? stack.body : null;
    const manifestParsed = manifest.ok
      ? parseWorkspaceControlManifest(manifest.body)
      : null;
    const contractDrift = classifyWorkspaceContractDrift(manifestParsed);

    // 401/403 means "refused", which is not the same as a 404 "not implemented".
    // Both leave info/stack null, so the distinction is carried explicitly —
    // otherwise a signed-out console on an auth-enabled server reports a bare
    // "Reachable" with no identity and no stack, and looks healthy.
    const refused = (status: number | null): boolean =>
      status === 401 || status === 403;
    const manifestRefusal: WorkspaceManifestRefusal | null =
      manifest.status === 401
        ? "unauthenticated"
        : manifest.status === 403
          ? "out_of_scope"
          : null;

    return {
      reachable: true,
      transportUnreachable: false,
      baseUrl,
      health: { status: healthStatus, body: health.body },
      healthRefusal,
      healthStatus: health.status,
      info: infoParsed,
      stack: stackParsed,
      manifest: manifestParsed,
      manifestRefused: manifestRefusal !== null,
      manifestRefusal,
      manifestStatus: manifest.status,
      infoRefused: refused(info.status),
      stackRefused: refused(stack.status),
      contractDrift,
      error: null,
      scannedAt,
    };
  };

  try {
    return await healthProbe();
  } catch (err) {
    // The per-request helper is expected to catch transport failures. Keep a
    // final shape for unexpected parser/implementation errors without
    // misclassifying them as an unreachable transport.
    return {
      reachable: false,
      transportUnreachable: false,
      baseUrl,
      health: { status: null, body: null },
      healthRefusal: null,
      healthStatus: null,
      info: null,
      stack: null,
      manifest: null,
      manifestRefused: false,
      manifestRefusal: null,
      manifestStatus: null,
      contractDrift: "unsupported",
      error: String(err),
      scannedAt,
    };
  }
}

/** Probe a renderer-compatible explicit origin or the configured trusted
 *  default. Auth-aware renderer callers should use
 *  `probeCubecloudAgentWithAuthorization` so resolution also precedes lookup. */
export async function probeCubecloudAgent(
  baseUrlInput?: string | null,
  authHeaders?: Record<string, string> | null,
): Promise<CubecloudAgentProbeResult> {
  const target = resolveWorkspaceActionOrigin(
    baseUrlInput,
    CUBECLOUD_AGENT_DEFAULT_URL,
  );
  return target.ok
    ? probeCubecloudAgentAtOrigin(target.baseUrl, authHeaders)
    : invalidWorkspaceProbeResult(target.error);
}

export type WorkspaceProbeAuthorizationLookup = (
  baseUrl: string,
) =>
  | Record<string, string>
  | null
  | Promise<Record<string, string> | null>;

/**
 * Renderer-facing probe entry point. Resolve exactly once, then use that same
 * origin for both credential selection and network I/O. */
export async function probeCubecloudAgentWithAuthorization(
  rawUrl: unknown,
  authorizationLookup: WorkspaceProbeAuthorizationLookup,
  configuredDefaultUrl: string = CUBECLOUD_AGENT_DEFAULT_URL,
): Promise<CubecloudAgentProbeResult> {
  const target = resolveWorkspaceActionOrigin(rawUrl, configuredDefaultUrl);
  if (!target.ok) return invalidWorkspaceProbeResult(target.error);

  let authHeaders: Record<string, string> | null = null;
  try {
    authHeaders = await withTimeoutRace(
      Promise.resolve(authorizationLookup(target.baseUrl)),
      WORKSPACE_PROBE_AUTHORIZATION_TIMEOUT_MS,
    );
  } catch {
    // Stored authorization is opportunistic for discovery. A stalled lookup
    // must not turn an open /health endpoint into a false offline result.
  }
  return probeCubecloudAgentAtOrigin(target.baseUrl, authHeaders);
}

// cubecloud-agent (AI Workspace) probe — stateless HTTP client against the
// workspace server's public endpoints.
//
// Scope is contract row A of
// `docs/plans/2026-10-06-cubecloud-agent-integration-plan.md`:
//   GET /health            → availability (required)
//   GET /v1/info           → identity/version (optional; older builds 404)
//   GET /v1/stack/status   → component statuses (optional; desktop extras)
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.
//
// Like `everos.ts` and `gbrain-probe.ts`, this module never throws: callers
// (IPC handlers, renderer cards) get a stable `reachable` shape and render
// state from it.

import {
  WORKSPACE_PROBE_INNER_BUDGET_MS,
  WORKSPACE_PROBE_REQUEST_TIMEOUT_MS,
} from "../shared/workspace-probe-timing";
/** Per-request timeout for one probe call. Re-exported for existing callers;
 *  the value lives in the shared timing contract so the caller's own wait
 *  budget can be derived from it rather than drifting (see
 *  `src/shared/workspace-probe-timing.ts` for the bug that motivated this). */
export const CUBECLOUD_AGENT_PROBE_TIMEOUT_MS = WORKSPACE_PROBE_REQUEST_TIMEOUT_MS;

/** The workspace origin used when no explicit URL is supplied.
 *
 *  Defaults to loopback (the desktop/dev shell is always same-machine).
 *  Containers override it with `CUBECLOUD_AGENT_URL` — an OPERATOR-set
 *  value (compose host-gateway `http://host.docker.internal:6767`, or a
 *  fabric service DNS name), not user input, so it is trusted here. The
 *  USER-entered path is still loopback-only via `normalizeWorkspaceOrigin`. */
export const CUBECLOUD_AGENT_DEFAULT_URL =
  process.env.CUBECLOUD_AGENT_URL?.trim() || "http://127.0.0.1:6767";

export interface CubecloudAgentHealthBody {
  status: string | null;
  body: unknown;
}

export interface CubecloudAgentProbeResult {
  /** True only when `/health` returned a 2xx response. */
  reachable: boolean;
  baseUrl: string;
  health: CubecloudAgentHealthBody;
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
  /** Human-readable error (network failure, bad JSON) or null. */
  error: string | null;
  scannedAt: string;
}

/** Accepts `127.0.0.1:6767`, `http://127.0.0.1:6767/`, `localhost:6767`.
 *  Loopback hosts only, http only (the hardened-webview allow-list class).
 *  Returns null for anything else — callers must not probe arbitrary
 *  origins from a user-entered string. */
export function normalizeWorkspaceOrigin(raw: string | null | undefined): string | null {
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

async function fetchJson(
  baseUrl: string,
  path: string,
  timeoutMs: number,
  authHeaders?: Record<string, string> | null,
): Promise<{ ok: boolean; status: number | null; body: unknown; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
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
  } catch (err) {
    return { ok: false, status: null, body: null, error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** A hanging body/never-settling response must not leak unhandled
 *  rejections or block the probe: race every response read against the
 *  timeout so the probe always returns. */
function withTimeoutRace<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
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

/** Probe the AI Workspace server. Never throws. `baseUrl` must already be
 *  normalized (see `normalizeWorkspaceOrigin`) or defaults to loopback. */
export async function probeCubecloudAgent(
  baseUrlInput?: string | null,
  authHeaders?: Record<string, string> | null,
): Promise<CubecloudAgentProbeResult> {
  const baseUrl =
    normalizeWorkspaceOrigin(baseUrlInput ?? undefined) ??
    CUBECLOUD_AGENT_DEFAULT_URL;

  const scannedAt = new Date().toISOString();

  const healthProbe = async (): Promise<CubecloudAgentProbeResult> => {
    const health = await fetchJson(
      baseUrl,
      "/health",
      CUBECLOUD_AGENT_PROBE_TIMEOUT_MS,
      authHeaders,
    );

    const healthStatus =
      health.ok && health.body && typeof health.body === "object"
        ? ((health.body as { status?: string }).status ?? "ok")
        : null;

    if (!health.ok) {
      return {
        reachable: false,
        baseUrl,
        health: { status: null, body: null },
        info: null,
        stack: null,
        error: health.error ?? `health HTTP ${health.status ?? "unreachable"}`,
        scannedAt,
      };
    }

    // /v1/info and /v1/stack/status are opportunistic — a lot of workspace
    // builds answer only /health, which still counts as attached. On an
    // auth-enabled multi-user server both sit behind the delegated-scope
    // boundary (§10.2), so they are requested with the same credential.
    const [info, stack] = await Promise.all([
      fetchJson(baseUrl, "/v1/info", CUBECLOUD_AGENT_PROBE_TIMEOUT_MS, authHeaders),
      fetchJson(baseUrl, "/v1/stack/status", CUBECLOUD_AGENT_PROBE_TIMEOUT_MS, authHeaders),
    ]);

    const infoParsed =
      info.ok && info.body && typeof info.body === "object"
        ? (info.body as NonNullable<CubecloudAgentProbeResult["info"]>)
        : null;
    const stackParsed = stack.ok ? stack.body : null;

    // 401/403 means "refused", which is not the same as a 404 "not implemented".
    // Both leave info/stack null, so the distinction is carried explicitly —
    // otherwise a signed-out console on an auth-enabled server reports a bare
    // "Reachable" with no identity and no stack, and looks healthy.
    const refused = (status: number | null): boolean => status === 401 || status === 403;

    return {
      reachable: true,
      baseUrl,
      health: { status: healthStatus, body: health.body },
      info: infoParsed,
      stack: stackParsed,
      infoRefused: refused(info.status),
      stackRefused: refused(stack.status),
      error: null,
      scannedAt,
    };
  };

  try {
    return await withTimeoutRace(
      healthProbe(),
      // The probe's own worst-case budget. Derived from the shared contract
      // so it can never again exceed the caller's wait (the bug that made a
      // healthy workspace render as "not found").
      WORKSPACE_PROBE_INNER_BUDGET_MS,
    );
  } catch (err) {
    // Unreachable via race timeout too — degrade gracefully.
    return {
      reachable: false,
      baseUrl,
      health: { status: null, body: null },
      info: null,
      stack: null,
      error: String(err),
      scannedAt,
    };
  }
}
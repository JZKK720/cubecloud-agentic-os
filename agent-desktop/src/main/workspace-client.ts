// workspace-client.ts — the desktop's half of RFC 8628 (OAuth 2.0 Device
// Authorization Grant) against a multi-user AI Workspace.
//
// Why this module exists. `workspace-target.ts` answers *which* workspace the
// desktop talks to; this one answers *as whom*. With a single operator on
// loopback the answer was "nobody — no auth". A remote target with multiple
// users has no such luxury: the workspace's `UnifiedAuthProvider` accepts
// either a proxy-injected `X-Forwarded-Email` header, an OIDC cookie, or an
// accounts cookie — none of which a desktop client can *hold*. The only
// browserless primitive the workspace ships is the device grant, so this is
// its client half (design doc §10, `docs/plans/2026-10-15-workspace-control-plane-design.md`).
//
// Three properties are load-bearing, and each has a test that fails loudly if
// it regresses:
//
//   1. The refresh token rotates on every use AND the server revokes the whole
//      grant if an old one is replayed. So the rotated token is written to
//      disk *before* the refresh call is reported as successful. A client that
//      holds it in memory only bricks itself on the next restart.
//   2. Credentials are keyed by ORIGIN. Handing one server's bearer token to
//      another is the multi-user data-leak shape; `authorizationHeader()`
//      returns null rather than falling back to "any token we have".
//   3. A 403 (outside `_DELEGATED_ALLOWED_PREFIXES`) is classified separately
//      from a 401 (no credential). The first is a scope boundary the operator
//      must be told about; rendering it as an empty list is the silent-failure
//      mode the design doc calls out by name.
//
// Storage: `<HERMES_HOME>/desktop/workspace-credentials.json`, sibling of
// `sessions.json`. Deliberately NOT `desktop.json` — that file is renderer-
// reachable settings, and a refresh token is not a setting. File mode 0o600 on
// POSIX; Windows relies on the per-user `%LOCALAPPDATA%` ACL, matching what the
// rest of the main process already does (`askpass.ts` uses the same posture).
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { chmodSync, readFileSync } from "fs";
import { join } from "path";
import { profileHome, getActiveProfileNameSync, safeWriteFile } from "./utils";

/** RFC 8628 §3.5 default. Polling faster than this trips the server's
 *  sliding-window rate limiter and earns a `slow_down`. */
const DEFAULT_POLL_INTERVAL_SECONDS = 5;

/** RFC 8628 §3.5: on `slow_down`, extend the interval by at least 5s. */
const SLOW_DOWN_INCREMENT_MS = 5_000;

/** Refresh this long before expiry so a slow request cannot 401 mid-flight. */
const REFRESH_SKEW_MS = 60_000;

const CLIENT_ID = "cubecloud-agent-desktop";

/** Header the workspace enforces when `CUBECLOUD_DEVICE_CLIENT_SECRET` is set
 *  (`device_auth.py::_CLIENT_SECRET_HEADER`). Empty string when unset, in
 *  which case the server leaves its client endpoints public. */
const CLIENT_SECRET_HEADER = "X-Agent-Meow-Client-Secret";

/** Env var carrying the client secret on the DESKTOP side, matching the
 *  workspace's own `CUBECLOUD_DEVICE_CLIENT_SECRET` (design doc §10.3 item 6).
 *  When unset the workspace leaves its device endpoints public, which is
 *  tolerable only for a fixed operator target — never for the user-supplied
 *  remote URL this slice enables. */
const CLIENT_SECRET_ENV = "CUBECLOUD_DEVICE_CLIENT_SECRET";

const REQUEST_TIMEOUT_MS = 15_000;

type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<Response>;

export interface WorkspaceCredential {
  origin: string;
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
  tokenType: string;
}

interface CredentialStore {
  version: 1;
  grants: Record<string, WorkspaceCredential>;
}

/** Why an operation failed. Every value is actionable by a different UI
 *  affordance, which is why this is an enum and not a boolean. */
export type WorkspaceClientFailure =
  | "unreachable"
  | "invalid_client"
  | "authorization_pending"
  | "slow_down"
  | "access_denied"
  | "expired_token"
  | "invalid_grant"
  | "no_credential"
  | "malformed_response";

export interface DeviceAuthorization {
  success: boolean;
  deviceCode: string | null;
  userCode: string | null;
  verificationUri: string | null;
  verificationUriComplete: string | null;
  expiresIn: number;
  interval: number;
  reason?: WorkspaceClientFailure;
  error?: string;
}

export interface DevicePollResult {
  success: boolean;
  polls: number;
  credential: WorkspaceCredential | null;
  reason?: WorkspaceClientFailure;
  error?: string;
}

export interface RefreshResult {
  success: boolean;
  credential: WorkspaceCredential | null;
  reason?: WorkspaceClientFailure;
  error?: string;
}

export interface WorkspaceClientDeps {
  fetchImpl?: FetchLike;
  clientSecret?: string;
  /** Injected clock — tests drive expiry without waiting. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Response classification shared by every console read. */
export type WorkspaceResponseClass =
  | "ok"
  | "unauthenticated"
  | "out_of_scope"
  | "unsupported"
  | "server_error"
  | "unreachable";

// ── Credential store ───────────────────────────────────────────────────

/** Path of the credential file for the active profile. Exported so a test
 *  can assert containment (outside `desktop.json`, inside `HERMES_HOME`). */
export function workspaceCredentialPath(): string {
  return join(
    profileHome(getActiveProfileNameSync()),
    "desktop",
    "workspace-credentials.json",
  );
}

/** Canonicalize an origin for keying. A trailing slash must not create a
 *  second entry that the lookup then fails to find. */
function normalizeOrigin(origin: string): string {
  try {
    const url = new URL(origin);
    return `${url.protocol}//${url.host}`;
  } catch {
    return origin.replace(/\/+$/, "");
  }
}

function readStore(): CredentialStore {
  try {
    const raw = readFileSync(workspaceCredentialPath(), "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { version: 1, grants: {} };
    const grants = (parsed as { grants?: unknown }).grants;
    if (typeof grants !== "object" || grants === null) return { version: 1, grants: {} };
    return { version: 1, grants: grants as Record<string, WorkspaceCredential> };
  } catch {
    return { version: 1, grants: {} };
  }
}

function writeStore(store: CredentialStore): void {
  const file = workspaceCredentialPath();
  safeWriteFile(file, JSON.stringify(store, null, 2));
  try {
    // No-op on Windows, where the per-user profile directory ACL is the
    // protection; meaningful on POSIX, where the default umask would leave
    // the refresh token world-readable.
    chmodSync(file, 0o600);
  } catch {
    // best-effort hardening only
  }
}

/** Read the credential for one origin, or null. Never falls back to a
 *  credential belonging to a different origin. */
export function readWorkspaceCredential(origin: string): WorkspaceCredential | null {
  const entry = readStore().grants[normalizeOrigin(origin)];
  return entry && typeof entry.refreshToken === "string" ? entry : null;
}

export function writeWorkspaceCredential(credential: WorkspaceCredential): void {
  const store = readStore();
  const key = normalizeOrigin(credential.origin);
  store.grants[key] = { ...credential, origin: key };
  writeStore(store);
}

export function clearWorkspaceCredential(origin: string): void {
  const store = readStore();
  delete store.grants[normalizeOrigin(origin)];
  writeStore(store);
}

/** Origins the desktop currently holds a credential for. */
export function listWorkspaceCredentialOrigins(): string[] {
  return Object.keys(readStore().grants);
}

// ── Transport helpers ──────────────────────────────────────────────────

async function requestJson(
  fetchImpl: FetchLike,
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<
  | { kind: "response"; status: number; body: unknown }
  | { kind: "error"; error: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, init);
    let body: unknown = null;
    const text = await response.text().catch(() => "");
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { kind: "response", status: response.status, body };
  } catch (err) {
    return { kind: "error", error: String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** RFC 6749 error code out of a JSON body, if present. */
function oauthError(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as Record<string, unknown>).error;
  return typeof value === "string" && value ? value : null;
}

function formEncode(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

function clientHeaders(
  clientSecret: string | undefined,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  // An explicit dependency wins (tests); otherwise the operator's env var.
  const secret = clientSecret ?? process.env[CLIENT_SECRET_ENV]?.trim() ?? "";
  if (secret) headers[CLIENT_SECRET_HEADER] = secret;
  return headers;
}

function trimmedOrigin(baseUrl: string): string {
  return normalizeOrigin(baseUrl);
}

// ── Device flow ─────────────────────────────────────────────────────────

export async function requestDeviceAuthorization(
  baseUrl: string,
  deps: WorkspaceClientDeps = {},
): Promise<DeviceAuthorization> {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const origin = trimmedOrigin(baseUrl);

  const result = await requestJson(fetchImpl, `${origin}/oauth/device/authorize`, {
    method: "POST",
    headers: clientHeaders(deps.clientSecret, { "content-type": "application/json" }),
    body: JSON.stringify({ client_id: CLIENT_ID }),
  });

  const failure = (
    reason: WorkspaceClientFailure,
    error?: string,
  ): DeviceAuthorization => ({
    success: false,
    deviceCode: null,
    userCode: null,
    verificationUri: null,
    verificationUriComplete: null,
    expiresIn: 0,
    interval: DEFAULT_POLL_INTERVAL_SECONDS,
    reason,
    error,
  });

  if (result.kind === "error") return failure("unreachable", result.error);
  if (result.status === 401) return failure("invalid_client", oauthError(result.body) ?? undefined);
  if (result.status !== 200) {
    return failure("unreachable", `HTTP ${result.status} from /oauth/device/authorize`);
  }

  const body = result.body as Record<string, unknown> | null;
  const deviceCode = body && typeof body.device_code === "string" ? body.device_code : null;
  const userCode = body && typeof body.user_code === "string" ? body.user_code : null;
  if (!deviceCode || !userCode) return failure("malformed_response");

  const verificationUri =
    body && typeof body.verification_uri === "string" ? body.verification_uri : null;
  const complete =
    body && typeof body.verification_uri_complete === "string"
      ? body.verification_uri_complete
      : null;

  return {
    success: true,
    deviceCode,
    userCode,
    verificationUri,
    verificationUriComplete: complete ?? (verificationUri ? `${verificationUri}?user_code=${userCode}` : null),
    expiresIn: typeof body?.expires_in === "number" ? body.expires_in : 600,
    interval:
      typeof body?.interval === "number" && body.interval > 0
        ? body.interval
        : DEFAULT_POLL_INTERVAL_SECONDS,
  };
}

/**
 * Poll the token endpoint until the user approves in a browser, denies, or the
 * device code expires. Resolves — never rejects — so the renderer has one
 * shape to branch on. Writes the credential to the store on approval.
 */
export async function pollForDeviceToken(
  baseUrl: string,
  options: WorkspaceClientDeps & {
    deviceCode: string;
    /** Seconds, per RFC 8628. */
    interval: number;
    /** Seconds the device code stays valid. */
    expiresIn: number;
  },
): Promise<DevicePollResult> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const origin = trimmedOrigin(baseUrl);

  const deadline = now() + options.expiresIn * 1000;
  let intervalMs = Math.max(0, options.interval * 1000);
  let polls = 0;

  while (now() < deadline) {
    await sleep(intervalMs);
    polls += 1;

    const result = await requestJson(fetchImpl, `${origin}/oauth/token`, {
      method: "POST",
      headers: clientHeaders(options.clientSecret, {
        "content-type": "application/x-www-form-urlencoded",
      }),
      body: formEncode({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: options.deviceCode,
      }),
    });

    if (result.kind === "error") {
      return { success: false, polls, credential: null, reason: "unreachable", error: result.error };
    }

    if (result.status === 200) {
      const credential = credentialFromTokenResponse(result.body, origin);
      if (!credential) {
        return { success: false, polls, credential: null, reason: "malformed_response" };
      }
      writeWorkspaceCredential(credential);
      return { success: true, polls, credential };
    }

    if (result.status === 401) {
      return { success: false, polls, credential: null, reason: "invalid_client" };
    }

    const code = oauthError(result.body);
    if (code === "authorization_pending") continue;
    if (code === "slow_down") {
      intervalMs += SLOW_DOWN_INCREMENT_MS;
      continue;
    }
    if (code === "access_denied") {
      return { success: false, polls, credential: null, reason: "access_denied" };
    }
    if (code === "expired_token") {
      return { success: false, polls, credential: null, reason: "expired_token" };
    }
    // `invalid_grant` covers single-use replay and lost races; both terminal.
    return { success: false, polls, credential: null, reason: "invalid_grant", error: code ?? undefined };
  }

  return { success: false, polls, credential: null, reason: "expired_token" };
}

function credentialFromTokenResponse(
  body: unknown,
  origin: string,
): WorkspaceCredential | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const accessToken = typeof record.access_token === "string" ? record.access_token : "";
  const refreshTokenRaw = typeof record.refresh_token === "string" ? record.refresh_token : "";
  if (!accessToken || !refreshTokenRaw) return null;
  const expiresIn = typeof record.expires_in === "number" ? record.expires_in : 3600;
  return {
    origin,
    accessToken,
    refreshToken: refreshTokenRaw,
    expiresAt: Date.now() + expiresIn * 1000,
    tokenType: typeof record.token_type === "string" ? record.token_type : "Bearer",
  };
}

// ── Refresh ─────────────────────────────────────────────────────────────

/**
 * Exchange the stored refresh token for a fresh pair. On success the rotated
 * refresh token is persisted before this resolves — the server invalidates the
 * old one, so dropping it would permanently kill the grant.
 */
export async function refreshWorkspaceCredential(
  baseUrl: string,
  deps: WorkspaceClientDeps = {},
): Promise<RefreshResult> {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const origin = trimmedOrigin(baseUrl);

  const stored = readWorkspaceCredential(origin);
  if (!stored?.refreshToken) {
    return { success: false, credential: null, reason: "no_credential" };
  }

  const result = await requestJson(fetchImpl, `${origin}/oauth/token`, {
    method: "POST",
    headers: clientHeaders(deps.clientSecret, {
      "content-type": "application/x-www-form-urlencoded",
    }),
    body: formEncode({
      grant_type: "refresh_token",
      refresh_token: stored.refreshToken,
    }),
  });

  if (result.kind === "error") {
    // A network blip must NOT log the user out — the token is still good.
    return { success: false, credential: null, reason: "unreachable", error: result.error };
  }

  if (result.status === 200) {
    const rotated = credentialFromTokenResponse(result.body, origin);
    if (!rotated) {
      return { success: false, credential: null, reason: "malformed_response" };
    }
    writeWorkspaceCredential(rotated);
    return { success: true, credential: rotated };
  }

  if (result.status === 401) {
    return { success: false, credential: null, reason: "invalid_client" };
  }

  const code = oauthError(result.body);
  if (code === "invalid_grant" || code === "expired_token") {
    // `invalid_grant` here means the server detected refresh reuse (or the
    // grant aged out) and has revoked it. Keeping the dead token would make
    // the UI claim a session it cannot use.
    clearWorkspaceCredential(origin);
    return {
      success: false,
      credential: null,
      reason: code === "expired_token" ? "expired_token" : "invalid_grant",
    };
  }

  return {
    success: false,
    credential: null,
    reason: "unreachable",
    error: `HTTP ${result.status} from /oauth/token`,
  };
}

// ── Header attachment ───────────────────────────────────────────────────

/**
 * The `Authorization` header to send to `baseUrl`, refreshing first when the
 * access token is at or near expiry. Returns null when the desktop holds no
 * usable credential for THAT origin — never a credential from another origin.
 */
export async function authorizationHeader(
  baseUrl: string,
  deps: WorkspaceClientDeps = {},
): Promise<{ Authorization: string } | null> {
  const now = deps.now ?? Date.now;
  const origin = trimmedOrigin(baseUrl);

  const stored = readWorkspaceCredential(origin);
  if (!stored) return null;

  if (stored.expiresAt - REFRESH_SKEW_MS > now()) {
    return { Authorization: `Bearer ${stored.accessToken}` };
  }

  const refreshed = await refreshWorkspaceCredential(origin, deps);
  if (refreshed.success && refreshed.credential) {
    return { Authorization: `Bearer ${refreshed.credential.accessToken}` };
  }
  // A transient failure leaves the old access token, which may still be valid
  // for a few seconds — but betting on that turns a network blip into a
  // spurious 401. Report "no header" and let the caller classify.
  return null;
}

// ── Response classification ─────────────────────────────────────────────

/**
 * Map an HTTP status onto what the console should say. The distinction that
 * matters most: 401 means "hold a credential", 403 means "your credential is
 * valid but fail-closed outside `_DELEGATED_ALLOWED_PREFIXES`". Collapsing both
 * into "empty list" is the silent governance failure the design doc forbids.
 */
export function classifyWorkspaceResponse(status: number | null): WorkspaceResponseClass {
  if (status === null) return "unreachable";
  if (status === 200 || status === 201 || status === 202 || status === 204) return "ok";
  if (status === 401) return "unauthenticated";
  if (status === 403) return "out_of_scope";
  if (status === 404 || status === 405 || status === 501) return "unsupported";
  return "server_error";
}

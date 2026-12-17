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
// reachable settings, and a refresh token is not a setting. Mutations are
// store-locked and atomically replace this file, so lock-free readers see only
// complete snapshots. File mode 0o600 on POSIX; Windows relies on the per-user
// `%LOCALAPPDATA%` ACL, matching the rest of the main process (`askpass.ts`).
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { createHash, randomUUID } from "crypto";
import {
  closeSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { lstat, mkdir, open, unlink } from "fs/promises";
import { basename, dirname, join } from "path";
import {
  WORKSPACE_CONSOLE_BUNDLE_SCOPES,
  WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES,
  WORKSPACE_CONSOLE_MCP_SCOPES,
  WORKSPACE_CONSOLE_SCOPE_PROFILES,
  WORKSPACE_CONSOLE_SCOPES,
  type WorkspaceDelegatedScope,
} from "../shared/workspace-scopes";
import { profileHome, getActiveProfileNameSync } from "./utils";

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
const DEFAULT_CREDENTIAL_LOCK_TIMEOUT_MS = 20_000;
const MAX_CREDENTIAL_LOCK_TIMEOUT_MS = 60_000;
const CREDENTIAL_LOCK_RETRY_INTERVAL_MS = 25;
const STALE_CREDENTIAL_LOCK_MS = 30_000;

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

type FetchLike = (
  input: string,
  init?: FetchInit,
) => Promise<Response>;

export interface WorkspaceCredential {
  origin: string;
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
  tokenType: string;
  /** Exact delegated scope set, stored in canonical order. */
  scopes: WorkspaceDelegatedScope[];
}

interface CredentialStore {
  version: 1;
  grants: Record<string, WorkspaceCredential>;
}

type RawWorkspaceCredential = Pick<
  WorkspaceCredential,
  "origin" | "accessToken" | "refreshToken"
>;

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
  | "cancelled"
  | "credential_busy"
  | "malformed_response";

export interface DeviceAuthorization {
  success: boolean;
  deviceCode: string | null;
  userCode: string | null;
  verificationUri: string | null;
  verificationUriComplete: string | null;
  expiresIn: number;
  interval: number;
  scopes: WorkspaceDelegatedScope[];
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

export interface RevokeResult {
  success: boolean;
  reason?: WorkspaceClientFailure;
  error?: string;
}

export interface WorkspaceCredentialPublicStatus {
  signedIn: boolean;
  origin: string | null;
  expiresAt: number | null;
  scopes: WorkspaceDelegatedScope[];
}

export interface WorkspaceCredentialPublicActionResult {
  success: boolean;
  reason?: WorkspaceClientFailure;
  expiresAt: number | null;
}

export interface WorkspaceDevicePublicPollResult
  extends WorkspaceCredentialPublicActionResult {
  polls: number;
}

export interface WorkspaceClientDeps {
  fetchImpl?: FetchLike;
  clientSecret?: string;
  /** Injected clock — tests drive expiry without waiting. */
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Closed opt-in for the Helix MCP registration grant. */
  includeMcpScope?: boolean;
  /** Closed opt-in for one-way agent bundle promotion. */
  includeBundleScope?: boolean;
  /** Test/controller override, clamped to the lock's hard timeout ceiling. */
  lockTimeoutMs?: number;
}

export interface WorkspaceDeviceAuthorizationOptions {
  includeMcpScope: boolean;
  includeBundleScope?: boolean;
}

export interface WorkspaceDevicePollOptions {
  deviceCode: string;
  /** Seconds, per RFC 8628. */
  interval: number;
  /** Seconds the device code stays valid. */
  expiresIn: number;
  /** The exact canonical scope profile approved by the device endpoint. */
  expectedScopes: readonly WorkspaceDelegatedScope[];
  signal?: AbortSignal;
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

/** Cross-process lock for the complete JSON store. Per-origin refresh locks
 * protect remote token transactions; this lock protects each local RMW. */
export function workspaceCredentialStoreLockPath(): string {
  return `${workspaceCredentialPath()}.lock`;
}

/** Per-origin refresh lock beside the credential store. The origin never
 * becomes a path component; normalized equivalent origins share one digest. */
export function workspaceCredentialLockPath(origin: string): string {
  const digest = createHash("sha256")
    .update(normalizeOrigin(origin), "utf8")
    .digest("hex");
  return join(
    dirname(workspaceCredentialPath()),
    `workspace-credentials.${digest}.lock`,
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

type CredentialLockIdentity = {
  dev: number;
  ino: number;
  birthtimeMs: number;
};

type HeldCredentialLock = {
  path: string;
  handle: Awaited<ReturnType<typeof open>>;
  identity: CredentialLockIdentity;
};

type HeldCredentialStoreLock = {
  path: string;
  fd: number;
  identity: CredentialLockIdentity;
};

class WorkspaceCredentialLockTimeoutError extends Error {
  constructor() {
    super("workspace credential lock timed out");
    this.name = "WorkspaceCredentialLockTimeoutError";
  }
}

function resolveCredentialLockTimeoutMs(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_CREDENTIAL_LOCK_TIMEOUT_MS;
  }
  return Math.min(
    MAX_CREDENTIAL_LOCK_TIMEOUT_MS,
    Math.max(1, Math.floor(value)),
  );
}

const CREDENTIAL_LOCK_WAIT_BUFFER = new Int32Array(
  new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT),
);

function withWorkspaceCredentialStoreMutation<T>(operation: () => T): T {
  const lock = acquireWorkspaceCredentialStoreLock();
  try {
    return operation();
  } finally {
    releaseWorkspaceCredentialStoreLock(lock);
  }
}

function acquireWorkspaceCredentialStoreLock(): HeldCredentialStoreLock {
  const lockPath = workspaceCredentialStoreLockPath();
  ensurePlainCredentialDirectorySync(dirname(lockPath));
  const deadline = Date.now() + DEFAULT_CREDENTIAL_LOCK_TIMEOUT_MS;

  while (true) {
    const lock = tryAcquireWorkspaceCredentialStoreLock(lockPath);
    if (lock) return lock;
    recoverStaleCredentialStoreLockIfNeeded(lockPath);

    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new WorkspaceCredentialLockTimeoutError();
    Atomics.wait(
      CREDENTIAL_LOCK_WAIT_BUFFER,
      0,
      0,
      Math.min(CREDENTIAL_LOCK_RETRY_INTERVAL_MS, remaining),
    );
  }
}

function tryAcquireWorkspaceCredentialStoreLock(
  lockPath: string,
): HeldCredentialStoreLock | null {
  let fd: number | null = null;
  let identity: CredentialLockIdentity | null = null;
  try {
    fd = openSync(lockPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "EEXIST") {
      return null;
    }
    throw error;
  }

  try {
    const openedMetadata = fstatSync(fd);
    if (!openedMetadata.isFile()) {
      throw new Error("workspace credential store lock is not a regular file");
    }
    identity = credentialLockIdentity(openedMetadata);
    try {
      fchmodSync(fd, 0o600);
    } catch (error) {
      if (process.platform !== "win32") throw error;
    }
    writeFileSync(
      fd,
      `${JSON.stringify({
        pid: process.pid,
        createdAt: new Date().toISOString(),
        token: randomUUID(),
      })}\n`,
      "utf8",
    );
    fsyncSync(fd);
    return { path: lockPath, fd, identity };
  } catch (error) {
    if (identity) {
      try {
        removeOwnedCredentialLockSync(lockPath, identity);
      } catch {
        // Preserve the acquisition failure.
      }
    }
    closeSync(fd);
    throw error;
  }
}

function recoverStaleCredentialStoreLockIfNeeded(lockPath: string): void {
  let metadata: ReturnType<typeof lstatSync>;
  try {
    metadata = lstatSync(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw error;
  }
  assertRegularCredentialLock(metadata);
  if (Date.now() - metadata.mtimeMs < STALE_CREDENTIAL_LOCK_MS) return;

  let current: ReturnType<typeof lstatSync>;
  try {
    current = lstatSync(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw error;
  }
  assertRegularCredentialLock(current);
  if (
    !sameCredentialLockIdentity(
      credentialLockIdentity(metadata),
      credentialLockIdentity(current),
    )
  ) {
    return;
  }
  try {
    unlinkSync(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw error;
  }
}

function releaseWorkspaceCredentialStoreLock(
  lock: HeldCredentialStoreLock,
): void {
  let releaseError: unknown;
  try {
    removeOwnedCredentialLockSync(lock.path, lock.identity);
  } catch (error) {
    releaseError = error;
  }

  try {
    closeSync(lock.fd);
  } catch (closeError) {
    if (releaseError) {
      throw new AggregateError(
        [releaseError, closeError],
        "workspace credential store lock release failed",
      );
    }
    throw closeError;
  }
  if (releaseError) throw releaseError;
}

function removeOwnedCredentialLockSync(
  lockPath: string,
  identity: CredentialLockIdentity,
): void {
  const metadata = lstatSync(lockPath);
  assertRegularCredentialLock(metadata);
  if (
    !sameCredentialLockIdentity(identity, credentialLockIdentity(metadata))
  ) {
    throw new Error("workspace credential store lock path changed while held");
  }
  unlinkSync(lockPath);
}

function ensurePlainCredentialDirectorySync(directory: string): void {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const metadata = lstatSync(directory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
    throw new Error(
      "workspace credential lock directory is not a regular directory",
    );
  }
}

async function acquireWorkspaceCredentialLock(
  origin: string,
  timeoutMs: number,
): Promise<HeldCredentialLock> {
  const lockPath = workspaceCredentialLockPath(origin);
  await ensurePlainCredentialDirectory(dirname(lockPath));
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const lock = await tryAcquireWorkspaceCredentialLock(lockPath);
    if (lock) return lock;
    await recoverStaleCredentialLockIfNeeded(lockPath);

    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new WorkspaceCredentialLockTimeoutError();
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.min(CREDENTIAL_LOCK_RETRY_INTERVAL_MS, remaining),
      ),
    );
  }
}

async function tryAcquireWorkspaceCredentialLock(
  lockPath: string,
): Promise<HeldCredentialLock | null> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  let identity: CredentialLockIdentity | null = null;
  try {
    handle = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "EEXIST") {
      return null;
    }
    throw error;
  }

  try {
    const openedMetadata = await handle.stat();
    if (!openedMetadata.isFile()) {
      throw new Error("workspace credential lock path is not a regular file");
    }
    identity = credentialLockIdentity(openedMetadata);
    await handle.chmod(0o600);
    await handle.writeFile(
      `${JSON.stringify({
        pid: process.pid,
        createdAt: new Date().toISOString(),
        token: randomUUID(),
      })}\n`,
      "utf8",
    );
    await handle.sync();
    return { path: lockPath, handle, identity };
  } catch (error) {
    if (identity) {
      await removeOwnedCredentialLock(lockPath, identity).catch(
        () => undefined,
      );
    }
    await handle.close();
    throw error;
  }
}

async function recoverStaleCredentialLockIfNeeded(
  lockPath: string,
): Promise<void> {
  let metadata: Awaited<ReturnType<typeof lstat>>;
  try {
    metadata = await lstat(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw error;
  }
  assertRegularCredentialLock(metadata);
  if (Date.now() - metadata.mtimeMs < STALE_CREDENTIAL_LOCK_MS) return;

  let current: Awaited<ReturnType<typeof lstat>>;
  try {
    current = await lstat(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw error;
  }
  assertRegularCredentialLock(current);
  if (
    !sameCredentialLockIdentity(
      credentialLockIdentity(metadata),
      credentialLockIdentity(current),
    )
  ) {
    return;
  }
  try {
    await unlink(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw error;
  }
}

async function releaseWorkspaceCredentialLock(
  lock: HeldCredentialLock,
): Promise<void> {
  let releaseError: unknown;
  try {
    await removeOwnedCredentialLock(lock.path, lock.identity);
  } catch (error) {
    releaseError = error;
  }

  try {
    await lock.handle.close();
  } catch (closeError) {
    if (releaseError) {
      throw new AggregateError(
        [releaseError, closeError],
        "workspace credential lock release failed",
      );
    }
    throw closeError;
  }
  if (releaseError) throw releaseError;
}

async function removeOwnedCredentialLock(
  lockPath: string,
  identity: CredentialLockIdentity,
): Promise<void> {
  const metadata = await lstat(lockPath);
  assertRegularCredentialLock(metadata);
  if (
    !sameCredentialLockIdentity(
      identity,
      credentialLockIdentity(metadata),
    )
  ) {
    throw new Error("workspace credential lock path changed while held");
  }
  await unlink(lockPath);
}

function assertRegularCredentialLock(metadata: {
  isFile(): boolean;
  isSymbolicLink(): boolean;
}): void {
  if (metadata.isSymbolicLink() || !metadata.isFile()) {
    throw new Error("workspace credential lock path is not a regular file");
  }
}

function credentialLockIdentity(metadata: {
  dev: number;
  ino: number;
  birthtimeMs: number;
}): CredentialLockIdentity {
  return {
    dev: metadata.dev,
    ino: metadata.ino,
    birthtimeMs: metadata.birthtimeMs,
  };
}

function sameCredentialLockIdentity(
  left: CredentialLockIdentity,
  right: CredentialLockIdentity,
): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    (left.ino !== 0 || left.birthtimeMs === right.birthtimeMs)
  );
}

async function ensurePlainCredentialDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const metadata = await lstat(directory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
    throw new Error(
      "workspace credential lock directory is not a regular directory",
    );
  }
}

function credentialBusyRefreshResult(
  error: unknown,
): RefreshResult {
  return {
    success: false,
    credential: null,
    reason: "credential_busy",
    error:
      error instanceof WorkspaceCredentialLockTimeoutError
        ? error.message
        : "workspace credential lock unavailable",
  };
}

function credentialBusyRevokeResult(error: unknown): RevokeResult {
  return {
    success: false,
    reason: "credential_busy",
    error:
      error instanceof WorkspaceCredentialLockTimeoutError
        ? error.message
        : "workspace credential lock unavailable",
  };
}

function normalizeWorkspaceScopeArray(
  value: unknown,
): WorkspaceDelegatedScope[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  for (const profile of WORKSPACE_CONSOLE_SCOPE_PROFILES) {
    if (value.length !== profile.length) continue;
    const requested = new Set<string>();
    let exact = true;
    for (const candidate of value) {
      if (
        typeof candidate !== "string" ||
        !(profile as readonly string[]).includes(candidate)
      ) {
        exact = false;
        break;
      }
      requested.add(candidate);
    }
    if (exact && requested.size === profile.length) return [...profile];
  }

  return null;
}

function persistedWorkspaceScopes(
  value: unknown,
): WorkspaceDelegatedScope[] | null {
  return normalizeWorkspaceScopeArray(value);
}

function tokenWorkspaceScopes(
  value: unknown,
): WorkspaceDelegatedScope[] | null {
  if (typeof value !== "string") return null;
  return normalizeWorkspaceScopeArray(value.trim().split(/\s+/));
}

function sameWorkspaceScopeProfile(
  left: readonly WorkspaceDelegatedScope[],
  right: readonly WorkspaceDelegatedScope[],
): boolean {
  return (
    left.length === right.length &&
    left.every((scope, index) => scope === right[index])
  );
}

function requestedWorkspaceScopeProfile(
  deps: Pick<
    WorkspaceClientDeps,
    "includeMcpScope" | "includeBundleScope"
  >,
): readonly WorkspaceDelegatedScope[] {
  return deps.includeMcpScope === true && deps.includeBundleScope === true
    ? WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES
    : deps.includeMcpScope === true
      ? WORKSPACE_CONSOLE_MCP_SCOPES
      : deps.includeBundleScope === true
        ? WORKSPACE_CONSOLE_BUNDLE_SCOPES
        : WORKSPACE_CONSOLE_SCOPES;
}

export function validateWorkspaceDeviceAuthorizationOptions(
  value: unknown,
): WorkspaceDeviceAuthorizationOptions | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(
      "workspace device authorization options must contain a boolean includeMcpScope field and may contain a boolean includeBundleScope field",
    );
  }
  const record = value as Record<string, unknown>;
  const prototype = Object.getPrototypeOf(record);
  const allowedKeys = new Set(["includeMcpScope", "includeBundleScope"]);
  const keys = Object.keys(record);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    !Object.prototype.hasOwnProperty.call(record, "includeMcpScope") ||
    typeof record.includeMcpScope !== "boolean" ||
    keys.some(
      (key) =>
        !allowedKeys.has(key) ||
        typeof record[key as keyof typeof record] !== "boolean",
    )
  ) {
    throw new TypeError(
      "workspace device authorization options must contain a boolean includeMcpScope field and may contain a boolean includeBundleScope field",
    );
  }
  const options: WorkspaceDeviceAuthorizationOptions = {
    includeMcpScope: record.includeMcpScope,
  };
  if (Object.prototype.hasOwnProperty.call(record, "includeBundleScope")) {
    options.includeBundleScope = record.includeBundleScope as boolean;
  }
  return options;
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

/** The caller must hold the store-wide mutation lock. */
function writeStore(store: CredentialStore): void {
  const file = workspaceCredentialPath();
  const directory = dirname(file);
  ensurePlainCredentialDirectorySync(directory);
  const temporary = join(
    directory,
    `${basename(file)}.${process.pid}.${randomUUID()}.tmp`,
  );
  let fd: number | null = null;
  try {
    fd = openSync(temporary, "wx", 0o600);
    try {
      fchmodSync(fd, 0o600);
    } catch (error) {
      if (process.platform !== "win32") throw error;
    }
    writeFileSync(fd, JSON.stringify(store, null, 2), "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameCredentialStoreSync(temporary, file);
    syncCredentialDirectoryIfSupported(directory);
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Preserve the write failure.
      }
    }
    try {
      unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") {
        // Preserve the write failure or completed replacement.
      }
    }
  }
}

function renameCredentialStoreSync(temporary: string, file: string): void {
  const deadline = Date.now() + DEFAULT_CREDENTIAL_LOCK_TIMEOUT_MS;
  while (true) {
    try {
      renameSync(temporary, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      const retryable =
        process.platform === "win32" &&
        (code === "EACCES" ||
          code === "EBUSY" ||
          code === "EEXIST" ||
          code === "EPERM");
      const remaining = deadline - Date.now();
      if (!retryable || remaining <= 0) throw error;
      Atomics.wait(
        CREDENTIAL_LOCK_WAIT_BUFFER,
        0,
        0,
        Math.min(CREDENTIAL_LOCK_RETRY_INTERVAL_MS, remaining),
      );
    }
  }
}

function syncCredentialDirectoryIfSupported(directory: string): void {
  if (process.platform === "win32") return;
  let fd: number | null = null;
  try {
    fd = openSync(directory, "r");
    fsyncSync(fd);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (
      code !== "EINVAL" &&
      code !== "ENOTSUP" &&
      code !== "EOPNOTSUPP" &&
      code !== "EISDIR"
    ) {
      throw error;
    }
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function readRawWorkspaceCredentialFromStore(
  store: CredentialStore,
  origin: string,
): RawWorkspaceCredential | null {
  const key = normalizeOrigin(origin);
  const entry: unknown = store.grants[key];
  if (typeof entry !== "object" || entry === null) return null;
  const record = entry as Record<string, unknown>;
  if (
    typeof record.origin !== "string" ||
    !record.origin ||
    typeof record.accessToken !== "string" ||
    !record.accessToken ||
    typeof record.refreshToken !== "string" ||
    !record.refreshToken
  ) {
    return null;
  }
  const storedOrigin = normalizeOrigin(record.origin);
  if (storedOrigin !== key) return null;
  return {
    origin: storedOrigin,
    accessToken: record.accessToken,
    refreshToken: record.refreshToken,
  };
}

function readRawWorkspaceCredential(
  origin: string,
): RawWorkspaceCredential | null {
  return readRawWorkspaceCredentialFromStore(readStore(), origin);
}

function readWorkspaceCredentialFromStore(
  store: CredentialStore,
  origin: string,
): WorkspaceCredential | null {
  const entry = store.grants[normalizeOrigin(origin)];
  if (!entry || typeof entry.refreshToken !== "string") return null;
  const scopes = persistedWorkspaceScopes(entry.scopes);
  return scopes ? { ...entry, scopes } : null;
}

/** Read the credential for one origin, or null. Never falls back to a
 *  credential belonging to a different origin. */
export function readWorkspaceCredential(origin: string): WorkspaceCredential | null {
  return readWorkspaceCredentialFromStore(readStore(), origin);
}

/** The complete credential-status shape allowed to cross renderer IPC. */
export function publicWorkspaceCredentialStatus(
  credential: WorkspaceCredential | null,
): WorkspaceCredentialPublicStatus {
  return {
    signedIn: credential !== null,
    origin: credential?.origin ?? null,
    expiresAt: credential?.expiresAt ?? null,
    scopes: credential ? [...credential.scopes] : [],
  };
}

export function publicWorkspaceDevicePollResult(
  result: DevicePollResult,
): WorkspaceDevicePublicPollResult {
  return {
    success: result.success,
    polls: result.polls,
    reason: result.reason,
    expiresAt: result.credential?.expiresAt ?? null,
  };
}

export function publicWorkspaceCredentialRefreshResult(
  result: RefreshResult,
): WorkspaceCredentialPublicActionResult {
  return {
    success: result.success,
    reason: result.reason,
    expiresAt: result.credential?.expiresAt ?? null,
  };
}

export function writeWorkspaceCredential(credential: WorkspaceCredential): void {
  const scopes = persistedWorkspaceScopes(credential.scopes);
  if (!scopes) {
    throw new TypeError(
      "Workspace credential is missing an exact supported scope profile",
    );
  }
  withWorkspaceCredentialStoreMutation(() => {
    const store = readStore();
    const key = normalizeOrigin(credential.origin);
    store.grants[key] = {
      ...credential,
      origin: key,
      scopes,
    };
    writeStore(store);
  });
}

export function clearWorkspaceCredential(origin: string): void {
  withWorkspaceCredentialStoreMutation(() => {
    const store = readStore();
    delete store.grants[normalizeOrigin(origin)];
    writeStore(store);
  });
}

/** Origins the desktop currently holds a credential for. */
export function listWorkspaceCredentialOrigins(): string[] {
  return Object.keys(readStore().grants).filter(
    (origin) => readWorkspaceCredential(origin) !== null,
  );
}

// ── Transport helpers ──────────────────────────────────────────────────

async function requestJson(
  fetchImpl: FetchLike,
  url: string,
  init?: FetchInit,
): Promise<
  | { kind: "response"; status: number; body: unknown }
  | { kind: "error"; error: string }
> {
  const controller = new AbortController();
  const externalSignal = init?.signal;
  const relayAbort = (): void => controller.abort();
  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener("abort", relayAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let relayInternalAbort: (() => void) | null = null;
  const aborted = new Promise<never>((_resolve, reject) => {
    relayInternalAbort = () => {
      reject(new DOMException("Aborted", "AbortError"));
    };
    if (controller.signal.aborted) {
      relayInternalAbort();
    } else {
      controller.signal.addEventListener("abort", relayInternalAbort, {
        once: true,
      });
    }
  });
  try {
    if (controller.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const request = (async () => {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      let body: unknown = null;
      const text = await response.text().catch(() => "");
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
      }
      return { kind: "response" as const, status: response.status, body };
    })();
    return await Promise.race([aborted, request]);
  } catch (err) {
    return { kind: "error", error: String(err) };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", relayAbort);
    if (relayInternalAbort) {
      controller.signal.removeEventListener("abort", relayInternalAbort);
    }
  }
}

/** RFC 6749 error code out of a JSON body, if present. */
function oauthError(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const value = (body as Record<string, unknown>).error;
  return typeof value === "string" && value ? value : null;
}

function formEncode(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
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
  const requestedScopes = requestedWorkspaceScopeProfile(deps);

  const result = await requestJson(fetchImpl, `${origin}/oauth/device/authorize`, {
    method: "POST",
    headers: clientHeaders(deps.clientSecret, { "content-type": "application/json" }),
    body: JSON.stringify({
      client_id: CLIENT_ID,
      scope: requestedScopes.join(" "),
    }),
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
    scopes: [...requestedScopes],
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
  const scopes = body ? tokenWorkspaceScopes(body.scope) : null;
  if (
    !deviceCode ||
    !userCode ||
    !scopes ||
    !sameWorkspaceScopeProfile(scopes, requestedScopes)
  ) {
    return failure("malformed_response");
  }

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
    scopes: [...scopes],
  };
}

/**
 * Poll the token endpoint until the user approves in a browser, denies, or the
 * device code expires. Resolves — never rejects — so the renderer has one
 * shape to branch on. Writes the credential to the store on approval.
 */
export async function pollForDeviceToken(
  baseUrl: string,
  options: WorkspaceClientDeps & WorkspaceDevicePollOptions,
): Promise<DevicePollResult> {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? abortableDelay;
  const signal = options.signal;
  const origin = trimmedOrigin(baseUrl);
  const expectedScopes = normalizeWorkspaceScopeArray(options.expectedScopes);
  if (!expectedScopes) {
    return {
      success: false,
      polls: 0,
      credential: null,
      reason: "malformed_response",
    };
  }
  if (signal?.aborted) return cancelledDevicePoll(0);

  const deadline = now() + options.expiresIn * 1000;
  let intervalMs = Math.max(0, options.interval * 1000);
  let polls = 0;

  while (now() < deadline) {
    const waited = await abortableSleep(intervalMs, sleep, signal);
    if (!waited) return cancelledDevicePoll(polls);
    if (signal?.aborted) return cancelledDevicePoll(polls);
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
      signal,
    });
    if (signal?.aborted) return cancelledDevicePoll(polls);

    if (result.kind === "error") {
      return { success: false, polls, credential: null, reason: "unreachable", error: result.error };
    }

    if (result.status === 200) {
      const credential = credentialFromTokenResponse(
        result.body,
        origin,
        expectedScopes,
      );
      if (!credential) {
        return { success: false, polls, credential: null, reason: "malformed_response" };
      }
      if (signal?.aborted) return cancelledDevicePoll(polls);
      return persistApprovedDeviceCredential(
        credential,
        polls,
        options,
        fetchImpl,
      );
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

async function persistApprovedDeviceCredential(
  credential: WorkspaceCredential,
  polls: number,
  deps: WorkspaceClientDeps,
  fetchImpl: FetchLike,
): Promise<DevicePollResult> {
  let lock: HeldCredentialLock;
  try {
    lock = await acquireWorkspaceCredentialLock(
      credential.origin,
      resolveCredentialLockTimeoutMs(deps.lockTimeoutMs),
    );
  } catch (error) {
    return {
      success: false,
      polls,
      credential: null,
      reason: "credential_busy",
      error:
        error instanceof WorkspaceCredentialLockTimeoutError
          ? error.message
          : "workspace credential lock unavailable",
    };
  }

  let result: DevicePollResult = {
    success: false,
    polls,
    credential: null,
    reason: "malformed_response",
  };
  try {
    const previous = readRawWorkspaceCredential(credential.origin);
    if (
      previous &&
      (previous.accessToken !== credential.accessToken ||
        previous.refreshToken !== credential.refreshToken)
    ) {
      const revoked = await requestJson(
        fetchImpl,
        `${credential.origin}/oauth/revoke`,
        {
          method: "POST",
          headers: clientHeaders(deps.clientSecret, {
            "content-type": "application/x-www-form-urlencoded",
            Authorization: `Bearer ${previous.accessToken}`,
          }),
          body: formEncode({ refresh_token: previous.refreshToken }),
        },
      );
      if (revoked.kind === "error") {
        result = {
          success: false,
          polls,
          credential: null,
          reason: "unreachable",
          error: revoked.error,
        };
        return result;
      }
      if (revoked.status === 401) {
        result = {
          success: false,
          polls,
          credential: null,
          reason: "invalid_client",
          error:
            oauthError(revoked.body) ??
            "the previous grant could not be revoked",
        };
        return result;
      }
      const body = revoked.body;
      if (
        revoked.status !== 200 ||
        typeof body !== "object" ||
        body === null ||
        (body as Record<string, unknown>).revoked !== true ||
        !(
          (body as Record<string, unknown>).matched === true ||
          (body as Record<string, unknown>).matched === false
        )
      ) {
        result = {
          success: false,
          polls,
          credential: null,
          reason: "malformed_response",
          error: "previous grant revocation was not confirmed",
        };
        return result;
      }
    }

    writeWorkspaceCredential(credential);
    result = { success: true, polls, credential };
  } catch (error) {
    result = {
      success: false,
      polls,
      credential: null,
      reason: "malformed_response",
      error:
        error instanceof Error
          ? error.message
          : "approved credential could not be persisted",
    };
  } finally {
    try {
      await releaseWorkspaceCredentialLock(lock);
    } catch (error) {
      if (result.success) {
        result = {
          success: false,
          polls,
          credential: null,
          reason: "malformed_response",
          error:
            error instanceof Error
              ? error.message
              : "workspace credential lock release failed",
        };
      }
    }
  }
  return result;
}

function credentialFromTokenResponse(
  body: unknown,
  origin: string,
  expectedScopes: readonly WorkspaceDelegatedScope[],
): WorkspaceCredential | null {
  if (typeof body !== "object" || body === null) return null;
  const record = body as Record<string, unknown>;
  const accessToken = typeof record.access_token === "string" ? record.access_token : "";
  const refreshTokenRaw = typeof record.refresh_token === "string" ? record.refresh_token : "";
  if (!accessToken || !refreshTokenRaw) return null;
  const scopes = tokenWorkspaceScopes(record.scope);
  if (!scopes || !sameWorkspaceScopeProfile(scopes, expectedScopes)) {
    return null;
  }
  const expiresIn = typeof record.expires_in === "number" ? record.expires_in : 3600;
  return {
    origin,
    accessToken,
    refreshToken: refreshTokenRaw,
    expiresAt: Date.now() + expiresIn * 1000,
    tokenType: typeof record.token_type === "string" ? record.token_type : "Bearer",
    scopes,
  };
}

function cancelledDevicePoll(polls: number): DevicePollResult {
  return {
    success: false,
    polls,
    credential: null,
    reason: "cancelled",
  };
}

async function abortableSleep(
  ms: number,
  sleep: (delay: number, signal?: AbortSignal) => Promise<void>,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  if (!signal) {
    await sleep(ms);
    return true;
  }
  if (signal.aborted) return false;

  let onAbort: (() => void) | null = null;
  const aborted = new Promise<false>((resolve) => {
    onAbort = () => resolve(false);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([
      sleep(ms, signal).then(() => true as const),
      aborted,
    ]);
  } catch (error) {
    if (signal.aborted) return false;
    throw error;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// ── Refresh ─────────────────────────────────────────────────────────────

interface WorkspaceRefreshInFlight {
  credential: WorkspaceCredential | null;
  promise: Promise<RefreshResult>;
}

const workspaceRefreshesInFlight = new Map<
  string,
  WorkspaceRefreshInFlight
>();

function sameWorkspaceCredential(
  left: WorkspaceCredential | null,
  right: WorkspaceCredential,
): left is WorkspaceCredential {
  return (
    left !== null &&
    left.origin === right.origin &&
    left.accessToken === right.accessToken &&
    left.refreshToken === right.refreshToken &&
    left.expiresAt === right.expiresAt &&
    left.tokenType === right.tokenType &&
    sameWorkspaceScopeProfile(left.scopes, right.scopes)
  );
}

function staleWorkspaceRefreshResult(
  current: WorkspaceCredential | null,
): RefreshResult {
  if (!current) {
    return { success: false, credential: null, reason: "no_credential" };
  }
  return {
    success: false,
    credential: null,
    reason: "malformed_response",
    error: "stored credential changed during refresh",
  };
}

/**
 * Exchange one stable credential snapshot. Callers that do not mutate the
 * stored grant share this result; a changed grant is refreshed only after the
 * older request settles.
 */
async function refreshWorkspaceCredentialOnce(
  origin: string,
  stored: WorkspaceCredential,
  requestedScopes: readonly WorkspaceDelegatedScope[],
  deps: WorkspaceClientDeps,
): Promise<RefreshResult> {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const currentBeforeRequest = readWorkspaceCredential(origin);
  if (!sameWorkspaceCredential(currentBeforeRequest, stored)) {
    return staleWorkspaceRefreshResult(currentBeforeRequest);
  }

  const result = await requestJson(fetchImpl, `${origin}/oauth/token`, {
    method: "POST",
    headers: clientHeaders(deps.clientSecret, {
      "content-type": "application/x-www-form-urlencoded",
    }),
    body: formEncode({
      grant_type: "refresh_token",
      refresh_token: stored.refreshToken,
      scope: requestedScopes.join(" "),
    }),
  });

  if (result.kind === "error") {
    // A network blip must NOT log the user out — the token is still good.
    return { success: false, credential: null, reason: "unreachable", error: result.error };
  }

  if (result.status === 200) {
    const rotated = credentialFromTokenResponse(
      result.body,
      origin,
      requestedScopes,
    );
    if (!rotated) {
      return { success: false, credential: null, reason: "malformed_response" };
    }
    return withWorkspaceCredentialStoreMutation(() => {
      const store = readStore();
      const current = readWorkspaceCredentialFromStore(store, origin);
      if (!sameWorkspaceCredential(current, stored)) {
        return staleWorkspaceRefreshResult(current);
      }
      const key = normalizeOrigin(rotated.origin);
      store.grants[key] = { ...rotated, origin: key };
      writeStore(store);
      return { success: true as const, credential: rotated };
    });
  }

  if (result.status === 401) {
    return { success: false, credential: null, reason: "invalid_client" };
  }

  const code = oauthError(result.body);
  if (code === "invalid_grant" || code === "expired_token") {
    return withWorkspaceCredentialStoreMutation(() => {
      const store = readStore();
      const current = readWorkspaceCredentialFromStore(store, origin);
      if (!sameWorkspaceCredential(current, stored)) {
        return staleWorkspaceRefreshResult(current);
      }
      // `invalid_grant` here means the server detected refresh reuse (or the
      // grant aged out) and has revoked it. Keeping the dead token would make
      // the UI claim a session it cannot use.
      delete store.grants[normalizeOrigin(origin)];
      writeStore(store);
      return {
        success: false,
        credential: null,
        reason:
          code === "expired_token"
            ? ("expired_token" as const)
            : ("invalid_grant" as const),
      };
    });
  }

  return {
    success: false,
    credential: null,
    reason: "unreachable",
    error: `HTTP ${result.status} from /oauth/token`,
  };
}

async function refreshWorkspaceCredentialTransaction(
  origin: string,
  deps: WorkspaceClientDeps,
  observeStored?: (credential: WorkspaceCredential | null) => void,
): Promise<RefreshResult> {
  const stored = readWorkspaceCredential(origin);
  observeStored?.(stored);
  if (!stored?.refreshToken) {
    return {
      success: false,
      credential: null,
      reason: "no_credential",
    };
  }

  const scopeOptionsPresent =
    typeof deps.includeMcpScope === "boolean" ||
    typeof deps.includeBundleScope === "boolean";
  const requestedScopes = scopeOptionsPresent
    ? requestedWorkspaceScopeProfile(deps)
    : stored.scopes;
  if (!sameWorkspaceScopeProfile(requestedScopes, stored.scopes)) {
    return {
      success: false,
      credential: null,
      reason: "malformed_response",
      error: "requested scope profile does not match the stored credential",
    };
  }

  return refreshWorkspaceCredentialOnce(
    origin,
    stored,
    requestedScopes,
    deps,
  );
}

/**
 * Exchange the stored refresh token for a fresh pair. On success the rotated
 * refresh token is persisted before this resolves — the server invalidates the
 * old one, so dropping it would permanently kill the grant.
 */
export function refreshWorkspaceCredential(
  baseUrl: string,
  deps: WorkspaceClientDeps = {},
): Promise<RefreshResult> {
  const origin = trimmedOrigin(baseUrl);
  const inFlight = workspaceRefreshesInFlight.get(origin);
  if (inFlight) {
    if (inFlight.credential === null) {
      return inFlight.promise;
    }
    const stored = readWorkspaceCredential(origin);
    if (!stored?.refreshToken) {
      return Promise.resolve({
        success: false,
        credential: null,
        reason: "no_credential",
      });
    }
    const scopeOptionsPresent =
      typeof deps.includeMcpScope === "boolean" ||
      typeof deps.includeBundleScope === "boolean";
    const requestedScopes = scopeOptionsPresent
      ? requestedWorkspaceScopeProfile(deps)
      : stored.scopes;
    if (!sameWorkspaceScopeProfile(requestedScopes, stored.scopes)) {
      return Promise.resolve({
        success: false,
        credential: null,
        reason: "malformed_response",
        error: "requested scope profile does not match the stored credential",
      });
    }
    if (sameWorkspaceCredential(stored, inFlight.credential)) {
      return inFlight.promise;
    }
    return inFlight.promise.then(
      () => refreshWorkspaceCredential(origin, deps),
      () => refreshWorkspaceCredential(origin, deps),
    );
  }

  let entry: WorkspaceRefreshInFlight | null = null;
  const promise = Promise.resolve().then(() =>
    (async () => {
      let lock: HeldCredentialLock;
      try {
        lock = await acquireWorkspaceCredentialLock(
          origin,
          resolveCredentialLockTimeoutMs(deps.lockTimeoutMs),
        );
      } catch (error) {
        return credentialBusyRefreshResult(error);
      }
      try {
        return await refreshWorkspaceCredentialTransaction(
          origin,
          deps,
          (credential) => {
            if (entry) entry.credential = credential;
          },
        );
      } finally {
        await releaseWorkspaceCredentialLock(lock);
      }
    })(),
  );
  entry = { credential: null, promise };
  workspaceRefreshesInFlight.set(origin, entry);
  const cleanup = (): void => {
    if (workspaceRefreshesInFlight.get(origin) === entry) {
      workspaceRefreshesInFlight.delete(origin);
    }
  };
  void promise.then(cleanup, cleanup);
  return promise;
}

/**
 * Revoke the stored grant remotely before removing the local credential.
 * Transient or malformed failures keep the credential so the operator can
 * retry without losing the only token capable of revoking the grant.
 */
export async function revokeWorkspaceCredential(
  baseUrl: string,
  deps: WorkspaceClientDeps = {},
): Promise<RevokeResult> {
  const fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  const origin = trimmedOrigin(baseUrl);
  let lock: HeldCredentialLock;
  try {
    lock = await acquireWorkspaceCredentialLock(
      origin,
      resolveCredentialLockTimeoutMs(deps.lockTimeoutMs),
    );
  } catch (error) {
    return credentialBusyRevokeResult(error);
  }

  try {
    const stored = readRawWorkspaceCredential(origin);
    if (!stored) return { success: true };

    const result = await requestJson(fetchImpl, `${origin}/oauth/revoke`, {
      method: "POST",
      headers: clientHeaders(deps.clientSecret, {
        "content-type": "application/x-www-form-urlencoded",
        Authorization: `Bearer ${stored.accessToken}`,
      }),
      body: formEncode({ refresh_token: stored.refreshToken }),
    });

    if (result.kind === "error") {
      return { success: false, reason: "unreachable", error: result.error };
    }
    if (result.status !== 200) {
      return {
        success: false,
        reason: "malformed_response",
        error: `HTTP ${result.status} from /oauth/revoke`,
      };
    }
    const body = result.body;
    if (
      typeof body !== "object" ||
      body === null ||
      (body as Record<string, unknown>).revoked !== true ||
      !(
        (body as Record<string, unknown>).matched === true ||
        (body as Record<string, unknown>).matched === false
      )
    ) {
      return {
        success: false,
        reason: "malformed_response",
        error: "/oauth/revoke did not confirm idempotent revocation",
      };
    }

    return withWorkspaceCredentialStoreMutation(() => {
      const store = readStore();
      const current = readRawWorkspaceCredentialFromStore(store, origin);
      if (!current) return { success: true as const };
      if (
        current.origin !== stored.origin ||
        current.accessToken !== stored.accessToken ||
        current.refreshToken !== stored.refreshToken
      ) {
        return {
          success: false,
          reason: "malformed_response",
          error: "stored credential changed during revocation",
        } as const;
      }

      delete store.grants[normalizeOrigin(origin)];
      writeStore(store);
      return { success: true as const };
    });
  } finally {
    await releaseWorkspaceCredentialLock(lock);
  }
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

/**
 * Synchronous stored-credential snapshot for workspace discovery only. Probe
 * must never wait for a refresh lock or start a token exchange: a pending
 * rotation can take seconds, while `/health` can still prove the server is
 * alive. Refused optional endpoints remain visible in the probe result.
 */
export function storedAuthorizationHeader(
  baseUrl: string,
): { Authorization: string } | null {
  const stored = readWorkspaceCredential(trimmedOrigin(baseUrl));
  return stored
    ? { Authorization: `Bearer ${stored.accessToken}` }
    : null;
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

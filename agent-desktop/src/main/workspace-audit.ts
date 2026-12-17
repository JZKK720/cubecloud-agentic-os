import { randomUUID } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  rename,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { HERMES_HOME } from "./homer";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DEFAULT_MAX_LINES = 1_000;
const HARD_MAX_LINES = 10_000;
const MAX_READ_BYTES = 4 * 1024 * 1024;
const MAX_AUDIT_STRING_LENGTH = 2_048;
const MAX_AUDIT_DEPTH = 8;
const DEFAULT_LOCK_TIMEOUT_MS = 10_000;
const MAX_LOCK_TIMEOUT_MS = 60_000;
const LOCK_RETRY_INTERVAL_MS = 25;
const STALE_LOCK_MS = 30_000;
export const WORKSPACE_AUDIT_DEFAULT_LIMIT = 100;
export const WORKSPACE_AUDIT_MAX_LIMIT = 500;
const OMITTED_KEYS = new Set([
  "__proto__",
  "body",
  "constructor",
  "composefile",
  "content",
  "cookie",
  "cookies",
  "data",
  "headers",
  "image",
  "images",
  "instructions",
  "metadata",
  "message",
  "path",
  "filepath",
  "payload",
  "prompt",
  "prototype",
  "request",
  "response",
  "set-cookie",
  "url",
]);
const SECRET_KEY =
  /(authorization|cookie|credential|password|passwd|privatekey|secret|token|apikey|accesskey|clientsecret|refreshtoken)/i;
const SENSITIVE_VALUE =
  /\b(authorization|proxy-authorization|x-api-key|api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|client[-_ ]?secret|password|secret)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const BEARER_VALUE = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_VALUE = /\beyJ[A-Za-z0-9_-]*\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\b/g;

export type WorkspaceAuditResult = "success" | "failure" | "cancelled";

export interface WorkspaceAuditOptions {
  homeDir?: string;
  maxLines?: number;
  lockTimeoutMs?: number;
}

export interface WorkspaceAuditRow {
  timestamp: string;
  actionId: string;
  requestId?: string;
  actor?: string;
  deploymentId?: string;
  action: string;
  scope?: string;
  target?: string;
  result: WorkspaceAuditResult;
  status?: number;
  error?: string;
  [key: string]: unknown;
}

export interface WorkspaceAuditListRow {
  timestamp: string;
  actionId: string;
  requestId: string | null;
  action: string;
  target: string | null;
  result: WorkspaceAuditResult;
}

export interface WorkspaceAuditListResult {
  ok: boolean;
  rows: WorkspaceAuditListRow[];
  error: string | null;
}

export interface WorkspaceAuditInput {
  timestamp?: string;
  actionId: string;
  requestId?: string | null;
  actor?: string;
  deploymentId?: string;
  action: string;
  scope?: string;
  target?: string;
  result: WorkspaceAuditResult;
  status?: number;
  error?: string;
  [key: string]: unknown;
}

class WorkspaceAuditLockTimeoutError extends Error {
  constructor() {
    super("workspace audit lock timed out");
    this.name = "WorkspaceAuditLockTimeoutError";
  }
}

export class WorkspaceAuditWriteError extends Error {
  constructor(cause: unknown) {
    super(
      cause instanceof WorkspaceAuditLockTimeoutError
        ? "workspace audit write failed: workspace audit lock timed out"
        : "workspace audit write failed",
      { cause },
    );
    this.name = "WorkspaceAuditWriteError";
  }
}

export class WorkspaceAuditReadError extends Error {
  constructor(cause: unknown) {
    super("workspace audit read failed", { cause });
    this.name = "WorkspaceAuditReadError";
  }
}

const writeQueues = new Map<string, Promise<void>>();

export function workspaceAuditPath(homeDir = HERMES_HOME): string {
  return join(homeDir, "desktop", "audit", "workspace-actions.jsonl");
}

export function workspaceAuditLockPath(homeDir = HERMES_HOME): string {
  return `${workspaceAuditPath(homeDir)}.lock`;
}

export function createWorkspaceActionId(): string {
  return `action-${randomUUID()}`;
}

export async function recordWorkspaceAction(
  input: WorkspaceAuditInput,
  options: WorkspaceAuditOptions = {},
): Promise<WorkspaceAuditRow> {
  const homeDir = options.homeDir ?? HERMES_HOME;
  const file = workspaceAuditPath(homeDir);
  try {
    const maxLines = resolveMaxLines(options.maxLines);
    const lockTimeoutMs = resolveLockTimeoutMs(options.lockTimeoutMs);
    const row = normalizeAuditRow(input);
    await withWriteQueue(file, async () => {
      const auditDir = join(homeDir, "desktop", "audit");
      await ensureSecureDirectories(auditDir);
      await withCrossProcessLock(file, lockTimeoutMs, async () => {
        let existing: WorkspaceAuditRow[] = [];
        try {
          existing = await readAuditRowsFromFile(file, maxLines);
        } catch (error) {
          if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") {
            throw error;
          }
        }
        const rows =
          maxLines === 1 ? [] : [...existing].reverse().slice(-(maxLines - 1));
        rows.push(row);
        await replaceAuditFile(file, rows);
      });
    });
    return row;
  } catch (error) {
    throw error instanceof WorkspaceAuditWriteError
      ? error
      : new WorkspaceAuditWriteError(error);
  }
}

export async function readWorkspaceAudit(
  limit: number,
  options: WorkspaceAuditOptions = {},
): Promise<WorkspaceAuditRow[]> {
  const file = workspaceAuditPath(options.homeDir ?? HERMES_HOME);
  try {
    const maxLines = resolveMaxLines(options.maxLines);
    const boundedLimit =
      Number.isFinite(limit) && limit > 0
        ? Math.min(Math.floor(limit), maxLines, HARD_MAX_LINES)
        : 0;
    if (boundedLimit === 0) return [];
    return (await readAuditRowsFromFile(file, boundedLimit)).slice(
      0,
      boundedLimit,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return [];
    throw error instanceof WorkspaceAuditReadError
      ? error
      : new WorkspaceAuditReadError(error);
  }
}

export function clampWorkspaceAuditLimit(
  limit: unknown = WORKSPACE_AUDIT_DEFAULT_LIMIT,
): number {
  const numeric =
    typeof limit === "number" && Number.isFinite(limit)
      ? Math.floor(limit)
      : WORKSPACE_AUDIT_DEFAULT_LIMIT;
  return Math.min(
    WORKSPACE_AUDIT_MAX_LIMIT,
    Math.max(1, numeric),
  );
}

export function projectWorkspaceAuditRow(
  row: WorkspaceAuditRow,
): WorkspaceAuditListRow {
  return {
    timestamp: row.timestamp,
    actionId: row.actionId,
    requestId:
      typeof row.requestId === "string" ? row.requestId : null,
    action: row.action,
    target: typeof row.target === "string" ? row.target : null,
    result: row.result,
  };
}

export async function workspaceAuditList(
  limit: number = WORKSPACE_AUDIT_DEFAULT_LIMIT,
): Promise<WorkspaceAuditListResult> {
  try {
    const rows = await readWorkspaceAudit(clampWorkspaceAuditLimit(limit));
    return {
      ok: true,
      rows: rows.map(projectWorkspaceAuditRow),
      error: null,
    };
  } catch {
    return {
      ok: false,
      rows: [],
      error: "workspace audit read failed",
    };
  }
}

export function workspaceAuditErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message || "workspace audit write failed"
    : "workspace audit write failed";
}

function resolveMaxLines(value: number | undefined): number {
  const resolved = value ?? DEFAULT_MAX_LINES;
  if (
    !Number.isInteger(resolved) ||
    resolved < 1 ||
    resolved > HARD_MAX_LINES
  ) {
    throw new TypeError(
      `workspace audit maxLines must be between 1 and ${HARD_MAX_LINES}`,
    );
  }
  return resolved;
}

function resolveLockTimeoutMs(value: number | undefined): number {
  const resolved = value ?? DEFAULT_LOCK_TIMEOUT_MS;
  if (
    !Number.isInteger(resolved) ||
    resolved < 0 ||
    resolved > MAX_LOCK_TIMEOUT_MS
  ) {
    throw new TypeError(
      `workspace audit lockTimeoutMs must be between 0 and ${MAX_LOCK_TIMEOUT_MS}`,
    );
  }
  return resolved;
}

function normalizeAuditRow(input: WorkspaceAuditInput): WorkspaceAuditRow {
  if (!SAFE_ID.test(input.actionId)) {
    throw new TypeError("workspace audit actionId is invalid");
  }
  if (typeof input.action !== "string" || input.action.trim() === "") {
    throw new TypeError("workspace audit action is required");
  }
  if (
    input.result !== "success" &&
    input.result !== "failure" &&
    input.result !== "cancelled"
  ) {
    throw new TypeError("workspace audit result is invalid");
  }

  const sanitized = sanitizeValue(input, 0, new WeakSet<object>());
  if (!isRecord(sanitized)) {
    throw new TypeError("workspace audit row is invalid");
  }
  const row = sanitized as WorkspaceAuditRow;
  row.timestamp =
    typeof row.timestamp === "string" &&
    Number.isFinite(Date.parse(row.timestamp))
      ? row.timestamp
      : new Date().toISOString();
  if (typeof input.requestId !== "string" || !SAFE_ID.test(input.requestId)) {
    delete row.requestId;
  }
  return row;
}

function sanitizeValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
): unknown {
  if (depth > MAX_AUDIT_DEPTH) return "[REDACTED]";
  if (
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value;
  }
  if (typeof value === "string") {
    return sanitizeString(value);
  }
  if (typeof value !== "object") return undefined;
  if (seen.has(value)) return "[REDACTED]";
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value
        .slice(0, 100)
        .map((item) => sanitizeValue(item, depth + 1, seen))
        .filter((item) => item !== undefined);
    }
    const sanitized: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (shouldOmitKey(key)) continue;
      const clean = sanitizeValue(nested, depth + 1, seen);
      if (clean !== undefined) sanitized[key] = clean;
    }
    return sanitized;
  } finally {
    seen.delete(value);
  }
}

function shouldOmitKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  const compact = normalized.replace(/[^a-z0-9]/g, "");
  return (
    OMITTED_KEYS.has(normalized) ||
    SECRET_KEY.test(compact) ||
    compact.endsWith("headers") ||
    compact.endsWith("body") ||
    compact.endsWith("payload") ||
    compact.endsWith("metadata") ||
    compact.endsWith("message") ||
    compact.endsWith("path") ||
    compact.endsWith("image") ||
    compact.endsWith("images")
  );
}

function sanitizeString(value: string): string {
  let sanitized = value
    .replace(SENSITIVE_VALUE, "$1=[REDACTED]")
    .replace(BEARER_VALUE, "Bearer [REDACTED]")
    .replace(JWT_VALUE, "[REDACTED]");
  if (sanitized.length > MAX_AUDIT_STRING_LENGTH) {
    sanitized = `${sanitized.slice(0, MAX_AUDIT_STRING_LENGTH)}…[TRUNCATED]`;
  }
  return sanitized;
}

async function ensureSecureDirectories(auditDir: string): Promise<void> {
  const desktopDir = join(auditDir, "..");
  await mkdir(desktopDir, { recursive: true, mode: 0o700 });
  await assertPlainDirectory(desktopDir);
  await chmod(desktopDir, 0o700);
  await mkdir(auditDir, { recursive: true, mode: 0o700 });
  await assertPlainDirectory(auditDir);
  await chmod(auditDir, 0o700);
}

async function readAuditRowsFromFile(
  file: string,
  limit: number,
): Promise<WorkspaceAuditRow[]> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const pathMetadata = await lstat(file);
    if (pathMetadata.isSymbolicLink() || !pathMetadata.isFile()) {
      throw new WorkspaceAuditReadError(
        new Error("audit path is not a regular file"),
      );
    }
    handle = await open(file, "r");
    const metadata = await handle.stat();
    if (!metadata.isFile()) {
      throw new WorkspaceAuditReadError(new Error("audit path is not a file"));
    }
    const length = Math.min(metadata.size, MAX_READ_BYTES);
    if (length === 0) return [];
    const start = Math.max(0, metadata.size - length);
    const bytes = Buffer.alloc(length);
    const read = await handle.read(bytes, 0, length, start);
    let text = bytes.subarray(0, read.bytesRead).toString("utf8");
    if (start > 0) {
      const firstNewline = text.indexOf("\n");
      if (firstNewline >= 0) text = text.slice(firstNewline + 1);
      else return [];
    }
    return parseAuditLines(text, limit);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") throw error;
    throw error instanceof WorkspaceAuditReadError
      ? error
      : new WorkspaceAuditReadError(error);
  } finally {
    await handle?.close();
  }
}

function parseAuditLines(text: string, limit: number): WorkspaceAuditRow[] {
  const rows: WorkspaceAuditRow[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]?.trim();
    if (!line) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      const sanitized = sanitizeValue(parsed, 0, new WeakSet<object>());
      if (!isRecord(sanitized)) continue;
      if (
        typeof sanitized.timestamp !== "string" ||
        typeof sanitized.actionId !== "string" ||
        !SAFE_ID.test(sanitized.actionId) ||
        typeof sanitized.action !== "string" ||
        !["success", "failure", "cancelled"].includes(String(sanitized.result))
      ) {
        continue;
      }
      if (
        sanitized.requestId !== undefined &&
        (typeof sanitized.requestId !== "string" ||
          !SAFE_ID.test(sanitized.requestId))
      ) {
        delete sanitized.requestId;
      }
      rows.push(sanitized as WorkspaceAuditRow);
      if (rows.length >= limit) break;
    } catch {
      // A partial or corrupted line does not hide newer valid rows.
    }
  }
  return rows;
}

async function replaceAuditFile(
  file: string,
  rows: WorkspaceAuditRow[],
): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    const serialized = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
    await writeFile(temporary, serialized, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    await chmod(temporary, 0o600);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function withWriteQueue(
  key: string,
  operation: () => Promise<void>,
): Promise<void> {
  const previous = writeQueues.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(operation);
  writeQueues.set(key, current);
  try {
    await current;
  } finally {
    if (writeQueues.get(key) === current) writeQueues.delete(key);
  }
}

type LockIdentity = {
  dev: number;
  ino: number;
  birthtimeMs: number;
};

type HeldAuditLock = {
  path: string;
  handle: Awaited<ReturnType<typeof open>>;
  identity: LockIdentity;
};

async function withCrossProcessLock(
  file: string,
  timeoutMs: number,
  operation: () => Promise<void>,
): Promise<void> {
  const lock = await acquireCrossProcessLock(`${file}.lock`, timeoutMs);
  try {
    await operation();
  } finally {
    await releaseCrossProcessLock(lock);
  }
}

async function acquireCrossProcessLock(
  lockPath: string,
  timeoutMs: number,
): Promise<HeldAuditLock> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const lock = await tryAcquireCrossProcessLock(lockPath);
    if (lock) return lock;
    await recoverStaleLockIfNeeded(lockPath);

    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new WorkspaceAuditLockTimeoutError();
    const retry = Math.min(LOCK_RETRY_INTERVAL_MS, remaining);
    await new Promise((resolve) => setTimeout(resolve, retry));
  }
}

async function tryAcquireCrossProcessLock(
  lockPath: string,
): Promise<HeldAuditLock | null> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "EEXIST") return null;
    throw error;
  }

  try {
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
    const metadata = await handle.stat();
    if (!metadata.isFile()) {
      throw new Error("audit lock path is not a regular file");
    }
    return {
      path: lockPath,
      handle,
      identity: lockIdentity(metadata),
    };
  } catch (error) {
    try {
      await unlink(lockPath);
    } catch (unlinkError) {
      if ((unlinkError as NodeJS.ErrnoException | null)?.code !== "ENOENT") {
        await handle.close().catch(() => undefined);
        throw new AggregateError(
          [error, unlinkError],
          "workspace audit lock setup failed and could not be released",
        );
      }
    }
    await handle.close();
    throw error;
  }
}

async function recoverStaleLockIfNeeded(lockPath: string): Promise<void> {
  let metadata: Awaited<ReturnType<typeof lstat>>;
  try {
    metadata = await lstat(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw error;
  }
  assertRegularLockFile(metadata);
  if (Date.now() - metadata.mtimeMs < STALE_LOCK_MS) return;

  let current: Awaited<ReturnType<typeof lstat>>;
  try {
    current = await lstat(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
    throw error;
  }
  assertRegularLockFile(current);
  if (!sameLockIdentity(lockIdentity(current), lockIdentity(metadata))) return;
  try {
    await unlink(lockPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw error;
  }
}

async function releaseCrossProcessLock(lock: HeldAuditLock): Promise<void> {
  let releaseError: unknown;
  try {
    const metadata = await lstat(lock.path);
    assertRegularLockFile(metadata);
    if (!sameLockIdentity(lock.identity, lockIdentity(metadata))) {
      throw new Error("audit lock path changed while held");
    }
    await unlink(lock.path);
  } catch (error) {
    releaseError = error;
  }

  try {
    await lock.handle.close();
  } catch (closeError) {
    if (releaseError) {
      throw new AggregateError(
        [releaseError, closeError],
        "workspace audit lock release failed",
      );
    }
    throw closeError;
  }
  if (releaseError) throw releaseError;
}

function assertRegularLockFile(metadata: {
  isFile(): boolean;
  isSymbolicLink(): boolean;
}): void {
  if (metadata.isSymbolicLink() || !metadata.isFile()) {
    throw new Error("audit lock path is not a regular file");
  }
}

function lockIdentity(metadata: {
  dev: number;
  ino: number;
  birthtimeMs: number;
}): LockIdentity {
  return {
    dev: metadata.dev,
    ino: metadata.ino,
    birthtimeMs: metadata.birthtimeMs,
  };
}

function sameLockIdentity(left: LockIdentity, right: LockIdentity): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    (left.ino !== 0 || left.birthtimeMs === right.birthtimeMs)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function assertPlainDirectory(directory: string): Promise<void> {
  const metadata = await lstat(directory);
  if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
    throw new Error("audit directory is not a regular directory");
  }
}

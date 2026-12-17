// console-backend C0 — route registry + HTTP server.
//
// The Agentic OS kernel as a headless Node service (doctrine:
// docs/plans/2026-10-07-second-brain-doctrine.md §3). C0 seeds the
// registry with the five already-Electron-free workspace-console
// modules and serves every registered capability as
// POST /api/console/<capability>. Streaming (chat SSE) is C1;
// this server is intentionally dependency-free (node:http).
//
// Never throws on request errors: handler results are always
// JSON-serializable result shapes (the "never throws / reason field"
// convention shared by the module family).

import { createServer, type IncomingMessage, type ServerResponse } from "http";
import type { AgUiEvent } from "@cubecloud/platform-core";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import {
  CONSOLE_CLIENT_ID_HEADER,
  CONSOLE_LEGACY_COOKIE_DELETION,
  CONSOLE_SESSION_HEADER,
  CONSOLE_SESSION_MAX_AGE_MS,
  parseConsoleJson,
  stringifyConsoleJson,
  isValidConsoleClientId,
  type ConsoleCapabilityContext,
  type ConsolePushSinks,
  type ConsoleSessionBootstrapResponse,
} from "./console-session.ts";
import {
  renderConsoleSessionPrelude,
  renderConsoleLoginHtml,
  serveRenderer,
  renderShimJs,
} from "./shell.ts";

/** A kernel capability: one preload bridge analog, one HTTP route. */
export interface ConsoleCapability {
  /** Preload bridge method name (the parity key against preload/index.ts). */
  readonly name: string;
  /** The desktop IPC channel this route replaces (traceability). */
  readonly ipcChannel: string;
  /** Handler: argv[0] is a JSON-encodable args array from the caller. */
  readonly handler: (
    args: unknown[],
    context?: ConsoleCapabilityContext,
  ) => Promise<unknown>;
}

type Registry = Map<string, ConsoleCapability>;

export class ConsoleRouteRegistry {
  private readonly routes: Registry = new Map();

  register(cap: ConsoleCapability): void {
    if (this.routes.has(cap.name)) {
      throw new Error(`duplicate capability: ${cap.name}`);
    }
    this.routes.set(cap.name, cap);
  }

  /** Resolved route info for the parity checker + router. */
  list(): Array<{ name: string; ipcChannel: string }> {
    return [...this.routes.values()].map((c) => ({
      name: c.name,
      ipcChannel: c.ipcChannel,
    }));
  }

  get(name: string): ConsoleCapability | undefined {
    return this.routes.get(name);
  }

  get size(): number {
    return this.routes.size;
  }
}

export interface ConsoleServerOptions {
  /** Browser shell extension (C1): serve the built renderer at /, the
   *  generated shim at /shim.js, and SSE push sinks at /api/events/. */
  readonly rendererRoot?: string | null;
  /** Live push sinks: channel → client-bound SSE responses. */
  readonly pushSinks?: ConsolePushSinks;
  /** Operator secret accepted only by the browser bootstrap endpoint. */
  readonly authToken?: string | null;
  /** Optional expiry for the token, as epoch milliseconds. After this
   *  instant the gate refuses with 401 "console token expired" even though
   *  the value still matches. Omit (or leave undefined) for a token with no
   *  lifetime - the pre-existing operator-override behavior. */
  readonly authTokenExpiresAt?: number | null;
  /** Exact browser origin when the kernel is exposed through a reverse
   *  proxy. Added to the fixed loopback origins for the listening port. */
  readonly publicOrigin?: string | null;
  /**
   * AG-UI run endpoint (`POST /api/ag-ui/run`).
   *
   * AG-UI is the *edge* protocol: it is how an external client drives this
   * kernel, not how the kernel talks to itself. Without this the codec in
   * `packages/platform-core/src/ag-ui.ts` had no consumer, so the protocol
   * claim was untestable from outside.
   *
   * The handler receives the parsed `RunAgentInput` and a sink it calls for
   * every event; the sink serializes as SSE. Returning from the handler ends
   * the run. It lives here, beside `/api/events/`, because this is the only
   * surface in the product that already speaks SSE and already owns an auth
   * gate — putting it behind the Electron IPC boundary would have meant
   * calling a "protocol adapter" in-process, which is not a protocol.
   */
  readonly agUiRun?: AgUiRunHandler | null;
}

/** One AG-UI run. `emit` serializes an event to the client. Typed against the
 *  protocol's own event union so the kernel cannot invent a malformed event. */
export type AgUiRunHandler = (input: {
  threadId: string;
  runId: string;
  messages: unknown[];
  state: unknown;
  resume: unknown[];
  signal: AbortSignal;
  emit: (event: AgUiEvent) => void;
}) => Promise<void>;

function tokenMatches(supplied: string | null | undefined, expected: string): boolean {
  if (typeof supplied !== "string") return false;
  const actualBytes = Buffer.from(supplied, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return (
    actualBytes.length === expectedBytes.length &&
    timingSafeEqual(actualBytes, expectedBytes)
  );
}

function tokenExpired(expiresAt?: number | null): boolean {
  return expiresAt !== null && expiresAt !== undefined && Date.now() >= expiresAt;
}

function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.href !== `${url.origin}/`) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "[::1]"
  ) {
    return true;
  }
  const octets = normalized.split(".");
  return (
    octets.length === 4 &&
    octets[0] === "127" &&
    octets.every((octet) => /^\d+$/.test(octet) && Number(octet) <= 255)
  );
}

function allowedRequestOrigins(
  req: IncomingMessage,
  publicOrigin?: string | null,
): Set<string> {
  const allowed = new Set<string>();
  const localPort = req.socket.localPort;
  if (typeof localPort === "number") {
    for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
      const origin = normalizeOrigin(`http://${host}:${localPort}`);
      if (origin) allowed.add(origin);
    }
  }
  if (typeof publicOrigin === "string" && publicOrigin.trim()) {
    const origin = normalizeOrigin(publicOrigin);
    if (origin) {
      allowed.add(origin);
      const publicUrl = new URL(origin);
      const publicHost = publicUrl.hostname;
      if (isLoopbackHostname(publicHost)) {
        const publicPort = publicUrl.port ? `:${publicUrl.port}` : "";
        for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
          const alias = normalizeOrigin(
            `${publicUrl.protocol}//${host}${publicPort}`,
          );
          if (alias) allowed.add(alias);
        }
      }
    }
  }
  return allowed;
}

function allowedRequestHosts(
  req: IncomingMessage,
  publicOrigin?: string | null,
): Set<string> {
  return new Set(
    [...allowedRequestOrigins(req, publicOrigin)].map((origin) =>
      new URL(origin).host.toLowerCase(),
    ),
  );
}

function originAllowed(
  req: IncomingMessage,
  publicOrigin?: string | null,
): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) {
    // Originless calls are still supported only for an explicitly tokenless
    // kernel. Session-authenticated requests use exactOrigin below.
    return true;
  }
  if (typeof origin !== "string") return false;
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite !== undefined && fetchSite !== "same-origin") return false;
  const normalized = normalizeOrigin(origin);
  return normalized !== null && allowedRequestOrigins(req, publicOrigin).has(normalized);
}

function exactRequestOrigin(
  req: IncomingMessage,
  publicOrigin?: string | null,
): string | null {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (
    typeof origin !== "string" ||
    typeof host !== "string" ||
    req.headers["sec-fetch-site"] !== "same-origin" ||
    !allowedRequestHosts(req, publicOrigin).has(host.toLowerCase())
  ) {
    return null;
  }
  const normalizedOrigin = normalizeOrigin(origin);
  if (
    !normalizedOrigin ||
    !allowedRequestOrigins(req, publicOrigin).has(normalizedOrigin) ||
    new URL(normalizedOrigin).host.toLowerCase() !== host.toLowerCase()
  ) {
    return null;
  }
  return normalizedOrigin;
}

interface ConsoleSessionRecord {
  expiresAt: number;
  origin: string;
  timer: ReturnType<typeof setTimeout>;
}

function consoleClientContext(
  req: IncomingMessage,
): ConsoleCapabilityContext | null {
  const clientId = req.headers[CONSOLE_CLIENT_ID_HEADER];
  return isValidConsoleClientId(clientId) ? { clientId } : null;
}

function consoleSessionDigest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

/**
 * Inverse of the shim's `tagBinary`.
 *
 * JSON cannot carry bytes, so the browser shell wraps binary arguments as
 * `{ __kernelBinary: true, data: number[] }`. Electron handlers expect a
 * Buffer, and `Buffer.from(new Uint8Array(...))` keeps both `length` and the
 * bytes intact — handing them the tagged object instead made dictation fail
 * with "unsupported audio format (head=b'')".
 */
export function untagBinary(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(untagBinary);
  if (!value || typeof value !== "object") return value;
  const tagged = value as { __kernelBinary?: unknown; data?: unknown };
  if (tagged.__kernelBinary === true && Array.isArray(tagged.data)) {
    return Buffer.from(Uint8Array.from(tagged.data as number[]));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    (value as Record<string, unknown>)[key] = untagBinary(
      (value as Record<string, unknown>)[key],
    );
  }
  return value;
}

export function createConsoleServer(
  registry: ConsoleRouteRegistry,
  options: ConsoleServerOptions = {},
): ReturnType<typeof createServer> {
  const consoleSessions = new Map<string, ConsoleSessionRecord>();

  const deleteConsoleSession = (digest: string): void => {
    const record = consoleSessions.get(digest);
    if (!record) return;
    clearTimeout(record.timer);
    consoleSessions.delete(digest);
  };

  const purgeExpiredConsoleSessions = (): void => {
    const now = Date.now();
    for (const [digest, record] of consoleSessions) {
      if (record.expiresAt <= now) deleteConsoleSession(digest);
    }
  };

  const issueConsoleSession = (
    origin: string,
  ): ConsoleSessionBootstrapResponse => {
    purgeExpiredConsoleSessions();
    const now = Date.now();
    const operatorExpiry =
      options.authTokenExpiresAt === null ||
      options.authTokenExpiresAt === undefined
        ? Number.POSITIVE_INFINITY
        : options.authTokenExpiresAt;
    const expiresAt = Math.min(
      now + CONSOLE_SESSION_MAX_AGE_MS,
      operatorExpiry,
    );
    let sessionToken = "";
    let digest = "";
    do {
      sessionToken = randomBytes(32).toString("base64url");
      digest = consoleSessionDigest(sessionToken);
    } while (consoleSessions.has(digest));

    const timer = setTimeout(
      () => deleteConsoleSession(digest),
      Math.max(0, expiresAt - now),
    );
    timer.unref?.();
    consoleSessions.set(digest, { expiresAt, origin, timer });
    return { sessionToken, expiresAt };
  };

  const readConsoleSession = (
    req: IncomingMessage,
    origin: string,
  ): ConsoleSessionRecord | null => {
    const supplied = req.headers[CONSOLE_SESSION_HEADER];
    if (
      typeof supplied !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(supplied)
    ) {
      return null;
    }
    const digest = consoleSessionDigest(supplied);
    const record = consoleSessions.get(digest);
    if (!record) return null;
    if (record.expiresAt <= Date.now() || record.origin !== origin) {
      deleteConsoleSession(digest);
      return null;
    }
    return record;
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("content-type", "application/json");
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      let sessionExpiresAt: number | null = null;
      const signIn =
        (req.method === "GET" || req.method === "HEAD") &&
        url.pathname === "/sign-in";
      if (signIn && options.authToken) {
        res.statusCode = 200;
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.setHeader("set-cookie", CONSOLE_LEGACY_COOKIE_DELETION);
        res.setHeader("referrer-policy", "no-referrer");
        res.setHeader("x-content-type-options", "nosniff");
        res.setHeader(
          "content-security-policy",
          "default-src 'none'; style-src 'unsafe-inline'; " +
            "script-src 'unsafe-inline'; connect-src 'self'; " +
            "form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        );
        res.setHeader("x-frame-options", "DENY");
        res.end(
          req.method === "HEAD" ? undefined : renderConsoleLoginHtml(),
        );
        return;
      }

      if (
        req.method === "POST" &&
        url.pathname === "/api/console/bootstrap"
      ) {
        res.setHeader("cache-control", "no-store");
        const origin = exactRequestOrigin(req, options.publicOrigin);
        if (!origin) {
          res.statusCode = 403;
          res.end(
            JSON.stringify({ success: false, error: "cross-origin request refused" }),
          );
          return;
        }
        const expected = options.authToken;
        if (!expected) {
          res.statusCode = 404;
          res.end(
            JSON.stringify({ success: false, error: "console bootstrap unavailable" }),
          );
          return;
        }
        if (tokenExpired(options.authTokenExpiresAt)) {
          res.statusCode = 401;
          res.setHeader(
            "www-authenticate",
            'Bearer error="invalid_token", error_description="console kernel token expired"',
          );
          res.end(
            JSON.stringify({ success: false, error: "console token expired" }),
          );
          return;
        }
        const header = req.headers["x-console-token"];
        if (
          typeof header !== "string" ||
          !tokenMatches(header, expected)
        ) {
          res.statusCode = 401;
          res.end(
            JSON.stringify({ success: false, error: "invalid console token" }),
          );
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify(issueConsoleSession(origin)));
        return;
      }
      // ── Transport security gate ──────────────────────────────────
      // Applies to the data routes, i.e. /api/*. /health, /shim.js, assets,
      // and the unauthenticated login page stay open.
      const gated = url.pathname.startsWith("/api/");
      if (gated) {
        if (options.authToken) {
          if (
            req.headers.origin !== undefined &&
            !originAllowed(req, options.publicOrigin)
          ) {
            res.statusCode = 403;
            res.end(
              JSON.stringify({ success: false, error: "cross-origin request refused" }),
            );
            return;
          }
          if (req.headers["x-console-token"] !== undefined) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({
                success: false,
                error: "operator token is bootstrap-only",
              }),
            );
            return;
          }
          const supplied = req.headers[CONSOLE_SESSION_HEADER];
          if (
            typeof supplied !== "string" ||
            !/^[A-Za-z0-9_-]{43}$/.test(supplied)
          ) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({ success: false, error: "invalid console session" }),
            );
            return;
          }
          const origin = exactRequestOrigin(req, options.publicOrigin);
          if (!origin) {
            res.statusCode = 403;
            res.end(
              JSON.stringify({ success: false, error: "cross-origin request refused" }),
            );
            return;
          }
          const session = readConsoleSession(req, origin);
          if (!session) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({ success: false, error: "invalid console session" }),
            );
            return;
          }
          sessionExpiresAt = session.expiresAt;
        } else if (!originAllowed(req, options.publicOrigin)) {
          res.statusCode = 403;
          res.end(
            JSON.stringify({ success: false, error: "cross-origin request refused" }),
          );
          return;
        }
      }
      // Browser shell (C1-finish)
      if (
        options.rendererRoot &&
        serveRenderer(
          req,
          res,
          options.rendererRoot,
          Boolean(options.authToken),
        )
      ) {
        return;
      }
      if (
        options.rendererRoot &&
        req.method === "GET" &&
        url.pathname === "/console-prelude.js"
      ) {
        res.setHeader("content-type", "application/javascript; charset=utf-8");
        res.setHeader("cache-control", "no-store");
        res.end(options.authToken ? renderConsoleSessionPrelude() : "");
        return;
      }
      if (options.rendererRoot && req.method === "GET" && url.pathname === "/shim.js") {
        res.setHeader("content-type", "application/javascript; charset=utf-8");
        // Deliberately NO token: the shim runs before the shell has any
        // credential, and a cross-origin <script src> could read an embedded
        // one. Browser sessions are read from origin-scoped localStorage.
        res.end(renderShimJs(registry));
        return;
      }
      if (
        options.pushSinks &&
        req.method === "POST" &&
        url.pathname.startsWith("/api/events/")
      ) {
        const context = consoleClientContext(req);
        if (!context) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              success: false,
              error: "invalid console client id",
            }),
          );
          return;
        }
        const channel = decodeURIComponent(url.pathname.slice("/api/events/".length));
        res.setHeader("content-type", "text/event-stream");
        res.setHeader("cache-control", "no-cache");
        res.setHeader("connection", "keep-alive");
        res.write(": connected\n\n");
        let channelSinks = options.pushSinks.get(channel);
        if (!channelSinks) {
          channelSinks = new Set();
          options.pushSinks.set(channel, channelSinks);
        }
        const sink = { clientId: context.clientId, response: res };
        channelSinks.add(sink);
        let expiryTimer: ReturnType<typeof setTimeout> | null = null;
        if (sessionExpiresAt !== null) {
          expiryTimer = setTimeout(
            () => res.end(),
            Math.max(0, sessionExpiresAt - Date.now()),
          );
          expiryTimer.unref?.();
        }
        const cleanup = (): void => {
          if (expiryTimer) clearTimeout(expiryTimer);
          channelSinks!.delete(sink);
          if (
            channelSinks!.size === 0 &&
            options.pushSinks!.get(channel) === channelSinks
          ) {
            options.pushSinks!.delete(channel);
          }
        };
        req.on("aborted", cleanup);
        res.on("close", cleanup);
        return;
      }
      if (req.method === "GET" && url.pathname === "/health") {
        res.end(
          JSON.stringify({
            status: "ok",
            kernel: "console-backend",
            capabilities: registry.size,
            routes: registry.list(),
          }),
        );
        return;
      }
      // AG-UI run endpoint. The auth gate above already applied: this path
      // starts with /api/, so a cross-origin or unauthenticated caller was
      // refused before reaching here.
      if (options.agUiRun && req.method === "POST" && url.pathname === "/api/ag-ui/run") {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const raw = Buffer.concat(chunks).toString("utf8");
        let decodedInput: unknown;
        try {
          decodedInput = raw ? parseConsoleJson(raw) : {};
        } catch (err) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              success: false,
              error:
                err instanceof SyntaxError
                  ? "invalid JSON body"
                  : err instanceof Error
                    ? err.message
                    : "invalid console binary payload",
            }),
          );
          return;
        }
        if (
          typeof decodedInput !== "object" ||
          decodedInput === null ||
          Array.isArray(decodedInput)
        ) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              success: false,
              error: "AG-UI request body must be a JSON object",
            }),
          );
          return;
        }
        const input = decodedInput as Record<string, unknown>;
        const threadId =
          typeof input.threadId === "string" && input.threadId
            ? input.threadId
            : `thread-${Date.now()}`;
        const runId =
          typeof input.runId === "string" && input.runId
            ? input.runId
            : `run-${Date.now()}`;
        res.setHeader("content-type", "text/event-stream");
        res.setHeader("cache-control", "no-cache");
        res.setHeader("connection", "keep-alive");
        res.write(": connected\n\n");
        const abortController = new AbortController();
        const abortRun = (): void => abortController.abort();
        req.once("aborted", abortRun);
        res.once("close", abortRun);
        const expiryTimer =
          sessionExpiresAt === null
            ? null
            : setTimeout(
                () => {
                  abortRun();
                  res.end();
                },
                Math.max(0, sessionExpiresAt - Date.now()),
              );
        expiryTimer?.unref?.();
        let terminalEmitted = false;
        const emit = (event: AgUiEvent): void => {
          if (
            event.type === "RUN_ERROR" ||
            event.type === "RUN_FINISHED"
          ) {
            if (terminalEmitted) return;
            terminalEmitted = true;
          }
          // AG-UI rule 1 (encoded in the codec, enforced here too): optional
          // fields with no value are omitted, never sent as `null`.
          if (!res.destroyed && !res.writableEnded) {
            res.write(`data: ${stringifyConsoleJson(event)}\n\n`);
          }
        };
        try {
          await options.agUiRun({
            threadId,
            runId,
            messages: Array.isArray(input.messages) ? input.messages : [],
            state: input.state ?? null,
            resume: Array.isArray(input.resume) ? input.resume : [],
            signal: abortController.signal,
            emit,
          });
        } catch (err) {
          // RUN_ERROR carries no thread/run id upstream; the run is already
          // scoped by the response stream it arrives on.
          emit({
            type: "RUN_ERROR",
            message: err instanceof Error ? err.message : String(err),
          });
        } finally {
          if (expiryTimer) clearTimeout(expiryTimer);
          req.off("aborted", abortRun);
          res.off("close", abortRun);
        }
        res.end();
        return;
      }
      if (req.method !== "POST") {
        res.statusCode = 405;
        res.end(JSON.stringify({ success: false, error: "method not allowed" }));
        return;
      }
      const name = url.pathname.replace(/^\/api\/console\//, "");
      const cap = registry.get(name);
      if (!cap) {
        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, error: `no capability: ${name}` }));
        return;
      }
      const context = consoleClientContext(req);
      if (!context) {
        res.statusCode = 400;
        res.end(
          JSON.stringify({
            success: false,
            error: "invalid console client id",
          }),
        );
        return;
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const raw = Buffer.concat(chunks).toString("utf8");
      // Two distinct refusals, kept separate so a caller can tell a broken
      // request from a broken shape:
      //   - unparseable JSON
      //   - valid JSON that is not the args ARRAY every handler expects
      //
      // Without the shape check a body like `{}` reaches the handler as an
      // object and the first `args[0]` throws inside the handler's own spread,
      // which surfaced as a 500 naming "Spread syntax requires ...iterable" —
      // reading as a defect in the capability rather than in the request.
      let parsed: unknown = [];
      if (raw) {
        try {
          parsed = parseConsoleJson(raw);
        } catch (err) {
          res.statusCode = 400;
          res.end(
            JSON.stringify({
              success: false,
              error:
                err instanceof SyntaxError
                  ? "invalid JSON body"
                  : err instanceof Error
                    ? err.message
                    : "invalid console binary payload",
            }),
          );
          return;
        }
      }
      // The browser shim tags binary arguments ({__kernelBinary, data}) because
      // JSON has no bytes and Buffer is absent there. Rebuild the Buffers the
      // Electron handlers expect before dispatch.
      parsed = untagBinary(parsed);
      if (!Array.isArray(parsed)) {
        res.statusCode = 400;
        res.end(
          JSON.stringify({
            success: false,
            error: "request body must be a JSON args array, e.g. [ ]",
          }),
        );
        return;
      }
      const args: unknown[] = parsed;
      const result = await cap.handler(args, context);
      // Only an ABSENT return (undefined) becomes a transport ack. A
      // `null` is a value the caller asked for and must survive: the
      // preload-equivalent methods return `string | null` / `boolean`,
      // so collapsing null into `{ success: true }` hands the renderer an
      // object where it type-checked a string, and `v.match(...)` throws.
      res.end(
        stringifyConsoleJson(
          result === undefined ? { success: true } : result,
        ),
      );
    } catch (err) {
      res.statusCode = 500;
      res.end(
        JSON.stringify({
          success: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  });
  server.on("close", () => {
    for (const digest of [...consoleSessions.keys()]) {
      deleteConsoleSession(digest);
    }
  });
  return server;
}
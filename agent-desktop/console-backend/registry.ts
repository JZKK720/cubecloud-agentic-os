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
import { serveRenderer, renderShimJs } from "./shell.ts";

/** A kernel capability: one preload bridge analog, one HTTP route. */
export interface ConsoleCapability {
  /** Preload bridge method name (the parity key against preload/index.ts). */
  readonly name: string;
  /** The desktop IPC channel this route replaces (traceability). */
  readonly ipcChannel: string;
  /** Handler: argv[0] is a JSON-encodable args array from the caller. */
  readonly handler: (args: unknown[]) => Promise<unknown>;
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
  /** Live push sinks: channel → SSE response. Managed by the caller. */
  readonly pushSinks?: Map<string, ServerResponse>;
  /** Shared-secret required on every data request. When set, callers must
   *  supply it in `x-console-token` or the SameSite console cookie. */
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
  emit: (event: AgUiEvent) => void;
}) => Promise<void>;

/** The shell's session cookie. The token is delivered here rather than
 *  embedded in /shim.js: a cross-origin page CAN load and execute a
 *  script (no CORS needed) and could read an embedded global, but it can
 *  neither read nor send a SameSite=Strict cookie. */
const CONSOLE_COOKIE = "console_token";

function readCookie(req: IncomingMessage, name: string): string | null {
  const header = req.headers.cookie;
  if (typeof header !== "string") return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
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
    // The credential gate below allows server clients and tokenless
    // kernels, but adds a fixed-host check for ambient cookie auth.
    return true;
  }
  if (typeof origin !== "string") return false;
  const fetchSite = req.headers["sec-fetch-site"];
  if (fetchSite !== undefined && fetchSite !== "same-origin") return false;
  const normalized = normalizeOrigin(origin);
  return normalized !== null && allowedRequestOrigins(req, publicOrigin).has(normalized);
}

function readConsoleCredential(req: IncomingMessage): {
  supplied: string | null;
  explicitHeader: boolean;
} {
  const header = req.headers["x-console-token"];
  if (header !== undefined) {
    return {
      supplied: typeof header === "string" ? header : null,
      explicitHeader: true,
    };
  }
  return {
    supplied: readCookie(req, CONSOLE_COOKIE),
    explicitHeader: false,
  };
}

function originlessCookieAllowed(
  req: IncomingMessage,
  publicOrigin?: string | null,
): boolean {
  const host = req.headers.host;
  return (
    req.headers["sec-fetch-site"] === "same-origin" &&
    typeof host === "string" &&
    allowedRequestHosts(req, publicOrigin).has(host.toLowerCase())
  );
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
) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader("content-type", "application/json");
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      // Bootstrap the shell's credential only on the same-origin HTML load,
      // never on /health, /shim.js, assets, or arbitrary GET routes. A
      // cross-origin page cannot read or send this SameSite=Strict cookie.
      if (
        options.authToken &&
        (req.method === "GET" || req.method === "HEAD") &&
        (url.pathname === "/" || url.pathname === "/index.html")
      ) {
        res.setHeader(
          "set-cookie",
          `${CONSOLE_COOKIE}=${encodeURIComponent(options.authToken)}; ` +
            "HttpOnly; SameSite=Strict; Path=/",
        );
      }
      // ── Transport security gate ──────────────────────────────────
      // Applies to the DATA routes only, i.e. /api/*. The static shell
      // (/, /shim.js, assets) must stay open: the SPA load is what
      // establishes the SameSite bootstrap cookie, so gating it is a
      // chicken-and-egg deadlock where the browser receives 401 instead of
      // the app and no user can ever authenticate. /health is likewise open
      // for the container HEALTHCHECK, which holds no credential.
      const gated = url.pathname.startsWith("/api/");
      if (gated) {
        if (!originAllowed(req, options.publicOrigin)) {
          res.statusCode = 403;
          res.end(
            JSON.stringify({ success: false, error: "cross-origin request refused" }),
          );
          return;
        }
        const expected = options.authToken;
        if (expected) {
          const expiresAt = options.authTokenExpiresAt ?? null;
          if (expiresAt !== null && Date.now() > expiresAt) {
            // A token that reached its configured lifetime is no longer
            // accepted even though the value still matches. Reported
            // distinctly from "invalid" so an operator (or automation) knows
            // to fetch a fresh token instead of debugging credentials.
            res.statusCode = 401;
            res.setHeader("www-authenticate", 'Bearer error="invalid_token", error_description="console kernel token expired"');
            res.end(
              JSON.stringify({ success: false, error: "console token expired" }),
            );
            return;
          }
          const { supplied, explicitHeader } = readConsoleCredential(req);
          const cookieAuthenticated =
            !explicitHeader && supplied === expected;
          if (
            req.headers.origin === undefined &&
            cookieAuthenticated &&
            !originlessCookieAllowed(req, options.publicOrigin)
          ) {
            res.statusCode = 403;
            res.end(
              JSON.stringify({ success: false, error: "cross-origin request refused" }),
            );
            return;
          }
          if (supplied !== expected) {
            res.statusCode = 401;
            res.end(
              JSON.stringify({ success: false, error: "invalid console token" }),
            );
            return;
          }
        }
      }
      // Browser shell (C1-finish)
      if (options.rendererRoot && serveRenderer(req, res, options.rendererRoot)) {
        return;
      }
      if (options.rendererRoot && req.method === "GET" && url.pathname === "/shim.js") {
        res.setHeader("content-type", "application/javascript; charset=utf-8");
        // Deliberately NO token: the shim runs before the shell has any
        // credential, and a cross-origin <script src> could read an
        // embedded one. Auth rides the SameSite cookie instead.
        res.end(renderShimJs(registry));
        return;
      }
      if (options.pushSinks && req.method === "GET" && url.pathname.startsWith("/api/events/")) {
        const channel = decodeURIComponent(url.pathname.slice("/api/events/".length));
        res.setHeader("content-type", "text/event-stream");
        res.setHeader("cache-control", "no-cache");
        res.setHeader("connection", "keep-alive");
        res.write(": connected\n\n");
        options.pushSinks.set(channel, res);
        req.on("close", () => options.pushSinks!.delete(channel));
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
        let input: Record<string, unknown>;
        try {
          input = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        } catch {
          res.statusCode = 400;
          res.end(
            JSON.stringify({ success: false, error: "invalid JSON body" }),
          );
          return;
        }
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
        const emit = (event: AgUiEvent) => {
          // AG-UI rule 1 (encoded in the codec, enforced here too): optional
          // fields with no value are omitted, never sent as `null`.
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        try {
          await options.agUiRun({
            threadId,
            runId,
            messages: Array.isArray(input.messages) ? input.messages : [],
            state: input.state ?? null,
            resume: Array.isArray(input.resume) ? input.resume : [],
            emit,
          });
        } catch (err) {
          // RUN_ERROR carries no thread/run id upstream; the run is already
          // scoped by the response stream it arrives on.
          emit({
            type: "RUN_ERROR",
            message: err instanceof Error ? err.message : String(err),
          });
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
          parsed = JSON.parse(raw);
        } catch {
          res.statusCode = 400;
          res.end(JSON.stringify({ success: false, error: "invalid JSON body" }));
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
      const result = await cap.handler(args);
      // Only an ABSENT return (undefined) becomes a transport ack. A
      // `null` is a value the caller asked for and must survive: the
      // preload-equivalent methods return `string | null` / `boolean`,
      // so collapsing null into `{ success: true }` hands the renderer an
      // object where it type-checked a string, and `v.match(...)` throws.
      res.end(JSON.stringify(result === undefined ? { success: true } : result));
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
}
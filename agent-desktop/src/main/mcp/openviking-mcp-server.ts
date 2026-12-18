// Read-only OpenViking MCP broker — the OpenAI/Foundry-side interop surface
// for the operator-hosted OpenViking context database (AGPL-3.0 core;
// interop only, never vendored).
//
// Shape mirrors `helix-foundry-mcp-server.ts`: a loopback HTTP broker with a
// single bearer registration token, exposing a small allowlisted JSON-RPC
// tool surface. The OpenViking user API key is read from the desktop config
// (`loadOpenVikingAppConfig`), used for the upstream `/mcp` call, and never
// returned or logged by this module.

import { createHash, randomBytes, timingSafeEqual } from "crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "http";
import { join } from "path";
import { HERMES_HOME } from "../homer";
import { hostGatewayCandidates } from "../managed-apps/endpoint-candidates";
import {
  loadOpenVikingAppConfig,
  probeOpenVikingConfigured,
} from "../managed-apps/tools";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 6787;
const MAX_BODY_BYTES = 64 * 1024;
const PROTOCOL_VERSION = "2024-11-05";
const SERVER_NAME = "openviking-mcp-server";
const SERVER_VERSION = "0.1.0";
const REGISTRATION_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const UPSTREAM_TIMEOUT_MS = 15_000;

export const OPENVIKING_MCP_TOOL_NAMES = [
  "openviking_search",
  "openviking_list",
  "openviking_read",
  "openviking_health",
] as const;

export interface OpenVikingMcpReadDispatcher {
  search(input: { query: string; limit?: number }): Promise<{
    ok: boolean;
    text: string;
  }>;
  list(input: { uri?: string; limit?: number }): Promise<{
    ok: boolean;
    text: string;
  }>;
  read(input: { uri: string }): Promise<{ ok: boolean; text: string }>;
  health(): Promise<{ ok: boolean; text: string }>;
}

export interface OpenVikingMcpHandlerOptions {
  registrationToken: string;
  dispatcher?: OpenVikingMcpReadDispatcher;
}

export interface OpenVikingMcpStartOptions {
  host?: string;
  port?: number;
  advertisedHost?: string;
  advertisedPort?: number;
  dispatcher?: OpenVikingMcpReadDispatcher;
  homeDir?: string;
}

export interface OpenVikingMcpRegistration {
  url: string;
  registrationToken: string;
}

const TOOL_DEFINITIONS = [
  {
    name: "openviking_search",
    description:
      "Search the OpenViking context database (memories, resources, skills) by semantic query. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 2048 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "openviking_list",
    description:
      "List one directory under the viking:// filesystem (e.g. viking://resources). Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        uri: { type: "string", minLength: 1, maxLength: 2048 },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "openviking_read",
    description: "Read one viking:// file from OpenViking. Read-only.",
    inputSchema: {
      type: "object",
      properties: {
        uri: { type: "string", minLength: 1, maxLength: 2048 },
      },
      required: ["uri"],
      additionalProperties: false,
    },
  },
  {
    name: "openviking_health",
    description: "Report OpenViking health/version. Read-only.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
] as const;

let activeServer: Server | null = null;
let activeRegistration: OpenVikingMcpRegistration | null = null;
let starting: Promise<OpenVikingMcpRegistration> | null = null;

export function openVikingMcpRegistrationPath(
  homeDir = HERMES_HOME,
): string {
  return join(homeDir, "desktop", "openviking-mcp-registration.json");
}

export function readOpenVikingMcpRegistration(
  homeDir = HERMES_HOME,
): OpenVikingMcpRegistration | null {
  let raw: string;
  try {
    raw = readFileSync(openVikingMcpRegistrationPath(homeDir), "utf8");
  } catch {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  const url = record.url;
  const registrationToken = record.registrationToken;
  if (
    typeof url !== "string" ||
    (!url.startsWith("http://") && !url.startsWith("https://")) ||
    typeof registrationToken !== "string" ||
    !REGISTRATION_TOKEN_PATTERN.test(registrationToken)
  ) {
    return null;
  }
  return { url, registrationToken };
}

function persistOpenVikingMcpRegistration(
  registration: OpenVikingMcpRegistration,
  homeDir: string,
): void {
  const file = openVikingMcpRegistrationPath(homeDir);
  const dir = join(homeDir, "desktop");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(registration, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") chmodSync(file, 0o600);
  } catch {
    // Best-effort: broker still serves the in-memory token.
  }
}

export function clearOpenVikingMcpRegistration(homeDir = HERMES_HOME): void {
  try {
    unlinkSync(openVikingMcpRegistrationPath(homeDir));
  } catch {
    // Already absent.
  }
}

/** Upstream dispatcher: proxying to the operator-configured OpenViking
 *  server's `/mcp` endpoint with the saved user key. */
export function createProductionOpenVikingMcpDispatcher(): OpenVikingMcpReadDispatcher {
  return {
    async search(input) {
      return callOpenVikingMcpTool("search", {
        query: input.query,
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      });
    },
    async list(input) {
      return callOpenVikingMcpTool("list", {
        uri: input.uri ?? "viking://",
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      });
    },
    async read(input) {
      return callOpenVikingMcpTool("read", { uri: input.uri });
    },
    async health() {
      try {
        const probe = await probeOpenVikingConfigured();
        if (!probe.reachable) {
          return {
            ok: false,
            text: `OpenViking unreachable: ${probe.error ?? "no answer"}`,
          };
        }
        const sessions =
          probe.sessionCount === null
            ? ""
            : `, sessions=${probe.sessionCount}`;
        return {
          ok: true,
          text: `OpenViking reachable at ${probe.baseUrl}${sessions}${probe.authNote ? ` (${probe.authNote})` : ""}`,
        };
      } catch {
        return { ok: false, text: "OpenViking health check failed" };
      }
    },
  };
}

async function callOpenVikingMcpTool(
  name: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; text: string }> {
  const config = loadOpenVikingAppConfig();
  const apiKey = config.apiKey?.trim();
  if (!apiKey) {
    return {
      ok: false,
      text: "OpenViking API key is not configured (set it in the Tools panel).",
    };
  }
  // The saved URL is what the operator typed (often loopback). Inside the
  // console container that loopback is the container's own, so a host-started
  // OpenViking only answers through host.docker.internal — the same candidate
  // rule the probe/managed-app adapters apply.
  const candidates = hostGatewayCandidates(
    config.baseUrl.replace(/\/+$/, ""),
  );
  let lastError = `OpenViking MCP ${name} request failed`;
  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const response = await fetch(`${candidate}/mcp`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          "X-API-Key": apiKey,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      });
      if (!response.ok) {
        lastError = `OpenViking MCP ${name} failed with HTTP ${response.status}`;
        // An HTTP answer means the endpoint exists; do not fall through to
        // the alias for the same request.
        return { ok: false, text: lastError };
      }
      const raw = await response.text();
      return parseUpstreamToolReply(raw, name);
    } catch {
      lastError = `OpenViking MCP ${name} request failed`;
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, text: lastError };
}

function parseUpstreamToolReply(
  raw: string,
  name: string,
): { ok: boolean; text: string } {
  let payload = raw;
  const dataLine = raw.match(/^data:\s*(.+)$/m);
  if (dataLine) payload = dataLine[1];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return { ok: false, text: `OpenViking MCP ${name} returned unparseable reply` };
  }
  const record =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  const result =
    typeof record.result === "object" && record.result !== null
      ? (record.result as Record<string, unknown>)
      : null;
  if (record.error) {
    const errorRecord =
      typeof record.error === "object" && record.error !== null
        ? (record.error as Record<string, unknown>)
        : {};
    return {
      ok: false,
      text: `OpenViking MCP ${name} error: ${String(errorRecord.message ?? "unknown")}`,
    };
  }
  if (!result) return { ok: false, text: `OpenViking MCP ${name} returned no result` };
  const isError = result.isError === true;
  const content = result.content;
  let text = "";
  if (Array.isArray(content)) {
    text = content
      .map((item) =>
        typeof item === "object" && item !== null && "text" in item
          ? String((item as { text?: unknown }).text ?? "")
          : "",
      )
      .filter(Boolean)
      .join("\n");
  }
  return { ok: !isError, text: text || JSON.stringify(result.structuredContent ?? {}) };
}

export function createOpenVikingMcpHandler(
  options: OpenVikingMcpHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const expectedAuthorization = digest(`Bearer ${options.registrationToken}`);
  const dispatcher =
    options.dispatcher ?? createProductionOpenVikingMcpDispatcher();

  return async (req, res) => {
    try {
      await handleHttpRequest(req, res, expectedAuthorization, dispatcher);
    } catch {
      if (!res.headersSent) {
        sendJson(res, 500, jsonRpcError(null, -32603, "Internal error"));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  };
}

export async function startOpenVikingMcpServer(
  options: OpenVikingMcpStartOptions = {},
): Promise<OpenVikingMcpRegistration> {
  if (activeServer && activeRegistration) return { ...activeRegistration };
  if (starting) return starting;

  starting = (async () => {
    const host = options.host?.trim() || DEFAULT_HOST;
    const requestedPort = options.port ?? DEFAULT_PORT;
    if (
      !Number.isInteger(requestedPort) ||
      requestedPort < 0 ||
      requestedPort > 65_535
    ) {
      throw new Error("invalid OpenViking MCP port");
    }

    const homeDir = options.homeDir ?? HERMES_HOME;
    const persisted = readOpenVikingMcpRegistration(homeDir);
    const registrationToken =
      persisted?.registrationToken ?? randomBytes(32).toString("hex");
    const server = createServer(
      createOpenVikingMcpHandler({
        registrationToken,
        dispatcher: options.dispatcher,
      }),
    );

    try {
      await listen(server, host, requestedPort);
    } catch (error) {
      server.close();
      throw error;
    }

    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("OpenViking MCP server did not bind a TCP port");
    }

    const advertisedHost =
      options.advertisedHost?.trim() ||
      (host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host);
    const advertisedPort = options.advertisedPort ?? address.port;
    if (
      !Number.isInteger(advertisedPort) ||
      advertisedPort < 1 ||
      advertisedPort > 65_535
    ) {
      server.close();
      throw new Error("invalid advertised OpenViking MCP port");
    }
    activeServer = server;
    activeRegistration = {
      url: `http://${formatUrlHost(advertisedHost)}:${advertisedPort}/mcp`,
      registrationToken,
    };
    persistOpenVikingMcpRegistration(activeRegistration, homeDir);
    return { ...activeRegistration };
  })();

  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export function getOpenVikingMcpRegistration(): OpenVikingMcpRegistration | null {
  return activeRegistration ? { ...activeRegistration } : null;
}

export async function closeOpenVikingMcpServer(): Promise<void> {
  if (starting) {
    try {
      await starting;
    } catch {
      // Startup failure leaves nothing to close.
    }
  }
  const server = activeServer;
  activeServer = null;
  activeRegistration = null;
  if (!server) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  expectedAuthorization: Buffer,
  dispatcher: OpenVikingMcpReadDispatcher,
): Promise<void> {
  const url = req.url ?? "/";
  if (url === "/health") {
    if (req.method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" }, "GET");
      return;
    }
    sendJson(res, 200, {
      ok: true,
      name: SERVER_NAME,
      version: SERVER_VERSION,
      tools: [...OPENVIKING_MCP_TOOL_NAMES],
    });
    return;
  }
  if (url !== "/mcp") {
    sendJson(res, 404, { error: "not found" });
    return;
  }
  const header = req.headers.authorization;
  const suppliedAuthorization = Array.isArray(header)
    ? header.join(",")
    : (header ?? "");
  const authorized = timingSafeEqual(
    expectedAuthorization,
    digest(suppliedAuthorization),
  );
  if (!authorized) {
    sendJson(res, 401, jsonRpcError(null, -32001, "Unauthorized"), undefined, {
      "WWW-Authenticate": "Bearer",
    });
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, jsonRpcError(null, -32000, "Method not allowed"), "POST");
    return;
  }
  const mediaType = String(req.headers["content-type"] ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (mediaType !== "application/json") {
    sendJson(
      res,
      415,
      jsonRpcError(null, -32700, "Content-Type must be application/json"),
    );
    return;
  }
  const raw = await readBody(req, res);
  if (raw === null) return;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    sendJson(res, 400, jsonRpcError(null, -32700, "Parse error"));
    return;
  }
  const response = await handleMcpMessage(body, dispatcher);
  if (response === null) {
    sendNoBody(res, 202);
    return;
  }
  sendJson(res, 200, response);
}

async function handleMcpMessage(
  body: unknown,
  dispatcher: OpenVikingMcpReadDispatcher,
): Promise<Record<string, unknown> | null> {
  if (!isPlainRecord(body)) {
    return jsonRpcError(null, -32600, "Invalid Request");
  }
  const allowedKeys = new Set(["jsonrpc", "id", "method", "params"]);
  if (Object.keys(body).some((key) => !allowedKeys.has(key))) {
    return jsonRpcError(null, -32600, "Invalid Request");
  }
  if (
    body.jsonrpc !== "2.0" ||
    typeof body.method !== "string" ||
    body.method.length === 0
  ) {
    return jsonRpcError(
      isJsonRpcId(body.id) ? body.id : null,
      -32600,
      "Invalid Request",
    );
  }
  const method = body.method;
  const params = body.params;
  const hasId = Object.prototype.hasOwnProperty.call(body, "id");
  const isRequestMethod =
    method === "initialize" ||
    method === "tools/list" ||
    method === "tools/call";
  if (!hasId && (method === "notifications/initialized" || !isRequestMethod)) {
    if (params !== undefined && !isPlainRecord(params)) {
      return jsonRpcError(null, -32602, "Invalid params");
    }
    return null;
  }
  if (!isJsonRpcId(body.id)) {
    return jsonRpcError(null, -32600, "Invalid Request");
  }
  const id = body.id;
  if (
    method !== "initialize" &&
    method !== "tools/list" &&
    method !== "tools/call"
  ) {
    return jsonRpcError(id, -32601, `Method not found: ${method}`);
  }
  if (params !== undefined && !isPlainRecord(params) && method !== "tools/call") {
    return jsonRpcError(id, -32602, "Invalid params");
  }
  if (method === "initialize") {
    return jsonRpcOk(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    });
  }
  if (method === "tools/list") {
    return jsonRpcOk(id, { tools: TOOL_DEFINITIONS });
  }
  if (method === "tools/call") {
    const call = parseToolCall(params);
    if (!call.ok) return jsonRpcError(id, -32602, call.error);
    return jsonRpcOk(
      id,
      await dispatchToolCall(call.name, call.arguments, dispatcher),
    );
  }
  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}

function parseToolCall(
  params: unknown,
):
  | { ok: true; name: string; arguments: Record<string, unknown> }
  | { ok: false; error: string } {
  if (!isPlainRecord(params)) {
    return { ok: false, error: "Invalid tools/call params" };
  }
  if (Object.keys(params).some((key) => key !== "name" && key !== "arguments")) {
    return { ok: false, error: "Invalid tools/call params" };
  }
  if (typeof params.name !== "string" || params.name.length === 0) {
    return { ok: false, error: "Invalid tool name" };
  }
  const args = params.arguments ?? {};
  if (!isPlainRecord(args)) {
    return { ok: false, error: "Tool arguments must be an object" };
  }
  return { ok: true, name: params.name, arguments: args };
}

async function dispatchToolCall(
  name: string,
  args: Record<string, unknown>,
  dispatcher: OpenVikingMcpReadDispatcher,
): Promise<Record<string, unknown>> {
  if (name === "openviking_health") {
    if (Object.keys(args).length > 0) {
      return toolError("openviking_health accepts no arguments");
    }
    return dispatchRead(() => dispatcher.health());
  }
  if (name === "openviking_search") {
    const validation = validateSearchArguments(args);
    if (!validation.ok) return toolError(validation.error);
    return dispatchRead(() => dispatcher.search(validation.value));
  }
  if (name === "openviking_list") {
    const validation = validateListArguments(args);
    if (!validation.ok) return toolError(validation.error);
    return dispatchRead(() => dispatcher.list(validation.value));
  }
  if (name === "openviking_read") {
    const validation = validateReadArguments(args);
    if (!validation.ok) return toolError(validation.error);
    return dispatchRead(() => dispatcher.read(validation.value));
  }
  return toolError(`Unknown tool: ${name}`);
}

function validateSearchArguments(
  args: Record<string, unknown>,
):
  | { ok: true; value: { query: string; limit?: number } }
  | { ok: false; error: string } {
  if (Object.keys(args).some((key) => key !== "query" && key !== "limit")) {
    return { ok: false, error: "openviking_search accepts query and limit only" };
  }
  if (
    typeof args.query !== "string" ||
    args.query.trim().length === 0 ||
    args.query.length > 2048
  ) {
    return { ok: false, error: "query must be a non-empty string" };
  }
  const value: { query: string; limit?: number } = { query: args.query };
  if (args.limit !== undefined) {
    const limit = args.limit;
    if (
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    ) {
      return { ok: false, error: "limit must be an integer between 1 and 50" };
    }
    value.limit = limit;
  }
  return { ok: true, value };
}

function validateListArguments(
  args: Record<string, unknown>,
):
  | { ok: true; value: { uri?: string; limit?: number } }
  | { ok: false; error: string } {
  if (Object.keys(args).some((key) => key !== "uri" && key !== "limit")) {
    return { ok: false, error: "openviking_list accepts uri and limit only" };
  }
  const value: { uri?: string; limit?: number } = {};
  if (args.uri !== undefined) {
    if (
      typeof args.uri !== "string" ||
      args.uri.length === 0 ||
      args.uri.length > 2048
    ) {
      return { ok: false, error: "uri must be a non-empty string" };
    }
    value.uri = args.uri;
  }
  if (args.limit !== undefined) {
    const limit = args.limit;
    if (
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 200
    ) {
      return { ok: false, error: "limit must be an integer between 1 and 200" };
    }
    value.limit = limit;
  }
  return { ok: true, value };
}

function validateReadArguments(
  args: Record<string, unknown>,
): { ok: true; value: { uri: string } } | { ok: false; error: string } {
  if (Object.keys(args).some((key) => key !== "uri")) {
    return { ok: false, error: "openviking_read accepts uri only" };
  }
  if (
    typeof args.uri !== "string" ||
    args.uri.length === 0 ||
    args.uri.length > 2048
  ) {
    return { ok: false, error: "uri must be a non-empty string" };
  }
  return { ok: true, value: { uri: args.uri } };
}

async function dispatchRead(
  operation: () => Promise<{ ok: boolean; text: string }>,
): Promise<Record<string, unknown>> {
  try {
    const result = await operation();
    return toolResult(result.text, !result.ok);
  } catch {
    return toolError("OpenViking read operation failed");
  }
}

function toolResult(text: string, isError = false): Record<string, unknown> {
  return { content: [{ type: "text", text }], isError };
}

function toolError(message: string): Record<string, unknown> {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

function jsonRpcOk(
  id: string | number,
  result: unknown,
): Record<string, unknown> {
  return { jsonrpc: "2.0", id, result } as const;
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message },
  };
}

function isJsonRpcId(value: unknown): value is string | number {
  return (
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

async function readBody(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<string | null> {
  let body = "";
  let bytes = 0;
  req.setEncoding("utf8");
  for await (const chunk of req) {
    const text = String(chunk);
    bytes += Buffer.byteLength(text, "utf8");
    if (bytes > MAX_BODY_BYTES) {
      sendJson(res, 413, jsonRpcError(null, -32000, "Payload too large"));
      return null;
    }
    body += text;
  }
  return body;
}

async function listen(
  server: Server,
  host: string,
  port: number,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

function formatUrlHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  allow?: string,
  extraHeaders: Record<string, string> = {},
): void {
  const text = JSON.stringify(body);
  const headers: Record<string, string | number> = {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  };
  if (allow) headers.Allow = allow;
  res.writeHead(status, headers);
  res.end(text);
}

function sendNoBody(res: ServerResponse, status: number): void {
  res.writeHead(status, {
    "Content-Length": 0,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end();
}

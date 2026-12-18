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
import {
  foundryConnectorKinds,
  foundryListOntologies,
  foundryWhoami,
  resolveFoundryReadConnection,
} from "../helix-foundry";
import { HERMES_HOME } from "../homer";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 6785;
const MAX_BODY_BYTES = 64 * 1024;
const PROTOCOL_VERSION = "2024-11-05";
const SERVER_NAME = "helix-foundry-mcp-server";
const SERVER_VERSION = "0.1.0";

export const HELIX_FOUNDRY_MCP_TOOL_NAMES = [
  "foundry_list_workspaces",
  "foundry_list_ontologies",
  "foundry_list_connector_kinds",
] as const;

export interface HelixFoundryMcpReadDispatcher {
  listWorkspaces(): Promise<unknown>;
  listOntologies(workspaceId: string): Promise<unknown>;
  listConnectorKinds(workspaceId: string): Promise<unknown>;
}

export interface HelixFoundryMcpHandlerOptions {
  registrationToken: string;
  operations?: HelixFoundryMcpReadDispatcher;
  dispatcher?: HelixFoundryMcpReadDispatcher;
}

export interface HelixFoundryMcpStartOptions {
  host?: string;
  port?: number;
  advertisedHost?: string;
  advertisedPort?: number;
  operations?: HelixFoundryMcpReadDispatcher;
  dispatcher?: HelixFoundryMcpReadDispatcher;
  /** Override for the HERMES_HOME the registration token is persisted under. */
  homeDir?: string;
}

export interface HelixFoundryMcpRegistration {
  url: string;
  registrationToken: string;
}

const TOOL_DEFINITIONS = [
  {
    name: "foundry_list_workspaces",
    description:
      "List the owner and workspaces currently available from Helix Foundry.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "foundry_list_ontologies",
    description:
      "List read-only ontology inventory for one owner-visible workspace.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$",
        },
      },
      required: ["workspaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "foundry_list_connector_kinds",
    description:
      "List available connector kinds for one owner-visible workspace.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: {
          type: "string",
          minLength: 1,
          maxLength: 128,
          pattern: "^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$",
        },
      },
      required: ["workspaceId"],
      additionalProperties: false,
    },
  },
] as const;

let activeServer: Server | null = null;
let activeRegistration: HelixFoundryMcpRegistration | null = null;
let starting: Promise<HelixFoundryMcpRegistration> | null = null;

const REGISTRATION_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** Where the broker's registration token is persisted so a Foundry restart
 *  does not rotate the bearer the workspace registered against. */
export function helixFoundryMcpRegistrationPath(homeDir = HERMES_HOME): string {
  return join(homeDir, "desktop", "helix-foundry-mcp-registration.json");
}

/** Read the persisted registration, or null when absent/corrupt. Never throws. */
export function readHelixFoundryMcpRegistration(
  homeDir = HERMES_HOME,
): HelixFoundryMcpRegistration | null {
  let raw: string;
  try {
    raw = readFileSync(helixFoundryMcpRegistrationPath(homeDir), "utf8");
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

function persistHelixFoundryMcpRegistration(
  registration: HelixFoundryMcpRegistration,
  homeDir: string,
): void {
  const file = helixFoundryMcpRegistrationPath(homeDir);
  const dir = join(homeDir, "desktop");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(registration, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    if (process.platform !== "win32") chmodSync(file, 0o600);
  } catch {
    // Persistence is best-effort: the broker still serves the in-memory
    // token, and the workspace registration can be reconciled by re-running
    // registerHelixMcp.
  }
}

/** Remove the persisted registration (operator "reset broker" / tests). */
export function clearHelixFoundryMcpRegistration(
  homeDir = HERMES_HOME,
): void {
  try {
    unlinkSync(helixFoundryMcpRegistrationPath(homeDir));
  } catch {
    // Already absent.
  }
}

export function createHelixFoundryMcpHandler(
  options: HelixFoundryMcpHandlerOptions,
) {
  const expectedAuthorization = digest(`Bearer ${options.registrationToken}`);
  const dispatcher =
    options.operations ??
    options.dispatcher ??
    createProductionHelixFoundryMcpDispatcher();

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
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

export function createProductionHelixFoundryMcpDispatcher(): HelixFoundryMcpReadDispatcher {
  return {
    async listWorkspaces() {
      const connection = await resolveFoundryReadConnection();
      if (!connection.ok) return { ok: false, error: connection.error };
      return foundryWhoami(connection.token, { port: connection.port });
    },

    async listOntologies(workspaceId) {
      if (!isSafeWorkspaceId(workspaceId)) {
        return { ok: false, error: "invalid-workspace-id" };
      }
      const connection = await resolveFoundryReadConnection();
      if (!connection.ok) return { ok: false, error: connection.error };
      const whoami = await foundryWhoami(connection.token, {
        port: connection.port,
      });
      if (!whoami.ok) return whoami;
      if (!workspaceIsVisible(whoami.workspaces, workspaceId)) {
        return { ok: false, error: "workspace-not-authorized" };
      }
      return foundryListOntologies(connection.token, workspaceId, {
        port: connection.port,
      });
    },

    async listConnectorKinds(workspaceId) {
      if (!isSafeWorkspaceId(workspaceId)) {
        return { ok: false, error: "invalid-workspace-id" };
      }
      const connection = await resolveFoundryReadConnection();
      if (!connection.ok) return { ok: false, error: connection.error };
      const whoami = await foundryWhoami(connection.token, {
        port: connection.port,
      });
      if (!whoami.ok) return whoami;
      if (!workspaceIsVisible(whoami.workspaces, workspaceId)) {
        return { ok: false, error: "workspace-not-authorized" };
      }
      return foundryConnectorKinds(connection.token, workspaceId, {
        port: connection.port,
      });
    },
  };
}

export async function startHelixFoundryMcpServer(
  options: HelixFoundryMcpStartOptions = {},
): Promise<HelixFoundryMcpRegistration> {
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
      throw new Error("invalid Helix Foundry MCP port");
    }

    const homeDir = options.homeDir ?? HERMES_HOME;
    const persisted = readHelixFoundryMcpRegistration(homeDir);
    const registrationToken =
      persisted?.registrationToken ?? randomBytes(32).toString("hex");
    const server = createServer(
      createHelixFoundryMcpHandler({
        registrationToken,
        operations: options.operations,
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
      throw new Error("Helix Foundry MCP server did not bind a TCP port");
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
      throw new Error("invalid advertised Helix Foundry MCP port");
    }
    activeServer = server;
    activeRegistration = {
      url: `http://${formatUrlHost(advertisedHost)}:${advertisedPort}/mcp`,
      registrationToken,
    };
    persistHelixFoundryMcpRegistration(activeRegistration, homeDir);
    return { ...activeRegistration };
  })();

  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export function getHelixFoundryMcpRegistration(): HelixFoundryMcpRegistration | null {
  return activeRegistration ? { ...activeRegistration } : null;
}

export async function closeHelixFoundryMcpServer(): Promise<void> {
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
  dispatcher: HelixFoundryMcpReadDispatcher,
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
      tools: [...HELIX_FOUNDRY_MCP_TOOL_NAMES],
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
    sendJson(
      res,
      405,
      jsonRpcError(null, -32000, "Method not allowed"),
      "POST",
    );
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
  dispatcher: HelixFoundryMcpReadDispatcher,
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
  if (
    params !== undefined &&
    !isPlainRecord(params) &&
    method !== "tools/call"
  ) {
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
  if (
    Object.keys(params).some((key) => key !== "name" && key !== "arguments")
  ) {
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
  dispatcher: HelixFoundryMcpReadDispatcher,
): Promise<Record<string, unknown>> {
  if (name === "foundry_list_workspaces") {
    if (Object.keys(args).length > 0) {
      return toolError("foundry_list_workspaces accepts no arguments");
    }
    return dispatchRead(() => dispatcher.listWorkspaces());
  }

  if (name === "foundry_list_ontologies") {
    const workspaceId = validateWorkspaceArguments(args);
    if (typeof workspaceId !== "string") return toolError(workspaceId.error);
    return dispatchRead(() => dispatcher.listOntologies(workspaceId));
  }

  if (name === "foundry_list_connector_kinds") {
    const workspaceId = validateWorkspaceArguments(args);
    if (typeof workspaceId !== "string") return toolError(workspaceId.error);
    return dispatchRead(() => dispatcher.listConnectorKinds(workspaceId));
  }

  return toolError(`Unknown tool: ${name}`);
}

async function dispatchRead(
  operation: () => Promise<unknown>,
): Promise<Record<string, unknown>> {
  try {
    const result = await operation();
    const failed = isPlainRecord(result) && result.ok === false;
    return toolResult(result, failed);
  } catch {
    return toolError("Foundry read operation failed");
  }
}

function validateWorkspaceArguments(
  args: Record<string, unknown>,
): string | { error: string } {
  if (
    Object.keys(args).some((key) => key !== "workspaceId") ||
    !isSafeWorkspaceId(args.workspaceId)
  ) {
    return {
      error: "workspaceId must be a safe, non-empty workspace identifier",
    };
  }
  return args.workspaceId;
}

function isSafeWorkspaceId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)
  );
}

function workspaceIsVisible(
  workspaces: Array<{ workspaceId: string }>,
  workspaceId: string,
): boolean {
  return workspaces.some((workspace) => workspace.workspaceId === workspaceId);
}

function toolResult(data: unknown, isError = false): Record<string, unknown> {
  const text = JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text", text: text === undefined ? "null" : text }],
    isError,
  };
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

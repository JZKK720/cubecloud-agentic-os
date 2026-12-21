// console-mcp-server.ts — the operator assistant's read broker for the console's
// own control plane.
//
// WHY THIS EXISTS: the Foundry Chat surface is the console's operator assistant
// (it configures and tunes runtime lanes, workspaces, plans, swarm subagents,
// MCP servers, approvals). The other brokers (`helix-foundry-mcp-server.ts`,
// `openviking-mcp-server.ts`, `headroom-mcp-server.ts`) describe upstream
// products or Headroom — none of them expose the console's own state. Without
// a broker the assistant can only ask the operator to click.
//
// This broker follows the exact auth + JSON-RPC pattern of the Helix broker:
// a persisted per-install registration token, a loopback `/mcp` endpoint, and
// `initialize` / `tools/list` / `tools/call`.
//
// V1 IS READ-ONLY ON PURPOSE. Every tool lists or reads; none mutates. The
// console's write actions (plan dispatch, swarm create, approval resolve) are
// operator-gated and must keep their approval gate; extending this broker to
// write is a separate slice, not an accidental side effect of "the assistant
// can operate the console".
//
// Every dependency here is electron-free so the console kernel
// (`console-backend/server.ts`) can host the broker without breaking
// `tests/console-kernel-electron-free.test.ts`.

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
import { listProfiles } from "../profiles";
import { listPlans } from "../plans";
import { listBoards, listTasks } from "../kanban";
import { listMcpServers } from "../mcp-config";
import { getApprovalInbox } from "../approval/inbox";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 6788;
const MAX_BODY_BYTES = 64 * 1024;
const PROTOCOL_VERSION = "2024-11-05";
const SERVER_NAME = "console-mcp-server";
const SERVER_VERSION = "0.1.0";

export const CONSOLE_MCP_TOOL_NAMES = [
  "console_get_posture",
  "console_list_profiles",
  "console_list_plans",
  "console_list_mcp_servers",
  "console_list_approvals",
  "console_list_kanban_boards",
  "console_list_kanban_tasks",
  "console_list_runtimes",
] as const;

export interface ConsoleMcpDispatcher {
  posture(profile?: string): Promise<unknown>;
  listProfiles(): Promise<unknown>;
  listPlans(profile?: string): Promise<unknown>;
  listMcpServers(profile?: string): Promise<unknown>;
  listApprovals(includeAll: boolean, profile?: string): Promise<unknown>;
  listKanbanBoards(profile?: string): Promise<unknown>;
  listKanbanTasks(profile?: string): Promise<unknown>;
  listRuntimes(): Promise<unknown>;
}

export interface ConsoleMcpHandlerOptions {
  registrationToken: string;
  operations?: ConsoleMcpDispatcher;
  dispatcher?: ConsoleMcpDispatcher;
}

export interface ConsoleMcpStartOptions {
  host?: string;
  port?: number;
  advertisedHost?: string;
  advertisedPort?: number;
  operations?: ConsoleMcpDispatcher;
  dispatcher?: ConsoleMcpDispatcher;
  /** Override for the HERMES_HOME the registration token is persisted under. */
  homeDir?: string;
}

export interface ConsoleMcpRegistration {
  url: string;
  registrationToken: string;
}

const TOOL_DEFINITIONS = [
  {
    name: "console_get_posture",
    description:
      "Read the console posture: runtime lanes, dispatched plans, active swarm subagents, MCP servers and pending approvals.",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Profile name. Optional.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "console_list_profiles",
    description: "List the operator profiles known to the console.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "console_list_plans",
    description: "List the operator's plans and which are dispatched.",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Profile name. Optional.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "console_list_mcp_servers",
    description:
      "List the MCP servers enrolled for the profile and whether each is enabled.",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Profile name. Optional.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "console_list_approvals",
    description:
      "List the tool approvals in the inbox. Pass includeAll to include resolved entries.",
    inputSchema: {
      type: "object",
      properties: {
        includeAll: {
          type: "boolean",
          description: "Include resolved entries. Defaults to false.",
        },
        profile: {
          type: "string",
          description: "Profile name. Optional.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "console_list_kanban_boards",
    description: "List the kanban boards known to the console.",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Profile name. Optional.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "console_list_kanban_tasks",
    description: "List the tasks on the current kanban board.",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Profile name. Optional.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "console_list_runtimes",
    description:
      "List the runtime lanes (Hermes, Raven, cubecloud-agent, DeepSeek, ACP) and whether each is available.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
] as const;

let activeServer: Server | null = null;
let activeRegistration: ConsoleMcpRegistration | null = null;
let starting: Promise<ConsoleMcpRegistration> | null = null;

const REGISTRATION_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** Where the broker's registration token is persisted so a restart does not
 *  rotate the bearer the operator copied out. */
export function consoleMcpRegistrationPath(homeDir = HERMES_HOME): string {
  return join(homeDir, "desktop", "console-mcp-registration.json");
}

export function readConsoleMcpRegistration(
  homeDir = HERMES_HOME,
): ConsoleMcpRegistration | null {
  let raw: string;
  try {
    raw = readFileSync(consoleMcpRegistrationPath(homeDir), "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ConsoleMcpRegistration>;
    if (
      typeof parsed.url !== "string" ||
      !parsed.url.startsWith("http://127.0.0.1:") &&
        !parsed.url.startsWith("http://localhost:")
    ) {
      return null;
    }
    if (
      typeof parsed.registrationToken !== "string" ||
      !REGISTRATION_TOKEN_PATTERN.test(parsed.registrationToken)
    ) {
      return null;
    }
    return { url: parsed.url, registrationToken: parsed.registrationToken };
  } catch {
    return null;
  }
}

export function clearConsoleMcpRegistration(homeDir = HERMES_HOME): void {
  try {
    unlinkSync(consoleMcpRegistrationPath(homeDir));
  } catch {
    // Nothing to clear.
  }
}

function persistConsoleMcpRegistration(
  registration: ConsoleMcpRegistration,
  homeDir: string,
): void {
  const file = consoleMcpRegistrationPath(homeDir);
  try {
    mkdirSync(join(homeDir, "desktop"), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(registration, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(file, 0o600);
    } catch {
      // best effort on filesystems without POSIX modes
    }
  } catch {
    // A persisted token is a convenience, not a requirement.
  }
}

export function createConsoleMcpHandler(options: ConsoleMcpHandlerOptions) {
  const expectedAuthorization = digest(`Bearer ${options.registrationToken}`);
  const dispatcher =
    options.operations ??
    options.dispatcher ??
    createProductionConsoleMcpDispatcher();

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

/** The production dispatcher: every tool reads through the same electron-free
 *  module the console panels use. */
export function createProductionConsoleMcpDispatcher(): ConsoleMcpDispatcher {
  return {
    async posture(profile) {
      const [profiles, boards, runtimes] = await Promise.all([
        safe(() => listProfiles()),
        safe(() => listBoards(false, profile)),
        safe(() => listRuntimes()),
      ]);
      const plans = safeSync(() => listPlans(profile));
      const mcp = safeSync(() => listMcpServers(profile));
      const inbox = getApprovalInbox();
      const pending = safeSync(() => inbox.list(false)) ?? [];
      const planRows = asArray(plans);
      const mcpRows = asArray(mcp);
      return {
        profiles: asArray(profiles).length,
        plans: planRows.length,
        dispatchedPlans: planRows.filter(
          (p) => Boolean((p as { dispatchedAt?: string | null }).dispatchedAt),
        ).length,
        mcpServers: mcpRows.length,
        mcpEnabled: mcpRows.filter(
          (m) => Boolean((m as { enabled?: boolean }).enabled),
        ).length,
        kanbanBoards:
          boards && (boards as { success?: boolean }).success
            ? asArray((boards as { data?: unknown[] }).data).length
            : null,
        runtimes: asArray(runtimes).length,
        approvalsPending: pending.length,
      };
    },
    async listProfiles() {
      return safe(() => listProfiles());
    },
    async listPlans(profile) {
      return safeSync(() => listPlans(profile));
    },
    async listMcpServers(profile) {
      return safeSync(() => listMcpServers(profile));
    },
    async listApprovals(includeAll) {
      return safeSync(() => getApprovalInbox().list(includeAll));
    },
    async listKanbanBoards(profile) {
      return safe(() => listBoards(false, profile));
    },
    async listKanbanTasks(profile) {
      return safe(() => listTasks({ profile }));
    },
    async listRuntimes() {
      return safe(() => listRuntimes());
    },
  };
}

async function listRuntimes(): Promise<unknown> {
  // Deferred: runtime-registry.ts reaches installer.ts, which imports electron.
  // The console kernel closure must stay electron-free, so the broker reads the
  // runtime catalog lazily from the shared contract instead of pulling the
  // desktop registry in.
  const { RUNTIME_PROVIDER_CATALOG } = await import(
    "../../shared/runtime-orchestration"
  );
  return RUNTIME_PROVIDER_CATALOG.map((definition) => ({
    id: definition.id,
    displayName: definition.displayName,
    role: definition.role,
    integrationStatus: definition.integrationStatus,
  }));
}

async function safe<T>(operation: () => Promise<T>): Promise<T | null> {
  try {
    return await operation();
  } catch {
    return null;
  }
}

function safeSync<T>(operation: () => T): T | null {
  try {
    return operation();
  } catch {
    return null;
  }
}

function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const data = (value as { data?: unknown }).data;
    if (Array.isArray(data)) return data;
  }
  return [];
}

export async function startConsoleMcpServer(
  options: ConsoleMcpStartOptions = {},
): Promise<ConsoleMcpRegistration> {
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
      throw new Error("invalid console MCP port");
    }

    const homeDir = options.homeDir ?? HERMES_HOME;
    const persisted = readConsoleMcpRegistration(homeDir);
    const registrationToken =
      persisted?.registrationToken ?? randomBytes(32).toString("hex");
    const server = createServer(
      createConsoleMcpHandler({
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
      throw new Error("console MCP server did not bind a TCP port");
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
      throw new Error("invalid advertised console MCP port");
    }
    activeServer = server;
    activeRegistration = {
      url: `http://${formatUrlHost(advertisedHost)}:${advertisedPort}/mcp`,
      registrationToken,
    };
    persistConsoleMcpRegistration(activeRegistration, homeDir);
    return { ...activeRegistration };
  })();

  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export function getConsoleMcpRegistration(): ConsoleMcpRegistration | null {
  return activeRegistration ? { ...activeRegistration } : null;
}

export async function closeConsoleMcpServer(): Promise<void> {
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
  dispatcher: ConsoleMcpDispatcher,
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
      tools: [...CONSOLE_MCP_TOOL_NAMES],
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
  dispatcher: ConsoleMcpDispatcher,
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
  dispatcher: ConsoleMcpDispatcher,
): Promise<Record<string, unknown>> {
  const profile =
    typeof args.profile === "string" && args.profile.length > 0
      ? args.profile
      : undefined;

  switch (name) {
    case "console_get_posture":
      if (!onlyKeys(args, ["profile"])) {
        return toolError("console_get_posture accepts only a profile");
      }
      return dispatchRead(() => dispatcher.posture(profile));
    case "console_list_profiles":
      if (!onlyKeys(args, [])) {
        return toolError("console_list_profiles accepts no arguments");
      }
      return dispatchRead(() => dispatcher.listProfiles());
    case "console_list_plans":
      if (!onlyKeys(args, ["profile"])) {
        return toolError("console_list_plans accepts only a profile");
      }
      return dispatchRead(() => dispatcher.listPlans(profile));
    case "console_list_mcp_servers":
      if (!onlyKeys(args, ["profile"])) {
        return toolError("console_list_mcp_servers accepts only a profile");
      }
      return dispatchRead(() => dispatcher.listMcpServers(profile));
    case "console_list_approvals": {
      if (!onlyKeys(args, ["includeAll", "profile"])) {
        return toolError(
          "console_list_approvals accepts includeAll and a profile",
        );
      }
      if (
        args.includeAll !== undefined &&
        typeof args.includeAll !== "boolean"
      ) {
        return toolError("includeAll must be a boolean");
      }
      const includeAll = args.includeAll === true;
      return dispatchRead(() =>
        dispatcher.listApprovals(includeAll, profile),
      );
    }
    case "console_list_kanban_boards":
      if (!onlyKeys(args, ["profile"])) {
        return toolError("console_list_kanban_boards accepts only a profile");
      }
      return dispatchRead(() => dispatcher.listKanbanBoards(profile));
    case "console_list_kanban_tasks":
      if (!onlyKeys(args, ["profile"])) {
        return toolError("console_list_kanban_tasks accepts only a profile");
      }
      return dispatchRead(() => dispatcher.listKanbanTasks(profile));
    case "console_list_runtimes":
      if (!onlyKeys(args, [])) {
        return toolError("console_list_runtimes accepts no arguments");
      }
      return dispatchRead(() => dispatcher.listRuntimes());
    default:
      return toolError(`Unknown tool: ${name}`);
  }
}

function onlyKeys(
  args: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(args).every((key) => allowed.includes(key));
}

async function dispatchRead(
  operation: () => Promise<unknown>,
): Promise<Record<string, unknown>> {
  try {
    const result = await operation();
    const failed = isPlainRecord(result) && result.ok === false;
    return toolResult(result, failed);
  } catch {
    return toolError("Console read operation failed");
  }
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
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      sendJson(res, 413, jsonRpcError(null, -32600, "Request too large"));
      return null;
    }
    body += chunk.toString();
  }
  return body;
}

function sendJson(
  res: ServerResponse,
  status: number,
  payload: unknown,
  allow?: string,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    ...(allow ? { allow } : {}),
    ...headers,
  });
  res.end(text);
}

function sendNoBody(res: ServerResponse, status: number): void {
  res.writeHead(status);
  res.end();
}

function formatUrlHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function listen(server: Server, host: string, port: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      resolve();
    });
  });
}

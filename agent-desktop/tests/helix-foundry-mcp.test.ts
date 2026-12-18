import { createServer, request as httpRequest } from "node:http";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createHelixFoundryMcpHandler,
  startHelixFoundryMcpServer,
  getHelixFoundryMcpRegistration,
  closeHelixFoundryMcpServer,
  helixFoundryMcpRegistrationPath,
  readHelixFoundryMcpRegistration,
  clearHelixFoundryMcpRegistration,
} from "../src/main/mcp/helix-foundry-mcp-server";

const REGISTRATION_TOKEN = "helix-mcp-test-registration-token";

function createOperations(): {
  listWorkspaces: ReturnType<typeof vi.fn>;
  listOntologies: ReturnType<typeof vi.fn>;
  listConnectorKinds: ReturnType<typeof vi.fn>;
} {
  return {
    listWorkspaces: vi.fn(async () => ({
      ok: true,
      owner: "owner@example.test",
      workspaces: [{ workspaceId: "ws-1", role: "owner" }],
    })),
    listOntologies: vi.fn(async (workspaceId: string) => ({
      ok: true,
      workspaceId,
      ontologies: [{ ontologyId: "ontology-1", name: "Inventory" }],
      nextPageToken: "next-page",
    })),
    listConnectorKinds: vi.fn(async (workspaceId: string) => ({
      ok: true,
      workspaceId,
      kinds: ["http", "postgres"],
    })),
  };
}

type Operations = ReturnType<typeof createOperations>;

interface HttpResult {
  status: number;
  body: string;
}

function rpc(
  method: string,
  params?: unknown,
  id: string | number = 1,
): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id,
    method,
    ...(params === undefined ? {} : { params }),
  };
}

function request(
  url: string,
  init: {
    method?: string;
    body?: string;
    authorization?: string | null;
  } = {},
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    const authorization =
      init.authorization === undefined
        ? `Bearer ${REGISTRATION_TOKEN}`
        : init.authorization;
    if (authorization !== null) headers.authorization = authorization;

    const req = httpRequest(
      url,
      { method: init.method ?? "POST", headers },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

function parseJson(body: string): Record<string, unknown> {
  return JSON.parse(body) as Record<string, unknown>;
}

function toolCallResult(body: string): {
  content: Array<{ type: string; text: string }>;
  isError: boolean;
} {
  const envelope = parseJson(body);
  return (envelope.result as {
    content: Array<{ type: string; text: string }>;
    isError: boolean;
  })!;
}

function expectNoOperations(operations: Operations): void {
  expect(operations.listWorkspaces).not.toHaveBeenCalled();
  expect(operations.listOntologies).not.toHaveBeenCalled();
  expect(operations.listConnectorKinds).not.toHaveBeenCalled();
}

describe("Helix Foundry MCP handler", () => {
  let server: ReturnType<typeof createServer> | null;
  let baseUrl: string;
  let operations: Operations;

  beforeEach(async () => {
    operations = createOperations();
    server = createServer(
      createHelixFoundryMcpHandler({
        registrationToken: REGISTRATION_TOKEN,
        operations,
      }),
    );
    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server!.address();
    if (!address || typeof address === "string") {
      throw new Error("test server did not bind a TCP port");
    }
    baseUrl = `http://127.0.0.1:${address.port}/mcp`;
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    vi.clearAllMocks();
  });

  it("exposes only the three read-only Foundry tools", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(rpc("tools/list")),
    });

    expect(response.status).toBe(200);
    const envelope = parseJson(response.body);
    const tools = (
      envelope.result as {
        tools: Array<{ name: string; inputSchema: unknown }>;
      }
    ).tools;
    expect(tools.map((tool) => tool.name)).toEqual([
      "foundry_list_workspaces",
      "foundry_list_ontologies",
      "foundry_list_connector_kinds",
    ]);
    expect(tools.some((tool) => tool.name === "foundry_get")).toBe(false);
    expect(tools.every((tool) => typeof tool.inputSchema === "object")).toBe(
      true,
    );
    expectNoOperations(operations);
  });

  it("completes the initialize notification and tool-call handshake", async () => {
    const initialize = await request(baseUrl, {
      body: JSON.stringify(
        rpc(
          "initialize",
          {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "helix-handler-test", version: "1.0.0" },
          },
          1,
        ),
      ),
    });
    expect(initialize.status).toBe(200);
    expect(parseJson(initialize.body)).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "helix-foundry-mcp-server" },
      },
    });

    const initialized = await request(baseUrl, {
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: {},
      }),
    });
    expect(initialized.status).toBe(202);
    expect(initialized.body).toBe("");

    const tools = await request(baseUrl, {
      body: JSON.stringify(rpc("tools/list", undefined, 2)),
    });
    expect(tools.status).toBe(200);
    expect(
      (
        parseJson(tools.body).result as { tools: Array<{ name: string }> }
      ).tools.map((tool) => tool.name),
    ).toEqual([
      "foundry_list_workspaces",
      "foundry_list_ontologies",
      "foundry_list_connector_kinds",
    ]);

    const call = await request(baseUrl, {
      body: JSON.stringify(
        rpc(
          "tools/call",
          { name: "foundry_list_workspaces", arguments: {} },
          3,
        ),
      ),
    });
    expect(call.status).toBe(200);
    expect(parseJson(call.body)).toMatchObject({
      jsonrpc: "2.0",
      id: 3,
      result: { isError: false },
    });
    expect(operations.listWorkspaces).toHaveBeenCalledTimes(1);
  });

  it("does not return a JSON-RPC error for an unknown id-less notification", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/not-supported",
        params: {},
      }),
    });

    expect(response.status).toBe(202);
    expect(response.body).toBe("");
    expectNoOperations(operations);
  });

  it.each([
    ["initialize", { capabilities: {}, clientInfo: { name: "test" } }],
    ["tools/list", undefined],
    ["tools/call", { name: "foundry_list_workspaces", arguments: {} }],
  ])(
    "keeps requiring an id for the %s request method",
    async (method, params) => {
      const response = await request(baseUrl, {
        body: JSON.stringify({
          jsonrpc: "2.0",
          method,
          ...(params === undefined ? {} : { params }),
        }),
      });

      expect(response.status).toBe(200);
      expect((parseJson(response.body).error as { code: number }).code).toBe(
        -32600,
      );
      expectNoOperations(operations);
    },
  );

  it.each([
    [
      "unexpected envelope fields",
      {
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: {},
        unexpected: true,
      },
      -32600,
    ],
    [
      "non-object params",
      {
        jsonrpc: "2.0",
        method: "notifications/initialized",
        params: [],
      },
      -32602,
    ],
  ])(
    "rejects an initialized notification with %s",
    async (_label, body, expectedCode) => {
      const response = await request(baseUrl, {
        body: JSON.stringify(body),
      });

      expect(response.status).toBe(200);
      expect((parseJson(response.body).error as { code: number }).code).toBe(
        expectedCode,
      );
      expectNoOperations(operations);
    },
  );

  it("does not dispatch an arbitrary Foundry path getter", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "foundry_get",
          arguments: { path: "/secrets" },
        }),
      ),
    });

    expect(response.status).toBe(200);
    const result = toolCallResult(response.body);
    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]?.text).toMatch(/unknown tool.*foundry_get/i);
    expectNoOperations(operations);
  });

  it.each([
    ["missing", null],
    ["empty", ""],
    ["invalid", "Bearer definitely-not-the-registration-token"],
    ["wrong scheme", `Basic ${REGISTRATION_TOKEN}`],
  ])(
    "rejects a %s registration token before tool dispatch",
    async (_label, token) => {
      const response = await request(baseUrl, {
        authorization: token,
        body: JSON.stringify(
          rpc("tools/call", {
            name: "foundry_list_workspaces",
            arguments: {},
          }),
        ),
      });

      expect(response.status).toBe(401);
      expectNoOperations(operations);
    },
  );

  it("returns injected workspace data as structured MCP text", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "foundry_list_workspaces",
          arguments: {},
        }),
      ),
    });

    expect(response.status).toBe(200);
    const result = toolCallResult(response.body);
    expect(result.isError).toBe(false);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]?.type).toBe("text");
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      ok: true,
      owner: "owner@example.test",
      workspaces: [{ workspaceId: "ws-1", role: "owner" }],
    });
    expect(operations.listWorkspaces).toHaveBeenCalledTimes(1);
    expect(operations.listWorkspaces).toHaveBeenCalledWith();
  });

  it("returns injected ontologies and forwards the workspace id", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "foundry_list_ontologies",
          arguments: { workspaceId: "ws-1" },
        }),
      ),
    });

    expect(response.status).toBe(200);
    const result = toolCallResult(response.body);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      ok: true,
      workspaceId: "ws-1",
      ontologies: [{ ontologyId: "ontology-1", name: "Inventory" }],
      nextPageToken: "next-page",
    });
    expect(operations.listOntologies).toHaveBeenCalledWith("ws-1");
  });

  it("returns injected connector kinds and forwards the workspace id", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "foundry_list_connector_kinds",
          arguments: { workspaceId: "ws-1" },
        }),
      ),
    });

    expect(response.status).toBe(200);
    const result = toolCallResult(response.body);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0]!.text)).toEqual({
      ok: true,
      workspaceId: "ws-1",
      kinds: ["http", "postgres"],
    });
    expect(operations.listConnectorKinds).toHaveBeenCalledWith("ws-1");
  });

  it.each([
    ["foundry_list_ontologies", "missing", undefined],
    ["foundry_list_ontologies", "empty", ""],
    ["foundry_list_ontologies", "blank", "   "],
    ["foundry_list_ontologies", "path-like", "../secrets"],
    ["foundry_list_connector_kinds", "missing", undefined],
    ["foundry_list_connector_kinds", "non-string", 42],
    ["foundry_list_connector_kinds", "empty", ""],
    ["foundry_list_connector_kinds", "path-like", "ws/one"],
  ])(
    "rejects a %s workspace id that is %s",
    async (name, _label, workspaceId) => {
      const response = await request(baseUrl, {
        body: JSON.stringify(
          rpc("tools/call", {
            name,
            arguments: { workspaceId },
          }),
        ),
      });

      expect(response.status).toBe(200);
      const result = toolCallResult(response.body);
      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toMatch(/workspace.*id/i);
      expectNoOperations(operations);
    },
  );

  it.each(["GET", "PUT"])(
    "rejects unsupported HTTP %s requests",
    async (method) => {
      const response = await request(baseUrl, {
        method,
        body: method === "GET" ? undefined : JSON.stringify(rpc("tools/list")),
      });

      expect(response.status).toBe(405);
      expectNoOperations(operations);
    },
  );

  it("rejects unsupported JSON-RPC methods", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(rpc("resources/list")),
    });

    expect(response.status).toBe(200);
    const envelope = parseJson(response.body);
    expect((envelope.error as { code: number }).code).toBe(-32601);
    expectNoOperations(operations);
  });

  it.each([
    ["null", null],
    ["an array", []],
    ["missing jsonrpc version", { id: 1, method: "tools/list" }],
    [
      "the wrong jsonrpc version",
      { jsonrpc: "1.0", id: 1, method: "tools/list" },
    ],
    ["a missing method", { jsonrpc: "2.0", id: 1 }],
    ["a non-string method", { jsonrpc: "2.0", id: 1, method: 42 }],
  ])("rejects a JSON-RPC body with %s", async (_label, body) => {
    const response = await request(baseUrl, {
      body: JSON.stringify(body),
    });

    expect(response.status).toBe(200);
    const envelope = parseJson(response.body);
    expect((envelope.error as { code: number }).code).toBe(-32600);
    expectNoOperations(operations);
  });

  it("rejects malformed tools/call params", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "foundry_list_ontologies",
          arguments: [],
        }),
      ),
    });

    expect(response.status).toBe(200);
    const envelope = parseJson(response.body);
    expect((envelope.error as { code: number }).code).toBe(-32602);
    expectNoOperations(operations);
  });

  it("rejects unparseable JSON as a JSON-RPC parse error", async () => {
    const response = await request(baseUrl, { body: '{"jsonrpc":' });

    expect(response.status).toBe(400);
    const envelope = parseJson(response.body);
    expect((envelope.error as { code: number }).code).toBe(-32700);
    expectNoOperations(operations);
  });
});

describe("Helix Foundry MCP broker registration persistence", () => {
  let home: string;

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), "helix-mcp-home-"));
    await closeHelixFoundryMcpServer();
    clearHelixFoundryMcpRegistration(home);
  });

  afterEach(async () => {
    await closeHelixFoundryMcpServer();
    clearHelixFoundryMcpRegistration(home);
    rmSync(home, { recursive: true, force: true });
  });

  it("persists the registration token when the broker starts", async () => {
    const registration = await startHelixFoundryMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });

    expect(readHelixFoundryMcpRegistration(home)).toEqual(registration);
    const file = helixFoundryMcpRegistrationPath(home);
    expect(readFileSync(file, "utf8")).toContain(registration.registrationToken);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
  });

  it("reuses the persisted token across a restart instead of rotating it", async () => {
    const first = await startHelixFoundryMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });
    await closeHelixFoundryMcpServer();

    const second = await startHelixFoundryMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });

    expect(second.registrationToken).toBe(first.registrationToken);
    expect(getHelixFoundryMcpRegistration()).toEqual(second);
    expect(readHelixFoundryMcpRegistration(home)).toEqual(second);
  });

  it("rotates the token when the persisted file is corrupt", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(home, "desktop"), { recursive: true });
    writeFileSync(helixFoundryMcpRegistrationPath(home), "{not json", "utf8");

    const registration = await startHelixFoundryMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });

    expect(registration.registrationToken).toMatch(/^[0-9a-f]{64}$/);
    expect(readHelixFoundryMcpRegistration(home)).toEqual(registration);
  });

  it("ignores a persisted record whose token is too short", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(join(home, "desktop"), { recursive: true });
    writeFileSync(
      helixFoundryMcpRegistrationPath(home),
      JSON.stringify({
        url: "http://127.0.0.1:6785/mcp",
        registrationToken: "short",
      }),
      "utf8",
    );

    expect(readHelixFoundryMcpRegistration(home)).toBeNull();
  });
});

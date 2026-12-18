import { createServer, request as httpRequest } from "node:http";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createOpenVikingMcpHandler,
  closeOpenVikingMcpServer,
  clearOpenVikingMcpRegistration,
  getOpenVikingMcpRegistration,
  openVikingMcpRegistrationPath,
  readOpenVikingMcpRegistration,
  startOpenVikingMcpServer,
  type OpenVikingMcpReadDispatcher,
} from "../src/main/mcp/openviking-mcp-server";

const REGISTRATION_TOKEN = "openviking-mcp-test-registration-token";

function createDispatcher(): {
  search: ReturnType<typeof vi.fn>;
  list: ReturnType<typeof vi.fn>;
  read: ReturnType<typeof vi.fn>;
  health: ReturnType<typeof vi.fn>;
} {
  return {
    search: vi.fn(async () => ({ ok: true, text: "Found 1 item(s)" })),
    list: vi.fn(async () => ({ ok: true, text: "[dir] resources" })),
    read: vi.fn(async () => ({ ok: true, text: "# abstract" })),
    health: vi.fn(async () => ({ ok: true, text: "OpenViking is healthy" })),
  };
}

type Dispatcher = ReturnType<typeof createDispatcher>;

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
): Promise<{ status: number; body: string }> {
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

describe("OpenViking MCP handler", () => {
  let server: ReturnType<typeof createServer> | null;
  let baseUrl: string;
  let dispatcher: Dispatcher;

  beforeEach(async () => {
    dispatcher = createDispatcher();
    server = createServer(
      createOpenVikingMcpHandler({
        registrationToken: REGISTRATION_TOKEN,
        dispatcher: dispatcher as unknown as OpenVikingMcpReadDispatcher,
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

  it("exposes only the four read-only OpenViking tools", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(rpc("tools/list")),
    });
    const envelope = JSON.parse(response.body) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(envelope.result.tools.map((tool) => tool.name)).toEqual([
      "openviking_search",
      "openviking_list",
      "openviking_read",
      "openviking_health",
    ]);
    expect(
      envelope.result.tools.some((tool) => tool.name === "openviking_write"),
    ).toBe(false);
  });

  it("rejects requests without the registration bearer", async () => {
    const response = await request(baseUrl, {
      authorization: null,
      body: JSON.stringify(rpc("tools/list")),
    });
    expect(response.status).toBe(401);
    expect(JSON.parse(response.body)).toMatchObject({
      error: { code: -32001, message: "Unauthorized" },
    });
  });

  it("dispatches openviking_search with a validated query", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "openviking_search",
          arguments: { query: "quarterly revenue", limit: 5 },
        }),
      ),
    });
    expect(response.status).toBe(200);
    expect(dispatcher.search).toHaveBeenCalledWith({
      query: "quarterly revenue",
      limit: 5,
    });
    expect(JSON.parse(response.body)).toMatchObject({
      result: { isError: false },
    });
  });

  it("dispatches openviking_health with no arguments", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", { name: "openviking_health", arguments: {} }),
      ),
    });
    expect(response.status).toBe(200);
    expect(dispatcher.health).toHaveBeenCalledTimes(1);
    expect(JSON.parse(response.body)).toMatchObject({
      result: { isError: false },
    });
  });

  it("rejects a tool call outside the read-only allowlist", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "openviking_remember",
          arguments: { content: "x" },
        }),
      ),
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({
      result: { isError: true },
    });
  });

  it("rejects an empty search query before dispatching", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("tools/call", {
          name: "openviking_search",
          arguments: { query: "" },
        }),
      ),
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({
      result: { isError: true },
    });
    expect(dispatcher.search).not.toHaveBeenCalled();
  });

  it("answers initialize without touching the dispatcher", async () => {
    const response = await request(baseUrl, {
      body: JSON.stringify(
        rpc("initialize", {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0.0" },
        }),
      ),
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "openviking-mcp-server" },
      },
    });
    expect(dispatcher.search).not.toHaveBeenCalled();
  });
});

describe("OpenViking MCP broker registration persistence", () => {
  let home: string;

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), "openviking-mcp-home-"));
    await closeOpenVikingMcpServer();
    clearOpenVikingMcpRegistration(home);
  });

  afterEach(async () => {
    await closeOpenVikingMcpServer();
    clearOpenVikingMcpRegistration(home);
    rmSync(home, { recursive: true, force: true });
  });

  it("persists the registration token when the broker starts", async () => {
    const registration = await startOpenVikingMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });
    expect(readOpenVikingMcpRegistration(home)).toEqual(registration);
    if (process.platform !== "win32") {
      expect(statSync(openVikingMcpRegistrationPath(home)).mode & 0o777).toBe(
        0o600,
      );
    }
  });

  it("reuses the persisted token across a restart", async () => {
    const first = await startOpenVikingMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });
    await closeOpenVikingMcpServer();
    const second = await startOpenVikingMcpServer({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
    });
    expect(second.registrationToken).toBe(first.registrationToken);
    expect(getOpenVikingMcpRegistration()).toEqual(second);
  });
});

import { createServer, request as httpRequest } from "node:http";
import { describe, expect, it, vi } from "vitest";
import {
  CONSOLE_MCP_TOOL_NAMES,
  createConsoleMcpHandler,
  type ConsoleMcpDispatcher,
} from "../src/main/mcp/console-mcp-server";

const REGISTRATION_TOKEN = "console-mcp-test-registration-token";

function createDispatcher(): ConsoleMcpDispatcher & {
  posture: ReturnType<typeof vi.fn>;
} {
  return {
    posture: vi.fn(async () => ({
      plans: 2,
      dispatchedPlans: 1,
      mcpServers: 3,
      mcpEnabled: 2,
      approvalsPending: 1,
    })),
    listProfiles: vi.fn(async () => [{ name: "default", isActive: true }]),
    listPlans: vi.fn(async () => [{ title: "Plan A", dispatchedAt: null }]),
    listMcpServers: vi.fn(async () => [{ name: "git", enabled: true }]),
    listApprovals: vi.fn(async () => [{ id: "approval-1" }]),
    listKanbanBoards: vi.fn(async () => ({
      success: true,
      data: [{ slug: "default", name: "Default" }],
    })),
    listKanbanTasks: vi.fn(async () => ({
      success: true,
      data: [{ id: "t1", title: "First task" }],
    })),
    listRuntimes: vi.fn(async () => [{ id: "hermes", displayName: "Hermes" }]),
  };
}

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

function toolContent(body: string): Array<{ type: string; text: string }> {
  const envelope = parseJson(body);
  return (
    envelope.result as {
      content: Array<{ type: string; text: string }>;
    }
  ).content;
}

describe("console control-plane MCP handler", () => {
  let server: ReturnType<typeof createServer> | null;
  let baseUrl: string;
  let dispatcher: ReturnType<typeof createDispatcher>;

  async function start(): Promise<void> {
    dispatcher = createDispatcher();
    server = createServer(
      createConsoleMcpHandler({
        registrationToken: REGISTRATION_TOKEN,
        operations: dispatcher,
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
  }

  async function stop(): Promise<void> {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    vi.clearAllMocks();
  }

  it("exposes the read-only console control-plane tool set", async () => {
    await start();
    try {
      const response = await request(baseUrl, {
        body: JSON.stringify(rpc("tools/list")),
      });
      expect(response.status).toBe(200);
      const envelope = parseJson(response.body);
      const tools = (
        envelope.result as { tools: Array<{ name: string; inputSchema: unknown }> }
      ).tools;
      expect(tools.map((tool) => tool.name)).toEqual([
        ...CONSOLE_MCP_TOOL_NAMES,
      ]);
      expect(tools.every((tool) => typeof tool.inputSchema === "object")).toBe(
        true,
      );
      expect(dispatcher.posture).not.toHaveBeenCalled();
    } finally {
      await stop();
    }
  });

  it("completes initialize and calls console_get_posture", async () => {
    await start();
    try {
      const initialize = await request(baseUrl, {
        body: JSON.stringify(rpc("initialize", {}, 1)),
      });
      expect(parseJson(initialize.body)).toMatchObject({
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "console-mcp-server" },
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

      const call = await request(baseUrl, {
        body: JSON.stringify(
          rpc("tools/call", { name: "console_get_posture", arguments: {} }),
        ),
      });
      expect(call.status).toBe(200);
      const text = toolContent(call.body)[0]?.text ?? "";
      expect(text).toContain('"dispatchedPlans": 1');
      expect(dispatcher.posture).toHaveBeenCalledTimes(1);
    } finally {
      await stop();
    }
  });

  it("rejects an unauthorized caller before dispatching", async () => {
    await start();
    try {
      const response = await request(baseUrl, {
        body: JSON.stringify(rpc("tools/list")),
        authorization: "Bearer wrong-token",
      });
      expect(response.status).toBe(401);
      expect(dispatcher.posture).not.toHaveBeenCalled();
    } finally {
      await stop();
    }
  });

  it("rejects unknown tool arguments without calling the dispatcher", async () => {
    await start();
    try {
      const response = await request(baseUrl, {
        body: JSON.stringify(
          rpc("tools/call", {
            name: "console_list_plans",
            arguments: { mutate: true },
          }),
        ),
      });
      const envelope = parseJson(response.body);
      const result = envelope.result as {
        isError: boolean;
        content: Array<{ text: string }>;
      };
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("accepts only a profile");
      expect(dispatcher.listPlans).not.toHaveBeenCalled();
    } finally {
      await stop();
    }
  });

  it("forwards includeAll for console_list_approvals", async () => {
    await start();
    try {
      const response = await request(baseUrl, {
        body: JSON.stringify(
          rpc("tools/call", {
            name: "console_list_approvals",
            arguments: { includeAll: true, profile: "work" },
          }),
        ),
      });
      expect(response.status).toBe(200);
      expect(dispatcher.listApprovals).toHaveBeenCalledWith(true, "work");
    } finally {
      await stop();
    }
  });
});

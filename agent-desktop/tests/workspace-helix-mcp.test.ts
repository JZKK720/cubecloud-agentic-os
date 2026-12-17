import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceControlContractVerification } from "../src/main/cubecloud-agent-probe";
import {
  HELIX_FOUNDRY_MCP_TOOL_NAMES,
  type HelixFoundryMcpRegistration,
} from "../src/main/mcp/helix-foundry-mcp-server";
import { workspaceOperationPath } from "../src/shared/workspace-contract.generated";
import { WORKSPACE_MCP_MANAGE_SCOPE } from "../src/shared/workspace-scopes";
import {
  getWorkspaceHelixMcpStatus,
  registerHelixMcp,
} from "../src/main/workspace-helix-mcp";
import { readWorkspaceAudit } from "../src/main/workspace-audit";

const BASE_URL = "http://127.0.0.1:6767";
const SESSION_ID = "session-1";
const REGISTRATION_TOKEN = "helix-registration-token-must-stay-private";
const REGISTRATION: HelixFoundryMcpRegistration = {
  url: "http://host.docker.internal:6785/mcp",
  registrationToken: REGISTRATION_TOKEN,
};
const WORKSPACE_AUTH = {
  Authorization: "Bearer workspace-6767-access-token",
};
const TEST_HOME = join(process.cwd(), ".workspace-helix-audit-test");
const AUDIT_OPTIONS = { homeDir: TEST_HOME };

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

function jsonResponse(
  status: number,
  body: unknown = {},
  requestId?: string,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      ...(requestId ? { "X-Request-Id": requestId } : {}),
    },
  });
}

function allowedContract(): WorkspaceControlContractVerification {
  return {
    allowed: true,
    manifest: null,
    contractDrift: "none" as const,
    error: null,
  };
}

function dependencies(fetchImpl: FetchLike): {
  fetchImpl: FetchLike;
  getRegistration: Mock<() => HelixFoundryMcpRegistration>;
  verifyContract: Mock<() => Promise<WorkspaceControlContractVerification>>;
  auditOptions: { homeDir: string };
} {
  return {
    fetchImpl,
    getRegistration: vi.fn(() => ({ ...REGISTRATION })),
    verifyContract: vi.fn(async () => allowedContract()),
    auditOptions: AUDIT_OPTIONS,
  };
}

beforeEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});

describe("workspace Helix MCP status", () => {
  it("returns only redacted broker status when the broker is available", () => {
    const getRegistration = vi.fn(() => ({ ...REGISTRATION }));

    const result = getWorkspaceHelixMcpStatus({ getRegistration });

    expect(result).toEqual({
      available: true,
      url: REGISTRATION.url,
      toolNames: [...HELIX_FOUNDRY_MCP_TOOL_NAMES],
    });
    expect(Object.keys(result).sort()).toEqual(
      ["available", "toolNames", "url"].sort(),
    );
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
  });

  it("does not fabricate broker availability", () => {
    const result = getWorkspaceHelixMcpStatus({
      getRegistration: vi.fn(() => null),
    });

    expect(result).toEqual({
      available: false,
      url: null,
      toolNames: [],
    });
  });
});

describe("registerHelixMcp", () => {
  it.each(["", " ", "\n\t"])(
    "rejects the non-empty session id %j before doing any work",
    async (sessionId) => {
      const fetchImpl = vi.fn<FetchLike>();
      const deps = dependencies(fetchImpl);

      const result = await registerHelixMcp(
        BASE_URL,
        sessionId,
        WORKSPACE_AUTH,
        deps,
      );

      expect(result.ok).toBe(false);
      expect(result.reason).toBe("invalid_session");
      expect(deps.getRegistration).not.toHaveBeenCalled();
      expect(deps.verifyContract).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it("verifies the generated control contract before any write", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const deps = {
      ...dependencies(fetchImpl),
      verifyContract: vi.fn(async () => ({
        allowed: false,
        manifest: null,
        contractDrift: "unsupported" as const,
        error: "workspace control contract is unsupported",
      })),
    };

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      deps,
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("contract_guard");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("preserves the control verifier's transport or HTTP failure", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const deps = {
      ...dependencies(fetchImpl),
      verifyContract: vi.fn(async () => ({
        allowed: false,
        manifest: null,
        contractDrift: "unsupported" as const,
        error: "workspace control manifest failed with HTTP 503",
      })),
    };

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      deps,
    );

    expect(result).toMatchObject({
      ok: false,
      reason: "contract_guard",
      error: "workspace control manifest failed with HTTP 503",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("registers one read-only HTTP server through the generated paths", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) => {
      if (init?.method === "GET") {
        return jsonResponse(200, { data: [] }, "request-helix-list-1");
      }
      return jsonResponse(
        200,
        {
          name: "helix-foundry",
          transport: "http",
          url: REGISTRATION.url,
          headers: { Authorization: "[REDACTED]" },
        },
        "request-helix-create-1",
      );
    });
    const deps = dependencies(fetchImpl);

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      deps,
    );

    expect(deps.getRegistration).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      registered: true,
      alreadyPresent: false,
      status: 200,
      reason: "ok",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const calls = fetchImpl.mock.calls;
    expect(calls[0]?.[0]).toBe(
      `${BASE_URL}${workspaceOperationPath("listMcpServers", {
        session_id: SESSION_ID,
      })}`,
    );
    expect(calls[0]?.[1]?.method).toBe("GET");
    expect(calls[1]?.[0]).toBe(
      `${BASE_URL}${workspaceOperationPath("createMcpServer", {
        session_id: SESSION_ID,
      })}`,
    );
    expect(calls[1]?.[1]?.method).toBe("POST");
    expect(calls[1]?.[1]?.redirect).toBe("error");
    const listActionId = new Headers(calls[0]?.[1]?.headers).get(
      "X-Cubecloud-Action-Id",
    );
    const createActionId = new Headers(calls[1]?.[1]?.headers).get(
      "X-Cubecloud-Action-Id",
    );
    expect(listActionId).toMatch(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
    expect(createActionId).toBe(listActionId);
    expect(JSON.parse(String(calls[1]?.[1]?.body))).toEqual({
      name: "helix-foundry",
      transport: "http",
      url: REGISTRATION.url,
      headers: {
        Authorization: `Bearer ${REGISTRATION_TOKEN}`,
      },
    });
    expect(new Headers(calls[1]?.[1]?.headers).get("authorization")).toBe(
      WORKSPACE_AUTH.Authorization,
    );
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
    const rows = await readWorkspaceAudit(10, AUDIT_OPTIONS);
    expect(rows.map((row) => row.action)).toEqual([
      "helix.mcp.create",
      "helix.mcp.list",
    ]);
    expect(rows.map((row) => row.requestId)).toEqual([
      "request-helix-create-1",
      "request-helix-list-1",
    ]);
    expect(rows.map((row) => row.scope)).toEqual([
      WORKSPACE_MCP_MANAGE_SCOPE,
      WORKSPACE_MCP_MANAGE_SCOPE,
    ]);
    expect(new Set(rows.map((row) => row.actionId))).toEqual(
      new Set([listActionId]),
    );
    expect(JSON.stringify(rows)).not.toContain(REGISTRATION_TOKEN);
  });

  it("updates a listed server with the current URL and bearer", async () => {
    const staleToken = "stale-per-process-registration-token";
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) =>
      init?.method === "GET"
        ? jsonResponse(
            200,
            {
              data: [
                {
                  name: "helix-foundry",
                  transport: "http",
                  url: "http://127.0.0.1:6784/mcp",
                  headers: { Authorization: `Bearer ${staleToken}` },
                },
              ],
            },
            "request-helix-list-stale",
          )
        : jsonResponse(
            200,
            {
              name: "helix-foundry",
              transport: "http",
              url: REGISTRATION.url,
              headers: { Authorization: "[REDACTED]" },
            },
            "request-helix-update-stale",
          ),
    );

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: true,
      registered: false,
      updated: true,
      alreadyPresent: false,
      status: 200,
      reason: "updated",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe("GET");
    const updateCall = fetchImpl.mock.calls[1];
    expect(updateCall?.[0]).toBe(
      `${BASE_URL}${workspaceOperationPath("updateMcpServer", {
        session_id: SESSION_ID,
        server_name: "helix-foundry",
      })}`,
    );
    expect(updateCall?.[1]?.method).toBe("PUT");
    expect(JSON.parse(String(updateCall?.[1]?.body))).toEqual({
      name: "helix-foundry",
      transport: "http",
      url: REGISTRATION.url,
      headers: {
        Authorization: `Bearer ${REGISTRATION_TOKEN}`,
      },
    });
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
    expect(JSON.stringify(result)).not.toContain(staleToken);
    const rows = await readWorkspaceAudit(10, AUDIT_OPTIONS);
    expect(rows.map((row) => row.action)).toEqual([
      "helix.mcp.update",
      "helix.mcp.list",
    ]);
    expect(rows.map((row) => row.requestId)).toEqual([
      "request-helix-update-stale",
      "request-helix-list-stale",
    ]);
    expect(JSON.stringify(rows)).not.toContain(REGISTRATION_TOKEN);
    expect(JSON.stringify(rows)).not.toContain(staleToken);
  });

  it("keeps a completed update successful when its final audit write fails", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) => {
      if (init?.method === "GET") {
        return jsonResponse(
          200,
          { data: [{ name: "helix-foundry" }] },
          "request-helix-update-list",
        );
      }
      rmSync(TEST_HOME, { recursive: true, force: true });
      writeFileSync(TEST_HOME, "not a directory", "utf8");
      return jsonResponse(
        200,
        { name: "helix-foundry", url: REGISTRATION.url },
        "request-helix-update-final",
      );
    });

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: true,
      registered: false,
      updated: true,
      alreadyPresent: false,
      reason: "updated",
      auditError: expect.stringMatching(/workspace audit write failed/i),
    });
    expect(fetchImpl.mock.calls.map((call) => call[1]?.method)).toEqual([
      "GET",
      "PUT",
    ]);
  });

  it("stops before creation when the list audit cannot be written", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse(200, { data: [] }),
    );
    writeFileSync(TEST_HOME, "not a directory", "utf8");

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: false,
      registered: false,
      updated: false,
      reason: "audit_failure",
    });
    expect(result.auditError).toMatch(/workspace audit write failed/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[1]?.method).toBe("GET");
  });

  it("keeps a failed update failed when its final audit write also fails", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) => {
      if (init?.method === "GET") {
        return jsonResponse(
          200,
          { data: [{ name: "helix-foundry" }] },
          "request-helix-failed-list",
        );
      }
      rmSync(TEST_HOME, { recursive: true, force: true });
      writeFileSync(TEST_HOME, "not a directory", "utf8");
      return jsonResponse(500, {}, "request-helix-failed-update");
    });

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: false,
      registered: false,
      updated: false,
      reason: "server_error",
      auditError: expect.stringMatching(/workspace audit write failed/i),
    });
  });

  it("falls back from a create-time 409 to one update", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) =>
      init?.method === "GET"
        ? jsonResponse(200, { data: [] }, "request-helix-race-list")
        : init?.method === "POST"
          ? jsonResponse(409, { detail: `duplicate ${REGISTRATION_TOKEN}` })
          : jsonResponse(
              200,
              {
                name: "helix-foundry",
                transport: "http",
                url: REGISTRATION.url,
                headers: { Authorization: "[REDACTED]" },
              },
              "request-helix-race-update",
            ),
    );

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: true,
      registered: false,
      updated: true,
      alreadyPresent: false,
      status: 200,
      reason: "updated",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls.map((call) => call[1]?.method)).toEqual([
      "GET",
      "POST",
      "PUT",
    ]);
    expect(fetchImpl.mock.calls[2]?.[0]).toBe(
      `${BASE_URL}${workspaceOperationPath("updateMcpServer", {
        session_id: SESSION_ID,
        server_name: "helix-foundry",
      })}`,
    );
    expect(JSON.parse(String(fetchImpl.mock.calls[2]?.[1]?.body))).toEqual({
      name: "helix-foundry",
      transport: "http",
      url: REGISTRATION.url,
      headers: {
        Authorization: `Bearer ${REGISTRATION_TOKEN}`,
      },
    });
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
    const rows = await readWorkspaceAudit(10, AUDIT_OPTIONS);
    expect(rows.map((row) => row.action)).toEqual([
      "helix.mcp.update",
      "helix.mcp.list",
    ]);
    expect(rows.map((row) => row.requestId)).toEqual([
      "request-helix-race-update",
      "request-helix-race-list",
    ]);
    expect(JSON.stringify(rows)).not.toContain(REGISTRATION_TOKEN);
  });

  it("falls back from an update-time 404 to one create", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) => {
      if (init?.method === "GET") {
        return jsonResponse(200, {
          data: [{ name: "helix-foundry", transport: "http" }],
        });
      }
      if (init?.method === "PUT") {
        return jsonResponse(404, { detail: "server disappeared" });
      }
      return jsonResponse(
        200,
        {
          name: "helix-foundry",
          transport: "http",
          url: REGISTRATION.url,
          headers: { Authorization: "[REDACTED]" },
        },
        "request-helix-race-create",
      );
    });

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: true,
      registered: true,
      updated: false,
      alreadyPresent: false,
      status: 200,
      reason: "ok",
    });
    expect(fetchImpl.mock.calls.map((call) => call[1]?.method)).toEqual([
      "GET",
      "PUT",
      "POST",
    ]);
    expect(fetchImpl.mock.calls[2]?.[0]).toBe(
      `${BASE_URL}${workspaceOperationPath("createMcpServer", {
        session_id: SESSION_ID,
      })}`,
    );
    const rows = await readWorkspaceAudit(10, AUDIT_OPTIONS);
    expect(rows.map((row) => row.action)).toEqual([
      "helix.mcp.create",
      "helix.mcp.list",
    ]);
  });

  it("does not loop forever when 409 and 404 keep racing", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) => {
      if (init?.method === "GET") return jsonResponse(200, { data: [] });
      if (init?.method === "POST") return jsonResponse(409, {});
      return jsonResponse(404, {});
    });

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result.ok).toBe(false);
    expect(fetchImpl.mock.calls.map((call) => call[1]?.method)).toEqual([
      "GET",
      "POST",
      "PUT",
      "POST",
    ]);
  });

  it.each([
    [401, "unauthenticated", /not signed in/i],
    [403, "out_of_scope", /delegated scope/i],
  ])("classifies HTTP %i honestly", async (status, reason, errorPattern) => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) =>
      init?.method === "GET"
        ? jsonResponse(200, { data: [] })
        : jsonResponse(status, { detail: "not a result field" }),
    );

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(status);
    expect(result.reason).toBe(reason);
    expect(result.error).toMatch(errorPattern);
  });

  it("classifies a server failure without echoing the server or broker token", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) =>
      init?.method === "GET"
        ? jsonResponse(200, { data: [] })
        : jsonResponse(500, {
            detail: `internal error for ${REGISTRATION_TOKEN}`,
          }),
    );

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(500);
    expect(result.reason).toBe("server_error");
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
  });

  it("returns a safe detail for the exact built-in read-only 400", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) =>
      init?.method === "GET"
        ? jsonResponse(200, { data: [] })
        : jsonResponse(400, {
            error: {
              code: "invalid_input",
              message:
                "Built-in agents are read-only through this endpoint.",
            },
          }),
    );

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result).toMatchObject({
      ok: false,
      registered: false,
      status: 400,
      reason: "session_read_only",
    });
    expect(result.error).toMatch(/session-scoped editable agent/i);
    expect(JSON.stringify(result)).not.toContain("invalid_input");
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
  });

  it("does not echo an arbitrary 400 workspace body", async () => {
    const rawMessage = `database ${REGISTRATION_TOKEN} request-headers-must-stay-private`;
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) =>
      init?.method === "GET"
        ? jsonResponse(200, { data: [] })
        : jsonResponse(400, {
            error: {
              code: "invalid_input",
              message: rawMessage,
            },
          }),
    );

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(result.reason).toBe("server_error");
    expect(result.error).toBe("registering Helix Foundry MCP failed with HTTP 400");
    expect(JSON.stringify(result)).not.toContain(rawMessage);
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
    expect(JSON.stringify(result)).not.toContain("request-headers");
  });

  it("classifies a network failure without echoing the thrown message", async () => {
    const fetchImpl = vi.fn<FetchLike>(async (_input, init) => {
      if (init?.method === "GET") return jsonResponse(200, { data: [] });
      throw new Error(`socket failed for ${REGISTRATION_TOKEN}`);
    });

    const result = await registerHelixMcp(
      BASE_URL,
      SESSION_ID,
      WORKSPACE_AUTH,
      dependencies(fetchImpl),
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBeNull();
    expect(result.reason).toBe("unreachable");
    expect(JSON.stringify(result)).not.toContain(REGISTRATION_TOKEN);
  });
});

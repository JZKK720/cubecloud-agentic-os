import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceControlContractVerification } from "../src/main/cubecloud-agent-probe";
import {
  OPENVIKING_MCP_TOOL_NAMES,
  type OpenVikingMcpRegistration,
} from "../src/main/mcp/openviking-mcp-server";
import { workspaceOperationPath } from "../src/shared/workspace-contract.generated";
import {
  getWorkspaceOpenVikingMcpStatus,
  registerOpenVikingMcp,
} from "../src/main/workspace-helix-mcp";
import { readWorkspaceAudit } from "../src/main/workspace-audit";

const BASE_URL = "http://127.0.0.1:6767";
const SESSION_ID = "session-ov-1";
const REGISTRATION: OpenVikingMcpRegistration = {
  url: "http://host.docker.internal:6787/mcp",
  registrationToken: "openviking-registration-token-must-stay-private",
};
const TEST_HOME = join(process.cwd(), ".workspace-openviking-audit-test");
const AUDIT_OPTIONS = { homeDir: TEST_HOME };

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

function jsonResponse(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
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

function dependencies(fetchImpl: FetchLike) {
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

describe("workspace OpenViking MCP status", () => {
  it("advertises the four read-only OpenViking tools without the token", () => {
    const result = getWorkspaceOpenVikingMcpStatus({
      getRegistration: vi.fn(() => ({ ...REGISTRATION })),
    });
    expect(result).toEqual({
      available: true,
      url: REGISTRATION.url,
      toolNames: [...OPENVIKING_MCP_TOOL_NAMES],
    });
    expect(JSON.stringify(result)).not.toContain(
      REGISTRATION.registrationToken,
    );
  });

  it("does not fabricate availability without a registration", () => {
    expect(
      getWorkspaceOpenVikingMcpStatus({
        getRegistration: vi.fn(() => null),
      }),
    ).toEqual({ available: false, url: null, toolNames: [] });
  });
});

describe("registerOpenVikingMcp", () => {
  it("creates the openviking MCP server on the session and audits it", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    fetchImpl
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }))
      .mockResolvedValueOnce(jsonResponse(201, { name: "openviking" }));
    const deps = dependencies(fetchImpl);

    const result = await registerOpenVikingMcp(
      BASE_URL,
      SESSION_ID,
      null,
      deps,
    );

    expect(result).toMatchObject({ ok: true, registered: true, reason: "ok" });
    const createCall = fetchImpl.mock.calls[1]!;
    expect(String(createCall[0])).toBe(
      `${BASE_URL}${workspaceOperationPath("createMcpServer", { session_id: SESSION_ID })}`,
    );
    const body = JSON.parse(String(createCall[1]!.body)) as {
      name: string;
      transport: string;
      url: string;
      headers: { Authorization: string };
    };
    expect(body).toEqual({
      name: "openviking",
      transport: "http",
      url: REGISTRATION.url,
      headers: { Authorization: `Bearer ${REGISTRATION.registrationToken}` },
    });
    const [row] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
    expect(row).toMatchObject({
      action: "openviking.mcp.create",
      result: "success",
    });
  });

  it("updates an existing openviking server instead of re-creating it", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    fetchImpl
      .mockResolvedValueOnce(jsonResponse(200, { data: [{ name: "openviking" }] }))
      .mockResolvedValueOnce(jsonResponse(200, { name: "openviking" }));
    const result = await registerOpenVikingMcp(
      BASE_URL,
      SESSION_ID,
      null,
      dependencies(fetchImpl),
    );
    expect(result).toMatchObject({ ok: true, updated: true, reason: "updated" });
    expect(
      String(fetchImpl.mock.calls[1]![0]),
    ).toBe(
      `${BASE_URL}${workspaceOperationPath("updateMcpServer", {
        session_id: SESSION_ID,
        server_name: "openviking",
      })}`,
    );
  });

  it("maps a built-in read-only session to session_read_only", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    fetchImpl
      .mockResolvedValueOnce(jsonResponse(200, { data: [] }))
      .mockResolvedValueOnce(
        jsonResponse(400, {
          error: {
            code: "invalid_input",
            message: "Built-in agents are read-only through this endpoint.",
          },
        }),
      );
    const result = await registerOpenVikingMcp(
      BASE_URL,
      SESSION_ID,
      null,
      dependencies(fetchImpl),
    );
    expect(result).toMatchObject({ ok: false, reason: "session_read_only" });
  });

  it("fails closed when the OpenViking broker is unavailable", async () => {
    const fetchImpl = vi.fn<FetchLike>();
    const result = await registerOpenVikingMcp(
      BASE_URL,
      SESSION_ID,
      null,
      { ...dependencies(fetchImpl), getRegistration: vi.fn(() => null) },
    );
    expect(result).toMatchObject({ ok: false, reason: "broker_unavailable" });
    expect(result.error).toMatch(/OpenViking MCP broker is unavailable/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

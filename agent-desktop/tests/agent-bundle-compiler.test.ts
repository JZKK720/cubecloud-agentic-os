/**
 * P4/R2+R3 — Persona/agent adoption + skills promotion tests
 * (`src/main/agent-bundle-compiler.ts`).
 *
 * The bundle contract (cubecloud-agent `POST /api/agents`, AGENTSPEC.md):
 *   - multipart/form-data with a `bundle` part: a gzipped POSIX tar containing
 *     `config.yaml` (spec_version: 1, name, executor.type: agent-meow,
 *     executor.config.harness, prompt) and optionally `AGENTS.md`.
 *   - 201 Created → { id: "ag_...", name }; 409 name conflict; 400 invalid.
 *
 * Tests verify:
 *   1. compileAgentBundle produces a valid tar.gz whose config.yaml contains
 *      the persona fields (spec_version, name, harness, prompt) — parsed
 *      back out of the archive.
 *   2. Instructions → AGENTS.md entry + `instructions: AGENTS.md` line.
 *   3. YAML quoting for description with special characters.
 *   4. promotion round-trip via mocked upload: 201 → success with agent id,
 *      409 → conflict result, 400 → failure with server message.
 *   5. Never throws on network failure.
 *   6. Promotion goes through the READ inventory first (R1) so a 409
 *      conflict can be resolved without guessing.
 *
 * fetch + tar are exercised for real (pure JS, no external dep).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  compileAgentBundle,
  promoteAgentBundle,
  readTarEntries,
  type AgentBundleInput,
} from "../src/main/agent-bundle-compiler";
import {
  WORKSPACE_CONTRACT_FINGERPRINT,
  WORKSPACE_CONTRACT_OPERATION_COUNT,
  workspaceOperationPath,
} from "../src/shared/workspace-contract.generated";
import { readWorkspaceAudit } from "../src/main/workspace-audit";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const TEST_HOME = join(process.cwd(), ".workspace-bundle-audit-test");
const AUDIT_OPTIONS = { homeDir: TEST_HOME };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result as ArrayBuffer));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsArrayBuffer(blob);
  });
}

const CONTROL_MANIFEST = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "test",
    build_commit: null,
    deployment_id: "test",
  },
  auth: {
    enabled: false,
    mode: "single-user",
    delegation: "none",
    delegated_scopes: [],
  },
  workspace: { id: "workspace-1", label: "test" },
  runtime: {
    provider: "hermes",
    base_url: "http://127.0.0.1:8642",
  },
  lifecycle: {
    owner: "local-cli",
    mode: "local-cli",
    compose_project: "",
    adoptable: false,
  },
  contract: {
    openapi_version: "3.2.0",
    openapi_hash: WORKSPACE_CONTRACT_FINGERPRINT,
    operation_count: WORKSPACE_CONTRACT_OPERATION_COUNT,
  },
  capabilities: [],
};

describe("agent bundle compiler (P4/R2+R3)", () => {
  beforeEach(() => {
    rmSync(TEST_HOME, { recursive: true, force: true });
    fetchMock.mockReset();
  });

  afterEach(() => {
    rmSync(TEST_HOME, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const minimalInput: AgentBundleInput = {
    name: "cubecloud-researcher",
    description: "Research persona from the console",
    prompt: "You are a research assistant.",
    harness: "openai-agents",
    model: "gpt-4o-mini",
  };

  it("compiles a tar.gz whose config.yaml carries the persona fields", async () => {
    const bytes = await compileAgentBundle(minimalInput);
    const entries = await readTarEntries(bytes);
    const config = entries.get("config.yaml");
    expect(config).toBeDefined();
    const yaml = config!;
    expect(yaml).toContain("spec_version: 1");
    expect(yaml).toContain('name: "cubecloud-researcher"');
    expect(yaml).toContain('harness: "openai-agents"');
    expect(yaml).toContain("type: agent-meow");
    expect(yaml).toContain('model: "gpt-4o-mini"');
    expect(yaml).toContain('prompt: "You are a research assistant."');
  });

  it("emits AGENTS.md + instructions pointer when instructions are set", async () => {
    const bytes = await compileAgentBundle({
      ...minimalInput,
      instructions: "Be terse.",
    });
    const entries = await readTarEntries(bytes);
    expect(entries.get("AGENTS.md")).toBe("Be terse.");
    expect(entries.get("config.yaml")).toContain("instructions: AGENTS.md");
  });

  it("no AGENTS.md entry when no instructions", async () => {
    const entries = await readTarEntries(await compileAgentBundle(minimalInput));
    expect(entries.has("AGENTS.md")).toBe(false);
    expect(entries.get("config.yaml")).not.toContain("instructions:");
  });

  it("quotes description values with special characters", async () => {
    const entries = await readTarEntries(
      await compileAgentBundle({
        ...minimalInput,
        description: 'Has: colons and "quotes"',
      }),
    );
    expect(entries.get("config.yaml")).toContain(
      'description: "Has: colons and \\"quotes\\""',
    );
  });

  it.each([
    ["  padded name  ", "padded name"],
    ["true", "true"],
    ["null", "null"],
    ["123", "123"],
    ["1e6", "1e6"],
    ["  owner: agent  ", "owner: agent"],
  ])("normalizes and safely quotes the bundle name %j", async (raw, normalized) => {
    const entries = await readTarEntries(
      await compileAgentBundle({
        ...minimalInput,
        name: raw,
      }),
    );

    expect(entries.get("config.yaml")).toContain(
      `name: ${JSON.stringify(normalized)}`,
    );
  });

  it("rejects a whitespace-only bundle name while compiling", async () => {
    await expect(
      compileAgentBundle({
        ...minimalInput,
        name: "   \t ",
      }),
    ).rejects.toThrow(/non-empty name/i);
  });

  it("promotion round-trip: session-create resolves with the session id", async () => {
    const createResponse = jsonResponse(
      { id: "conv_new", agent_id: "ag_abc123" },
      200,
    );
    createResponse.headers.set("X-Request-Id", "request-bundle-1");
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(createResponse);
    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );
    expect(result.success).toBe(true);
    expect(result.agentId).toBe("ag_abc123");
    expect(result.conflict).toBe(false);
    // multipart FormData with the bundle part — the live-verified
    // promotion path (POST /v1/sessions with a bundle part; the
    // standalone /api/agents upload was removed in this build).
    const called = fetchMock.mock.calls[1]!;
    expect(String(called[0])).toBe(
      `http://127.0.0.1:6767${workspaceOperationPath("createSession")}`,
    );
    expect(called[1]!.method).toBe("POST");
    const actionId = new Headers(called[1]!.headers).get(
      "X-Cubecloud-Action-Id",
    );
    expect(actionId).toMatch(
      /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/,
    );
    const [row] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
    expect(row).toMatchObject({
      actionId,
      requestId: "request-bundle-1",
      action: "bundle.promote",
      result: "success",
    });
  });

  it("sends session metadata before the bundle in server-compatible multipart form", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockImplementationOnce(async (_url, init) => {
        const form = init?.body;
        if (
          !(form instanceof FormData) ||
          typeof form.get("metadata") !== "string" ||
          form.get("bundle") === null
        ) {
          return jsonResponse(
            { detail: "metadata and bundle multipart fields are required" },
            422,
          );
        }
        return jsonResponse(
          {
            id: "conv_multipart",
            agent_id: "ag_multipart",
            agent_name: "server-renamed",
          },
          201,
        );
      });

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      { ...minimalInput, name: "  cubecloud-researcher  " },
      null,
      AUDIT_OPTIONS,
    );

    const requestForm = fetchMock.mock.calls[1]![1]!.body;
    expect(requestForm).toBeInstanceOf(FormData);
    const form = requestForm as FormData;
    const metadataPart = form.get("metadata");
    expect(typeof metadataPart).toBe("string");
    expect(JSON.parse(metadataPart as string)).toEqual({
      title: "cubecloud-researcher",
      labels: {},
    });
    expect(form.get("bundle")).toBeInstanceOf(Blob);
    expect(Array.from(form.keys())).toEqual(["metadata", "bundle"]);
    const promotedBundle = await readTarEntries(
      new Uint8Array(await readBlob(form.get("bundle") as Blob)),
    );
    expect(promotedBundle.get("config.yaml")).toContain(
      'name: "cubecloud-researcher"',
    );
    const [auditRow] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
    expect(auditRow).toMatchObject({
      target: "bundle:cubecloud-researcher",
      result: "success",
    });
    expect(result).toMatchObject({
      success: true,
      agentId: "ag_multipart",
      agentName: "cubecloud-researcher",
      sessionId: "conv_multipart",
      conflict: false,
      error: null,
    });
  });

  it("reports the created session id from the multipart session form", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            session_id: "conv_created_1",
            agent_id: "ag_created_1",
            agent_name: "editable-agent",
          },
          201,
        ),
      );

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      { ...minimalInput, name: "editable-agent" },
      null,
      AUDIT_OPTIONS,
    );

    expect(result).toMatchObject({
      success: true,
      agentId: "ag_created_1",
      agentName: "editable-agent",
      sessionId: "conv_created_1",
      conflict: false,
      error: null,
    });
  });

  it("keeps an opaque promotion usable when the session id is absent", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(jsonResponse({ agent_id: "ag_only" }, 200));

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );

    expect(result.success).toBe(true);
    expect(result.agentId).toBe("ag_only");
    expect(result.sessionId).toBeNull();
  });

  it("keeps a completed promotion successful when the audit write fails", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(
        jsonResponse({ id: "conv_new", agent_id: "ag_audited-later" }, 200),
      );
    writeFileSync(TEST_HOME, "not a directory", "utf8");

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );

    expect(result).toMatchObject({
      success: true,
      agentId: "ag_audited-later",
      agentName: minimalInput.name,
      conflict: false,
      auditError: expect.stringMatching(/workspace audit write failed/i),
    });
  });

  it("fails closed before any POST when the control contract is unsupported", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, 404));

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );

    expect(result.success).toBe(false);
    expect(result.agentName).toBe(minimalInput.name);
    expect(result.error).toBe("workspace control contract is unsupported");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]?.method).toBe("GET");
  });

  it("fails closed before any POST on count-only contract drift", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ...CONTROL_MANIFEST,
        contract: {
          ...CONTROL_MANIFEST.contract,
          operation_count: WORKSPACE_CONTRACT_OPERATION_COUNT + 1,
        },
      }),
    );

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );

    expect(result.success).toBe(false);
    expect(result.error).toBe(
      "workspace control contract does not match this build",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]?.method).toBe("GET");
  });

  it("409 conflict: success=false, conflict=true, name surfaced", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(
        jsonResponse({ detail: "name already exists" }, 409),
      );
    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );
    expect(result.success).toBe(false);
    expect(result.conflict).toBe(true);
  });

  it("preserves conflict failure when its audit write also fails", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(
        jsonResponse({ detail: "name already exists" }, 409),
      );
    writeFileSync(TEST_HOME, "not a directory", "utf8");

    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );

    expect(result.success).toBe(false);
    expect(result.conflict).toBe(true);
    expect(result.error).toMatch(/409/);
    expect(result.auditError).toMatch(/workspace audit write failed/i);
  });

  it("400 invalid bundle: error surfaced, conflict=false", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockResolvedValueOnce(
        jsonResponse({ detail: "invalid bundle: missing name" }, 400),
      );
    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );
    expect(result.success).toBe(false);
    expect(result.conflict).toBe(false);
    expect(result.error).toMatch(/missing name/);
  });

  it("network failure never throws", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
      .mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const result = await promoteAgentBundle(
      "http://127.0.0.1:6767",
      minimalInput,
      null,
      AUDIT_OPTIONS,
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/ECONNREFUSED/);
  });

  it.each(["", "   \t "])(
    "rejects an empty normalized name %j before any upload",
    async (name) => {
      const result = await promoteAgentBundle(
        "http://127.0.0.1:6767",
        {
          ...minimalInput,
          name,
        },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/name/i);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
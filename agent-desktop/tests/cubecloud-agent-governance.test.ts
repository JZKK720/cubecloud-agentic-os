/**
 * P6 — Governance relay tests (`src/main/cubecloud-agent-governance.ts`).
 *
 * Contract row G (`docs/plans/2026-10-06-cubecloud-agent-integration-plan.md`
 * §5.2): the console renders the workspace's governance surfaces and
 * delivers human approval verdicts.
 *
 * Workspace contract (grounded in cubecloud_agent/server/API.md + schemas.py):
 *   - Snapshot `pending_elicitations[]` — MCP-shaped:
 *     `{ type: "response.elicitation_request", elicitation_id,
 *        method: "elicitation/create", params: { mode: "form"|"url",
 *        message, requestedSchema?, url?, phase?, policy_name?,
 *        content_preview?, target_session_id? } }`.
 *   - Verdict: POST /v1/sessions/{sid}/elicitations/{eid}/resolve with
 *     `{"action": "accept"|"decline"|"cancel", "content"?}` → 202.
 *     NOTE: this is the ONE write the governance module may perform —
 *     the deliver-the-human-verdict path (a console duty), NOT session
 *     mutation. Everything else is GET.
 *
 * Tests verify:
 *   1. listPendingElicitations parses snapshot pending_elicitations
 *      defensively (form + url modes, mirrored-child target).
 *   2. resolveElicitation posts the verdict to the exact resource-scoped
 *      URL with the ElicitationResult body; 202 → queued false.
 *   3. 404/422 map to error results; empty/absent elicitation id rejected
 *      client-side before any network call.
 *   4. listGovernanceSurfaces parses /v1/scheduled-tasks,
 *      /v1/policy-registry, /v1/sharing into a stable view shape.
 *      NOTE the hyphens: the workspace registers
 *      `/v1/scheduled-tasks` (measured live, 200) while
 *      `/v1/scheduled_tasks` is a 404. This module once used the
 *      underscore form and this test mocked the same wrong string, so
 *      the Scheduled Tasks surface was silently empty in production
 *      while the suite stayed green. The path assertions below exist to
 *      make that specific regression impossible.
 *   5. Never throws on network failure.
 *   6. The module source permits exactly ONE mutation (the resolve
 *      endpoint) — a guard test asserting no other POST/DELETE paths.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { readWorkspaceAudit } from "../src/main/workspace-audit";
import {
  WORKSPACE_CONTRACT_FINGERPRINT,
  WORKSPACE_CONTRACT_OPERATION_COUNT,
  workspaceOperationPath,
} from "../src/shared/workspace-contract.generated";

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);
const TEST_HOME = join(process.cwd(), ".workspace-governance-audit-test");
const AUDIT_OPTIONS = { homeDir: TEST_HOME };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const FORM_ELICITATION = {
  type: "response.elicitation_request",
  elicitation_id: "elicit_abc123",
  method: "elicitation/create",
  params: {
    mode: "form",
    message: "Approve running 'rm -rf /tmp/cache'?",
    requestedSchema: {
      type: "object",
      properties: { approve: { type: "boolean" } },
    },
    phase: "tool_call",
    policy_name: "dangerous-commands",
    content_preview: "rm -rf /tmp/cache",
  },
};

const URL_ELICITATION = {
  type: "response.elicitation_request",
  elicitation_id: "elicit_oauth1",
  method: "elicitation/create",
  params: { mode: "url", message: "Connect OAuth", url: "https://oauth.example.com/start" },
};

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
  workspace: {
    id: "workspace-1",
    label: "test",
  },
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

describe("cubecloud-agent governance relay (P6, row G)", () => {
  beforeEach(() => {
    rmSync(TEST_HOME, { recursive: true, force: true });
    vi.resetModules();
    fetchMock.mockReset();
  });

  afterEach(() => {
    rmSync(TEST_HOME, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  describe("listPendingElicitations", () => {
    it("parses form-mode requests with policy context", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({
          ...formSession(),
          pending_elicitations: [FORM_ELICITATION],
        }),
      );
      const { listPendingElicitations } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await listPendingElicitations(
        "http://127.0.0.1:6767",
        "conv_1",
      );
      expect(result.success).toBe(true);
      expect(result.requests).toHaveLength(1);
      const req = result.requests[0]!;
      expect(req.elicitationId).toBe("elicit_abc123");
      expect(req.mode).toBe("form");
      expect(req.message).toContain("rm -rf");
      expect(req.policyName).toBe("dangerous-commands");
      expect(req.phase).toBe("tool_call");
      expect(req.targetSessionId).toBeNull();
    });

    it("parses url-mode requests and mirrored-child routing", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({
          ...formSession(),
          pending_elicitations: [
            URL_ELICITATION,
            {
              ...FORM_ELICITATION,
              elicitation_id: "elicit_child",
              params: {
                ...FORM_ELICITATION.params,
                target_session_id: "conv_child",
              },
            },
          ],
        }),
      );
      const { listPendingElicitations } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await listPendingElicitations(
        "http://127.0.0.1:6767",
        "conv_1",
      );
      expect(result.requests).toHaveLength(2);
      expect(result.requests[0]!.mode).toBe("url");
      expect(result.requests[0]!.url).toBe("https://oauth.example.com/start");
      // Mirrored-child: the verdict must go to the CHILD session.
      expect(result.requests[1]!.targetSessionId).toBe("conv_child");
    });

    it("tolerates missing/absent pending_elicitations", async () => {
      fetchMock.mockResolvedValue(jsonResponse(formSession()));
      const { listPendingElicitations } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await listPendingElicitations(
        "http://127.0.0.1:6767",
        "conv_1",
      );
      expect(result.success).toBe(true);
      expect(result.requests).toEqual([]);
    });
  });

  describe("resolveElicitation", () => {
    it("fails closed before any POST when the control contract is unsupported", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ detail: "Not Found" }, 404),
      );
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_1",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "workspace control contract is unsupported",
      );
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
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_1",
        { action: "accept" },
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

    it("posts the verdict to the exact resource-scoped URL", async () => {
      const resolveResponse = jsonResponse({ queued: false }, 202);
      resolveResponse.headers.set("X-Request-Id", "request-resolve-1");
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(resolveResponse);
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_abc123",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(true);
      expect(result.queued).toBe(false);
      const url = String(fetchMock.mock.calls[1]![0]);
      expect(url).toBe(
        `http://127.0.0.1:6767${workspaceOperationPath("resolveElicitation", {
          session_id: "conv_1",
          elicitation_id: "elicit_abc123",
        })}`,
      );
      const init = fetchMock.mock.calls[1]![1] as RequestInit;
      expect(init.method).toBe("POST");
      const actionId = new Headers(init.headers).get(
        "X-Cubecloud-Action-Id",
      );
      expect(actionId).toMatch(
        /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/,
      );
      const body = JSON.parse(String(init.body));
      expect(body).toEqual({ action: "accept" });
      const [row] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
      expect(row).toMatchObject({
        actionId,
        requestId: "request-resolve-1",
        action: "governance.resolve",
        result: "success",
      });
    });

    it("records matched true when 6767 reports the verdict reached a request", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(
          jsonResponse(
            { queued: false, matched: true, match_reason: "harness_future" },
            202,
          ),
        );
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_matched",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(true);
      expect(result.matched).toBe(true);
      expect(result.matchReason).toBe("harness_future");
      const [row] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
      expect(row).toMatchObject({
        action: "governance.resolve",
        result: "success",
        matched: true,
        matchReason: "harness_future",
      });
    });

    it("does not audit an unmatched elicitation id as success", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(
          jsonResponse(
            { queued: false, matched: false, match_reason: "tombstoned" },
            202,
          ),
        );
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_unknown",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(false);
      expect(result.matched).toBe(false);
      expect(result.matchReason).toBe("tombstoned");
      expect(result.error).toMatch(/match/i);
      const [row] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
      expect(row).toMatchObject({
        action: "governance.resolve",
        result: "failure",
        matched: false,
        matchReason: "tombstoned",
      });
      expect(row.error).toMatch(/match/i);
    });

    it("treats an older 6767 without matched as unknown, not unmatched", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(jsonResponse({ queued: false }, 202));
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_legacy",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(true);
      expect(result.matched).toBeNull();
      expect(result.matchReason).toBeNull();
      const [row] = await readWorkspaceAudit(1, AUDIT_OPTIONS);
      expect(row).toMatchObject({ action: "governance.resolve", result: "success" });
    });

    it("rejects an empty elicitation id before any network call", async () => {
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/elicit/i);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      undefined,
      {},
      { action: "bogus" },
      { action: 1 },
    ])(
      "rejects an invalid verdict action before any network call: %j",
      async (verdict) => {
        const { resolveElicitation } = await import(
          "../src/main/cubecloud-agent-governance"
        );
        const result = await resolveElicitation(
          "http://127.0.0.1:6767",
          "conv_1",
          "elicit_1",
          verdict as never,
          null,
          AUDIT_OPTIONS,
        );

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/action.*accept.*decline.*cancel/i);
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it("keeps a queued verdict successful when the audit write fails", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(jsonResponse({ queued: true }, 202));
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      writeFileSync(TEST_HOME, "not a directory", "utf8");

      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_1",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );

      expect(result.success).toBe(true);
      expect(result.queued).toBe(true);
      expect(result.auditError).toMatch(/workspace audit write failed/i);
    });

    it("keeps a failed verdict failed when its audit write also fails", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(new Response("denied", { status: 403 }));
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      writeFileSync(TEST_HOME, "not a directory", "utf8");

      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_2",
        { action: "decline" },
        null,
        AUDIT_OPTIONS,
      );

      expect(result.success).toBe(false);
      expect(result.queued).toBeNull();
      expect(result.error).toMatch(/403/);
      expect(result.auditError).toMatch(/workspace audit write failed/i);
    });

    it("404 and 422 map to error results", async () => {
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(new Response("nope", { status: 404 }));
      const notFound = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_x",
        "elicit_1",
        { action: "decline" },
        null,
        AUDIT_OPTIONS,
      );
      expect(notFound.success).toBe(false);
      expect(notFound.error).toMatch(/404/);

      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockResolvedValueOnce(new Response("bad", { status: 422 }));
      const invalid = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_1",
        { action: "decline" },
        null,
        AUDIT_OPTIONS,
      );
      expect(invalid.success).toBe(false);
      expect(invalid.error).toMatch(/422/);
    });

    it("network failure never throws", async () => {
      fetchMock
        .mockResolvedValueOnce(jsonResponse(CONTROL_MANIFEST))
        .mockRejectedValueOnce(new Error("ECONNREFUSED"));
      const { resolveElicitation } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await resolveElicitation(
        "http://127.0.0.1:6767",
        "conv_1",
        "elicit_1",
        { action: "accept" },
        null,
        AUDIT_OPTIONS,
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/ECONNREFUSED/);
    });
  });

  describe("listGovernanceSurfaces", () => {
    it("requests the hyphenated /v1/scheduled-tasks path the server actually serves", async () => {
      const requested: string[] = [];
      fetchMock.mockImplementation(async (input: unknown) => {
        requested.push(String(input));
        return jsonResponse({ data: [] });
      });
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      await listGovernanceSurfaces("http://127.0.0.1:6767");

      expect(requested.some((u) => u.includes("/v1/scheduled-tasks"))).toBe(
        true,
      );
      // The underscore form is a live 404 — guard it explicitly.
      expect(requested.some((u) => u.includes("/v1/scheduled_tasks"))).toBe(
        false,
      );
    });

    it("joins scheduled tasks, policy registry, and sharing, tolerating 404/older builds", async () => {
      fetchMock.mockImplementation(async (input: unknown) => {
        const url = String(input);
        if (url.includes("/v1/scheduled-tasks")) {
          return jsonResponse({
            data: [
              { id: "st1", name: "nightly-digest", next_run: 123 },
              { id: "st2", name: "weekly-report" },
            ],
          });
        }
        if (url.includes("/v1/policy-registry")) {
          return jsonResponse({
            data: {
              policies: [{ name: "dangerous-commands", mode: "ask" }],
            },
          });
        }
        if (url.includes("/v1/sharing")) {
          return jsonResponse({ data: { shares: [] } });
        }
        return new Response("{}", { status: 404 });
      });
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );
      const result = await listGovernanceSurfaces("http://127.0.0.1:6767");
      expect(result.scheduledTasks).toHaveLength(2);
      expect(result.scheduledTasks[0]!.name).toBe("nightly-digest");
      expect(result.policies).toHaveLength(1);
      expect(result.policies[0]!.mode).toBe("ask");
      expect(result.shares).toHaveLength(0);
      expect(result.errors).toEqual([]);
    });

    it("preserves the live sharing object as a typed summary", async () => {
      fetchMock.mockImplementation(async (input: unknown) => {
        const url = String(input);
        if (url.includes("/v1/scheduled-tasks")) {
          return jsonResponse({ data: [] });
        }
        if (url.includes("/v1/policy-registry")) {
          return jsonResponse({ data: [] });
        }
        if (url.includes("/v1/sharing")) {
          return jsonResponse({
            object: "sharing",
            sharing_mode: "on",
            editable: true,
            options: ["on", "read_only", "restricted_read_only", "off"],
            public_sharing_enabled: true,
            public_sharing_editable: true,
          });
        }
        return new Response("{}", { status: 404 });
      });
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await listGovernanceSurfaces(
        "http://127.0.0.1:6767",
      );

      expect(result.sharing).toEqual({
        mode: "on",
        editable: true,
        options: ["on", "read_only", "restricted_read_only", "off"],
        publicSharingEnabled: true,
        publicSharingEditable: true,
      });
      expect(result.shares).toEqual([]);
    });

    it("normalizes legacy sharing lists into the compatibility array", async () => {
      fetchMock.mockImplementation(async (input: unknown) => {
        const url = String(input);
        if (url.includes("/v1/scheduled-tasks")) {
          return jsonResponse({ data: [] });
        }
        if (url.includes("/v1/policy-registry")) {
          return jsonResponse({ data: [] });
        }
        if (url.includes("/v1/sharing")) {
          return jsonResponse([{ id: "legacy-share" }]);
        }
        return new Response("{}", { status: 404 });
      });
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await listGovernanceSurfaces(
        "http://127.0.0.1:6767",
      );

      expect(result.sharing).toBeNull();
      expect(result.shares).toEqual([{ id: "legacy-share" }]);
    });

    it("normalizes the live paginated policy-list shape", async () => {
      fetchMock.mockImplementation(async (input: unknown) => {
        const url = String(input);
        if (url.includes("/v1/scheduled-tasks")) {
          return jsonResponse({ data: [] });
        }
        if (url.includes("/v1/policy-registry")) {
          return jsonResponse({
            data: [
              { id: "dangerous-commands", state: "ask" },
              { name: "network-egress", mode: "allow" },
            ],
          });
        }
        if (url.includes("/v1/sharing")) {
          return jsonResponse({ data: [] });
        }
        return new Response("{}", { status: 404 });
      });
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await listGovernanceSurfaces(
        "http://127.0.0.1:6767",
      );

      expect(result.policies).toEqual([
        { name: "dangerous-commands", mode: "ask" },
        { name: "network-egress", mode: "allow" },
      ]);
    });

    it("marks mixed endpoint results partial without dropping successful rows or errors", async () => {
      fetchMock.mockImplementation(async (input: unknown) => {
        const url = String(input);
        if (url.includes("/v1/scheduled-tasks")) {
          return jsonResponse({
            data: [{ id: "st1", name: "nightly-digest" }],
          });
        }
        if (url.includes("/v1/policy-registry")) {
          return new Response("{}", { status: 404 });
        }
        if (url.includes("/v1/sharing")) {
          return jsonResponse({
            data: { shares: [{ id: "share-1" }] },
          });
        }
        return new Response("{}", { status: 404 });
      });
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await listGovernanceSurfaces(
        "http://127.0.0.1:6767",
      );

      expect(result.success).toBe(false);
      expect(result.partial).toBe(true);
      expect(result.scheduledTasks).toEqual([
        {
          id: "st1",
          name: "nightly-digest",
          mode: null,
          nextRun: null,
        },
      ]);
      expect(result.shares).toEqual([{ id: "share-1" }]);
      expect(result.errors).toContain("policy-registry HTTP 404");
    });

    it.each([
      [401, "unauthenticated"],
      [403, "out_of_scope"],
      [404, "unsupported"],
    ] as const)(
      "keeps an all-%i failure as %s rather than partial",
      async (status, reason) => {
        fetchMock.mockImplementation(
          async () => new Response("{}", { status }),
        );
        const { listGovernanceSurfaces } = await import(
          "../src/main/cubecloud-agent-governance"
        );

        const result = await listGovernanceSurfaces(
          "http://127.0.0.1:6767",
        );

        expect(result.success).toBe(false);
        expect(result.partial).toBe(false);
        expect(result.reason).toBe(reason);
        expect(result.status).toBe(status);
      },
    );

    it("keeps an all-unreachable result total and unreachable", async () => {
      fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
      const { listGovernanceSurfaces } = await import(
        "../src/main/cubecloud-agent-governance"
      );

      const result = await listGovernanceSurfaces(
        "http://127.0.0.1:6767",
      );

      expect(result.success).toBe(false);
      expect(result.partial).toBe(false);
      expect(result.reason).toBe("unreachable");
      expect(result.status).toBeNull();
      expect(result.errors).toHaveLength(3);
    });
  });

  describe("P6 mutation scope guard", () => {
    it("the ONLY mutation path is the elicitation resolve POST", async () => {
      const src = readFileSync(
        join(__dirname, "..", "src", "main", "cubecloud-agent-governance.ts"),
        "utf8",
      );
      const code = src
        .split("\n")
        .filter((line) => !line.trim().startsWith("//"))
        .join("\n");
      // Exactly one POST, and it is the resolve endpoint.
      const posts = code.match(/method:\s*"POST"/g) ?? [];
      expect(posts).toHaveLength(1);
      expect(code).toContain(
        'workspaceOperationPath("resolveElicitation"',
      );
      // No other write verbs anywhere.
      expect(code).not.toMatch(/method:\s*"(PUT|DELETE|PATCH)"/);
    });
  });
});

function formSession(): Record<string, unknown> {
  return {
    id: "conv_1",
    status: "running",
  };
}
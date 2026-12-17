/**
 * Unit tests for the cubecloud-agent (AI Workspace) probe module
 * (`src/main/cubecloud-agent-probe.ts`).
 *
 * Cubecloud original work (2026). P0 of the workspace↔deskop control-console
 * contract (`docs/plans/2026-10-06-cubecloud-agent-integration-plan.md`).
 *
 * The probe is a stateless HTTP client against the AI Workspace server:
 *   GET /health            → { status: "ok", ... }
 *   GET /v1/info           → identity/versions (may 404 on older builds)
 *   GET /v1/stack/status   → component statuses (desktop-oriented extras)
 *   controlManifest        → generated control inventory (may be unsupported)
 *
 * Tests verify:
 *   1. A happy path: all four endpoints answer → `reachable: true` with
 *      parsed identity and raw bodies preserved.
 *   2. `/health` missing → not reachable (even if other endpoints answer).
 *   3. Timeout path → `reachable: false`, `error` populated, never throws.
 *   4. Default target is `http://127.0.0.1:6767` (plan row A).
 *   5. Port normalization: "6767" strings and missing ports are accepted.
 *
 * `fetch` is mocked globally; no real network I/O runs in tests.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WORKSPACE_CONTRACT_FINGERPRINT,
  WORKSPACE_CONTRACT_OPERATION_COUNT,
  WORKSPACE_OPERATIONS,
} from "../src/shared/workspace-contract.generated";

const fetchMock = vi.hoisted(() => vi.fn());

vi.stubGlobal("fetch", fetchMock);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const infoBody = {
  name: "cubecloud-agent",
  version: "0.15.0",
  auth: { provider: "none" },
};

const stackBody = {
  services: [
    { name: "whisper_server", configured: false },
    { name: "tts_server", configured: false },
  ],
};

const manifestBody = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "0.18.17",
    build_commit: "abcdef",
    deployment_id: "cubecloud-agent-local",
  },
  auth: {
    enabled: false,
    mode: "single-user",
    delegation: "none",
    delegated_scopes: [],
  },
  workspace: {
    id: "workspace-1",
    label: "Cubecloud workspace",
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
  capabilities: [
    {
      id: "console.read",
      owner: "cubecloud-agent",
      read_only: true,
      methods: ["GET"],
      path_prefixes: ["/v1/control/manifest"],
      scopes: ["console.read"],
    },
  ],
};

function mockWorkspaceEndpoints(manifestResponse: () => Response): void {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (url.endsWith("/v1/info")) return jsonResponse(infoBody);
    if (url.endsWith("/v1/stack/status")) return jsonResponse(stackBody);
    if (url.endsWith(WORKSPACE_OPERATIONS.controlManifest.path)) {
      return manifestResponse();
    }
    return jsonResponse({ detail: "Not Found" }, 404);
  });
}

describe("cubecloud-agent probe", () => {
  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("probes the default 127.0.0.1:6767 target when no baseUrl is passed", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    fetchMock.mockResolvedValue(jsonResponse({ status: "ok" }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: "ok" }));
    fetchMock.mockResolvedValueOnce(jsonResponse(infoBody));
    fetchMock.mockResolvedValueOnce(jsonResponse(stackBody));

    const result = await probeCubecloudAgent();

    expect(result.reachable).toBe(true);
    expect(result.baseUrl).toBe("http://127.0.0.1:6767");
    const called = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(
      called.some((u) => u.startsWith("http://127.0.0.1:6767/health")),
    ).toBe(true);
  });

  it("reports reachable with parsed identity when all endpoints answer", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ status: "ok", build: "test" }))
      .mockResolvedValueOnce(jsonResponse(infoBody))
      .mockResolvedValueOnce(jsonResponse(stackBody));

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.reachable).toBe(true);
    expect(result.health.status).toBe("ok");
    expect(result.info?.name).toBe("cubecloud-agent");
    expect(result.info?.version).toBe("0.15.0");
    expect(result.stack).toEqual(stackBody);
    expect(result.error).toBeNull();
    expect(typeof result.scannedAt).toBe("string");
  });

  it("reads and preserves the manifest through the generated operation path", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    mockWorkspaceEndpoints(() => jsonResponse(manifestBody));

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toContain(
      `http://127.0.0.1:6767${WORKSPACE_OPERATIONS.controlManifest.path}`,
    );
    expect(result.manifest).toEqual(manifestBody);
    expect(result.manifestRefused).toBe(false);
  });

  it.each([
    [401, "unauthenticated"],
    [403, "out_of_scope"],
  ] as const)(
    "preserves the %s manifest refusal and HTTP status",
    async (status, refusal) => {
      const { probeCubecloudAgent } =
        await import("../src/main/cubecloud-agent-probe");
      mockWorkspaceEndpoints(() =>
        jsonResponse({ detail: "Authentication required" }, status),
      );

      const result = await probeCubecloudAgent("http://127.0.0.1:6767");

      expect(result.manifest).toBeNull();
      expect(result.manifestRefused).toBe(true);
      expect(result.manifestRefusal).toBe(refusal);
      expect(result.manifestStatus).toBe(status);
      expect(result.contractDrift).toBe("unsupported");
    },
  );

  it("treats an invalid manifest shape as unsupported", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    mockWorkspaceEndpoints(() =>
      jsonResponse({
        schema_version: 1,
        contract: { openapi_hash: WORKSPACE_CONTRACT_FINGERPRINT },
      }),
    );

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.manifest).toBeNull();
    expect(result.manifestRefused).toBe(false);
    expect(result.contractDrift).toBe("unsupported");
  });

  it.each([undefined, "browser"] as const)(
    "rejects an invalid auth delegation value %s",
    async (delegation) => {
      const { probeCubecloudAgent } =
        await import("../src/main/cubecloud-agent-probe");
      mockWorkspaceEndpoints(() =>
        jsonResponse({
          ...manifestBody,
          auth: { ...manifestBody.auth, delegation },
        }),
      );

      const result = await probeCubecloudAgent("http://127.0.0.1:6767");

      expect(result.manifest).toBeNull();
      expect(result.manifestRefused).toBe(false);
      expect(result.contractDrift).toBe("unsupported");
    },
  );

  it.each([
    ["none", WORKSPACE_CONTRACT_FINGERPRINT],
    ["hash-mismatch", "sha256:different"],
  ] as const)(
    "classifies a %s manifest contract fingerprint",
    async (contractDrift, openapiHash) => {
      const { probeCubecloudAgent } =
        await import("../src/main/cubecloud-agent-probe");
      mockWorkspaceEndpoints(() =>
        jsonResponse({
          ...manifestBody,
          contract: { ...manifestBody.contract, openapi_hash: openapiHash },
        }),
      );

      const result = await probeCubecloudAgent("http://127.0.0.1:6767");

      expect(result.contractDrift).toBe(contractDrift);
    },
  );

  it("rejects a count-only control contract mismatch", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    mockWorkspaceEndpoints(() =>
      jsonResponse({
        ...manifestBody,
        contract: {
          ...manifestBody.contract,
          operation_count: WORKSPACE_CONTRACT_OPERATION_COUNT + 1,
        },
      }),
    );

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.manifest).not.toBeNull();
    expect(result.contractDrift).toBe("hash-mismatch");
  });

  it("rejects an OpenAPI version mismatch even with the expected hash", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    mockWorkspaceEndpoints(() =>
      jsonResponse({
        ...manifestBody,
        contract: {
          ...manifestBody.contract,
          openapi_version: "3.1.0",
        },
      }),
    );

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.manifest).not.toBeNull();
    expect(result.contractDrift).toBe("hash-mismatch");
  });

  describe("verifyWorkspaceControlContract", () => {
    it("GETs only the generated manifest route and allows an exact match", async () => {
      const { verifyWorkspaceControlContract } =
        await import("../src/main/cubecloud-agent-probe");
      fetchMock.mockResolvedValueOnce(jsonResponse(manifestBody));

      const result = await verifyWorkspaceControlContract(
        "http://127.0.0.1:6767/",
        { Authorization: "Bearer test-token" },
      );

      expect(result).toMatchObject({ allowed: true, error: null });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(String(url)).toBe(
        `http://127.0.0.1:6767${WORKSPACE_OPERATIONS.controlManifest.path}`,
      );
      expect(init?.method).toBe("GET");
      expect(String(url)).not.toContain("/v1/stack/status");
    });

    it("returns a stable unsupported error for a missing manifest route", async () => {
      const { verifyWorkspaceControlContract } =
        await import("../src/main/cubecloud-agent-probe");
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ detail: "Not Found" }, 404),
      );

      const result = await verifyWorkspaceControlContract(
        "http://127.0.0.1:6767",
      );

      expect(result).toEqual(
        expect.objectContaining({
          allowed: false,
          contractDrift: "unsupported",
          error: "workspace control contract is unsupported",
        }),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("returns a stable mismatch error for count-only drift", async () => {
      const { verifyWorkspaceControlContract } =
        await import("../src/main/cubecloud-agent-probe");
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          ...manifestBody,
          contract: {
            ...manifestBody.contract,
            operation_count: WORKSPACE_CONTRACT_OPERATION_COUNT + 1,
          },
        }),
      );

      const result = await verifyWorkspaceControlContract(
        "http://127.0.0.1:6767",
      );

      expect(result).toEqual(
        expect.objectContaining({
          allowed: false,
          contractDrift: "hash-mismatch",
          error: "workspace control contract does not match this build",
        }),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      [500, "HTTP 500"],
      [503, "HTTP 503"],
      [429, "HTTP 429"],
    ] as const)(
      "reports manifest HTTP %s as a server failure",
      async (status, detail) => {
        const { verifyWorkspaceControlContract } =
          await import("../src/main/cubecloud-agent-probe");
        fetchMock.mockResolvedValueOnce(
          jsonResponse({ detail: "temporarily unavailable" }, status),
        );

        const result = await verifyWorkspaceControlContract(
          "http://127.0.0.1:6767",
        );

        expect(result.allowed).toBe(false);
        expect(result.error).toContain(detail);
        expect(result.error).not.toContain("unsupported");
      },
    );

    it.each([404, 405, 501])(
      "preserves HTTP %s as an unsupported manifest",
      async (status) => {
        const { verifyWorkspaceControlContract } =
          await import("../src/main/cubecloud-agent-probe");
        fetchMock.mockResolvedValueOnce(
          jsonResponse({ detail: "not implemented" }, status),
        );

        const result = await verifyWorkspaceControlContract(
          "http://127.0.0.1:6767",
        );

        expect(result.error).toBe(
          "workspace control contract is unsupported",
        );
      },
    );

    it("reports a timed-out manifest as unreachable", async () => {
      const { verifyWorkspaceControlContract } =
        await import("../src/main/cubecloud-agent-probe");
      fetchMock.mockRejectedValueOnce(new Error("ECONNRESET"));

      const result = await verifyWorkspaceControlContract(
        "http://127.0.0.1:6767",
      );

      expect(result.allowed).toBe(false);
      expect(result.error).toMatch(/unreachable|ECONNRESET/i);
      expect(result.error).not.toContain("unsupported");
    });
  });

  it("falls back to /health only when /v1/info and /v1/stack/status 404", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ status: "ok" }))
      .mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, 404))
      .mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, 404))
      .mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, 404));

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.reachable).toBe(true);
    expect(result.info).toBeNull();
    expect(result.stack).toBeNull();
    expect(result.manifest).toBeNull();
    expect(result.manifestRefused).toBe(false);
    expect(result.contractDrift).toBe("unsupported");
    expect(result.error).toBeNull();
  });

  it("is not reachable when /health itself fails", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ detail: "Not Found" }, 500))
      .mockResolvedValueOnce(jsonResponse(infoBody))
      .mockResolvedValueOnce(jsonResponse(stackBody));

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.reachable).toBe(false);
    expect(result.health.status).toBeNull();
    expect(result.transportUnreachable).toBe(false);
  });

  it.each([
    [401, "unauthenticated"],
    [403, "out_of_scope"],
  ] as const)(
    "treats protected /health %s as a reachable HTTP refusal",
    async (status, refusal) => {
      const { probeCubecloudAgent } =
        await import("../src/main/cubecloud-agent-probe");
      const body = { detail: "Authentication required" };
      fetchMock.mockResolvedValueOnce(jsonResponse(body, status));

      const result = await probeCubecloudAgent(
        "http://127.0.0.1:6767",
      );

      expect(result.reachable).toBe(true);
      expect(result.transportUnreachable).toBe(false);
      expect(result.healthRefusal).toBe(refusal);
      expect(result.healthStatus).toBe(status);
      expect(result.health).toEqual({ status: null, body });
      expect(result.error).toBe(`health HTTP ${status}`);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("never throws — network failure becomes reachable:false with error text", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");

    expect(result.reachable).toBe(false);
    expect(result.error).toContain("ECONNREFUSED");
    expect(result.transportUnreachable).toBe(true);
  });

  it("aborts slow health probes — a hanging fetch resolves as unreachable", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>(() => {
          /* never settles — the probe's timeout must win */
        }),
    );

    const result = await probeCubecloudAgent("http://127.0.0.1:6767");
    expect(result.reachable).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.health.status).toBeNull();
  }, 15_000);

  it("keeps a late healthy workspace reachable while optional probes are pending", async () => {
    vi.useFakeTimers();
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");
    const { isWorkspaceLifecycleOfflineRecoveryEligible } =
      await import("../src/main/workspace-lifecycle");

    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).endsWith("/health")) {
        return new Promise<Response>((resolve) => {
          setTimeout(
            () => resolve(jsonResponse({ status: "ok" })),
            1_800,
          );
        });
      }
      return new Promise<Response>(() => {
        // Optional probes are intentionally still pending.
      });
    });

    const resultPromise = probeCubecloudAgent("http://127.0.0.1:6767");
    await vi.advanceTimersByTimeAsync(4_001);
    const result = await resultPromise;

    expect(result.reachable).toBe(true);
    expect(result.transportUnreachable).toBe(false);
    expect(result.health.status).toBe("ok");
    expect(isWorkspaceLifecycleOfflineRecoveryEligible(result)).toBe(false);
  });

  it("finishes a healthy probe when credential refresh lookup is still pending", async () => {
    vi.useFakeTimers();
    const { WORKSPACE_PROBE_AUTHORIZATION_TIMEOUT_MS } =
      await import("../src/shared/workspace-probe-timing");
    const { probeCubecloudAgentWithAuthorization } =
      await import("../src/main/cubecloud-agent-probe");
    const { isWorkspaceLifecycleOfflineRecoveryEligible } =
      await import("../src/main/workspace-lifecycle");
    const authorizationLookup = vi.fn(
      () => new Promise<Record<string, string> | null>(() => {}),
    );
    mockWorkspaceEndpoints(() =>
      jsonResponse({ detail: "Not Found" }, 404),
    );

    const resultPromise = probeCubecloudAgentWithAuthorization(
      undefined,
      authorizationLookup,
      "http://127.0.0.1:6767",
    );
    await vi.advanceTimersByTimeAsync(
      WORKSPACE_PROBE_AUTHORIZATION_TIMEOUT_MS + 1,
    );
    const result = await resultPromise;

    expect(result.reachable).toBe(true);
    expect(result.transportUnreachable).toBe(false);
    expect(result.health.status).toBe("ok");
    expect(isWorkspaceLifecycleOfflineRecoveryEligible(result)).toBe(false);
    expect(authorizationLookup).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("normalizes a bare host:port string into a baseUrl", async () => {
    const { normalizeWorkspaceOrigin } =
      await import("../src/main/cubecloud-agent-probe");

    expect(normalizeWorkspaceOrigin("127.0.0.1:6767")).toBe(
      "http://127.0.0.1:6767",
    );
    expect(normalizeWorkspaceOrigin("http://127.0.0.1:6767/")).toBe(
      "http://127.0.0.1:6767",
    );
    expect(normalizeWorkspaceOrigin("localhost:6767")).toBe(
      "http://localhost:6767",
    );
  });

  it("rejects non-loopback and non-http origins", async () => {
    const { normalizeWorkspaceOrigin } =
      await import("../src/main/cubecloud-agent-probe");

    expect(normalizeWorkspaceOrigin("https://evermind.ai")).toBeNull();
    expect(normalizeWorkspaceOrigin("ftp://127.0.0.1:6767")).toBeNull();
    expect(normalizeWorkspaceOrigin("http://10.0.0.5:6767")).toBeNull();
  });

  it("resolves an absent renderer target from a normalized trusted operator origin", async () => {
    const { resolveWorkspaceProbeTarget } =
      await import("../src/main/cubecloud-agent-probe");

    expect(
      resolveWorkspaceProbeTarget(
        undefined,
        "host.docker.internal:6767/ignored-path/",
      ),
    ).toEqual({
      ok: true,
      baseUrl: "http://host.docker.internal:6767",
      source: "configured-default",
    });
  });

  it("uses the normalized trusted default for credential lookup and fetch", async () => {
    const { probeCubecloudAgentWithAuthorization } =
      await import("../src/main/cubecloud-agent-probe");
    const authorizationLookup = vi.fn().mockResolvedValue({
      Authorization: "Bearer configured-origin-token",
    });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: "temporarily unavailable" }, 503),
    );

    const result = await probeCubecloudAgentWithAuthorization(
      undefined,
      authorizationLookup,
      "host.docker.internal:6767/ignored-path/",
    );

    expect(result.baseUrl).toBe("http://host.docker.internal:6767");
    expect(authorizationLookup).toHaveBeenCalledTimes(1);
    expect(authorizationLookup).toHaveBeenCalledWith(
      "http://host.docker.internal:6767",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "http://host.docker.internal:6767/health",
    );
    expect(
      new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get("authorization"),
    ).toBe("Bearer configured-origin-token");
  });

  it("accepts an explicit renderer target that exactly matches the trusted configured target", async () => {
    const { resolveWorkspaceProbeTarget } =
      await import("../src/main/cubecloud-agent-probe");

    expect(
      resolveWorkspaceProbeTarget(
        "http://host.docker.internal:6767",
        "http://host.docker.internal:6767",
      ),
    ).toEqual({
      ok: true,
      baseUrl: "http://host.docker.internal:6767",
      source: "explicit",
    });
  });

  it("rejects an invalid explicit renderer target instead of using the trusted default", async () => {
    const { resolveWorkspaceProbeTarget } =
      await import("../src/main/cubecloud-agent-probe");

    expect(
      resolveWorkspaceProbeTarget(
        "https://old-origin.example.test:6767",
        "http://host.docker.internal:6767",
      ),
    ).toEqual({
      ok: false,
      baseUrl: "",
      source: "explicit",
      error: expect.stringMatching(/invalid.*workspace.*target/i),
    });
  });

  it("does not fetch when the public probe receives an invalid explicit target", async () => {
    const { probeCubecloudAgent } =
      await import("../src/main/cubecloud-agent-probe");

    const result = await probeCubecloudAgent(
      "https://old-origin.example.test:6767",
      { Authorization: "Bearer old-origin-token" },
    );

    expect(result.reachable).toBe(false);
    expect(result.baseUrl).toBe("");
    expect(result.error).toMatch(/invalid.*workspace.*target/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
//
// The node environment is REQUIRED here, not stylistic. These tests drive real
// `fetch` calls against a real `http` server, and the repo's default jsdom
// environment supplies an `AbortController` from a different realm than the one
// Node's `fetch` validates against. Every request then fails with
// `TypeError: RequestInit: Expected signal ("AbortSignal {}") to be an instance
// of AbortSignal`, which the modules correctly report as `reachable: false` —
// indistinguishable from a real wiring bug. Verified: the identical code passes
// unmodified under `node`. (The repo's other real-server smokes sidestep this by
// using `node:http` instead of `fetch`, e.g. `tests/ironclaw-attach.smoke.test.ts`
// against `local-server-scan.ts`; these modules are `fetch`-based, so the
// environment is the cleaner seam.)
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";

/**
 * The credential must reach the wire on EVERY console read, not just the ones
 * that happen to be tested elsewhere.
 *
 * `workspace-client.test.ts` proves the client is correct in isolation. This
 * file proves the *call sites* actually use it — the difference between "the
 * client works" and "the console works". Each surface is exercised against a
 * real server that 401s any request lacking a valid bearer, so a missed call
 * site fails as an empty/silent result rather than passing.
 *
 * That failure mode is exactly the one this repo has already been bitten by:
 * the `/v1/scheduled_tasks` typo produced a populated-looking-but-empty view
 * with no error, and a test mocking the same wrong path stayed green.
 *
 * SAFETY: `HERMES_HOME` is pinned to a scratch directory.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "workspace-cred-wire-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;

let server: Server;
let base = "";
/** Paths this run saw WITHOUT a valid bearer. Empty is the assertion. */
let unauthenticatedHits: string[] = [];
/** Paths seen WITH a valid bearer. */
let authenticatedHits: string[] = [];
/** Raw Authorization values presented on every request, including /health. */
let presentedAuthorization: Array<string | null> = [];
let protectedHealthStatus: 401 | 403 | null = null;

const VALID = "Bearer good-access-token";

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const auth = req.headers["authorization"];
    const presented = Array.isArray(auth) ? auth[0] : auth;
    presentedAuthorization.push(presented ?? null);

    const respond = (status: number, body: unknown): void => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };

    // /health is deliberately open, mirroring the real workspace: an
    // unauthenticated probe must still learn the server exists.
    if (url.pathname === "/health") {
      if (protectedHealthStatus !== null) {
        return respond(protectedHealthStatus, {
          error:
            protectedHealthStatus === 401
              ? "unauthenticated"
              : "out_of_scope",
        });
      }
      return respond(200, { status: "ok" });
    }

    if (url.pathname === "/oauth/token") {
      return respond(200, {
        access_token: "rotated-access-token",
        refresh_token: "rotated-refresh-token",
        expires_in: 3600,
        token_type: "Bearer",
        scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
      });
    }

    if (presented !== VALID) {
      unauthenticatedHits.push(url.pathname);
      return respond(401, { error: "unauthenticated" });
    }
    authenticatedHits.push(url.pathname);

    if (url.pathname === "/v1/info") {
      return respond(200, { name: "cubecloud-agent", version: "9.9.9" });
    }
    if (url.pathname === "/v1/stack/status") {
      return respond(200, { stack: "ready" });
    }
    if (url.pathname === "/v1/sessions") {
      return respond(200, {
        data: [
          {
            id: "sess-1",
            agent_id: null,
            status: "idle",
            title: "Authenticated session",
            created_at: null,
          },
        ],
        has_more: false,
      });
    }
    if (url.pathname === "/v1/agents") {
      return respond(200, {
        data: [{ id: "agent-1", name: "Researcher", description: null }],
        has_more: false,
      });
    }
    if (url.pathname === "/v1/scheduled-tasks") {
      return respond(200, { scheduled_tasks: [{ id: "task-1", name: "Nightly" }] });
    }
    if (url.pathname === "/v1/policy-registry") {
      return respond(200, { data: { policies: [{ name: "ask-before-shell", mode: "ask" }] } });
    }
    if (url.pathname === "/v1/sharing") {
      return respond(200, {
        object: "sharing",
        sharing_mode: "on",
        editable: true,
        options: ["on", "read_only", "restricted_read_only", "off"],
        public_sharing_enabled: true,
        public_sharing_editable: true,
      });
    }
    return respond(404, { error: "not_found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  rmSync(SCRATCH_HOME, { recursive: true, force: true });
});

beforeEach(async () => {
  unauthenticatedHits = [];
  authenticatedHits = [];
  presentedAuthorization = [];
  protectedHealthStatus = null;
  const { writeWorkspaceCredential } = await import("../src/main/workspace-client");
  // A live credential, as if the operator had just completed the device flow.
  writeWorkspaceCredential({
    origin: base,
    accessToken: "good-access-token",
    refreshToken: "unused-in-this-file",
    expiresAt: Date.now() + 3_600_000,
    tokenType: "Bearer",
    scopes: [...WORKSPACE_CONSOLE_SCOPES],
  });
});

describe("the credential reaches the wire on every console read", () => {
  it("attaches the bearer to the probe's /v1/info and /v1/stack/status", async () => {
    const { probeCubecloudAgent } = await import("../src/main/cubecloud-agent-probe");
    const { authorizationHeader } = await import("../src/main/workspace-client");

    const probe = await probeCubecloudAgent(base, await authorizationHeader(base));

    expect(probe.reachable).toBe(true);
    // Without the header both of these 401 and `info`/`stack` come back null —
    // a reachable-but-blank Overview panel, with no error to explain it.
    expect(probe.info?.version).toBe("9.9.9");
    expect(probe.stack).not.toBeNull();
    expect(unauthenticatedHits).toEqual([]);
  });

  it("attaches the bearer to the sessions and agents lists", async () => {
    const { listWorkspaceSessions, listWorkspaceAgents } = await import(
      "../src/main/cubecloud-agent-sessions"
    );
    const { authorizationHeader } = await import("../src/main/workspace-client");
    const auth = await authorizationHeader(base);

    const sessions = await listWorkspaceSessions(base, {}, auth);
    const agents = await listWorkspaceAgents(base, 100, auth);

    expect(sessions.success).toBe(true);
    expect(sessions.data.map((s) => s.id)).toEqual(["sess-1"]);
    expect(agents.success).toBe(true);
    expect(agents.data.map((a) => a.name)).toEqual(["Researcher"]);
    expect(unauthenticatedHits).toEqual([]);
  });

  it("attaches the bearer to every governance surface", async () => {
    const { listGovernanceSurfaces } = await import(
      "../src/main/cubecloud-agent-governance"
    );
    const { authorizationHeader } = await import("../src/main/workspace-client");

    const surfaces = await listGovernanceSurfaces(base, await authorizationHeader(base));

    expect(surfaces.scheduledTasks.map((t) => t.name)).toEqual(["Nightly"]);
    expect(surfaces.policies.map((p) => p.name)).toEqual(["ask-before-shell"]);
    expect(surfaces.sharing).toMatchObject({
      mode: "on",
      editable: true,
      publicSharingEnabled: true,
    });
    // The three surfaces are where a missed header would hide: each one
    // individually degrades to an empty list plus an error string.
    expect(surfaces.errors).toEqual([]);
    expect(unauthenticatedHits).toEqual([]);
  });

  it("reads pending elicitations with the bearer", async () => {
    const { listPendingElicitations } = await import(
      "../src/main/cubecloud-agent-governance"
    );
    const { authorizationHeader } = await import("../src/main/workspace-client");

    const result = await listPendingElicitations(base, "sess-1", await authorizationHeader(base));

    // The server has no /v1/sessions/{id} handler, so a 404 is the honest
    // answer here — what matters is that it was NOT a 401, which is what a
    // missing credential would have produced.
    expect(unauthenticatedHits).toEqual([]);
    expect(authenticatedHits).toContain("/v1/sessions/sess-1");
    void result;
  });

  it("still reports an open /health as reachable with no credential at all", async () => {
    const { clearWorkspaceCredential } = await import("../src/main/workspace-client");
    const { probeCubecloudAgent } = await import("../src/main/cubecloud-agent-probe");
    clearWorkspaceCredential(base);

    const probe = await probeCubecloudAgent(base, null);

    // A signed-out operator must still see "the server is up", so the fix for
    // the blank-panel problem cannot be "refuse to probe without a token".
    expect(probe.reachable).toBe(true);
    expect(probe.info).toBeNull();
    expect(unauthenticatedHits).toContain("/v1/info");
  });

  it("keeps a protected /health transport refusal distinct from offline", async () => {
    const { clearWorkspaceCredential } = await import(
      "../src/main/workspace-client"
    );
    const { probeCubecloudAgent } = await import(
      "../src/main/cubecloud-agent-probe"
    );
    clearWorkspaceCredential(base);
    protectedHealthStatus = 401;

    const probe = await probeCubecloudAgent(base, null);

    expect(probe.reachable).toBe(true);
    expect(probe.transportUnreachable).toBe(false);
    expect(probe.healthRefusal).toBe("unauthenticated");
    expect(probe.healthStatus).toBe(401);
    expect(probe.error).toBe("health HTTP 401");
    expect(presentedAuthorization).toEqual([null]);
  });

  it("keeps the generic console probe healthy while credential refresh is pending", async () => {
    const response = deferred<Response>();
    const refreshStarted = deferred<void>();
    const {
      refreshWorkspaceCredential,
      writeWorkspaceCredential,
    } = await import("../src/main/workspace-client");
    writeWorkspaceCredential({
      origin: base,
      accessToken: "good-access-token",
      refreshToken: "refresh-pending",
      expiresAt: Date.now() + 5_000,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const refresh = refreshWorkspaceCredential(base, {
      fetchImpl: async () => {
        refreshStarted.resolve();
        return response.promise;
      },
    });
    await refreshStarted.promise;

    const { ConsoleRouteRegistry } = await import(
      "../console-backend/registry"
    );
    const { seedGenericBridge } = await import(
      "../console-backend/generic-bridge"
    );
    const registry = new ConsoleRouteRegistry();
    await seedGenericBridge(registry, new Map());
    const probe = (await registry
      .get("workspaceProbe")!
      .handler([base])) as {
      reachable: boolean;
      transportUnreachable: boolean;
      info: { version: string } | null;
    };

    expect(probe.reachable).toBe(true);
    expect(probe.transportUnreachable).toBe(false);
    expect(probe.info?.version).toBe("9.9.9");
    expect(unauthenticatedHits).toEqual([]);

    response.resolve(
      new Response(
        JSON.stringify({
          access_token: "rotated-access-token",
          refresh_token: "rotated-refresh-token",
          token_type: "Bearer",
          expires_in: 3600,
          scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    await refresh;
  });

  it("resolves the configured target before matching a per-origin credential", async () => {
    const oldOrigin = "http://127.0.0.1:6768";
    const {
      clearWorkspaceCredential,
      authorizationHeader,
      writeWorkspaceCredential,
    } = await import("../src/main/workspace-client");
    const { probeCubecloudAgentWithAuthorization } = await import(
      "../src/main/cubecloud-agent-probe"
    );
    clearWorkspaceCredential(base);
    clearWorkspaceCredential(oldOrigin);
    writeWorkspaceCredential({
      origin: oldOrigin,
      accessToken: "old-origin-access",
      refreshToken: "old-origin-refresh",
      expiresAt: Date.now() + 3_600_000,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });

    const withoutCurrentCredential =
      await probeCubecloudAgentWithAuthorization(
        undefined,
        authorizationHeader,
        base,
      );

    expect(withoutCurrentCredential.reachable).toBe(true);
    expect(withoutCurrentCredential.baseUrl).toBe(base);
    expect(presentedAuthorization.length).toBeGreaterThan(0);
    expect(presentedAuthorization.every((value) => value === null)).toBe(true);

    writeWorkspaceCredential({
      origin: base,
      accessToken: "good-access-token",
      refreshToken: "current-origin-refresh",
      expiresAt: Date.now() + 3_600_000,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    presentedAuthorization = [];

    const withCurrentCredential = await probeCubecloudAgentWithAuthorization(
      undefined,
      authorizationHeader,
      base,
    );

    expect(withCurrentCredential.reachable).toBe(true);
    expect(withCurrentCredential.info?.version).toBe("9.9.9");
    expect(presentedAuthorization.length).toBeGreaterThan(0);
    expect(
      presentedAuthorization.every((value) => value === VALID),
    ).toBe(true);
    clearWorkspaceCredential(oldOrigin);
  });

  it("uses the configured target for the generic console probe and its matching credential", async () => {
    const originalTarget = process.env.CUBECLOUD_AGENT_URL;
    const originalFetch = globalThis.fetch;
    process.env.CUBECLOUD_AGENT_URL = base;
    const fetchSpy = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        if (!String(input).startsWith(base)) {
          return new Response(
            JSON.stringify({ detail: "wrong configured target" }),
            { status: 503 },
          );
        }
        return originalFetch(input, init);
      },
    );
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const { ConsoleRouteRegistry } = await import(
        "../console-backend/registry"
      );
      const { seedGenericBridge } = await import(
        "../console-backend/generic-bridge"
      );
      const registry = new ConsoleRouteRegistry();
      await seedGenericBridge(registry, new Map());

      const probe = (await registry
        .get("workspaceProbe")!
        .handler([undefined])) as { baseUrl: string; info: { version: string } | null };

      expect(probe.baseUrl).toBe(base);
      expect(probe.info?.version).toBe("9.9.9");
      expect(fetchSpy).toHaveBeenCalled();
      expect(presentedAuthorization.length).toBeGreaterThan(0);
      expect(presentedAuthorization.every((value) => value === VALID)).toBe(
        true,
      );
    } finally {
      vi.unstubAllGlobals();
      if (originalTarget === undefined) {
        delete process.env.CUBECLOUD_AGENT_URL;
      } else {
        process.env.CUBECLOUD_AGENT_URL = originalTarget;
      }
    }
  });

  it("rejects an invalid explicit origin before auth lookup or fetch", async () => {
    const { authorizationHeader } = await import(
      "../src/main/workspace-client"
    );
    const { probeCubecloudAgentWithAuthorization } = await import(
      "../src/main/cubecloud-agent-probe"
    );
    const authorizationLookup = vi.fn(authorizationHeader);

    const probe = await probeCubecloudAgentWithAuthorization(
      "https://old-origin.example.test:6767",
      authorizationLookup,
      base,
    );

    expect(probe.reachable).toBe(false);
    expect(probe.baseUrl).toBe("");
    expect(probe.error).toMatch(/invalid.*workspace.*target/i);
    expect(authorizationLookup).not.toHaveBeenCalled();
    expect(presentedAuthorization).toEqual([]);
  });

  it.each(["governance", "generic"] as const)(
    "returns only public credential status over the %s console bridge",
    async (kind) => {
      const { ConsoleRouteRegistry } = await import(
        "../console-backend/registry"
      );
      const registry = new ConsoleRouteRegistry();
      if (kind === "governance") {
        const { seedGovernance } = await import(
          "../console-backend/governance-seed"
        );
        seedGovernance(registry);
      } else {
        const { seedGenericBridge } = await import(
          "../console-backend/generic-bridge"
        );
        await seedGenericBridge(registry, new Map());
      }

      const result = await registry
        .get("workspaceCredentialStatus")!
        .handler([base]);

      expect(result).toEqual({
        signedIn: true,
        origin: base,
        expiresAt: expect.any(Number),
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
      });
      expect(Object.keys(result as object).sort()).toEqual([
        "expiresAt",
        "origin",
        "scopes",
        "signedIn",
      ]);
      expect(JSON.stringify(result)).not.toContain("good-access-token");
      expect(JSON.stringify(result)).not.toContain("unused-in-this-file");
      expect(JSON.stringify(result)).not.toMatch(
        /storePath|accessToken|refreshToken/,
      );
    },
  );

  it("sanitizes successful generic refresh and device-poll results", async () => {
    const { ConsoleRouteRegistry } = await import("../console-backend/registry");
    const { seedGenericBridge } = await import(
      "../console-backend/generic-bridge"
    );
    const registry = new ConsoleRouteRegistry();
    await seedGenericBridge(registry, new Map());

    const refresh = await registry
      .get("workspaceCredentialRefresh")!
      .handler([base]);
    const poll = await registry.get("workspaceDevicePoll")!.handler([
      base,
      {
        deviceCode: "approved-device-code",
        interval: 0,
        expiresIn: 1,
        expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
      },
    ]);

    for (const result of [refresh, poll]) {
      expect(JSON.stringify(result)).not.toContain("rotated-access-token");
      expect(JSON.stringify(result)).not.toContain("rotated-refresh-token");
      expect(JSON.stringify(result)).not.toMatch(
        /credential|accessToken|refreshToken|access_token|refresh_token/,
      );
      expect(result).toMatchObject({
        success: true,
        expiresAt: expect.any(Number),
      });
    }
    expect(poll).toMatchObject({ polls: 1 });
  });
});

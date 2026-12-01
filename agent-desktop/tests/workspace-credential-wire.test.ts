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
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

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

const VALID = "Bearer good-access-token";

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const auth = req.headers["authorization"];
    const presented = Array.isArray(auth) ? auth[0] : auth;

    const respond = (status: number, body: unknown): void => {
      res.statusCode = status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(body));
    };

    // /health is deliberately open, mirroring the real workspace: an
    // unauthenticated probe must still learn the server exists.
    if (url.pathname === "/health") {
      return respond(200, { status: "ok" });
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
      return respond(200, { shares: [] });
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
  const { writeWorkspaceCredential } = await import("../src/main/workspace-client");
  // A live credential, as if the operator had just completed the device flow.
  writeWorkspaceCredential({
    origin: base,
    accessToken: "good-access-token",
    refreshToken: "unused-in-this-file",
    expiresAt: Date.now() + 3_600_000,
    tokenType: "Bearer",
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
});

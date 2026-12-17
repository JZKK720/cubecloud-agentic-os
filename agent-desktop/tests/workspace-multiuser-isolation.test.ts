// @vitest-environment node

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";

/**
 * Slice 6 item 5 — per-user isolation (design doc §10.3).
 *
 * "Multi-user is precisely where a caching mistake becomes a data leak." The
 * unit tests in `workspace-client.test.ts` pin the credential store's
 * per-origin behaviour. This file pins the thing that unit tests structurally
 * cannot: that when the desktop drives a REAL device flow end to end — against
 * a fake server that speaks the workspace's exact wire contract — two separate
 * approvals produce two separate identities and disjoint data.
 *
 * The fake server is deliberately adversarial in three ways:
 *
 *   1. It rotates refresh tokens on every use AND revokes the grant if the
 *      previous token is replayed — the same reuse-detection the workspace
 *      implements (`device_auth.py::_handle_refresh_grant`). A client that
 *      mishandles rotation fails here.
 *   2. It scopes by grant: `/v1/sessions` returns the sessions belonging to the
 *      identity behind the presented bearer token. A credential mix-up shows
 *      up as the wrong list, not as an error.
 *   3. It fail-closes on a missing bearer with 401 and returns 403 for a path
 *      outside its delegated prefixes (§10.2) — so the client's classification
 *      of 401 vs 403 is exercised against a real HTTP server.
 *
 * SAFETY: `HERMES_HOME` is pinned to a scratch directory, so the credential
 * store cannot touch a real profile.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "workspace-isolation-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;

// ── Fake workspace ──────────────────────────────────────────────────────

interface Grant {
  id: string;
  userId: string;
  deviceCode: string | null;
  approved: boolean;
  accessToken: string | null;
  refreshToken: string | null;
  previousRefresh: string | null;
  revoked: boolean;
}

const grants = new Map<string, Grant>();
/** Sessions per user, so a wrong-token request returns a distinguishably
 *  different list rather than an error. */
const sessionsByUser: Record<string, string[]> = {
  "alice@example.com": ["alice-session-1", "alice-session-2"],
  "bob@example.com": ["bob-session-1"],
};

let server: Server;
let base = "";
let nextId = 0;

function json(
  res: import("node:http").ServerResponse,
  status: number,
  body: unknown,
): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf-8");
}

/** Resolve a bearer token to its grant, or null. */
function grantFor(auth: string | undefined): Grant | null {
  if (!auth?.startsWith("Bearer ")) return null;
  const token = auth.slice(7);
  for (const grant of grants.values()) {
    if (!grant.revoked && grant.accessToken === token) return grant;
  }
  return null;
}

/** Paths a delegated token may reach, mirroring `_DELEGATED_ALLOWED_PREFIXES`
 *  as measured in design doc §10.2 — deliberately NOT including
 *  `/v1/policy-registry` so the 403 classification is exercised. */
const DELEGATED_ALLOWED = ["/v1/sessions", "/v1/agents", "/v1/me", "/health"];

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname;
    const body = await readBody(req);

    if (path === "/oauth/device/authorize" && req.method === "POST") {
      const id = `grant-${++nextId}`;
      grants.set(id, {
        id,
        userId: "",
        deviceCode: `device-code-${id}`,
        approved: false,
        accessToken: null,
        refreshToken: null,
        previousRefresh: null,
        revoked: false,
      });
      return json(res, 200, {
        device_code: `device-code-${id}`,
        user_code: `CODE-${id.toUpperCase()}`,
        verification_uri: `${base}/oauth/device`,
        verification_uri_complete: `${base}/oauth/device?user_code=CODE-${id.toUpperCase()}`,
        expires_in: 600,
        interval: 1,
        scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
      });
    }

    if (path === "/oauth/token" && req.method === "POST") {
      const form = new URLSearchParams(body);
      const grantType = form.get("grant_type") ?? "";

      if (grantType === "urn:ietf:params:oauth:grant-type:device_code") {
        const deviceCode = form.get("device_code") ?? "";
        const grant = [...grants.values()].find((g) => g.deviceCode === deviceCode);
        if (!grant) return json(res, 400, { error: "invalid_grant" });
        if (!grant.approved) return json(res, 400, { error: "authorization_pending" });
        if (grant.accessToken) return json(res, 400, { error: "invalid_grant" });
        grant.accessToken = `access-${grant.id}`;
        grant.refreshToken = `refresh-${grant.id}-1`;
        return json(res, 200, {
          access_token: grant.accessToken,
          refresh_token: grant.refreshToken,
          token_type: "Bearer",
          expires_in: 3600,
          scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
        });
      }

      if (grantType === "refresh_token") {
        const presented = form.get("refresh_token") ?? "";
        const grant = [...grants.values()].find(
          (g) => !g.revoked && g.refreshToken === presented,
        );
        if (!grant) {
          // Reuse detection: a presented token that matches a grant's
          // PREVIOUS token revokes the whole grant, exactly as the workspace
          // does. This is what makes "store the rotated token immediately"
          // load-bearing rather than tidy.
          const stale = [...grants.values()].find((g) => g.previousRefresh === presented);
          if (stale) stale.revoked = true;
          return json(res, 400, { error: "invalid_grant" });
        }
        const rotated = `refresh-${grant.id}-${Date.now()}`;
        grant.previousRefresh = grant.refreshToken;
        grant.refreshToken = rotated;
        grant.accessToken = `access-${grant.id}-rotated`;
        return json(res, 200, {
          access_token: grant.accessToken,
          refresh_token: rotated,
          token_type: "Bearer",
          expires_in: 3600,
          scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
        });
      }

      return json(res, 400, { error: "unsupported_grant_type" });
    }

    if (path === "/oauth/revoke" && req.method === "POST") {
      const form = new URLSearchParams(body);
      const presented = form.get("refresh_token") ?? "";
      const refreshGrant = [...grants.values()].find(
        (g) => g.refreshToken === presented || g.previousRefresh === presented,
      );
      const auth = req.headers["authorization"];
      const grant =
        refreshGrant ??
        grantFor(Array.isArray(auth) ? auth[0] : auth);
      if (grant) grant.revoked = true;
      return json(res, 200, { revoked: true, matched: grant != null });
    }

    // ── Authenticated surfaces ──────────────────────────────────────
    const auth = req.headers["authorization"];
    const grant = grantFor(Array.isArray(auth) ? auth[0] : auth);
    if (!grant) return json(res, 401, { error: "unauthenticated" });
    if (!DELEGATED_ALLOWED.some((prefix) => path.startsWith(prefix))) {
      return json(res, 403, { error: "forbidden" });
    }

    if (path === "/v1/me") {
      return json(res, 200, { user_id: grant.userId, email: grant.userId });
    }
    if (path === "/v1/sessions") {
      return json(res, 200, { sessions: sessionsByUser[grant.userId] ?? [] });
    }
    return json(res, 404, { error: "not_found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  rmSync(SCRATCH_HOME, { recursive: true, force: true });
});

beforeEach(async () => {
  grants.clear();
  nextId = 0;
  const { clearWorkspaceCredential } = await import("../src/main/workspace-client");
  clearWorkspaceCredential(base);
});

async function mod(): Promise<typeof import("../src/main/workspace-client")> {
  return import("../src/main/workspace-client");
}

/** Drive the whole flow for one identity, as the UI would: request a code,
 *  "approve" it out of band (that is the browser step), then poll to the end.
 *  Returns nothing — asserts the credential landed. */
async function signInAs(email: string): Promise<void> {
  const { requestDeviceAuthorization, pollForDeviceToken, readWorkspaceCredential } =
    await mod();
  const auth = await requestDeviceAuthorization(base);
  expect(auth.success).toBe(true);

  // The human approves in a browser; the fake simulates that server-side
  // transition, which is the only step the desktop cannot perform.
  const grant = [...grants.values()].find((g) => g.deviceCode === auth.deviceCode);
  if (!grant) throw new Error("grant not created");
  grant.approved = true;
  grant.userId = email;

  const polled = await pollForDeviceToken(base, {
    deviceCode: auth.deviceCode!,
    interval: 0,
    expiresIn: 30,
    expectedScopes: auth.scopes,
    sleep: async () => {},
  });
  expect(polled.success).toBe(true);
  expect(readWorkspaceCredential(base)?.refreshToken).toBeTruthy();
}

/** A credentialed GET, the way the governance relay performs it. */
async function get(path: string): Promise<{ status: number; body: unknown }> {
  const { authorizationHeader, classifyWorkspaceResponse } = await mod();
  const auth = await authorizationHeader(base);
  const response = await fetch(`${base}${path}`, { headers: auth ?? {} });
  const status = response.status;
  expect(classifyWorkspaceResponse(status)).not.toBe("unreachable");
  return { status, body: await response.json().catch(() => null) };
}

describe("per-user isolation (design doc §10.3 item 5)", () => {
  it("gives two approvals two different identities", async () => {
    await signInAs("alice@example.com");
    const aliceMe = await get("/v1/me");
    expect(aliceMe.status).toBe(200);
    expect((aliceMe.body as { user_id: string }).user_id).toBe("alice@example.com");

    await signInAs("bob@example.com");
    const bobMe = await get("/v1/me");
    expect(bobMe.status).toBe(200);
    expect((bobMe.body as { user_id: string }).user_id).toBe("bob@example.com");
    // The leak shape: a cached identity surviving a re-sign-in.
    expect((bobMe.body as { user_id: string }).user_id).not.toBe("alice@example.com");
  });

  it("returns disjoint session lists for the two identities", async () => {
    await signInAs("alice@example.com");
    const alice = await get("/v1/sessions");
    const aliceSessions = (alice.body as { sessions: string[] }).sessions;

    await signInAs("bob@example.com");
    const bob = await get("/v1/sessions");
    const bobSessions = (bob.body as { sessions: string[] }).sessions;

    expect(aliceSessions).toEqual(["alice-session-1", "alice-session-2"]);
    expect(bobSessions).toEqual(["bob-session-1"]);
    expect(aliceSessions.filter((s) => bobSessions.includes(s))).toEqual([]);
  });

  it("does not send an unauthenticated request when a credential is held", async () => {
    await signInAs("alice@example.com");
    const me = await get("/v1/me");
    // The fake 401s a missing bearer, so a 200 here proves the header was
    // attached for a real round trip — not merely that the store had a value.
    expect(me.status).toBe(200);
  });

  it("classifies the delegated-scope boundary as out_of_scope, not empty data", async () => {
    await signInAs("alice@example.com");
    const { classifyWorkspaceResponse } = await mod();
    const blocked = await get("/v1/policy-registry");
    // §10.2: a device token is fail-closed outside `_DELEGATED_ALLOWED_PREFIXES`.
    // The console must say so out loud rather than render an empty policy list.
    expect(blocked.status).toBe(403);
    expect(classifyWorkspaceResponse(blocked.status)).toBe("out_of_scope");
  });

  it("survives a refresh cycle without tripping reuse detection", async () => {
    await signInAs("bob@example.com");
    const { authorizationHeader, refreshWorkspaceCredential } = await mod();

    // Force two rotations. Each must persist immediately; a client that
    // replayed a stale token would have had its grant revoked by the fake.
    for (let i = 0; i < 2; i += 1) {
      const refreshed = await refreshWorkspaceCredential(base);
      expect(refreshed.success).toBe(true);
    }

    const me = await authorizationHeader(base);
    expect(me).toEqual({ Authorization: expect.stringContaining("Bearer ") });
    const result = await get("/v1/me");
    expect(result.status).toBe(200);
    expect((result.body as { user_id: string }).user_id).toBe("bob@example.com");
  });

  it("stops reaching the server after sign-out", async () => {
    await signInAs("alice@example.com");
    const { clearWorkspaceCredential, authorizationHeader } = await mod();
    clearWorkspaceCredential(base);

    expect(await authorizationHeader(base)).toBeNull();
    // With no credential the request goes out bare and the server 401s —
    // which the console must render as "not signed in", not as empty data.
    const bare = await fetch(`${base}/v1/sessions`);
    expect(bare.status).toBe(401);
  });
});

import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

/**
 * Slice 6 — the device-grant client (design doc §10, `workspace-control-plane-design.md`).
 *
 * The remote workspace is multi-user, so the console needs a per-user
 * credential it can actually hold. The workspace already ships RFC 8628
 * OAuth 2.0 Device Authorization Grant; this module is the client half.
 *
 * What these tests pin, in the order the design cares about:
 *
 *   1. The wire contract — authorize body, form-encoded token exchange,
 *      `verification_uri_complete` surfaced for the UI.
 *   2. The RFC 8628 error space — `authorization_pending` is normal,
 *      `slow_down` must widen the interval, `access_denied` / `expired_token`
 *      / `invalid_grant` must be terminal and distinguishable.
 *   3. **Rotating refresh tokens persist immediately.** The server rotates on
 *      every refresh and revokes the whole grant on reuse, so a client that
 *      crashes between "refresh succeeded" and "store the new token" bricks
 *      itself permanently. This is the single most failure-prone property.
 *   4. **Credentials are per-origin.** A token issued for `:6767` must never be
 *      sent to a different origin — that is the data-leak shape §10.3 item 5
 *      warns about.
 *   5. 401-on-token-endpoint (wrong client secret) is a DIFFERENT failure from
 *      401-on-a-data-endpoint (no/expired token). Conflating them sends the
 *      operator to re-approve a grant that was never the problem.
 *   6. 403 is the delegated-scope boundary (§10.2) and must be loud, not an
 *      empty list.
 *
 * SAFETY: `HERMES_HOME` is pinned to a scratch directory for this file's
 * lifetime, so the credential store can never touch a real profile.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "workspace-client-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;

afterAll(() => {
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  rmSync(SCRATCH_HOME, { recursive: true, force: true });
});

const ORIGIN = "http://127.0.0.1:6767";
const OTHER_ORIGIN = "http://127.0.0.1:9999";

type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<Response>;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A scripted transport. Records every request so a test can assert the
 *  exact wire body, not just the parsed outcome. */
function scriptFetch(
  handler: (
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ) => Response | Promise<Response>,
): { fetchImpl: FetchLike; calls: Array<{ url: string; init?: { method?: string; body?: string; headers?: Record<string, string> } }> } {
  const calls: Array<{ url: string; init?: { method?: string; body?: string; headers?: Record<string, string> } }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

async function mod(): Promise<typeof import("../src/main/workspace-client")> {
  return import("../src/main/workspace-client");
}

beforeEach(async () => {
  // Each case starts with no stored credential for any origin.
  const { clearWorkspaceCredential } = await mod();
  clearWorkspaceCredential(ORIGIN);
  clearWorkspaceCredential(OTHER_ORIGIN);
});

describe("requestDeviceAuthorization — the wire contract", () => {
  it("POSTs the client_id as JSON and surfaces the verification URI + user code", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        device_code: "dev-code-1",
        user_code: "ABCD-EFGH",
        verification_uri: `${ORIGIN}/oauth/device`,
        verification_uri_complete: `${ORIGIN}/oauth/device?user_code=ABCD-EFGH`,
        expires_in: 600,
        interval: 5,
      }),
    );
    const { requestDeviceAuthorization } = await mod();
    const result = await requestDeviceAuthorization(ORIGIN, { fetchImpl });

    expect(result.success).toBe(true);
    expect(result.userCode).toBe("ABCD-EFGH");
    expect(result.verificationUriComplete).toBe(
      `${ORIGIN}/oauth/device?user_code=ABCD-EFGH`,
    );
    expect(result.expiresIn).toBe(600);
    expect(result.interval).toBe(5);

    expect(calls[0].url).toBe(`${ORIGIN}/oauth/device/authorize`);
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      client_id: "cubecloud-agent-desktop",
    });
  });

  it("falls back to `interval` from the RFC when the server omits it", async () => {
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, {
        device_code: "d",
        user_code: "AAAA-BBBB",
        verification_uri: `${ORIGIN}/oauth/device`,
      }),
    );
    const { requestDeviceAuthorization } = await mod();
    const result = await requestDeviceAuthorization(ORIGIN, { fetchImpl });
    expect(result.success).toBe(true);
    // RFC 8628 §3.5 default; a client that polls at 0s hammers the rate limiter.
    expect(result.interval).toBe(5);
  });

  it("sends the client secret header when one is configured", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        device_code: "d",
        user_code: "AAAA-BBBB",
        verification_uri: `${ORIGIN}/oauth/device`,
      }),
    );
    const { requestDeviceAuthorization } = await mod();
    await requestDeviceAuthorization(ORIGIN, {
      fetchImpl,
      clientSecret: "s3cret",
    });
    expect(calls[0].init?.headers?.["X-Agent-Meow-Client-Secret"]).toBe("s3cret");
  });

  it("reads the client secret from CUBECLOUD_DEVICE_CLIENT_SECRET when no explicit value is given", async () => {
    // This is the operator's only configuration seam: the workspace gates its
    // device endpoints on CUBECLOUD_DEVICE_CLIENT_SECRET, and the desktop has no
    // other way to learn the matching value. Verified here so the env var name
    // cannot silently drift out of sync with the workspace's.
    const previous = process.env.CUBECLOUD_DEVICE_CLIENT_SECRET;
    process.env.CUBECLOUD_DEVICE_CLIENT_SECRET = "from-env";
    try {
      const { fetchImpl, calls } = scriptFetch(() =>
        jsonResponse(200, {
          device_code: "d",
          user_code: "AAAA-BBBB",
          verification_uri: `${ORIGIN}/oauth/device`,
        }),
      );
      const { requestDeviceAuthorization } = await mod();
      await requestDeviceAuthorization(ORIGIN, { fetchImpl });
      expect(calls[0].init?.headers?.["X-Agent-Meow-Client-Secret"]).toBe("from-env");
    } finally {
      if (previous === undefined) delete process.env.CUBECLOUD_DEVICE_CLIENT_SECRET;
      else process.env.CUBECLOUD_DEVICE_CLIENT_SECRET = previous;
    }
  });

  it("omits the client-secret header entirely when nothing is configured", async () => {
    const previous = process.env.CUBECLOUD_DEVICE_CLIENT_SECRET;
    delete process.env.CUBECLOUD_DEVICE_CLIENT_SECRET;
    try {
      const { fetchImpl, calls } = scriptFetch(() =>
        jsonResponse(200, {
          device_code: "d",
          user_code: "AAAA-BBBB",
          verification_uri: `${ORIGIN}/oauth/device`,
        }),
      );
      const { requestDeviceAuthorization } = await mod();
      await requestDeviceAuthorization(ORIGIN, { fetchImpl });
      // An empty header is not the same as an absent one: the server compares
      // the presented bytes against the configured secret, and some proxies
      // treat a present-but-empty header as an auth attempt worth rejecting.
      expect(calls[0].init?.headers?.["X-Agent-Meow-Client-Secret"]).toBeUndefined();
    } finally {
      if (previous !== undefined) process.env.CUBECLOUD_DEVICE_CLIENT_SECRET = previous;
    }
  });

  it("reports a 401 from authorize as a client-secret problem, not a user problem", async () => {
    const { fetchImpl } = scriptFetch(() => jsonResponse(401, { error: "invalid_client" }));
    const { requestDeviceAuthorization } = await mod();
    const result = await requestDeviceAuthorization(ORIGIN, { fetchImpl });
    expect(result.success).toBe(false);
    // Distinguishable from "workspace unreachable" and from "no credential".
    expect(result.reason).toBe("invalid_client");
  });

  it("never throws on a transport failure", async () => {
    const { fetchImpl } = scriptFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    const { requestDeviceAuthorization } = await mod();
    const result = await requestDeviceAuthorization(ORIGIN, { fetchImpl });
    expect(result.success).toBe(false);
    expect(result.reason).toBe("unreachable");
    expect(result.error).toContain("ECONNREFUSED");
  });
});

describe("pollForDeviceToken — the RFC 8628 error space", () => {
  it("polls through authorization_pending and stores the credential on approval", async () => {
    let poll = 0;
    const { fetchImpl, calls } = scriptFetch(() => {
      poll += 1;
      if (poll < 3) return jsonResponse(400, { error: "authorization_pending" });
      return jsonResponse(200, {
        access_token: "access-1",
        refresh_token: "refresh-1",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();
    const results = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-1",
      interval: 0,
      expiresIn: 600,
      fetchImpl,
      sleep: async () => {},
    });

    expect(results.success).toBe(true);
    expect(results.polls).toBe(3);
    expect(calls).toHaveLength(3);
    // Form-encoded, per the server's `await request.form()`.
    expect(String(calls[0].init?.body)).toContain(
      "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code",
    );

    const stored = readWorkspaceCredential(ORIGIN);
    expect(stored?.accessToken).toBe("access-1");
    expect(stored?.refreshToken).toBe("refresh-1");
    expect(stored?.origin).toBe(ORIGIN);
  });

  it("widens the poll interval on slow_down instead of hammering", async () => {
    let poll = 0;
    const waits: number[] = [];
    const { fetchImpl } = scriptFetch(() => {
      poll += 1;
      if (poll === 1) return jsonResponse(400, { error: "slow_down" });
      return jsonResponse(200, {
        access_token: "a",
        refresh_token: "r",
        token_type: "Bearer",
        expires_in: 3600,
      });
    });
    const { pollForDeviceToken } = await mod();
    await pollForDeviceToken(ORIGIN, {
      deviceCode: "d",
      interval: 1,
      expiresIn: 600,
      fetchImpl,
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    // First wait is the declared interval; the retry after slow_down must be
    // strictly larger (RFC 8628 §3.5 says extend by at least 5s).
    expect(waits[0]).toBe(1000);
    expect(waits[1]).toBeGreaterThanOrEqual(6000);
  });

  it("treats access_denied as terminal and stores nothing", async () => {
    const { fetchImpl, calls } = scriptFetch(() => jsonResponse(400, { error: "access_denied" }));
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();
    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "d",
      interval: 0,
      expiresIn: 600,
      fetchImpl,
      sleep: async () => {},
    });
    expect(result.success).toBe(false);
    expect(result.reason).toBe("access_denied");
    expect(calls).toHaveLength(1);
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("stops polling once the device code expires", async () => {
    let now = 1_000_000;
    const { fetchImpl, calls } = scriptFetch(() => jsonResponse(400, { error: "authorization_pending" }));
    const { pollForDeviceToken } = await mod();
    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "d",
      interval: 2,
      expiresIn: 30,
      fetchImpl,
      now: () => now,
      sleep: async (ms) => {
        now += ms;
      },
    });
    expect(result.success).toBe(false);
    expect(result.reason).toBe("expired_token");
    // Bounded: the 30s window at a 2s interval is ~15 polls, not a spin.
    expect(calls.length).toBeLessThan(25);
    expect(calls.length).toBeGreaterThan(5);
  });
});

describe("refreshWorkspaceCredential — rotating tokens", () => {
  it("persists the rotated refresh token immediately", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-2",
        refresh_token: "refresh-2",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
    });

    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    expect(result.success).toBe(true);

    const stored = readWorkspaceCredential(ORIGIN);
    // The server rotates on every refresh AND revokes the grant if the old
    // token is replayed. Storing only in memory loses it on the next restart
    // and permanently bricks the grant.
    expect(stored?.refreshToken).toBe("refresh-2");
    expect(stored?.accessToken).toBe("access-2");

    expect(calls[0].url).toBe(`${ORIGIN}/oauth/token`);
    expect(String(calls[0].init?.body)).toContain("grant_type=refresh_token");
    expect(String(calls[0].init?.body)).toContain("refresh_token=refresh-1");
  });

  it("clears the credential on invalid_grant so the UI can re-prompt", async () => {
    const { fetchImpl } = scriptFetch(() => jsonResponse(400, { error: "invalid_grant" }));
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "a",
      refreshToken: "r",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
    });

    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    expect(result.success).toBe(false);
    // `invalid_grant` here means reuse was detected and the grant is dead.
    // Keeping the dead token would make the UI claim a session it cannot use.
    expect(result.reason).toBe("invalid_grant");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("does not clear the credential on a transient transport failure", async () => {
    const { fetchImpl } = scriptFetch(() => {
      throw new Error("ETIMEDOUT");
    });
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "a",
      refreshToken: "r",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
    });

    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    expect(result.success).toBe(false);
    expect(result.reason).toBe("unreachable");
    // A network blip must not log the user out.
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("r");
  });

  it("reports a missing refresh token as needs-reauth without calling the server", async () => {
    const { fetchImpl, calls } = scriptFetch(() => jsonResponse(200, {}));
    const { refreshWorkspaceCredential } = await mod();
    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    expect(result.success).toBe(false);
    expect(result.reason).toBe("no_credential");
    expect(calls).toHaveLength(0);
  });
});

describe("authorizationHeader — per-origin isolation", () => {
  it("returns a bearer header for the origin that owns the credential", async () => {
    const { writeWorkspaceCredential, authorizationHeader } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
    });
    const header = await authorizationHeader(ORIGIN, {
      fetchImpl: (async () => jsonResponse(200, {})) as FetchLike,
    });
    expect(header).toEqual({ Authorization: "Bearer access-1" });
  });

  it("never hands one origin's token to another origin", async () => {
    const { fetchImpl } = scriptFetch(() => jsonResponse(200, {}));
    const { writeWorkspaceCredential, authorizationHeader } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
    });

    // The multi-user leak shape: a credential silently reused against a
    // different server because the lookup ignored the origin.
    expect(await authorizationHeader(OTHER_ORIGIN, { fetchImpl })).toBeNull();
    expect(await authorizationHeader(`${ORIGIN}/`, { fetchImpl })).toEqual({
      Authorization: "Bearer access-1",
    });
  });

  it("refreshes transparently when the access token has expired", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-fresh",
        refresh_token: "refresh-fresh",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );
    const { writeWorkspaceCredential, authorizationHeader } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-stale",
      refreshToken: "refresh-old",
      expiresAt: Date.now() - 1,
      tokenType: "Bearer",
    });

    const header = await authorizationHeader(ORIGIN, { fetchImpl });
    expect(header).toEqual({ Authorization: "Bearer access-fresh" });
    expect(calls).toHaveLength(1);
  });

  it("refreshes early rather than racing the expiry mid-request", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-fresh",
        refresh_token: "refresh-fresh",
        token_type: "Bearer",
        expires_in: 3600,
      }),
    );
    const { writeWorkspaceCredential, authorizationHeader } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-about-to-die",
      refreshToken: "refresh-old",
      // 5s of life left; a 10s request would otherwise 401 halfway through.
      expiresAt: Date.now() + 5_000,
      tokenType: "Bearer",
    });

    const header = await authorizationHeader(ORIGIN, { fetchImpl });
    expect(header).toEqual({ Authorization: "Bearer access-fresh" });
    expect(calls).toHaveLength(1);
  });

  it("returns null and preserves the refresh token when refresh fails transiently", async () => {
    const { fetchImpl } = scriptFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    const { writeWorkspaceCredential, authorizationHeader, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "a",
      refreshToken: "r",
      expiresAt: Date.now() - 1,
      tokenType: "Bearer",
    });
    expect(await authorizationHeader(ORIGIN, { fetchImpl })).toBeNull();
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("r");
  });
});

describe("credential store — containment", () => {
  it("writes secrets outside desktop.json and outside the repo", async () => {
    const { writeWorkspaceCredential, workspaceCredentialPath } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() + 1000,
      tokenType: "Bearer",
    });

    const path = workspaceCredentialPath();
    expect(existsSync(path)).toBe(true);
    expect(path.startsWith(SCRATCH_HOME)).toBe(true);
    // A credential must never be co-located with the settings file the
    // renderer can rewrite, nor with anything the operator commits.
    expect(path).not.toContain("desktop.json");
    expect(path).not.toContain("agent-desktop");

    const raw = readFileSync(path, "utf-8");
    expect(JSON.parse(raw).grants[ORIGIN].refreshToken).toBe("refresh-1");
  });

  it("survives a corrupted store file instead of throwing", async () => {
    const { workspaceCredentialPath, readWorkspaceCredential, writeWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "a",
      refreshToken: "r",
      expiresAt: Date.now(),
      tokenType: "Bearer",
    });
    const { writeFileSync } = await import("fs");
    writeFileSync(workspaceCredentialPath(), "{ not json", "utf-8");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });
});

describe("classifyWorkspaceResponse — loud failures, not empty lists", () => {
  it("separates 'no credential' from 'outside the delegated scope'", async () => {
    const { classifyWorkspaceResponse } = await mod();
    // 401 — the desktop holds nothing valid. Prompt to sign in.
    expect(classifyWorkspaceResponse(401)).toBe("unauthenticated");
    // 403 — the token IS valid but fail-closed outside
    // `_DELEGATED_ALLOWED_PREFIXES` (§10.2). This must never render as an
    // empty governance list.
    expect(classifyWorkspaceResponse(403)).toBe("out_of_scope");
    expect(classifyWorkspaceResponse(200)).toBe("ok");
    expect(classifyWorkspaceResponse(404)).toBe("unsupported");
    expect(classifyWorkspaceResponse(500)).toBe("server_error");
  });

  it("treats a missing status (transport failure) as unreachable, not unauthenticated", async () => {
    const { classifyWorkspaceResponse } = await mod();
    expect(classifyWorkspaceResponse(null)).toBe("unreachable");
  });
});

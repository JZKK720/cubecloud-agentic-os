import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "fs";
import { basename, dirname, join } from "path";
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
const EXPECTED_SCOPES = [
  "console.read",
  "workspace.sessions.read",
  "workspace.agents.read",
  "workspace.governance.read",
  "workspace.governance.resolve",
] as const;
const EXPECTED_SCOPE_STRING = EXPECTED_SCOPES.join(" ");
const EXPECTED_MCP_SCOPES = [
  ...EXPECTED_SCOPES,
  "workspace.mcp.manage",
] as const;
const EXPECTED_MCP_SCOPE_STRING = EXPECTED_MCP_SCOPES.join(" ");
const EXPECTED_BUNDLE_SCOPES = [
  ...EXPECTED_SCOPES,
  "workspace.bundle.promote",
] as const;
const EXPECTED_BUNDLE_SCOPE_STRING = EXPECTED_BUNDLE_SCOPES.join(" ");
const EXPECTED_MCP_BUNDLE_SCOPES = [
  ...EXPECTED_MCP_SCOPES,
  "workspace.bundle.promote",
] as const;
const EXPECTED_MCP_BUNDLE_SCOPE_STRING =
  EXPECTED_MCP_BUNDLE_SCOPES.join(" ");
const EXPECTED_SCOPE_PROFILES = [
  EXPECTED_SCOPES,
  EXPECTED_MCP_SCOPES,
  EXPECTED_BUNDLE_SCOPES,
  EXPECTED_MCP_BUNDLE_SCOPES,
] as const;

type FetchInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
};

type FetchLike = (
  input: string,
  init?: FetchInit,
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
    init?: FetchInit,
  ) => Response | Promise<Response>,
): { fetchImpl: FetchLike; calls: Array<{ url: string; init?: FetchInit }> } {
  const calls: Array<{ url: string; init?: FetchInit }> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function mod(): Promise<typeof import("../src/main/workspace-client")> {
  return import("../src/main/workspace-client");
}

async function writeOnDiskCredential(
  origin: string,
  values: {
    accessToken: string;
    refreshToken: string;
    scopes: unknown | undefined;
  },
): Promise<void> {
  const { workspaceCredentialPath, writeWorkspaceCredential } = await mod();
  writeWorkspaceCredential({
    origin,
    accessToken: values.accessToken,
    refreshToken: values.refreshToken,
    expiresAt: Date.now() + 600_000,
    tokenType: "Bearer",
    scopes: [...EXPECTED_SCOPES],
  });

  const path = workspaceCredentialPath();
  const store = JSON.parse(readFileSync(path, "utf-8")) as {
    grants: Record<string, Record<string, unknown>>;
  };
  if (values.scopes === undefined) delete store.grants[origin].scopes;
  else store.grants[origin].scopes = values.scopes;
  writeFileSync(path, JSON.stringify(store, null, 2));
}

async function readPersistedCredential(
  origin: string,
): Promise<Record<string, unknown> | null> {
  const { workspaceCredentialPath } = await mod();
  const path = workspaceCredentialPath();
  if (!existsSync(path)) return null;
  const store = JSON.parse(readFileSync(path, "utf-8")) as {
    grants?: Record<string, Record<string, unknown>>;
  };
  return store.grants?.[origin] ?? null;
}

beforeEach(async () => {
  // Each case starts with no stored credential for any origin.
  const {
    clearWorkspaceCredential,
    workspaceCredentialLockPath,
    workspaceCredentialStoreLockPath,
  } = await mod();
  rmSync(workspaceCredentialStoreLockPath(), { force: true });
  clearWorkspaceCredential(ORIGIN);
  clearWorkspaceCredential(OTHER_ORIGIN);
  rmSync(workspaceCredentialLockPath(ORIGIN), { force: true });
  rmSync(workspaceCredentialLockPath(OTHER_ORIGIN), { force: true });
});

describe("renderer credential serializers", () => {
  it("returns credential metadata without tokens or storage details", async () => {
    const {
      publicWorkspaceCredentialRefreshResult,
      publicWorkspaceCredentialStatus,
      publicWorkspaceDevicePollResult,
    } = await mod();
    const credential = {
      origin: ORIGIN,
      accessToken: "access-token-must-stay-private",
      refreshToken: "refresh-token-must-stay-private",
      expiresAt: 1234,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    };

    const outputs = [
      publicWorkspaceCredentialStatus(credential),
      publicWorkspaceDevicePollResult({
        success: true,
        polls: 1,
        credential,
      }),
      publicWorkspaceCredentialRefreshResult({
        success: true,
        credential,
      }),
    ];

    expect(outputs[0]).toEqual({
      signedIn: true,
      origin: ORIGIN,
      expiresAt: 1234,
      scopes: [...EXPECTED_SCOPES],
    });
    expect(JSON.stringify(outputs)).not.toMatch(
      /storePath|accessToken|refreshToken|access-token-must-stay-private|refresh-token-must-stay-private/,
    );
  });
});

describe("requestDeviceAuthorization — the wire contract", () => {
  it("POSTs the client id and exact console scopes as JSON", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        device_code: "dev-code-1",
        user_code: "ABCD-EFGH",
        verification_uri: `${ORIGIN}/oauth/device`,
        verification_uri_complete: `${ORIGIN}/oauth/device?user_code=ABCD-EFGH`,
        expires_in: 600,
        interval: 5,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const { requestDeviceAuthorization } = await mod();
    const result = await requestDeviceAuthorization(ORIGIN, { fetchImpl });

    expect(result.success).toBe(true);
    expect(result.scopes).toEqual([...EXPECTED_SCOPES]);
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
      scope:
        "console.read workspace.sessions.read workspace.agents.read workspace.governance.read workspace.governance.resolve",
    });
  });

  it("POSTs the exact six-scope profile only in closed MCP mode", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        device_code: "dev-code-mcp",
        user_code: "MCP1-ABCD",
        verification_uri: `${ORIGIN}/oauth/device`,
        scope: EXPECTED_MCP_SCOPE_STRING,
      }),
    );
    const { requestDeviceAuthorization } = await mod();

    const result = await requestDeviceAuthorization(ORIGIN, {
      fetchImpl,
      includeMcpScope: true,
    });

    expect(result.success).toBe(true);
    expect(result.scopes).toEqual([...EXPECTED_MCP_SCOPES]);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      client_id: "cubecloud-agent-desktop",
      scope: EXPECTED_MCP_SCOPE_STRING,
    });
  });

  it.each([
    [
      "bundle",
      { includeMcpScope: false, includeBundleScope: true },
      EXPECTED_BUNDLE_SCOPE_STRING,
    ],
    [
      "MCP and bundle",
      { includeMcpScope: true, includeBundleScope: true },
      EXPECTED_MCP_BUNDLE_SCOPE_STRING,
    ],
  ] as const)(
    "POSTs the exact %s scope profile only through the closed option",
    async (_label, options, scope) => {
      const { fetchImpl, calls } = scriptFetch(() =>
        jsonResponse(200, {
          device_code: "dev-code-bundle",
          user_code: "BNDL-ABCD",
          verification_uri: `${ORIGIN}/oauth/device`,
          scope,
        }),
      );
      const { requestDeviceAuthorization } = await mod();

      const result = await requestDeviceAuthorization(ORIGIN, {
        fetchImpl,
        ...options,
      });

      expect(result.success).toBe(true);
      expect(result.scopes).toEqual(scope.split(" "));
      expect(JSON.parse(String(calls[0].init?.body))).toEqual({
        client_id: "cubecloud-agent-desktop",
        scope,
      });
    },
  );

  it("rejects non-closed renderer authorization mode payloads", async () => {
    const { validateWorkspaceDeviceAuthorizationOptions } = await mod();

    for (const value of [
      null,
      true,
      {},
      { includeMcpScope: 1 },
      { includeMcpScope: "true" },
      { includeBundleScope: true },
      { includeBundleScope: 1 },
      { includeBundleScope: "true" },
      { includeMcpScope: true, scopes: ["workspace.mcp.manage"] },
      { includeBundleScope: true, scopes: ["workspace.bundle.promote"] },
    ]) {
      expect(() => validateWorkspaceDeviceAuthorizationOptions(value)).toThrow(
        /boolean.*includeMcpScope.*includeBundleScope/i,
      );
    }
    expect(
      validateWorkspaceDeviceAuthorizationOptions({
        includeMcpScope: true,
      }),
    ).toEqual({ includeMcpScope: true });
    expect(
      validateWorkspaceDeviceAuthorizationOptions({
        includeMcpScope: false,
      }),
    ).toEqual({ includeMcpScope: false });
    expect(() =>
      validateWorkspaceDeviceAuthorizationOptions({
        includeBundleScope: true,
      }),
    ).toThrow(/boolean.*includeMcpScope.*includeBundleScope/i);
    expect(
      validateWorkspaceDeviceAuthorizationOptions({
        includeMcpScope: true,
        includeBundleScope: true,
      }),
    ).toEqual({ includeMcpScope: true, includeBundleScope: true });
    expect(() => validateWorkspaceDeviceAuthorizationOptions({})).toThrow(
      /boolean.*includeMcpScope.*includeBundleScope/i,
    );
    expect(validateWorkspaceDeviceAuthorizationOptions(undefined)).toBe(
      undefined,
    );
  });

  it.each([
    ["omits scope", undefined],
    ["returns a subset", EXPECTED_SCOPES.slice(0, -1).join(" ")],
    ["returns the MCP profile", EXPECTED_MCP_SCOPE_STRING],
    ["returns an extra unknown scope", `${EXPECTED_SCOPE_STRING} unknown.scope`],
  ])("fails as malformed_response when the authorize response %s", async (_label, scope) => {
    const body: Record<string, unknown> = {
      device_code: "dev-code-1",
      user_code: "ABCD-EFGH",
      verification_uri: `${ORIGIN}/oauth/device`,
    };
    if (scope !== undefined) body.scope = scope;
    const { fetchImpl } = scriptFetch(() => jsonResponse(200, body));
    const { requestDeviceAuthorization } = await mod();

    const result = await requestDeviceAuthorization(ORIGIN, { fetchImpl });

    expect(result.success).toBe(false);
    expect(result.reason).toBe("malformed_response");
  });

  it("falls back to `interval` from the RFC when the server omits it", async () => {
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, {
        device_code: "d",
        user_code: "AAAA-BBBB",
        verification_uri: `${ORIGIN}/oauth/device`,
        scope: EXPECTED_SCOPE_STRING,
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
        scope: EXPECTED_SCOPE_STRING,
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
          scope: EXPECTED_SCOPE_STRING,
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
          scope: EXPECTED_SCOPE_STRING,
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
        scope:
          "workspace.governance.resolve workspace.sessions.read console.read workspace.governance.read workspace.agents.read",
      });
    });
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();
    const results = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-1",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_SCOPES,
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
    expect(stored?.scopes).toEqual([
      "console.read",
      "workspace.sessions.read",
      "workspace.agents.read",
      "workspace.governance.read",
      "workspace.governance.resolve",
    ]);
  });

  it("stores the exact canonical MCP scope profile from an approved grant", async () => {
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-mcp",
        refresh_token: "refresh-mcp",
        token_type: "Bearer",
        expires_in: 3600,
        scope: [...EXPECTED_MCP_SCOPES].reverse().join(" "),
      }),
    );
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();

    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-mcp",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_MCP_SCOPES,
      fetchImpl,
      sleep: async () => {},
    });

    expect(result.success).toBe(true);
    expect(readWorkspaceCredential(ORIGIN)?.scopes).toEqual([
      ...EXPECTED_MCP_SCOPES,
    ]);
  });

  it("revokes an existing grant before persisting a scope upgrade", async () => {
    const {
      pollForDeviceToken,
      readWorkspaceCredential,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-baseline",
      refreshToken: "refresh-baseline",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const { fetchImpl, calls } = scriptFetch((url) => {
      if (url.endsWith("/oauth/revoke")) {
        return jsonResponse(200, { revoked: true, matched: true });
      }
      return jsonResponse(200, {
        access_token: "access-mcp",
        refresh_token: "refresh-mcp",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_MCP_SCOPE_STRING,
      });
    });

    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-upgrade",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_MCP_SCOPES,
      fetchImpl,
      sleep: async () => {},
    });

    expect(result.success).toBe(true);
    expect(calls.map(({ url }) => url)).toEqual([
      `${ORIGIN}/oauth/token`,
      `${ORIGIN}/oauth/revoke`,
    ]);
    expect(String(calls[1].init?.body)).toContain(
      "refresh_token=refresh-baseline",
    );
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-mcp");
  });

  it("keeps the existing grant when replacement revocation fails", async () => {
    const {
      pollForDeviceToken,
      readWorkspaceCredential,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-baseline",
      refreshToken: "refresh-baseline",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const { fetchImpl } = scriptFetch((url) => {
      if (url.endsWith("/oauth/revoke")) {
        throw new Error("revocation endpoint unavailable");
      }
      return jsonResponse(200, {
        access_token: "access-mcp-orphan",
        refresh_token: "refresh-mcp-orphan",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_MCP_SCOPE_STRING,
      });
    });

    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-upgrade-failure",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_MCP_SCOPES,
      fetchImpl,
      sleep: async () => {},
    });

    expect(result.success).toBe(false);
    expect(result.reason).toBe("unreachable");
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe(
      "refresh-baseline",
    );
  });

  it.each([
    ["bundle", EXPECTED_BUNDLE_SCOPES],
    ["MCP and bundle", EXPECTED_MCP_BUNDLE_SCOPES],
  ] as const)(
    "stores the exact canonical %s scope profile from an approved grant",
    async (_label, expectedScopes) => {
      const { fetchImpl } = scriptFetch(() =>
        jsonResponse(200, {
          access_token: `access-${_label}`,
          refresh_token: `refresh-${_label}`,
          token_type: "Bearer",
          expires_in: 3600,
          scope: [...expectedScopes].reverse().join(" "),
        }),
      );
      const { pollForDeviceToken, readWorkspaceCredential } = await mod();

      const result = await pollForDeviceToken(ORIGIN, {
        deviceCode: `dev-code-${_label}`,
        interval: 0,
        expiresIn: 600,
        expectedScopes: expectedScopes,
        fetchImpl,
        sleep: async () => {},
      });

      expect(result.success).toBe(true);
      expect(readWorkspaceCredential(ORIGIN)?.scopes).toEqual([
        ...expectedScopes,
      ]);
    },
  );

  it.each([
    ["omits scope", undefined],
    ["returns a subset", EXPECTED_SCOPES.slice(0, -1).join(" ")],
    ["returns an extra unknown scope", `${EXPECTED_SCOPE_STRING} unknown.scope`],
  ])("fails as malformed_response when the token response %s", async (_label, scope) => {
    const body: Record<string, unknown> = {
      access_token: "access-1",
      refresh_token: "refresh-1",
      token_type: "Bearer",
      expires_in: 3600,
    };
    if (scope !== undefined) body.scope = scope;
    const { fetchImpl } = scriptFetch(() => jsonResponse(200, body));
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();

    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-1",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_SCOPES,
      fetchImpl,
      sleep: async () => {},
    });

    expect(result.success).toBe(false);
    expect(result.reason).toBe("malformed_response");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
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
        scope: EXPECTED_SCOPE_STRING,
      });
    });
    const { pollForDeviceToken } = await mod();
    await pollForDeviceToken(ORIGIN, {
      deviceCode: "d",
      interval: 1,
      expiresIn: 600,
      expectedScopes: EXPECTED_SCOPES,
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
      expectedScopes: EXPECTED_SCOPES,
      fetchImpl,
      sleep: async () => {},
    });
    expect(result.success).toBe(false);
    expect(result.reason).toBe("access_denied");
    expect(calls).toHaveLength(1);
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("rejects a token response from a different supported scope profile", async () => {
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-mcp",
        refresh_token: "refresh-mcp",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_MCP_SCOPE_STRING,
      }),
    );
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();

    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-cross-scope",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_SCOPES,
      fetchImpl,
      sleep: async () => {},
    });

    expect(result.success).toBe(false);
    expect(result.reason).toBe("malformed_response");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("requires an exact expected scope profile before polling", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-without-bound",
        refresh_token: "refresh-without-bound",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();

    const result = await pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-unbound",
      interval: 0,
      expiresIn: 600,
      fetchImpl,
      sleep: async () => {},
    } as Parameters<typeof pollForDeviceToken>[1]);

    expect(result).toMatchObject({
      success: false,
      polls: 0,
      reason: "malformed_response",
    });
    expect(calls).toHaveLength(0);
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("aborts a deferred poll sleep without starting a token request", async () => {
    let releaseSleep: (() => void) | null = null;
    let markSleepStarted: (() => void) | null = null;
    const sleepStarted = new Promise<void>((resolve) => {
      markSleepStarted = resolve;
    });
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-after-cancel",
        refresh_token: "refresh-after-cancel",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const controller = new AbortController();
    const { pollForDeviceToken } = await mod();
    const polling = pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-abort-sleep",
      interval: 5,
      expiresIn: 600,
      expectedScopes: EXPECTED_SCOPES,
      signal: controller.signal,
      fetchImpl,
      sleep: async () => {
        markSleepStarted?.();
        await new Promise<void>((resolve) => {
          releaseSleep = resolve;
        });
      },
    });

    await sleepStarted;
    controller.abort();
    releaseSleep?.();
    const result = await polling;

    expect(result).toMatchObject({
      success: false,
      polls: 0,
      reason: "cancelled",
    });
    expect(calls).toHaveLength(0);
  });

  it("wires abort into fetch and never persists a late token response", async () => {
    let resolveResponse: ((response: Response) => void) | null = null;
    let markFetchStarted: (() => void) | null = null;
    let observedSignal: AbortSignal | undefined;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });
    const response = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    const fetchImpl: FetchLike = async (_url, init) => {
      observedSignal = init?.signal;
      markFetchStarted?.();
      return response;
    };
    const controller = new AbortController();
    const { pollForDeviceToken, readWorkspaceCredential } = await mod();
    const polling = pollForDeviceToken(ORIGIN, {
      deviceCode: "dev-code-late-response",
      interval: 0,
      expiresIn: 600,
      expectedScopes: EXPECTED_SCOPES,
      signal: controller.signal,
      fetchImpl,
      sleep: async () => {},
    });

    await fetchStarted;
    controller.abort();
    const completion = await Promise.race([
      polling.then((result) => ({ completed: true as const, result })),
      new Promise<{ completed: false }>((resolve) =>
        setTimeout(() => resolve({ completed: false }), 0),
      ),
    ]);
    resolveResponse?.(
      jsonResponse(200, {
        access_token: "access-too-late",
        refresh_token: "refresh-too-late",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const result = completion.completed
      ? completion.result
      : await polling;

    expect(completion.completed).toBe(true);
    expect(observedSignal?.aborted).toBe(true);
    expect(result).toMatchObject({
      success: false,
      polls: 1,
      reason: "cancelled",
    });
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
      expectedScopes: EXPECTED_SCOPES,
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
  it("keys the store-wide mutation lock beside the credential store", async () => {
    const { workspaceCredentialPath, workspaceCredentialStoreLockPath } =
      await mod();

    const lockPath = workspaceCredentialStoreLockPath();
    expect(dirname(lockPath)).toBe(dirname(workspaceCredentialPath()));
    expect(basename(lockPath)).toBe("workspace-credentials.json.lock");
  });

  it("keys the profile-local lock by a safe normalized-origin digest", async () => {
    const { workspaceCredentialLockPath, workspaceCredentialPath } = await mod();

    const first = workspaceCredentialLockPath(`${ORIGIN}/`);
    const second = workspaceCredentialLockPath(ORIGIN);

    expect(first).toBe(second);
    expect(dirname(first)).toBe(dirname(workspaceCredentialPath()));
    expect(basename(first)).toMatch(
      /^workspace-credentials\.[a-f0-9]{64}\.lock$/,
    );
    expect(basename(first)).not.toContain(ORIGIN);
  });

  it("holds a mode-0600 exclusive lock for the complete refresh transaction", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const {
      refreshWorkspaceCredential,
      workspaceCredentialLockPath,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-before-lock",
      refreshToken: "refresh-before-lock",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const lockPath = workspaceCredentialLockPath(ORIGIN);

    const refresh = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;

    expect(lstatSync(lockPath).isFile()).toBe(true);
    if (process.platform !== "win32") {
      expect(lstatSync(lockPath).mode & 0o777).toBe(0o600);
    }

    response.resolve(
      jsonResponse(200, {
        access_token: "access-after-lock",
        refresh_token: "refresh-after-lock",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    await expect(refresh).resolves.toMatchObject({ success: true });
    expect(existsSync(lockPath)).toBe(false);
  });

  it("recovers an expired regular lock before refreshing", async () => {
    const {
      refreshWorkspaceCredential,
      workspaceCredentialLockPath,
      writeWorkspaceCredential,
    } = await mod();
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-after-stale",
        refresh_token: "refresh-after-stale",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-stale",
      refreshToken: "refresh-stale",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const lockPath = workspaceCredentialLockPath(ORIGIN);
    mkdirSync(dirname(lockPath), { recursive: true });
    writeFileSync(lockPath, "stale\n", { mode: 0o600 });
    const staleTime = new Date(Date.now() - 2 * 60_000);
    utimesSync(lockPath, staleTime, staleTime);

    const result = await refreshWorkspaceCredential(ORIGIN, {
      fetchImpl,
      lockTimeoutMs: 1000,
    });

    expect(result.success).toBe(true);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("fails closed with a bounded timeout while another process holds the lock", async () => {
    const { fetchImpl, calls } = scriptFetch(() => jsonResponse(200, {}));
    const {
      readWorkspaceCredential,
      refreshWorkspaceCredential,
      workspaceCredentialLockPath,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-held",
      refreshToken: "refresh-held",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const lockPath = workspaceCredentialLockPath(ORIGIN);
    mkdirSync(dirname(lockPath), { recursive: true });
    writeFileSync(lockPath, "held\n", { mode: 0o600 });

    const result = await refreshWorkspaceCredential(ORIGIN, {
      fetchImpl,
      lockTimeoutMs: 25,
    });

    expect(result).toMatchObject({
      success: false,
      reason: "credential_busy",
    });
    expect(calls).toHaveLength(0);
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-held");
    expect(existsSync(lockPath)).toBe(true);
  });

  it("never follows or removes a lock-path symlink", async () => {
    const targetDirectory = join(SCRATCH_HOME, "credential-lock-target");
    mkdirSync(targetDirectory, { recursive: true });
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-through-symlink",
        refresh_token: "refresh-through-symlink",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const {
      readWorkspaceCredential,
      refreshWorkspaceCredential,
      workspaceCredentialLockPath,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-symlink",
      refreshToken: "refresh-symlink",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const lockPath = workspaceCredentialLockPath(ORIGIN);
    mkdirSync(dirname(lockPath), { recursive: true });
    symlinkSync(
      targetDirectory,
      lockPath,
      process.platform === "win32" ? "junction" : "dir",
    );

    const result = await refreshWorkspaceCredential(ORIGIN, {
      fetchImpl,
      lockTimeoutMs: 25,
    });

    expect(result).toMatchObject({
      success: false,
      reason: "credential_busy",
    });
    expect(calls).toHaveLength(0);
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-symlink");
    expect(existsSync(targetDirectory)).toBe(true);
    expect(lstatSync(lockPath).isSymbolicLink()).toBe(true);
  });

  it("coalesces simultaneous normalized-origin refreshes into one request", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl, calls } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const first = refreshWorkspaceCredential(`${ORIGIN}/`, { fetchImpl });
    await fetchStarted.promise;
    const second = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    const sharedPromise = first === second;
    const requestsBeforeResponse = calls.length;
    response.resolve(
      jsonResponse(200, {
        access_token: "access-2",
        refresh_token: "refresh-2",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(sharedPromise).toBe(true);
    expect(requestsBeforeResponse).toBe(1);
    expect(calls).toHaveLength(1);
    expect(firstResult).toBe(secondResult);
    expect(firstResult.credential).toBe(secondResult.credential);
    expect(firstResult.credential?.refreshToken).toBe("refresh-2");
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-2");
  });

  it("runs refreshes for different origins independently", async () => {
    const firstResponse = deferred<Response>();
    const secondResponse = deferred<Response>();
    const firstStarted = deferred<void>();
    const secondStarted = deferred<void>();
    const started = new Map<string, number>();
    const fetchImpl: FetchLike = async (url) => {
      const origin = new URL(url).origin;
      started.set(origin, (started.get(origin) ?? 0) + 1);
      if (origin === ORIGIN) {
        firstStarted.resolve(undefined);
        return firstResponse.promise;
      }
      secondStarted.resolve(undefined);
      return secondResponse.promise;
    };
    const { writeWorkspaceCredential, refreshWorkspaceCredential } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-a1",
      refreshToken: "refresh-a1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    writeWorkspaceCredential({
      origin: OTHER_ORIGIN,
      accessToken: "access-b1",
      refreshToken: "refresh-b1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const first = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    const second = refreshWorkspaceCredential(`${OTHER_ORIGIN}/`, { fetchImpl });
    await Promise.all([firstStarted.promise, secondStarted.promise]);
    const bothStartedBeforeEitherResolved =
      started.get(ORIGIN) === 1 && started.get(OTHER_ORIGIN) === 1;
    firstResponse.resolve(
      jsonResponse(200, {
        access_token: "access-a2",
        refresh_token: "refresh-a2",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    secondResponse.resolve(
      jsonResponse(200, {
        access_token: "access-b2",
        refresh_token: "refresh-b2",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(bothStartedBeforeEitherResolved).toBe(true);
    expect(firstResult.credential?.refreshToken).toBe("refresh-a2");
    expect(secondResult.credential?.refreshToken).toBe("refresh-b2");
  });

  it("cleans up a rejected shared refresh so a retry can persist", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl, calls } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const {
      writeWorkspaceCredential,
      refreshWorkspaceCredential,
      readWorkspaceCredential,
    } = await mod();
    const originalCredential = {
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    };
    writeWorkspaceCredential(originalCredential);

    const first = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;
    const second = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    const originalNow = Date.now;
    Date.now = () => {
      throw new Error("credential clock failed");
    };
    response.resolve(
      jsonResponse(200, {
        access_token: "access-2",
        refresh_token: "refresh-2",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );

    const settlements = await Promise.allSettled([first, second]);
    Date.now = originalNow;
    const rejectionReasons = settlements.map((settlement) =>
      settlement.status === "rejected" ? settlement.reason : null,
    );
    const retryFetch = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-retry",
        refresh_token: "refresh-retry",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const retry = await refreshWorkspaceCredential(ORIGIN, {
      fetchImpl: retryFetch.fetchImpl,
    });

    expect(calls).toHaveLength(1);
    expect(rejectionReasons.every((reason) => reason !== null)).toBe(true);
    expect(rejectionReasons[0]).toBe(rejectionReasons[1]);
    expect(retry.success).toBe(true);
    expect(retryFetch.calls).toHaveLength(1);
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-retry");
  });

  it("shares a failed result and removes it so a retry can succeed", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl, calls } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const first = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;
    const second = refreshWorkspaceCredential(`${ORIGIN}/`, { fetchImpl });
    response.reject(new Error("ETIMEDOUT"));
    const [firstResult, secondResult] = await Promise.all([first, second]);
    const retryFetch = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-retry",
        refresh_token: "refresh-retry",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const retry = await refreshWorkspaceCredential(ORIGIN, {
      fetchImpl: retryFetch.fetchImpl,
    });

    expect(calls).toHaveLength(1);
    expect(firstResult).toBe(secondResult);
    expect(firstResult.reason).toBe("unreachable");
    expect(retry.success).toBe(true);
    expect(retryFetch.calls).toHaveLength(1);
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-retry");
  });

  it("shares and cleans an invalid-grant failure after clearing it", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl, calls } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const first = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;
    const second = refreshWorkspaceCredential(`${ORIGIN}/`, { fetchImpl });
    response.resolve(jsonResponse(400, { error: "invalid_grant" }));
    const [firstResult, secondResult] = await Promise.all([first, second]);
    const retryFetch = scriptFetch(() => jsonResponse(200, {}));
    const retry = await refreshWorkspaceCredential(ORIGIN, {
      fetchImpl: retryFetch.fetchImpl,
    });

    expect(calls).toHaveLength(1);
    expect(firstResult).toBe(secondResult);
    expect(firstResult.reason).toBe("invalid_grant");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
    expect(retry.reason).toBe("no_credential");
    expect(retryFetch.calls).toHaveLength(0);
  });

  it("does not replay or persist a refresh after the credential disappears", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const {
      clearWorkspaceCredential,
      writeWorkspaceCredential,
      refreshWorkspaceCredential,
      readWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const first = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;
    clearWorkspaceCredential(ORIGIN);
    let laterCompleted = false;
    const later = refreshWorkspaceCredential(ORIGIN, { fetchImpl }).then(
      (result) => {
        laterCompleted = true;
        return result;
      },
    );
    await Promise.resolve();
    const laterCompletedBeforeResponse = laterCompleted;
    response.resolve(
      jsonResponse(200, {
        access_token: "access-stale",
        refresh_token: "refresh-stale",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );

    const [firstResult, laterResult] = await Promise.all([first, later]);
    expect(laterCompletedBeforeResponse).toBe(true);
    expect(laterResult.reason).toBe("no_credential");
    expect(firstResult.success).toBe(false);
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("serializes a later caller onto a credential rotated after lookup", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const submittedRefreshTokens: string[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      const refreshToken = new URLSearchParams(String(init?.body)).get(
        "refresh_token",
      );
      submittedRefreshTokens.push(refreshToken ?? "");
      if (refreshToken === "refresh-1") {
        fetchStarted.resolve(undefined);
        return response.promise;
      }
      return jsonResponse(200, {
        access_token: "access-3",
        refresh_token: "refresh-3",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      });
    };
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const first = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-2",
      refreshToken: "refresh-2",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    const later = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    const requestsWhileFirstWasPending = submittedRefreshTokens.length;
    response.resolve(
      jsonResponse(200, {
        access_token: "access-stale",
        refresh_token: "refresh-stale",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );

    const [firstResult, laterResult] = await Promise.all([first, later]);
    expect(requestsWhileFirstWasPending).toBe(1);
    expect(submittedRefreshTokens).toEqual(["refresh-1", "refresh-2"]);
    expect(firstResult.success).toBe(false);
    expect(laterResult.success).toBe(true);
    expect(laterResult.credential?.refreshToken).toBe("refresh-3");
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-3");
  });

  it.each([
    [
      "MCP",
      EXPECTED_MCP_SCOPES,
      { includeMcpScope: true, includeBundleScope: false },
    ],
    [
      "bundle",
      EXPECTED_BUNDLE_SCOPES,
      { includeMcpScope: false, includeBundleScope: true },
    ],
    [
      "MCP and bundle",
      EXPECTED_MCP_BUNDLE_SCOPES,
      { includeMcpScope: true, includeBundleScope: true },
    ],
  ] as const)(
    "requests the existing %s scope profile during renewal",
    async (_label, expectedScopes, options) => {
      const { fetchImpl, calls } = scriptFetch(() =>
        jsonResponse(200, {
          access_token: "access-renewed",
          refresh_token: "refresh-renewed",
          token_type: "Bearer",
          expires_in: 3600,
          scope: expectedScopes.join(" "),
        }),
      );
      const { writeWorkspaceCredential, refreshWorkspaceCredential } =
        await mod();
      writeWorkspaceCredential({
        origin: ORIGIN,
        accessToken: "access-original",
        refreshToken: "refresh-original",
        expiresAt: Date.now() - 1000,
        tokenType: "Bearer",
        scopes: [...expectedScopes],
      });

      const result = await refreshWorkspaceCredential(ORIGIN, {
        fetchImpl,
        ...options,
      });

      expect(result.success).toBe(true);
      const body = new URLSearchParams(String(calls[0]?.init?.body));
      expect(body.get("scope")).toBe(expectedScopes.join(" "));
    },
  );

  it("persists the rotated refresh token immediately", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-2",
        refresh_token: "refresh-2",
        token_type: "Bearer",
        expires_in: 3600,
        scope:
          "workspace.governance.read console.read workspace.governance.resolve workspace.sessions.read workspace.agents.read",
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
      scopes: [...EXPECTED_SCOPES],
    });

    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    expect(result.success).toBe(true);

    const stored = readWorkspaceCredential(ORIGIN);
    // The server rotates on every refresh AND revokes the grant if the old
    // token is replayed. Storing only in memory loses it on the next restart
    // and permanently bricks the grant.
    expect(stored?.refreshToken).toBe("refresh-2");
    expect(stored?.accessToken).toBe("access-2");
    expect(stored?.scopes).toEqual([
      "console.read",
      "workspace.sessions.read",
      "workspace.agents.read",
      "workspace.governance.read",
      "workspace.governance.resolve",
    ]);

    expect(calls[0].url).toBe(`${ORIGIN}/oauth/token`);
    expect(String(calls[0].init?.body)).toContain("grant_type=refresh_token");
    expect(String(calls[0].init?.body)).toContain("refresh_token=refresh-1");
  });

  it("preserves the six-scope grant across refresh rotation", async () => {
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, {
        access_token: "access-mcp-2",
        refresh_token: "refresh-mcp-2",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_MCP_SCOPE_STRING,
      }),
    );
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-mcp-1",
      refreshToken: "refresh-mcp-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_MCP_SCOPES],
    });

    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });

    expect(result.success).toBe(true);
    expect(readWorkspaceCredential(ORIGIN)?.scopes).toEqual([
      ...EXPECTED_MCP_SCOPES,
    ]);
  });

  it.each([
    ["bundle", EXPECTED_BUNDLE_SCOPES],
    ["MCP and bundle", EXPECTED_MCP_BUNDLE_SCOPES],
  ] as const)(
    "preserves the canonical %s grant across refresh rotation",
    async (_label, expectedScopes) => {
      const scope = expectedScopes.join(" ");
      const { fetchImpl } = scriptFetch(() =>
        jsonResponse(200, {
          access_token: "access-rotated",
          refresh_token: "refresh-rotated",
          token_type: "Bearer",
          expires_in: 3600,
          scope,
        }),
      );
      const {
        writeWorkspaceCredential,
        refreshWorkspaceCredential,
        readWorkspaceCredential,
      } = await mod();
      writeWorkspaceCredential({
        origin: ORIGIN,
        accessToken: "access-original",
        refreshToken: "refresh-original",
        expiresAt: Date.now() - 1000,
        tokenType: "Bearer",
        scopes: [...expectedScopes],
      });

      const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });

      expect(result.success).toBe(true);
      expect(readWorkspaceCredential(ORIGIN)?.scopes).toEqual([
        ...expectedScopes,
      ]);
    },
  );

  it.each([
    ["MCP", EXPECTED_MCP_SCOPES],
    ["bundle", EXPECTED_BUNDLE_SCOPES],
    ["MCP and bundle", EXPECTED_MCP_BUNDLE_SCOPES],
  ] as const)(
    "refuses to downgrade a %s grant during refresh",
    async (_label, expectedScopes) => {
      const { fetchImpl } = scriptFetch(() =>
        jsonResponse(200, {
          access_token: "access-downgraded",
          refresh_token: "refresh-rotated",
          token_type: "Bearer",
          expires_in: 3600,
          scope: EXPECTED_SCOPE_STRING,
        }),
      );
      const {
        writeWorkspaceCredential,
        refreshWorkspaceCredential,
        readWorkspaceCredential,
      } = await mod();
      writeWorkspaceCredential({
        origin: ORIGIN,
        accessToken: "access-original",
        refreshToken: "refresh-original",
        expiresAt: Date.now() - 1000,
        tokenType: "Bearer",
        scopes: [...expectedScopes],
      });

      const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });

      expect(result).toMatchObject({
        success: false,
        reason: "malformed_response",
      });
      expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe(
        "refresh-original",
      );
      expect(readWorkspaceCredential(ORIGIN)?.scopes).toEqual([
        ...expectedScopes,
      ]);
    },
  );

  it.each([
    ["omits scope", undefined],
    ["returns a subset", EXPECTED_SCOPES.slice(0, -1).join(" ")],
    ["returns an extra unknown scope", `${EXPECTED_SCOPE_STRING} unknown.scope`],
  ])("fails as malformed_response when the refresh response %s", async (_label, scope) => {
    const body: Record<string, unknown> = {
      access_token: "access-2",
      refresh_token: "refresh-2",
      token_type: "Bearer",
      expires_in: 3600,
    };
    if (scope !== undefined) body.scope = scope;
    const { fetchImpl } = scriptFetch(() => jsonResponse(200, body));
    const { writeWorkspaceCredential, refreshWorkspaceCredential, readWorkspaceCredential } =
      await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() - 1000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const result = await refreshWorkspaceCredential(ORIGIN, { fetchImpl });

    expect(result.success).toBe(false);
    expect(result.reason).toBe("malformed_response");
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("refresh-1");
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
      scopes: [...EXPECTED_SCOPES],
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
      scopes: [...EXPECTED_SCOPES],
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

describe("revokeWorkspaceCredential — remote logout", () => {
  it("revokes an exact six-scope grant", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, { revoked: true, matched: true }),
    );
    const {
      writeWorkspaceCredential,
      revokeWorkspaceCredential,
      readWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-mcp",
      refreshToken: "refresh-mcp",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_MCP_SCOPES],
    });

    const result = await revokeWorkspaceCredential(ORIGIN, { fetchImpl });

    expect(result.success).toBe(true);
    expect(calls[0].init?.body).toBe("refresh_token=refresh-mcp");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it.each([
    { label: "missing", scopes: undefined },
    { label: "legacy", scopes: ["sessions"] },
  ])("posts both raw credentials for $label scopes and clears only after a match", async ({ scopes }) => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, { revoked: true, matched: true }),
    );
    const {
      writeWorkspaceCredential,
      revokeWorkspaceCredential,
      readWorkspaceCredential,
    } = await mod();
    await writeOnDiskCredential(ORIGIN, {
      accessToken: "access-1",
      refreshToken: "refresh token+&=/%~",
      scopes,
    });
    writeWorkspaceCredential({
      origin: OTHER_ORIGIN,
      accessToken: "other-access",
      refreshToken: "other-refresh",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();

    const result = await revokeWorkspaceCredential(ORIGIN, {
      fetchImpl,
      clientSecret: "client-secret",
    });

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${ORIGIN}/oauth/revoke`);
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.headers).toMatchObject({
      "content-type": "application/x-www-form-urlencoded",
      "X-Agent-Meow-Client-Secret": "client-secret",
      Authorization: "Bearer access-1",
    });
    expect(calls[0].init?.body).toBe(
      "refresh_token=refresh+token%2B%26%3D%2F%25%7E",
    );
    expect(await readPersistedCredential(ORIGIN)).toBeNull();
    expect(readWorkspaceCredential(OTHER_ORIGIN)?.refreshToken).toBe(
      "other-refresh",
    );
  });

  it("clears the local credential after an idempotent unmatched revoke", async () => {
    const { fetchImpl } = scriptFetch(() =>
      jsonResponse(200, { revoked: true, matched: false }),
    );
    const {
      readWorkspaceCredential,
      revokeWorkspaceCredential,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-already-revoked",
      refreshToken: "refresh-already-revoked",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const result = await revokeWorkspaceCredential(ORIGIN, { fetchImpl });

    expect(result).toEqual({ success: true });
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("does not clear a credential that changed while revocation was in flight", async () => {
    const response = deferred<Response>();
    const fetchStarted = deferred<void>();
    const { fetchImpl } = scriptFetch(async () => {
      fetchStarted.resolve(undefined);
      return response.promise;
    });
    const {
      readWorkspaceCredential,
      revokeWorkspaceCredential,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-before-revoke",
      refreshToken: "refresh-before-revoke",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const revocation = revokeWorkspaceCredential(ORIGIN, { fetchImpl });
    await fetchStarted.promise;
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-new-grant",
      refreshToken: "refresh-new-grant",
      expiresAt: Date.now() + 1_200_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });
    response.resolve(jsonResponse(200, { revoked: true, matched: true }));

    const result = await revocation;
    expect(result).toMatchObject({
      success: false,
      reason: "malformed_response",
    });
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe(
      "refresh-new-grant",
    );
  });

  it.each([
    { label: "missing match marker", body: { revoked: true } },
    { label: "unconfirmed revocation", body: { revoked: false, matched: true } },
  ])("keeps a legacy credential after a $label response", async ({ body }) => {
    const { fetchImpl } = scriptFetch(() => jsonResponse(200, body));
    const { revokeWorkspaceCredential, readWorkspaceCredential } = await mod();
    await writeOnDiskCredential(ORIGIN, {
      accessToken: "legacy-access",
      refreshToken: "legacy-refresh",
      scopes: ["sessions"],
    });

    const result = await revokeWorkspaceCredential(ORIGIN, { fetchImpl });

    expect(result).toMatchObject({
      success: false,
      reason: "malformed_response",
    });
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
    expect(await readPersistedCredential(ORIGIN)).toMatchObject({
      accessToken: "legacy-access",
      refreshToken: "legacy-refresh",
      scopes: ["sessions"],
    });
  });

  it.each([204, 400, 503])(
    "keeps the credential when revoke returns HTTP %s",
    async (status) => {
      const { fetchImpl } = scriptFetch(() =>
        status === 204
          ? new Response(null, { status })
          : jsonResponse(status, { error: "not_revoked" }),
      );
      const { revokeWorkspaceCredential, readWorkspaceCredential } = await mod();
      await writeOnDiskCredential(ORIGIN, {
        accessToken: "access-1",
        refreshToken: "refresh-1",
        scopes: undefined,
      });

      const result = await revokeWorkspaceCredential(ORIGIN, { fetchImpl });

      expect(result).toMatchObject({
        success: false,
        reason: "malformed_response",
      });
      expect(readWorkspaceCredential(ORIGIN)).toBeNull();
      expect(await readPersistedCredential(ORIGIN)).toMatchObject({
        accessToken: "access-1",
        refreshToken: "refresh-1",
      });
    },
  );

  it("keeps the credential on a network failure", async () => {
    const { fetchImpl } = scriptFetch(() => {
      throw new Error("ETIMEDOUT");
    });
    const { revokeWorkspaceCredential, readWorkspaceCredential } = await mod();
    await writeOnDiskCredential(ORIGIN, {
      accessToken: "access-1",
      refreshToken: "refresh-1",
      scopes: ["sessions"],
    });

    const result = await revokeWorkspaceCredential(ORIGIN, { fetchImpl });

    expect(result).toMatchObject({
      success: false,
      reason: "unreachable",
    });
    expect(result.error).toContain("ETIMEDOUT");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
    expect(await readPersistedCredential(ORIGIN)).toMatchObject({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      scopes: ["sessions"],
    });
  });

  it("succeeds without a request when the origin has no credential", async () => {
    const { fetchImpl, calls } = scriptFetch(() =>
      jsonResponse(200, { revoked: true, matched: true }),
    );
    const { revokeWorkspaceCredential } = await mod();

    await expect(
      revokeWorkspaceCredential(ORIGIN, { fetchImpl }),
    ).resolves.toEqual({ success: true });
    expect(calls).toHaveLength(0);
  });
});

describe("authorizationHeader — per-origin isolation", () => {
  it.each([
    ["baseline", EXPECTED_SCOPES],
    ["MCP", EXPECTED_MCP_SCOPES],
    ["bundle", EXPECTED_BUNDLE_SCOPES],
    ["MCP and bundle", EXPECTED_MCP_BUNDLE_SCOPES],
  ] as const)(
    "consumes the canonical %s scope profile",
    async (_label, scopes) => {
      const { writeWorkspaceCredential, authorizationHeader } = await mod();
      writeWorkspaceCredential({
        origin: ORIGIN,
        accessToken: "access-profile",
        refreshToken: "refresh-profile",
        expiresAt: Date.now() + 600_000,
        tokenType: "Bearer",
        scopes: [...scopes],
      });

      await expect(authorizationHeader(ORIGIN)).resolves.toEqual({
        Authorization: "Bearer access-profile",
      });
    },
  );

  it("returns a bearer header for the origin that owns the credential", async () => {
    const { writeWorkspaceCredential, authorizationHeader } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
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
      scopes: [...EXPECTED_SCOPES],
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
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    const { writeWorkspaceCredential, authorizationHeader } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-stale",
      refreshToken: "refresh-old",
      expiresAt: Date.now() - 1,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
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
        scope: EXPECTED_SCOPE_STRING,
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
      scopes: [...EXPECTED_SCOPES],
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
      scopes: [...EXPECTED_SCOPES],
    });
    expect(await authorizationHeader(ORIGIN, { fetchImpl })).toBeNull();
    expect(readWorkspaceCredential(ORIGIN)?.refreshToken).toBe("r");
  });

  it("reads a stored probe header synchronously while refresh is pending", async () => {
    const response = deferred<Response>();
    const requestStarted = deferred<void>();
    const fetchImpl: FetchLike = async () => {
      requestStarted.resolve();
      return response.promise;
    };
    const {
      refreshWorkspaceCredential,
      storedAuthorizationHeader,
      writeWorkspaceCredential,
    } = await mod();
    writeWorkspaceCredential({
      origin: ORIGIN,
      accessToken: "access-still-stored",
      refreshToken: "refresh-pending",
      expiresAt: Date.now() + 5_000,
      tokenType: "Bearer",
      scopes: [...EXPECTED_SCOPES],
    });

    const refresh = refreshWorkspaceCredential(ORIGIN, { fetchImpl });
    await requestStarted.promise;

    const header = storedAuthorizationHeader(ORIGIN);
    expect(header).toEqual({
      Authorization: "Bearer access-still-stored",
    });
    expect(header).not.toBeInstanceOf(Promise);
    expect(storedAuthorizationHeader(OTHER_ORIGIN)).toBeNull();

    response.resolve(
      jsonResponse(200, {
        access_token: "access-rotated",
        refresh_token: "refresh-rotated",
        token_type: "Bearer",
        expires_in: 3600,
        scope: EXPECTED_SCOPE_STRING,
      }),
    );
    await refresh;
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
      scopes: [...EXPECTED_SCOPES],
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
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    expect(
      readdirSync(dirname(path)).filter(
        (entry) =>
          entry === basename(`${path}.lock`) ||
          entry.startsWith(`${basename(path)}.`) &&
            entry.endsWith(".tmp"),
      ),
    ).toEqual([]);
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
      scopes: [...EXPECTED_SCOPES],
    });
    const { writeFileSync } = await import("fs");
    writeFileSync(workspaceCredentialPath(), "{ not json", "utf-8");
    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it.each([
    ["is missing", undefined],
    ["contains an unknown scope", [...EXPECTED_SCOPES, "unknown.scope"]],
    ["contains a partial MCP profile", [...EXPECTED_SCOPES.slice(0, -1), "workspace.mcp.manage"]],
    ["uses the broad legacy sessions scope", ["sessions"]],
  ])("rejects a legacy credential whose scopes field %s", async (_label, scopes) => {
    const { workspaceCredentialPath, readWorkspaceCredential } = await mod();
    const { writeFileSync } = await import("fs");
    const credential: Record<string, unknown> = {
      origin: ORIGIN,
      accessToken: "legacy-access",
      refreshToken: "legacy-refresh",
      expiresAt: Date.now() + 1000,
      tokenType: "Bearer",
    };
    if (scopes !== undefined) credential.scopes = scopes;
    writeFileSync(
      workspaceCredentialPath(),
      JSON.stringify({
        version: 1,
        grants: {
          [ORIGIN]: credential,
        },
      }),
      "utf-8",
    );

    expect(readWorkspaceCredential(ORIGIN)).toBeNull();
  });

  it("round-trips every exact canonical scope profile", async () => {
    const { writeWorkspaceCredential, readWorkspaceCredential } = await mod();

    for (const scopes of EXPECTED_SCOPE_PROFILES) {
      writeWorkspaceCredential({
        origin: ORIGIN,
        accessToken: "access-profile",
        refreshToken: "refresh-profile",
        expiresAt: Date.now() + 1000,
        tokenType: "Bearer",
        scopes: [...scopes],
      });
      expect(readWorkspaceCredential(ORIGIN)?.scopes).toEqual([...scopes]);
    }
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

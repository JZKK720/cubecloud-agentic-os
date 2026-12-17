/**
 * Console-kernel transport security tests.
 *
 * The vulnerability this pins: the kernel's HTTP surface had NO
 * authentication and NO origin check. Every preload bridge method became a
 * credentialed POST route — including mutating ones (`set-config`,
 * `write-soul`, `set-env`, `delete-session`, `start-gateway`, `quit-app`).
 *
 * Because the kernel accepted `content-type: text/plain`, an attacker page
 * could issue a CORS *simple request* — which the browser does NOT preflight
 * — from any origin the operator visits, and drive-by invoke those routes
 * against 127.0.0.1. Verified pre-fix: a foreign-Origin text/plain POST to
 * /api/console/kernelHome returned HTTP 200 with real data.
 *
 * Contract asserted here:
 *   1. A cross-origin request is refused (403), token or not.
 *   2. When a token is configured, a request without it is refused (401).
 *   3. A same-origin request with the correct token succeeds.
 *   4. An anonymous shell prelude redirects to /sign-in without cookies.
 *   5. Exact same-origin bootstrap returns an opaque expiring session.
 *   6. /health stays reachable without a token (container HEALTHCHECK).
 *   7. No configuration leaks through a refused request.
 */

import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConsoleRouteRegistry, createConsoleServer } from "../console-backend/registry";
import { CONSOLE_LEGACY_COOKIE_DELETION } from "../console-backend/console-session";
import { resolveConsoleKernelBootstrapToken } from "../console-backend/console-auth";

const TOKEN = "test-token-abc123";
const rendererFixtures: string[] = [];

function createRendererFixture(): string {
  const root = mkdtempSync(join(__dirname, ".console-auth-renderer-"));
  const assets = join(root, "assets");
  mkdirSync(assets);
  writeFileSync(
    join(root, "index.html"),
    '<!doctype html><html><body><main id="app-shell">Console shell</main><script type="module" src="/assets/app.js"></script></body></html>',
    "utf8",
  );
  writeFileSync(join(assets, "app.js"), "document.body.dataset.appReady = 'yes';\n", "utf8");
  writeFileSync(join(assets, "app.css"), "body { color: inherit; }\n", "utf8");
  rendererFixtures.push(root);
  return root;
}

afterAll(() => {
  for (const root of rendererFixtures) {
    rmSync(root, { recursive: true, force: true });
  }
});

function request(
  url: string,
  init: {
    method?: string;
    body?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      url,
      {
        method: init.method ?? "GET",
        headers: { "content-type": "application/json", ...(init.headers ?? {}) },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          body += c;
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body, headers: res.headers }),
        );
      },
    );
    req.on("error", reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

type HttpResult = Awaited<ReturnType<typeof request>>;

type ConsoleSession = {
  sessionToken: string;
  expiresAt: number;
};

async function bootstrapSession(
  base: string,
  {
    token = TOKEN,
    origin = base,
    host,
  }: { token?: string; origin?: string; host?: string } = {},
): Promise<ConsoleSession> {
  const response = await request(`${base}/api/console/bootstrap`, {
    method: "POST",
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      "x-console-token": token,
      ...(host ? { host } : {}),
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers["set-cookie"]).toBeUndefined();
  return JSON.parse(response.body) as ConsoleSession;
}

function sessionHeaders(
  origin: string,
  session: ConsoleSession,
): Record<string, string> {
  return {
    origin,
    host: new URL(origin).host,
    "sec-fetch-site": "same-origin",
    "x-console-session": session.sessionToken,
    "x-console-client-id": "client-a",
  };
}

function expectLegacyCookieCleared(res: HttpResult): void {
  expect(res.headers["set-cookie"]).toEqual([
    CONSOLE_LEGACY_COOKIE_DELETION,
  ]);
}

function expectFrameDenied(res: HttpResult): void {
  expect(res.headers["x-frame-options"]).toBe("DENY");
  expect(String(res.headers["content-security-policy"])).toContain(
    "frame-ancestors 'none'",
  );
}

function expectSafeOrAbsentFrameHeaders(res: HttpResult): void {
  if (res.headers["x-frame-options"] !== undefined) {
    expect(res.headers["x-frame-options"]).toBe("DENY");
  }
  if (res.headers["content-security-policy"] !== undefined) {
    expect(String(res.headers["content-security-policy"])).toContain(
      "frame-ancestors 'none'",
    );
  }
}

function openEventStream(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = httpRequest(url, { method: "POST", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
        if (settled) return;
        settled = true;
        resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
        req.destroy();
      });
      res.on("end", () => {
        if (settled) return;
        settled = true;
        resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
      });
    });
    req.on("error", (err) => {
      if (!settled) reject(err);
    });
    req.end();
  });
}

/** Boot a kernel with one harmless capability and run `fn` against it.
 *  `rendererRoot` defaults to a non-existent path. Auth-enabled root loads
 *  still serve the standalone login page before static rendering. */
async function withKernel(
  options: {
    authToken?: string | null;
    authTokenExpiresAt?: number | null;
    rendererRoot?: string | null;
    publicOrigin?: string | null;
  },
  fn: (base: string) => Promise<void>,
): Promise<void> {
  const registry = new ConsoleRouteRegistry();
  registry.register({
    name: "kernelHome",
    ipcChannel: "kernel-home",
    handler: async () => ({ success: true, hermesHome: "/tmp/hermes" }),
  });
  const server = createConsoleServer(registry, {
    rendererRoot:
      options.rendererRoot ?? join(tmpdir(), "console-kernel-test-no-renderer"),
    pushSinks: new Map(),
    authToken: options.authToken ?? null,
    authTokenExpiresAt: options.authTokenExpiresAt ?? null,
    publicOrigin: options.publicOrigin,
  });
  await new Promise<void>((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      // `fn`'s assertion failures MUST reject this promise, otherwise the
      // test reports "passed" while the failure escapes as an unhandled
      // rejection (a false-positive test).
      fn(`http://127.0.0.1:${port}`).then(
        () => server.close(() => resolve()),
        (err) => server.close(() => reject(err)),
      );
    });
    server.on("error", reject);
  });
}

describe("console kernel bootstrap token migration", () => {
  it("ignores a legacy env token for bootstrap and keeps cookie deletion", async () => {
    const legacyToken = "host-scoped-legacy-cookie";
    const freshToken = "fresh-per-boot-token";
    const warn = vi.fn();
    const authToken = resolveConsoleKernelBootstrapToken(
      { CONSOLE_KERNEL_TOKEN: legacyToken },
      () => freshToken,
      warn,
    );

    expect(authToken).toBe(freshToken);
    expect(authToken).not.toBe(legacyToken);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("CONSOLE_KERNEL_TOKEN is deprecated"),
    );
    expect(warn.mock.calls.flat().join(" ")).not.toContain(legacyToken);

    await withKernel({ authToken }, async (base) => {
      const legacyBootstrap = await request(`${base}/api/console/bootstrap`, {
        method: "POST",
        headers: {
          origin: base,
          "sec-fetch-site": "same-origin",
          "x-console-token": legacyToken,
        },
      });
      expect(legacyBootstrap.status).toBe(401);
      expect(legacyBootstrap.headers["set-cookie"]).toBeUndefined();

      const signIn = await request(`${base}/sign-in`);
      expectLegacyCookieCleared(signIn);
    });
  });

  it("uses the explicit V2 bootstrap token", () => {
    const bootstrapToken = "explicit-v2-bootstrap-token";
    const mint = vi.fn(() => {
      throw new Error("must not mint when V2 is configured");
    });

    expect(
      resolveConsoleKernelBootstrapToken(
        { CONSOLE_KERNEL_BOOTSTRAP_TOKEN: bootstrapToken },
        mint,
        vi.fn(),
      ),
    ).toBe(bootstrapToken);
    expect(mint).not.toHaveBeenCalled();
  });
});

describe("console kernel transport security", () => {
  it("refuses a cross-origin POST (the CSRF path), token or not", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: { origin: "http://evil.example" },
      });
      expect(res.status).toBe(403);
      // The refusal must not leak the capability result.
      expect(res.body).not.toContain("/tmp/hermes");
    });
  });

  it("refuses a cross-origin POST even with a valid session", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          origin: "http://evil.example",
          host: "evil.example",
          "sec-fetch-site": "cross-site",
          "x-console-session": session.sessionToken,
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("refuses a text/plain cross-site POST (no preflight)", async () => {
    // The exact shape a browser sends for a simple request from another
    // site: no preflight, so this must be blocked server-side.
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          "content-type": "text/plain",
          origin: "http://evil.example",
          "sec-fetch-site": "cross-site",
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("refuses a POST with no token when a token is configured (401)", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
      });
      expect(res.status).toBe(401);
      expect(res.body).not.toContain("/tmp/hermes");
    });
  });

  it("refuses a POST with an explicit operator token (401)", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          origin: base,
          "sec-fetch-site": "same-origin",
          "x-console-token": TOKEN,
        },
      });
      expect(res.status).toBe(401);
    });
  });

  it("accepts the exact request origin with the issued session", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: sessionHeaders(base, session),
      });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({ success: true });
    });
  });

  it("rejects an issued session when Origin is absent", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          "sec-fetch-site": "same-origin",
          "x-console-session": session.sessionToken,
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("does not trust a matching attacker-controlled Host and Origin", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const attackerHost = `attacker.example:${new URL(base).port}`;
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          host: attackerHost,
          origin: `http://${attackerHost}`,
          "sec-fetch-site": "same-origin",
          "x-console-session": "a".repeat(43),
          cookie: "console_token=legacy-operator-cookie",
        },
      });
      expect(res.status).toBe(403);
      expect(res.body).not.toContain("/tmp/hermes");
    });
  });

  it("refuses a same-host origin on a different port", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          "x-console-session": "attacker-chosen-session",
          origin: "http://127.0.0.1:1",
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("binds a session to the origin that issued it", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      const port = new URL(base).port;
      const alias = `http://localhost:${port}`;
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: sessionHeaders(alias, session),
      });
      expect(res.status).toBe(401);
    });
  });

  it("refuses an exact origin with Sec-Fetch-Site: same-site", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          "x-console-session": session.sessionToken,
          origin: base,
          "sec-fetch-site": "same-site",
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("refuses a same-site other-port cookie request with no Origin", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          cookie: "console_token=legacy-operator-cookie",
          "sec-fetch-site": "same-site",
        },
      });
      expect(res.status).toBe(401);
      expect(res.body).not.toContain("/tmp/hermes");
    });
  });

  it("refuses an attacker-controlled Host for a cookie request with no Origin", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          host: `attacker.example:${new URL(base).port}`,
          cookie: "console_token=legacy-operator-cookie",
          "sec-fetch-site": "same-origin",
        },
      });
      expect(res.status).toBe(401);
      expect(res.body).not.toContain("/tmp/hermes");
    });
  });

  it("rejects an originless session despite an attacker Host", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          host: `attacker.example:${new URL(base).port}`,
          "x-console-session": "a".repeat(43),
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("adds a configured public origin to the fixed local origins", async () => {
    await withKernel(
      {
        authToken: TOKEN,
        publicOrigin: "https://console.example.test/",
      },
      async (base) => {
        const publicOrigin = "https://console.example.test";
        const publicSession = await bootstrapSession(base, {
          origin: publicOrigin,
          host: new URL(publicOrigin).host,
        });
        const configured = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: sessionHeaders(publicOrigin, publicSession),
        });
        expect(configured.status).toBe(200);

        const internalPort = new URL(base).port;
        for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
          const origin = `http://${host}:${internalPort}`;
          const session = await bootstrapSession(base, {
            origin,
            host: new URL(origin).host,
          });
          const requestDerived = await request(
            `${base}/api/console/kernelHome`,
            {
              method: "POST",
              body: "[]",
              headers: sessionHeaders(origin, session),
            },
          );
          expect(requestDerived.status).toBe(200);
        }

        const expandedNonLoopback = await request(
          `${base}/api/console/kernelHome`,
          {
            method: "POST",
            body: "[]",
            headers: {
              "x-console-session": publicSession.sessionToken,
              origin: "https://localhost",
              host: "localhost",
              "sec-fetch-site": "same-origin",
            },
          },
        );
        expect(expandedNonLoopback.status).toBe(403);

        const configuredCookie = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: {
            host: "console.example.test",
            cookie: "console_token=legacy-operator-cookie",
            "sec-fetch-site": "same-origin",
          },
        });
        expect(configuredCookie.status).toBe(401);
      },
    );
  });

  it("expands loopback public origins on the external port only", async () => {
    await withKernel(
      {
        authToken: TOKEN,
        publicOrigin: "http://127.0.0.1:7001",
      },
      async (base) => {
        for (const origin of [
          "http://127.0.0.1:7001",
          "http://localhost:7001",
          "http://[::1]:7001",
        ]) {
          const session = await bootstrapSession(base, {
            origin,
            host: new URL(origin).host,
          });
          const external = await request(`${base}/api/console/kernelHome`, {
            method: "POST",
            body: "[]",
            headers: sessionHeaders(origin, session),
          });
          expect(external.status).toBe(200);
        }

        const internalPortAlias = await request(
          `${base}/api/console/kernelHome`,
          {
            method: "POST",
            body: "[]",
            headers: {
              "x-console-session": "attacker-chosen-session",
              origin: "http://localhost:6770",
              host: "localhost:6770",
              "sec-fetch-site": "same-origin",
            },
          },
        );
        expect(internalPortAlias.status).toBe(403);
      },
    );
  });

  it("keeps a loopback-prefixed public origin exact only", async () => {
    await withKernel(
      {
        authToken: TOKEN,
        publicOrigin: "http://127.evil.example:7001",
      },
      async (base) => {
        const publicOrigin = "http://127.evil.example:7001";
        const session = await bootstrapSession(base, {
          origin: publicOrigin,
          host: new URL(publicOrigin).host,
        });
        const configured = await request(
          `${base}/api/console/kernelHome`,
          {
            method: "POST",
            body: "[]",
            headers: sessionHeaders(publicOrigin, session),
          },
        );
        expect(configured.status).toBe(200);

        for (const origin of [
          "http://127.0.0.1:7001",
          "http://localhost:7001",
          "http://[::1]:7001",
        ]) {
          const alias = await request(
            `${base}/api/console/kernelHome`,
            {
              method: "POST",
              body: "[]",
              headers: {
                "x-console-session": session.sessionToken,
                origin,
                host: new URL(origin).host,
                "sec-fetch-site": "same-origin",
              },
            },
          );
          expect(alias.status).toBe(403);
        }
      },
    );
  });

  it("keeps /health reachable without a token (container HEALTHCHECK)", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/health`);
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({ status: "ok" });
      expect(res.headers["set-cookie"]).toBeUndefined();
    });
  });

  it("serves an accessible login page at /sign-in", async () => {
    await withKernel(
      { authToken: TOKEN, rendererRoot: createRendererFixture() },
      async (base) => {
        const res = await request(`${base}/sign-in`);
        expect(res.status).toBe(200);
        expect(String(res.headers["content-type"])).toContain("text/html");
        expect(res.body).toMatch(/<form\b/i);
        expect(res.body).toMatch(/<label[^>]+for=["']console-token["']/i);
        expect(res.body).toMatch(
          /<input[^>]+type=["']password["'][^>]+id=["']console-token["']/i,
        );
        expect(res.body).toMatch(/role=["']alert["']/i);
        expect(res.body).toContain("/api/console/bootstrap");
        expect(res.body).toContain("localStorage.setItem");
        expect(res.body).not.toContain("HttpOnly");
        expect(res.body).not.toContain("console_token");
        expect(res.body).not.toContain(TOKEN);
        expect(res.body).not.toContain("\u2014");
        expectLegacyCookieCleared(res);
        expectFrameDenied(res);
        const csp = String(res.headers["content-security-policy"]);
        expect(csp).toContain("default-src 'none'");
        expect(csp).toContain("style-src 'unsafe-inline'");
        expect(csp).toContain("script-src 'unsafe-inline'");
        expect(csp).toContain("connect-src 'self'");
        expect(csp).toContain("form-action 'self'");
        expect(csp).toContain("base-uri 'none'");
      },
    );
  });

  it("cannot self-authenticate by merely loading the root page", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const page = await request(`${base}/`);
      expect(page.headers["set-cookie"]).toBeUndefined();

      const setCookie = page.headers["set-cookie"];
      const cookie = Array.isArray(setCookie) ? setCookie[0] : setCookie;
      const protectedRoute = await request(
        `${base}/api/console/kernelHome`,
        {
          method: "POST",
          body: "[]",
          headers: {
            ...(cookie ? { cookie: cookie.split(";", 1)[0] } : {}),
            origin: base,
            "sec-fetch-site": "same-origin",
          },
        },
      );
      expect(protectedRoute.status).toBe(401);
      expect(protectedRoute.body).not.toContain("/tmp/hermes");
    });
  });

  it("gates the data routes (what actually matters)", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      // /api/* carries data and must stay gated.
      expect(
        (await request(`${base}/api/console/kernelHome`, { method: "POST", body: "[]" }))
          .status,
      ).toBe(401);
      expect(
        (await request(`${base}/api/events/chat`, { method: "POST" })).status,
      ).toBe(401);
    });
  });

  it("still blocks cross-origin when no token is configured", async () => {
    // Backward-compatible mode: tokenless kernels keep working for local
    // tooling, but the CSRF hole must stay closed.
    await withKernel({}, async (base) => {
      const bad = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: { origin: "http://evil.example" },
      });
      expect(bad.status).toBe(403);

      const ok = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(ok.status).toBe(200);
    });
  });
});

describe("console kernel browser-shell bootstrap", () => {
  it("serves /shim.js without a token and never embeds the token in it", async () => {
    // The shim is loaded as a <script src="/shim.js"> BEFORE the bundle,
    // at which point the page holds no token. Gating it would break the
    // shell; embedding the token in it would leak the token to any
    // cross-origin page that includes it as a script (no CORS needed to
    // execute, and an attacker's script could read the global).
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/shim.js`);
      expect(res.status).toBe(200);
      expect(res.body).not.toContain(TOKEN);
      expect(res.headers["set-cookie"]).toBeUndefined();
    });
  });

  it("never sets or embeds the console credential in the login page", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/sign-in`);
      expect(res.status).toBe(200);
      expect(res.body).not.toContain(TOKEN);
      expect(res.body).toContain("console host");
      expectLegacyCookieCleared(res);
    });
  });

  it("injects the session prelude before the renderer shim on GET and HEAD", async () => {
    await withKernel(
      { authToken: TOKEN, rendererRoot: createRendererFixture() },
      async (base) => {
        for (const method of ["GET", "HEAD"]) {
          const res = await request(`${base}/index.html`, { method });
          expect(res.status).toBe(200);
          expectLegacyCookieCleared(res);
          expectFrameDenied(res);
          expect(String(res.headers["content-security-policy"])).toContain(
            "script-src 'self'",
          );
          expect(String(res.headers["content-security-policy"])).toContain(
            "connect-src 'self'",
          );
          if (method === "GET") {
            expect(res.body).toContain(
              '<script src="/console-prelude.js"></script>',
            );
            expect(res.body.indexOf('<script src="/console-prelude.js">')).toBeLessThan(
              res.body.indexOf('<script src="/shim.js">'),
            );
            expect(res.body.indexOf('<script src="/shim.js">')).toBeLessThan(
              res.body.indexOf('<script type="module"'),
            );
          } else {
            expect(res.body).toBe("");
          }
        }
      },
    );
  });

  it("serves the CSP-safe session prelude before the shim", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const prelude = await request(`${base}/console-prelude.js`);
      expect(prelude.status).toBe(200);
      expect(String(prelude.headers["content-type"])).toContain(
        "application/javascript",
      );
      expect(prelude.body).toContain("localStorage.getItem");
      expect(prelude.body).toContain(
        'window.location.replace("/sign-in")',
      );
      expect(prelude.body).not.toContain(TOKEN);
      expect(prelude.headers["set-cookie"]).toBeUndefined();
    });
  });

  it("clears the legacy cookie on sign-in GET and HEAD", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      for (const method of ["GET", "HEAD"]) {
        const res = await request(`${base}/sign-in`, { method });
        expect(res.status).toBe(200);
        expectLegacyCookieCleared(res);
        expectFrameDenied(res);
        expect(String(res.headers["content-security-policy"])).toContain(
          "default-src 'none'",
        );
        if (method === "GET") {
          expect(res.body).toContain('id="console-token"');
          expect(res.body).not.toContain(TOKEN);
        } else {
          expect(res.body).toBe("");
        }
      }
    });
  });

  it("rejects a wrong bootstrap token with 401 and no cookie", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/bootstrap`, {
        method: "POST",
        headers: {
          origin: base,
          "sec-fetch-site": "same-origin",
          "x-console-token": "wrong-token",
        },
      });
      expect(res.status).toBe(401);
      expect(res.headers["set-cookie"]).toBeUndefined();
    });
  });

  it("requires a same-origin Origin for bootstrap", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      for (const origin of [undefined, "https://evil.example"]) {
        const res = await request(`${base}/api/console/bootstrap`, {
          method: "POST",
          headers: {
            "x-console-token": TOKEN,
            ...(origin ? { origin } : {}),
          },
        });
        expect(res.status).toBe(403);
        expect(res.headers["set-cookie"]).toBeUndefined();
      }
    });
  });

  it("returns an expiring JSON session only after exact bootstrap", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/bootstrap`, {
        method: "POST",
        headers: {
          origin: base,
          "sec-fetch-site": "same-origin",
          "x-console-token": TOKEN,
        },
      });
      expect(res.status).toBe(200);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(JSON.parse(res.body)).toMatchObject({
        sessionToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        expiresAt: expect.any(Number),
      });
    });
  });

  it("uses the bootstrap session to call protected routes", async () => {
    await withKernel(
      { authToken: TOKEN, rendererRoot: createRendererFixture() },
      async (base) => {
        const session = await bootstrapSession(base);
        const shell = await request(`${base}/`);
        expect(shell.status).toBe(200);
        expect(shell.body).toContain('id="app-shell"');
        expect(shell.body).toContain("/shim.js");
        expect(shell.body).not.toContain('id="console-token"');
        expectFrameDenied(shell);

        const route = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: sessionHeaders(base, session),
        });
        expect(route.status).toBe(200);
        expect(JSON.parse(route.body)).toMatchObject({ success: true });
      },
    );
  });

  it("denies framing for authenticated HTML GET and HEAD responses", async () => {
    await withKernel(
      { authToken: TOKEN, rendererRoot: createRendererFixture() },
      async (base) => {
        for (const path of ["/", "/settings/profile"]) {
          for (const method of ["GET", "HEAD"]) {
            const res = await request(`${base}${path}`, {
              method,
            });
            expect(res.status).toBe(200);
            expect(String(res.headers["content-type"])).toContain("text/html");
            expectFrameDenied(res);
            if (method === "GET") {
              expect(res.body).toContain('id="app-shell"');
            } else {
              expect(res.body).toBe("");
            }
          }
        }
      },
    );
  });

  it("does not require framing headers on renderer JS and CSS", async () => {
    await withKernel(
      { authToken: TOKEN, rendererRoot: createRendererFixture() },
      async (base) => {
        for (const [path, contentType] of [
          ["/assets/app.js", "application/javascript"],
          ["/assets/app.css", "text/css"],
        ] as const) {
          for (const method of ["GET", "HEAD"]) {
            const res = await request(`${base}${path}`, {
              method,
            });
            expect(res.status).toBe(200);
            expect(String(res.headers["content-type"])).toContain(contentType);
            expectSafeOrAbsentFrameHeaders(res);
            if (method === "HEAD") {
              expect(res.body).toBe("");
            }
          }
        }
      },
    );
  });

  it("does not accept an existing cookie as bootstrap proof", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/bootstrap`, {
        method: "POST",
        headers: {
          cookie: "console_token=legacy-operator-cookie",
          origin: base,
          "sec-fetch-site": "same-origin",
        },
      });
      expect(res.status).toBe(401);
      expect(res.headers["set-cookie"]).toBeUndefined();
    });
  });

  it("rejects the legacy console cookie", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          cookie: "console_token=legacy-operator-cookie",
          "sec-fetch-site": "same-origin",
        },
      });
      expect(res.status).toBe(401);
    });
  });

  it("opens fetch SSE only with a same-origin session", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      const res = await openEventStream(
        `${base}/api/events/chat`,
        sessionHeaders(base, session),
      );
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("text/event-stream");
      expect(res.body).toContain(": connected");
    });
  });

  it("refuses a cross-origin request that presents the cookie anyway", async () => {
    // The server ignores cookies entirely; a non-browser client that injects
    // one still has to satisfy the session and origin gate.
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          cookie: "console_token=legacy-operator-cookie",
          origin: "http://evil.example",
        },
      });
      expect(res.status).toBe(403);
    });
  });
});

describe("console kernel operator-gating for lifecycle effects", () => {
  // The generic bridge already exposes the process-affecting verbs
  // (start-gateway / stop-gateway, codegraph-runtime-open/close,
  // everos|headroom sidecar start/stop/restart). Before the
  // transport gate, ANY site the operator merely visited could POST
  // start-gateway to 127.0.0.1 and spawn processes on their machine.
  // These tests pin that every effectful verb is now non-forgeable.
  const EFFECTFUL = [
    "startGateway",
    "stopGateway",
    "everosSidecarStart",
    "everosSidecarStop",
    "everosSidecarRestart",
    "headroomSidecarStart",
    "codegraphRuntimeOpen",
    "codegraphRuntimeClose",
  ];

  function registryWithEffectfulVerbs(): ConsoleRouteRegistry {
    const registry = new ConsoleRouteRegistry();
    for (const name of EFFECTFUL) {
      registry.register({
        name,
        ipcChannel: name,
        handler: async () => ({ success: true, sideEffect: "would-spawn" }),
      });
    }
    return registry;
  }

  async function withRegistry(
    registry: ConsoleRouteRegistry,
    options: {
      authToken?: string | null;
      authTokenExpiresAt?: number | null;
    },
    fn: (base: string) => Promise<void>,
  ): Promise<void> {
    const server = createConsoleServer(registry, {
      rendererRoot: join(tmpdir(), "console-kernel-test-no-renderer"),
      authToken: options.authToken ?? null,
    authTokenExpiresAt: options.authTokenExpiresAt ?? null,
    });
    await new Promise<void>((resolve, reject) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        fn(`http://127.0.0.1:${port}`).then(
          () => server.close(() => resolve()),
          (err) => server.close(() => reject(err)),
        );
      });
      server.on("error", reject);
    });
  }

  it("refuses every effectful verb from a foreign origin", async () => {
    await withRegistry(
      registryWithEffectfulVerbs(),
      { authToken: TOKEN },
      async (base) => {
        for (const name of EFFECTFUL) {
          const res = await request(`${base}/api/console/${name}`, {
            method: "POST",
            body: "[]",
            headers: { origin: "http://evil.example" },
          });
          expect(res.status, `${name} must be refused cross-origin`).toBe(403);
          expect(res.body).not.toContain("would-spawn");
        }
      },
    );
  });

  it("refuses every effectful verb without a token", async () => {
    await withRegistry(
      registryWithEffectfulVerbs(),
      { authToken: TOKEN },
      async (base) => {
        for (const name of EFFECTFUL) {
          const res = await request(`${base}/api/console/${name}`, {
            method: "POST",
            body: "[]",
          });
          expect(res.status, `${name} must require a token`).toBe(401);
        }
      },
    );
  });
});

describe("console kernel token lifetime", () => {
  it("refuses an expired operator token with 401", async () => {
    await withKernel(
      { authToken: TOKEN, authTokenExpiresAt: Date.now() - 1000 },
      async (base) => {
        const res = await request(`${base}/api/console/bootstrap`, {
          method: "POST",
          headers: {
            "x-console-token": TOKEN,
            origin: base,
            "sec-fetch-site": "same-origin",
          },
        });
        expect(res.status).toBe(401);
        expect(res.body).toContain("expired");
      },
    );
  });

  it("accepts a not-yet-expired operator token", async () => {
    const expiresAt = Date.now() + 60_000;
    await withKernel(
      { authToken: TOKEN, authTokenExpiresAt: expiresAt },
      async (base) => {
        const session = await bootstrapSession(base);
        expect(session.expiresAt).toBe(expiresAt);
        const res = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: sessionHeaders(base, session),
        });
        expect(res.status).toBe(200);
      },
    );
  });

  it("refuses an expired token at bootstrap and keeps sign-in available", async () => {
    await withKernel(
      { authToken: TOKEN, authTokenExpiresAt: Date.now() - 1000 },
      async (base) => {
        const bootstrap = await request(`${base}/api/console/bootstrap`, {
          method: "POST",
          headers: {
            origin: base,
            "sec-fetch-site": "same-origin",
            "x-console-token": TOKEN,
          },
        });
        expect(bootstrap.status).toBe(401);
        expect(bootstrap.body).toContain("expired");
        expect(bootstrap.headers["set-cookie"]).toBeUndefined();

        const shell = await request(`${base}/sign-in`);
        expect(shell.status).toBe(200);
        expect(shell.body).toContain('id="console-token"');
        expectLegacyCookieCleared(shell);
      },
    );
  });

  it("caps an operator session at eight hours", async () => {
    const before = Date.now();
    await withKernel({ authToken: TOKEN }, async (base) => {
      const session = await bootstrapSession(base);
      expect(session.expiresAt).toBeGreaterThan(before);
      expect(session.expiresAt).toBeLessThanOrEqual(
        before + 8 * 60 * 60 * 1000 + 1_000,
      );
      expect(session.expiresAt).toBeGreaterThan(
        before + 8 * 60 * 60 * 1000 - 1_000,
      );
    });
  });

  it("invalidates a session at its deadline", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.parse("2026-12-14T06:00:00.000Z");
    vi.setSystemTime(now);
    try {
      await withKernel(
        { authToken: TOKEN, authTokenExpiresAt: now + 60_000 },
        async (base) => {
          const session = await bootstrapSession(base);
          vi.setSystemTime(session.expiresAt + 1);
          const res = await request(`${base}/api/console/kernelHome`, {
            method: "POST",
            body: "[]",
            headers: sessionHeaders(base, session),
          });
          expect(res.status).toBe(401);
        },
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("console kernel browser sessions", () => {
  it("exchanges the operator token for an opaque session without a cookie", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const bootstrap = await request(`${base}/api/console/bootstrap`, {
        method: "POST",
        headers: {
          origin: base,
          "sec-fetch-site": "same-origin",
          "x-console-token": TOKEN,
        },
      });

      expect(bootstrap.status).toBe(200);
      expect(bootstrap.headers["set-cookie"]).toBeUndefined();
      const session = JSON.parse(bootstrap.body) as {
        sessionToken: string;
        expiresAt: number;
      };
      expect(session.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(session.sessionToken).not.toBe(TOKEN);
      expect(session.expiresAt).toBeGreaterThan(Date.now());

      const protectedRoute = await request(
        `${base}/api/console/kernelHome`,
        {
          method: "POST",
          body: "[]",
          headers: {
            origin: base,
            "sec-fetch-site": "same-origin",
            "x-console-session": session.sessionToken,
            "x-console-client-id": "client-a",
          },
        },
      );
      expect(protectedRoute.status).toBe(200);

      const operatorHeader = await request(
        `${base}/api/console/kernelHome`,
        {
          method: "POST",
          body: "[]",
          headers: {
            origin: base,
            "sec-fetch-site": "same-origin",
            "x-console-token": TOKEN,
          },
        },
      );
      expect(operatorHeader.status).toBe(401);

      const mixedHeaders = await request(
        `${base}/api/console/kernelHome`,
        {
          method: "POST",
          body: "[]",
          headers: {
            ...sessionHeaders(base, session),
            "x-console-token": TOKEN,
          },
        },
      );
      expect(mixedHeaders.status).toBe(401);
    });
  });

  it("keeps the 6770 browser-session flow away from a sibling loopback server", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "kernelHome",
      ipcChannel: "kernel-home",
      handler: async () => ({ success: true }),
    });
    const kernel = createConsoleServer(registry, { authToken: TOKEN });
    const observed: Array<Record<string, string | string[] | undefined>> = [];
    const sibling = createServer((req, res) => {
      observed.push(req.headers);
      res.end("ok");
    });

    await new Promise<void>((resolve, reject) => {
      kernel.once("error", reject);
      kernel.listen(0, "127.0.0.1", resolve);
    });
    await new Promise<void>((resolve, reject) => {
      sibling.once("error", reject);
      sibling.listen(0, "127.0.0.1", resolve);
    });

    try {
      const kernelAddress = kernel.address();
      const kernelPort =
        typeof kernelAddress === "object" && kernelAddress
          ? kernelAddress.port
          : 0;
      const base = `http://127.0.0.1:${kernelPort}`;
      const bootstrap = await request(`${base}/api/console/bootstrap`, {
        method: "POST",
        headers: {
          origin: base,
          "sec-fetch-site": "same-origin",
          "x-console-token": TOKEN,
        },
      });
      expect(bootstrap.headers["set-cookie"]).toBeUndefined();
      const session = JSON.parse(bootstrap.body) as {
        sessionToken: string;
        expiresAt: number;
      };
      const siblingAddress = sibling.address();
      const siblingPort =
        typeof siblingAddress === "object" && siblingAddress
          ? siblingAddress.port
          : 0;

      await request(`http://127.0.0.1:${siblingPort}/observe`);
      expect(observed).toHaveLength(1);
      expect(observed[0].cookie).toBeUndefined();
      expect(observed[0]["x-console-session"]).toBeUndefined();
      expect(observed[0]["x-console-token"]).toBeUndefined();

      const cookieOnly = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          cookie: "console_token=legacy-operator-cookie",
          origin: base,
          "sec-fetch-site": "same-origin",
        },
      });
      expect(cookieOnly.status).toBe(401);

      const sessionRequest = await request(
        `${base}/api/console/kernelHome`,
        {
          method: "POST",
          body: "[]",
          headers: {
            origin: base,
            "sec-fetch-site": "same-origin",
            "x-console-session": session.sessionToken,
            "x-console-client-id": "client-a",
          },
        },
      );
      expect(sessionRequest.status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => sibling.close(() => resolve()));
      await new Promise<void>((resolve) => kernel.close(() => resolve()));
    }
  });
});

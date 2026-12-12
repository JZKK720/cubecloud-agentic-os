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
 *   4. /health stays reachable without a token (container HEALTHCHECK).
 *   5. No configuration leaks through a refused request.
 */

import { describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConsoleRouteRegistry, createConsoleServer } from "../console-backend/registry";

const TOKEN = "test-token-abc123";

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

function openEventSource(
  url: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = httpRequest(url, { method: "GET", headers }, (res) => {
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
 *  `rendererRoot` defaults to a non-existent path so the shell HTML route
 *  answers 404 (no renderer in the test tree) while still exercising the
 *  cookie bootstrap and the /shim.js route. */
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

  it("refuses a cross-origin POST even with a valid token", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: { origin: "http://evil.example", "x-console-token": TOKEN },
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

  it("refuses a POST with the WRONG token (401)", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: { "x-console-token": "not-the-token" },
      });
      expect(res.status).toBe(401);
    });
  });

  it("accepts the exact request origin with the correct token", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          "x-console-token": TOKEN,
          origin: base,
          "sec-fetch-site": "same-origin",
        },
      });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({ success: true });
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
          "x-console-token": TOKEN,
          cookie: `console_token=${TOKEN}`,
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
          "x-console-token": TOKEN,
          origin: "http://127.0.0.1:1",
        },
      });
      expect(res.status).toBe(403);
    });
  });

  it("refuses an exact origin with Sec-Fetch-Site: same-site", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          "x-console-token": TOKEN,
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
          cookie: `console_token=${TOKEN}`,
          "sec-fetch-site": "same-site",
        },
      });
      expect(res.status).toBe(403);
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
          cookie: `console_token=${TOKEN}`,
          "sec-fetch-site": "same-origin",
        },
      });
      expect(res.status).toBe(403);
      expect(res.body).not.toContain("/tmp/hermes");
    });
  });

  it("allows an explicit token with no Origin despite an attacker Host", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          host: `attacker.example:${new URL(base).port}`,
          "x-console-token": TOKEN,
        },
      });
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toMatchObject({ success: true });
    });
  });

  it("adds a configured public origin to the fixed local origins", async () => {
    await withKernel(
      {
        authToken: TOKEN,
        publicOrigin: "https://console.example.test/",
      },
      async (base) => {
        const configured = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: {
            "x-console-token": TOKEN,
            origin: "https://console.example.test",
          },
        });
        expect(configured.status).toBe(200);

        const internalPort = new URL(base).port;
        for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
          const requestDerived = await request(
            `${base}/api/console/kernelHome`,
            {
              method: "POST",
              body: "[]",
              headers: {
                "x-console-token": TOKEN,
                origin: `http://${host}:${internalPort}`,
              },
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
              "x-console-token": TOKEN,
              origin: "https://localhost",
            },
          },
        );
        expect(expandedNonLoopback.status).toBe(403);

        const configuredCookie = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: {
            host: "console.example.test",
            cookie: `console_token=${TOKEN}`,
            "sec-fetch-site": "same-origin",
          },
        });
        expect(configuredCookie.status).toBe(200);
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
          const external = await request(`${base}/api/console/kernelHome`, {
            method: "POST",
            body: "[]",
            headers: { "x-console-token": TOKEN, origin },
          });
          expect(external.status).toBe(200);
        }

        const internalPortAlias = await request(
          `${base}/api/console/kernelHome`,
          {
            method: "POST",
            body: "[]",
            headers: {
              "x-console-token": TOKEN,
              origin: "http://localhost:6770",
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
        const configured = await request(
          `${base}/api/console/kernelHome`,
          {
            method: "POST",
            body: "[]",
            headers: {
              "x-console-token": TOKEN,
              origin: "http://127.evil.example:7001",
            },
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
              headers: { "x-console-token": TOKEN, origin },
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

  it("keeps the shell HTML reachable WITHOUT a token", async () => {
    // Regression guard. The gate must apply to the DATA routes (/api/*), not
    // to the static shell: the SPA load is what establishes the SameSite
    // cookie in the first place. Gating it is a chicken-and-egg deadlock —
    // the browser gets a 401 instead of the app, and no user can ever
    // authenticate. Caught live: `GET /` returned 401 against a real
    // container.
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/`);
      expect(res.status).not.toBe(401);
      expect(res.status).not.toBe(403);
    });
  });

  it("still sets the bootstrap cookie on the shell load", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/`);
      const setCookie = res.headers["set-cookie"];
      const cookie = Array.isArray(setCookie) ? setCookie.join(";") : setCookie;
      expect(cookie).toContain(`console_token=${TOKEN}`);
      expect(cookie).toMatch(/samesite=strict/i);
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
        (await request(`${base}/api/events/chat`)).status,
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

  it("sets a SameSite=Strict console cookie when serving the shell HTML", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/`);
      // Renderer not built in the test tree → 404 body, but the cookie is
      // set on the response regardless of the body outcome.
      const setCookie = res.headers["set-cookie"];
      const cookie = Array.isArray(setCookie) ? setCookie.join(";") : setCookie;
      expect(cookie).toBeDefined();
      expect(cookie).toContain("console_token=");
      expect(cookie).toMatch(/samesite=strict/i);
    });
  });

  it("sets the bootstrap cookie on /index.html GET and HEAD requests", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      for (const method of ["GET", "HEAD"]) {
        const res = await request(`${base}/index.html`, { method });
        const setCookie = res.headers["set-cookie"];
        const cookie = Array.isArray(setCookie) ? setCookie.join(";") : setCookie;
        expect(cookie).toContain(`console_token=${TOKEN}`);
        expect(cookie).toMatch(/samesite=strict/i);
      }
    });
  });

  it("accepts the console cookie in place of the header", async () => {
    // The browser shell authenticates with the SameSite cookie; no token
    // ever reaches page JavaScript.
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          cookie: `console_token=${TOKEN}`,
          "sec-fetch-site": "same-origin",
        },
      });
      expect(res.status).toBe(200);
    });
  });

  it("accepts a same-origin EventSource cookie request with no Origin", async () => {
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await openEventSource(`${base}/api/events/chat`, {
        cookie: `console_token=${TOKEN}`,
        "sec-fetch-site": "same-origin",
      });
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("text/event-stream");
      expect(res.body).toContain(": connected");
    });
  });

  it("refuses a cross-origin request that presents the cookie anyway", async () => {
    // SameSite=Strict means a browser would not send it cross-site; if a
    // non-browser client does, the Origin check must still refuse.
    await withKernel({ authToken: TOKEN }, async (base) => {
      const res = await request(`${base}/api/console/kernelHome`, {
        method: "POST",
        body: "[]",
        headers: {
          cookie: `console_token=${TOKEN}`,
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
    options: { authToken?: string | null },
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
        const res = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: { "x-console-token": TOKEN, origin: `${base}` },
        });
        expect(res.status).toBe(401);
        expect(res.body).toContain("expired");
      },
    );
  });

  it("accepts a not-yet-expired operator token", async () => {
    await withKernel(
      { authToken: TOKEN, authTokenExpiresAt: Date.now() + 60_000 },
      async (base) => {
        const res = await request(`${base}/api/console/kernelHome`, {
          method: "POST",
          body: "[]",
          headers: { "x-console-token": TOKEN, origin: `${base}` },
        });
        expect(res.status).toBe(200);
      },
    );
  });
});

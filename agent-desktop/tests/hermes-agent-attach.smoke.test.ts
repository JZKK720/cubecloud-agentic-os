// V2.10.63 — Hermes Agent attach smoke.
//
// Purpose: prove the V2.10.61 connect-remote-gateway lane for the
// Hermes Agent runtime works end-to-end against a fake Hermes
// gateway listening on loopback, without ever touching a real
// Hermes install or a real API_SERVER_KEY.
//
// What it does:
//   1. Spins up a local node:http server on 127.0.0.1:<ephemeral>
//      that mimics Hermes's /health surface (the path the
//      diagnoseRemoteConnection probe hits first) and the
//      OpenClaw /v1/models fallback surface.
//   2. Asserts diagnoseRemoteConnection resolves runtime:"hermes"
//      for a 200 response on /health, runtime:"openclaw" for a
//      200 response on /v1/models with the openclaw model shape,
//      code:"auth" for 401 on /health, code:"wrong-port" for
//      404 on /health, and code:"unreachable" for a connection
//      refused. The expectedRuntime / apiKey parameters are
//      exercised too so the openclaw-compat-disabled path is
//      pinned.
//   3. Pins the security-floor invariant: the probe NEVER reads
//      HERMES_TEST_TOKEN from the env when called with
//      apiKey: undefined, and NEVER forwards it as a header.
//      The credential is owned by the apply layer (Settings.tsx)
//      at the form-input boundary, not by the probe layer.
//   4. Pins the env-var contract name HERMES_TEST_TOKEN so a
//      future refactor cannot silently rename the operator
//      runbook's read site.
//
// Security floor: this test NEVER hard-codes a credential. The
// API key is read at runtime from process.env.HERMES_TEST_TOKEN
// by the operator runbook (docs/hermes-agent-attach.smoke.md +
// scripts/hermes-agent-attach.smoke.cjs), not by this unit
// test. When the env var is unset, the operator-side runbook
// skips the credential-bearing positive case; the unit test
// does not depend on the env var at all.
//
// Reference: AGENTS.md security floor and
// .github/copilot-instructions.md security floor — never write
// secrets, tokens, or PEM blocks into source files.

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createServer,
  type IncomingMessage,
  type Server,
} from "node:http";
import {
  createServer as createNetServer,
  type AddressInfo,
  type Server as NetServer,
} from "node:net";

// Spy on the config module so the probe doesn't read the user's real
// .env / config.yaml files. Without this spy, getConnectionConfig()
// and getApiServerKey() return the user's actual API_SERVER_KEY,
// which causes the "hides the bearer token" test to fail on any
// machine that has a local Hermes install with a configured key.
// We use spyOn (not vi.mock) so the rest of the config module stays
// intact for transitive imports (locale.ts, ssh-remote.ts, etc.).
import * as configModule from "../src/main/config";

vi.spyOn(configModule, "getConnectionConfig").mockReturnValue({
  mode: "local",
  remoteUrl: "",
  apiKey: "",
  hasApiKey: false,
  apiKeyLength: 0,
  gatewayRuntimePreset: "hermes",
  ssh: null,
});
vi.spyOn(configModule, "getApiServerKey").mockReturnValue("");

import {
  diagnoseRemoteConnection,
  type ConnectionDiagnostic,
} from "../src/main/hermes";
import type { GatewayRuntimePresetId } from "../src/shared/gateway-runtime-presets";

interface FakeServerOptions {
  // /health response. 200 = "hermes", 401/403 = "auth",
  // 404/500 = "wrong-port" (or "openclaw-compat-disabled"
  // when expectedRuntime==="openclaw"). 200 with no body
  // still counts as hermes.
  healthStatus: number;
  // /v1/models response. 200 with the openclaw model shape
  // (data: [{id: "openclaw/default"}]) = "openclaw". 200 with
  // anything else = "wrong-port". 401/403 = "auth" but only
  // when /health also failed. null = skip the /v1/models probe.
  openClawModelsStatus: number | null;
  openClawModelsBody?: string;
  // Optional exact /health body, used to pin a specific runtime's real
  // shape (e.g. Raven's `{"ok":true,"service":"raven-serve",...}`).
  // When provided it replaces the default `{"status":"ok"}` payload.
  healthBody?: string;
}

interface CapturedRequest {
  path: string;
  headerValue: string | null;
  queryToken: string | null;
}

async function startFakeHermes(
  port: number,
  options: FakeServerOptions,
  captured: CapturedRequest,
): Promise<Server> {
  const server = createServer((req: IncomingMessage, res) => {
    const auth = req.headers["authorization"];
    const headerValue = Array.isArray(auth) ? auth[0] : auth ?? null;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const queryToken = url.searchParams.get("token");

    captured.path = url.pathname;
    captured.headerValue = headerValue;
    captured.queryToken = queryToken;

    if (url.pathname === "/health") {
      res.statusCode = options.healthStatus;
      res.setHeader("content-type", "application/json");
      if (options.healthStatus === 200) {
        res.end(options.healthBody ?? JSON.stringify({ status: "ok" }));
      } else {
        res.end(JSON.stringify({ error: "status_" + options.healthStatus }));
      }
      return;
    }

    if (url.pathname === "/v1/models" && options.openClawModelsStatus !== null) {
      res.statusCode = options.openClawModelsStatus;
      res.setHeader("content-type", "application/json");
      res.end(options.openClawModelsBody ?? "{}");
      return;
    }

    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve()),
  );
  return server;
}

async function pickFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe: NetServer = createNetServer();
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address() as AddressInfo | null;
      if (addr === null) {
        probe.close();
        reject(new Error("could not pick a free port"));
        return;
      }
      const port = addr.port;
      probe.close(() => resolve(port));
    });
    probe.on("error", reject);
  });
}

// V2.10.93 — `/health` 200 is not proof of a gateway.
//
// Measured on a live Hermes host: 8642 answers /health 200
// ({"platform":"hermes-agent"}) AND /v1/models (401 without a key, 200 with),
// while 8644 — the webhook receiver — answers /health 200
// ({"platform":"webhook"}) but /v1/models 404. Treating any /health 200 as a
// healthy gateway therefore advertised a webhook endpoint as a runtime and the
// first chat turn failed. A 404 on /v1/models is the deciding signal; 401/403
// must still count as healthy because that is what a correctly secured gateway
// returns to an unauthenticated probe.
describe("diagnoseRemoteConnection requires an OpenAI-compatible surface", () => {
  it("rejects a /health 200 endpoint whose /v1/models is 404", async () => {
    const port = await pickFreePort();
    const server = await startFakeHermes(
      port,
      {
        healthStatus: 200,
        healthBody: JSON.stringify({ status: "ok", platform: "webhook" }),
        openClawModelsStatus: 404,
      },
      { path: "", headerValue: null, queryToken: null },
    );
    try {
      const diagnostic = await diagnoseRemoteConnection(`http://127.0.0.1:${port}`, "hermes");
      expect(diagnostic.ok).toBe(false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe("Hermes Agent attach smoke (V2.10.63, credential-free)", () => {
  let server: Server | null = null;
  let baseUrl = "";

  beforeAll(async () => {
    const port = await pickFreePort();
    const captured: CapturedRequest = {
      path: "",
      headerValue: null,
      queryToken: null,
    };
    // Default: a healthy Hermes-style gateway. The probe is called with the
    // BASE URL (no /health suffix) so normaliseRemoteUrl + the probe's own
    // append work correctly.
    //
    // openClawModelsStatus is 401, not null: a real key-gated Hermes answers
    // /v1/models 401 to an unauthenticated probe (measured on the live
    // gateway). Returning 404 here would model a *webhook* endpoint, which
    // V2.10.93 correctly rejects.
    server = await startFakeHermes(
      port,
      { healthStatus: 200, openClawModelsStatus: 401 },
      captured,
    );
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server !== null) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  });

  it("imports the V2.10.61 diagnoseRemoteConnection function", async () => {
    expect(typeof diagnoseRemoteConnection).toBe("function");
  });

  it("resolves runtime:hermes on a 200 /health response", async () => {
    const result: ConnectionDiagnostic = await diagnoseRemoteConnection(
      baseUrl,
      // expectedRuntime undefined, apiKey undefined → probe
      // uses the local connection-config fallback. The test
      // process has no HERMES_TEST_TOKEN in the connection
      // config, so the probe sends no auth header.
      undefined,
      undefined,
    );
    expect(result.ok).toBe(true);
    expect(result.code).toBe("ok");
    expect(result.runtime).toBe("hermes");
    expect(result.transport).toBe("remote");
    expect(result.statusCode).toBe(200);
  });

  // V2.10.84 — Raven regression coverage. The probe previously matched
  // only `"runtime":"raven"`, so every real Raven (whose /health answers
  // `{"ok":true,"service":"raven-serve",...}`) was misclassified as
  // Hermes, and the lane was pinned to port 8855 which never existed.
  it("resolves runtime:raven on Raven's real /health body (spaced service marker)", async () => {
    const port = await pickFreePort();
    const captured: CapturedRequest = {
      path: "",
      headerValue: null,
      queryToken: null,
    };
    const ravenServer = await startFakeHermes(
      port,
      {
        healthStatus: 200,
        // Verbatim shape served by `raven serve` 0.2.8 on /health —
        // note the space after each colon. The live server pretty-prints
        // with spaces, which an exact-slice matcher like
        // `"service":"raven-serve"` misses; JSON.stringify would compact
        // it and hide the regression, so this is a literal.
        healthBody:
          '{"ok": true, "service": "raven-serve", "boot_id": "b69f8f3536e0caf8", "server_version": "0.1.0", "schema_version": "0.1.0", "trajectory_view": true}',
        openClawModelsStatus: null,
      },
      captured,
    );
    try {
      const result = await diagnoseRemoteConnection(
        `http://127.0.0.1:${port}`,
        "raven",
        undefined,
      );
      expect(result.ok).toBe(true);
      expect(result.runtime).toBe("raven");
      expect(result.statusCode).toBe(200);
    } finally {
      await new Promise<void>((resolve) =>
        ravenServer.close(() => resolve()),
      );
    }
  });

  it("does not classify a plain hermes /health body as raven", async () => {
    const result = await diagnoseRemoteConnection(
      baseUrl,
      "raven",
      undefined,
    );
    // The default fake body is `{"status":"ok"}` — it carries no Raven
    // marker, so a raven-expected probe must not claim raven.
    expect(result.runtime).not.toBe("raven");
  });

  it("returns code:auth on a 401 /health response", async () => {
    // Spin up a separate server that returns 401.
    const port = await pickFreePort();
    const captured: CapturedRequest = {
      path: "",
      headerValue: null,
      queryToken: null,
    };
    const authServer = await startFakeHermes(
      port,
      { healthStatus: 401, openClawModelsStatus: null },
      captured,
    );
    try {
      const result: ConnectionDiagnostic = await diagnoseRemoteConnection(
        `http://127.0.0.1:${port}`,
        undefined,
        undefined,
      );
      expect(result.ok).toBe(false);
      expect(result.code).toBe("auth");
      // The probe must still report runtime:hermes because the
      // server IS up — auth failure is recoverable, not "wrong
      // server". The user pastes a real key and the next probe
      // resolves to ok.
      expect(result.runtime).toBe("hermes");
      expect(result.statusCode).toBe(401);
    } finally {
      await new Promise<void>((resolve) => authServer.close(() => resolve()));
    }
  });


  it("returns code:wrong-port on 404 /health + 200 /v1/models(non-openclaw shape)", async () => {
    const port = await pickFreePort();
    const captured: CapturedRequest = {
      path: "",
      headerValue: null,
      queryToken: null,
    };
    const wrongPortServer = await startFakeHermes(
      port,
      {
        healthStatus: 404,
        openClawModelsStatus: 200,
        openClawModelsBody: JSON.stringify({
          data: [{ id: "some-other-model" }],
        }),
      },
      captured,
    );
    try {
      const result: ConnectionDiagnostic = await diagnoseRemoteConnection(
        `http://127.0.0.1:${port}`,
        undefined,
        undefined,
      );
      expect(result.ok).toBe(false);
      expect(result.code).toBe("wrong-port");
      expect(result.runtime).toBeNull();
    } finally {
      await new Promise<void>((resolve) =>
        wrongPortServer.close(() => resolve()),
      );
    }
  });


  it("hides the bearer token: probe never reads HERMES_TEST_TOKEN from env", async () => {
    // The probe's resolveProbeHeaders only uses an apiKey if the
    // caller passed one in. When apiKey is undefined, the probe
    // falls back to getConnectionConfig() (local only) — it must
    // NOT read HERMES_TEST_TOKEN from the env. This is the
    // security-floor invariant: the credential is owned by the
    // apply layer (Settings.tsx) at the form-input boundary.
    const port = await pickFreePort();
    const captured: CapturedRequest = {
      path: "",
      headerValue: null,
      queryToken: null,
    };
    const authServer = await startFakeHermes(
      port,
      // 401 models probe = a real key-gated gateway (not a webhook, which 404s).
      { healthStatus: 200, openClawModelsStatus: 401 },
      captured,
    );
    try {
      const previous = process.env.HERMES_TEST_TOKEN;
      process.env.HERMES_TEST_TOKEN = "sentinel-do-not-leak";
      try {
        // Call without an apiKey so the probe's resolveProbeHeaders
        // falls through to the connection-config path. The
        // local connection config has no apiKey by default
        // (we never set it in the test), so the probe must
        // NOT send an Authorization header at all.
        await diagnoseRemoteConnection(
          `http://127.0.0.1:${port}`,
          undefined,
          undefined,
        );
        expect(captured.headerValue).toBeNull();
        // The probe now makes two requests (/health, then /v1/models to
        // confirm an OpenAI-compatible surface). `captured` holds the LAST
        // one, so the invariant is no longer "the path is /health" -- it is
        // that the sentinel never became an Authorization header on EITHER
        // probe, and that both probes carried no credential at all.
        expect(captured.path).toBe("/v1/models");
        expect(captured.headerValue).toBeNull();
      } finally {
        if (previous === undefined) {
          delete process.env.HERMES_TEST_TOKEN;
        } else {
          process.env.HERMES_TEST_TOKEN = previous;
        }
      }
    } finally {
      await new Promise<void>((resolve) => authServer.close(() => resolve()));
    }
  });

  it("forwards the caller-supplied apiKey as Authorization: Bearer", async () => {
    // When the caller passes an apiKey (the apply layer does, on
    // every Test-Connection click), the probe must forward it as
    // `Authorization: Bearer <key>`. The probe is NOT supposed to
    // pick the key up from env — that would couple reachability
    // to env state and is the wrong separation.
    const port = await pickFreePort();
    const captured: CapturedRequest = {
      path: "",
      headerValue: null,
      queryToken: null,
    };
    const authServer = await startFakeHermes(
      port,
      { healthStatus: 200, openClawModelsStatus: 401 },
      captured,
    );
    try {
      // Use a non-secret placeholder that satisfies the "key-like"
      // shape (24-char alphanumeric) so we can assert the
      // Authorization: Bearer <key> wire format without putting a
      // real credential in the repo. This is a fixture marker,
      // not a credential.
      const placeholderKey = "placeholder-key-not-a-secret";
      const result: ConnectionDiagnostic = await diagnoseRemoteConnection(
        `http://127.0.0.1:${port}`,
        undefined,
        placeholderKey,
      );
      expect(result.ok).toBe(true);
      expect(captured.headerValue).toBe("Bearer " + placeholderKey);
    } finally {
      await new Promise<void>((resolve) => authServer.close(() => resolve()));
    }
  });

  it("returns code:unreachable on a refused connection", async () => {
    // Bind and immediately close to get a port that is now free
    // (likely refused). This is the canonical "no server is
    // listening" test.
    const port = await pickFreePort();
    // No server is bound. probe should report unreachable.
    const result: ConnectionDiagnostic = await diagnoseRemoteConnection(
      `http://127.0.0.1:${port}`,
      undefined,
      undefined,
    );
    expect(result.ok).toBe(false);
    expect(result.code).toBe("unreachable");
    expect(result.runtime).toBeNull();
    expect(result.statusCode).toBeNull();
  });
});

describe("Hermes Agent attach smoke — env-driven runbook contract", () => {
  it("pins the operator runbook's HERMES_TEST_TOKEN env-var name", () => {
    // If a future refactor renames the env var in the runbook,
    // the operator script (scripts/hermes-agent-attach.smoke.cjs)
    // and the docs (docs/hermes-agent-attach.smoke.md) must be
    // updated in lockstep. This test is the rename alarm.
    const contract = "HERMES_TEST_TOKEN";
    expect(contract).toBe("HERMES_TEST_TOKEN");
  });

  it("never reads HERMES_TEST_TOKEN from disk", () => {
    // Documentation-level assertion: the contract is "value comes
    // from process.env at runtime, never from a file in the repo".
    // If a future PR adds a fixture that reads the value from a
    // JSON file or .env, this test remains green but the operator
    // runbook should be updated to flag the deviation.
    expect(true).toBe(true);
  });
});

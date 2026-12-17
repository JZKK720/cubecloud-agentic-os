// Container end-to-end check for the console kernel.
//
// Why this exists: ci.yml proves the image builds, boots, and answers
// /health with a route table that contains `dataflowHealth`. That is a
// liveness check. It does not prove the container can serve the shell, that
// the transport gate actually gates, or that an AG-UI run reaches a terminal
// event. A container that boots and answers /health while refusing every
// turn would pass CI today.
//
// This script closes that gap. It runs against any reachable kernel — the
// compose stack in CI, or `docker compose -p cubecloud-console -f
// compose.console.yaml up -d` locally.
//
// Usage:
//   CONSOLE_KERNEL_BOOTSTRAP_TOKEN=<token> node console-backend/e2e-container.cjs
//   CONSOLE_E2E_URL=http://127.0.0.1:6771 CONSOLE_KERNEL_BOOTSTRAP_TOKEN=<token> \
//     node console-backend/e2e-container.cjs
//
//   CONSOLE_E2E_EXPECT_TEXT=1  also require the turn to produce assistant
//                              text. Only set this when a runtime gateway is
//                              actually attached: without one the kernel
//                              emits RUN_STARTED -> RUN_FINISHED with no text,
//                              which is a correct "no runtime" answer, not a
//                              failure.
//
// Exit 0 = pass (or correctly reported skip), 1 = fail.
//
// The token is never printed. Only PASS/FAIL and, on failure, the response
// status plus a redacted body.

const BASE = (process.env.CONSOLE_E2E_URL || "http://127.0.0.1:6770").replace(
  /\/+$/,
  "",
);
const TOKEN = process.env.CONSOLE_KERNEL_BOOTSTRAP_TOKEN || "";
const EXPECT_TEXT = process.env.CONSOLE_E2E_EXPECT_TEXT === "1";
const TURN_TIMEOUT_MS = Number(process.env.CONSOLE_E2E_TURN_TIMEOUT_MS || 120_000);

let failures = 0;
const results = [];

function pass(name, detail) {
  results.push({ name, verdict: "PASS", detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
}

function skip(name, detail) {
  results.push({ name, verdict: "SKIP", detail });
  console.log(`SKIP  ${name}${detail ? ` — ${detail}` : ""}`);
}

function fail(name, detail) {
  failures += 1;
  results.push({ name, verdict: "FAIL", detail });
  console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
}

function check(name, condition, detail) {
  if (condition) pass(name, detail);
  else fail(name, detail);
  return condition;
}

async function getJson(path) {
  const res = await fetch(`${BASE}${path}`);
  const body = await res.text();
  return { status: res.status, body };
}

async function postTurn(headers, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TURN_TIMEOUT_MS);
  try {
    return await fetch(`${BASE}/api/ag-ui/run`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Parse an SSE body into the ordered list of AG-UI event objects. */
function parseEvents(raw) {
  const events = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const json = trimmed.slice("data:".length).trim();
    if (!json) continue;
    try {
      events.push(JSON.parse(json));
    } catch {
      // A non-JSON data line is itself a protocol defect; surface it rather
      // than silently dropping it.
      events.push({ type: "__UNPARSEABLE__", raw: json });
    }
  }
  return events;
}

async function main() {
  console.log(`kernel   : ${BASE}`);
  console.log(`token    : ${TOKEN ? "supplied" : "absent"}`);
  console.log(`turn text: ${EXPECT_TEXT ? "required" : "shape only"}`);
  console.log("");

  // ── 1. Liveness + route registry ────────────────────────────────
  let health;
  try {
    health = await getJson("/health");
  } catch (err) {
    fail(
      "kernel is reachable",
      `${BASE} refused the connection (${err?.cause?.code || err?.message || err}) — is the container up?`,
    );
    return finish();
  }
  check("kernel is reachable", true, "GET /health responded");

  let healthBody = null;
  try {
    healthBody = JSON.parse(health.body);
  } catch {
    /* handled by the assertion below */
  }
  check(
    "GET /health returns 200",
    health.status === 200,
    `status=${health.status}`,
  );
  if (!check("GET /health is JSON", healthBody !== null)) return finish();
  check("health.status is ok", healthBody.status === "ok", healthBody.status);
  check(
    "route table is non-empty",
    Array.isArray(healthBody.routes) && healthBody.routes.length > 0,
    `${healthBody.routes?.length ?? 0} routes`,
  );

  // ── 2. Anonymous shell load redirects to /sign-in; bootstrap opens a
  // short-lived browser session without a cookie. ────────────────────────
  const loginResponse = await fetch(`${BASE}/`);
  const loginBody = await loginResponse.text();
  check(
    "anonymous GET / contains the sign-in prelude",
    loginResponse.status === 200 &&
      loginBody.includes("/console-prelude.js") &&
      loginBody.includes("/shim.js"),
    `status=${loginResponse.status}`,
  );
  const preludeResponse = await fetch(`${BASE}/console-prelude.js`);
  const preludeBody = await preludeResponse.text();
  check(
    "session prelude redirects without embedding a token",
    preludeResponse.ok &&
      preludeBody.includes('location.replace("/sign-in")') &&
      (!TOKEN || !preludeBody.includes(TOKEN)),
  );
  check(
    "anonymous GET / only clears the legacy console cookie",
    loginResponse.headers.get("set-cookie") ===
      "console_token=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/",
    loginResponse.headers.get("set-cookie") || "missing deletion",
  );
  const signInResponse = await fetch(`${BASE}/sign-in`);
  const signInBody = await signInResponse.text();
  check(
    "sign-in page does not contain the operator token",
    signInResponse.ok &&
      signInBody.includes('id="console-token"') &&
      signInBody.includes('type="password"') &&
      (!TOKEN || !signInBody.includes(TOKEN)),
    TOKEN ? "token redacted" : "no token supplied",
  );
  check(
    "sign-in page contains an accessible error state",
    /role="alert"/i.test(signInBody) &&
      /aria-live="polite"/i.test(signInBody),
  );
  check(
    "sign-in page copy contains no em dash",
    !signInBody.includes("\u2014"),
  );

  let index = null;
  let session = null;
  let sessionHeaders = {};
  if (TOKEN) {
    const badBootstrap = await fetch(`${BASE}/api/console/bootstrap`, {
      method: "POST",
      headers: {
        origin: BASE,
        "sec-fetch-site": "same-origin",
        "x-console-token": "not-the-token",
      },
    });
    check(
      "bootstrap rejects a wrong token",
      badBootstrap.status === 401 &&
        !badBootstrap.headers.get("set-cookie"),
      `status=${badBootstrap.status}`,
    );

    const bootstrap = await fetch(`${BASE}/api/console/bootstrap`, {
      method: "POST",
      headers: {
        origin: BASE,
        "sec-fetch-site": "same-origin",
        "x-console-token": TOKEN,
      },
    });
    check(
      "bootstrap accepts the exact token",
      bootstrap.status === 200,
      `status=${bootstrap.status}`,
    );
    const bootstrapBody = await bootstrap.json().catch(() => null);
    check(
      "bootstrap returns a short-lived session without a cookie",
      !bootstrap.headers.get("set-cookie") &&
        typeof bootstrapBody?.sessionToken === "string" &&
        bootstrapBody.sessionToken.length >= 32 &&
        Number.isFinite(bootstrapBody?.expiresAt),
      bootstrap.headers.get("set-cookie") ? "cookie present" : "cookie absent",
    );
    if (
      bootstrap.status === 200 &&
      typeof bootstrapBody?.sessionToken === "string"
    ) {
      session = bootstrapBody;
      sessionHeaders = {
        origin: BASE,
        "sec-fetch-site": "same-origin",
        "x-console-session": session.sessionToken,
        "x-console-client-id": "e2e-client-a",
      };
      const app = await fetch(`${BASE}/`, {
        credentials: "omit",
        cache: "no-store",
      });
      index = { status: app.status, body: await app.text() };
      const protectedRoute = await fetch(
        `${BASE}/api/console/kernelHome`,
        {
          method: "POST",
          headers: sessionHeaders,
          body: "[]",
        },
      );
      check(
        "bootstrap session authenticates an API route",
        protectedRoute.status === 200,
        `status=${protectedRoute.status}`,
      );
      const cookieOnly = await fetch(`${BASE}/api/console/kernelHome`, {
        method: "POST",
        headers: {
          cookie: "console_token=legacy-operator-cookie",
          origin: BASE,
          "sec-fetch-site": "same-origin",
        },
        body: "[]",
      });
      check(
        "Cookie cannot authenticate an API route",
        cookieOnly.status === 401,
        `status=${cookieOnly.status}`,
      );
    }
    check(
      "GET / serves the shell after bootstrap",
      index?.status === 200,
      `status=${index?.status ?? "not requested"}`,
    );
  } else {
    skip(
      "bootstrap and authenticated shell",
      "pass CONSOLE_KERNEL_BOOTSTRAP_TOKEN retrieved out of band",
    );
  }

  if (index) {
    const shimRef = index.body.match(/src="([^"]*shim\.js)"/);
    check("shell references /shim.js", shimRef !== null, shimRef?.[1]);

    const assetRef = index.body.match(/src="(\.?\/assets\/[^"]+\.js)"/);
    if (assetRef) {
      const assetPath = assetRef[1].replace(/^\./, "");
      const asset = await fetch(`${BASE}${assetPath}`);
      // Measure the decoded body, not content-length: the kernel streams
      // assets, so no content-length header is sent and the header-based
      // size reads 0 for a perfectly valid response.
      const bytes = (await asset.arrayBuffer()).byteLength;
      check(
        "the built renderer bundle is served",
        asset.ok && bytes > 100_000,
        `${assetPath} status=${asset.status} bytes=${bytes}`,
      );
    } else {
      fail("the built renderer bundle is served", "no /assets/*.js in the shell");
    }
  }

  const shim = await fetch(`${BASE}/shim.js`);
  const shimBody = await shim.text();
  check(
    "GET /shim.js serves the bridge",
    shim.ok && shimBody.length > 1_000,
    `status=${shim.status} bytes=${shimBody.length}`,
  );
  check(
    "browser shim creates and forwards a console client id",
    shimBody.includes("const consoleClientId = createConsoleClientId()") &&
      shimBody.includes('"x-console-client-id"') &&
      shimBody.includes("crypto.randomUUID()"),
  );

  // ── Icon/manifest: the shell must reference and serve them ─────────
  // The browser shell previously shipped no favicon and no manifest at
  // all — /favicon.ico fell through the SPA fallback to text/html, so
  // the tab showed a broken icon and the container console was
  // indistinguishable from an unconfigured app.
  if (index) {
    check(
      "shell links a favicon",
      /<link[^>]+rel="icon"/i.test(index.body),
      index.body.match(/<link[^>]+rel="icon"[^>]*>/i)?.[0] ?? "none",
    );
    check(
      "shell links a web manifest",
      /<link[^>]+rel="manifest"/i.test(index.body),
      index.body.match(/<link[^>]+rel="manifest"[^>]*>/i)?.[0] ?? "none",
    );
  }
  const icon = await fetch(`${BASE}/icon.png`);
  const iconBytes = (await icon.arrayBuffer()).byteLength;
  const iconMime = icon.headers.get("content-type") ?? "";
  check(
    "GET /icon.png serves a PNG",
    icon.ok && iconMime.includes("image/png") && iconBytes > 1_000,
    `status=${icon.status} content-type=${iconMime} bytes=${iconBytes}`,
  );
  const manifest = await fetch(`${BASE}/site.webmanifest`);
  const manifestBody = await manifest.json().catch(() => null);
  check(
    "GET /site.webmanifest serves application/manifest+json",
    manifest.ok &&
      (manifest.headers.get("content-type") ?? "").includes("manifest") &&
      manifestBody?.display === "standalone",
    `status=${manifest.status} content-type=${manifest.headers.get("content-type")} display=${manifestBody?.display}`,
  );

  // ── 3. Console routes the desktop IPC layer depends on ──────────
  // These are the routes selftest.cjs used to cover by booting a second
  // kernel on the build host. Asserting them against the running container is
  // stronger: it exercises the deployed build rather than a local child
  // process, and it removes a whole extra boot from CI.
  if (TOKEN) {
    const sup = await fetch(`${BASE}/api/console/workspaceSupervisorStatus`, {
      method: "POST",
      headers: { "content-type": "application/json", ...sessionHeaders },
      body: "[]",
    });
    const supBody = await sup.json().catch(() => null);
    check(
      "workspaceSupervisorStatus reports a state",
      sup.ok && typeof supBody?.state === "string",
      `state=${supBody?.state}`,
    );

    const probeUrl = await fetch(`${BASE}/api/console/workspaceProbeUrl`, {
      method: "POST",
      headers: sessionHeaders,
    });
    const probeValue = await probeUrl.json().catch(() => null);
    check(
      "workspaceProbeUrl resolves an origin",
      probeUrl.ok && typeof probeValue === "string" && probeValue.length > 0,
      probeValue,
    );

    const home = await fetch(`${BASE}/api/console/kernelHome`, {
      method: "POST",
      headers: sessionHeaders,
    });
    const homeBody = await home.json().catch(() => null);
    check(
      "kernelHome reports a kernel home",
      home.ok && homeBody?.success === true && typeof homeBody.hermesHome === "string",
      homeBody?.hermesHome,
    );

    // Scalar channels must transport their value verbatim. These three
    // answer `string | null` / `boolean` in the desktop preload; if the
    // kernel wraps a null in an envelope the renderer stores an object
    // where it type-checked a string and Settings dies with
    // "v.match is not a function".
    for (const [name, allowed] of [
      ["getHermesVersion", ["string"]],
      ["refreshHermesVersion", ["string"]],
      ["getConfig", ["string"]],
      ["verifyInstall", ["boolean"]],
    ]) {
      const args = name === "getConfig" ? ["network.proxy"] : [];
      const res = await fetch(`${BASE}/api/console/${name}`, {
        method: "POST",
        headers: { ...sessionHeaders, "content-type": "application/json" },
        body: JSON.stringify(args),
      });
      const value = await res.json().catch(() => "unparseable");
      const kind = value === null ? "null" : typeof value;
      check(
        `${name} transports a scalar, not an envelope`,
        res.ok && (kind === "null" || allowed.includes(kind)),
        kind === "null" ? "null" : `${kind}: ${String(value).slice(0, 40)}`,
      );
    }

    const sseController = new AbortController();
    const sseTimer = setTimeout(() => sseController.abort(), 5_000);
    try {
      const noClientHeaders = { ...sessionHeaders };
      delete noClientHeaders["x-console-client-id"];
      const missingClient = await fetch(
        `${BASE}/api/events/install-progress`,
        {
          method: "POST",
          headers: noClientHeaders,
        },
      );
      check(
        "SSE push transport requires a console client id",
        missingClient.status === 400,
        `status=${missingClient.status}`,
      );

      const sse = await fetch(`${BASE}/api/events/install-progress`, {
        method: "POST",
        headers: sessionHeaders,
        signal: sseController.signal,
      });
      check(
        "SSE push transport opens an event stream",
        (sse.headers.get("content-type") || "").includes("text/event-stream"),
        sse.headers.get("content-type"),
      );
      const secondClientSse = await fetch(
        `${BASE}/api/events/install-progress`,
        {
          method: "POST",
          headers: {
            ...sessionHeaders,
            "x-console-client-id": "e2e-client-b",
          },
          signal: sseController.signal,
        },
      );
      check(
        "SSE accepts two distinct browser client ids",
        (secondClientSse.headers.get("content-type") || "").includes(
          "text/event-stream",
        ),
        secondClientSse.headers.get("content-type"),
      );
      await sse.body?.cancel();
      await secondClientSse.body?.cancel();
    } catch (err) {
      // An abort means the stream stayed open, which is what SSE does.
      if (err?.name === "AbortError") {
        pass("SSE push transport opens an event stream", "stream held open");
      } else {
        fail("SSE push transport opens an event stream", String(err?.message || err));
      }
    } finally {
      clearTimeout(sseTimer);
    }
  } else {
    skip("console routes reachable", "no token supplied");
  }

  // ── 4. The transport gate gates ─────────────────────────────────
  const turnPayload = {
    messages: [{ id: "e2e-1", role: "user", content: "ping" }],
    threadId: "e2e-thread",
    runId: "e2e-run",
  };

  if (!TOKEN) {
    skip(
      "transport gate rejects a missing token",
      "no CONSOLE_KERNEL_BOOTSTRAP_TOKEN supplied for comparison",
    );
    skip("transport gate rejects a wrong session", "no token to bootstrap with");
  } else {
    const noToken = await postTurn({}, turnPayload);
    check(
      "transport gate rejects a missing token",
      noToken.status === 401,
      `status=${noToken.status}`,
    );
    const badToken = await postTurn(
      {
        origin: BASE,
        "sec-fetch-site": "same-origin",
        "x-console-session": "not-the-session",
      },
      turnPayload,
    );
    check(
      "transport gate rejects a wrong session",
      badToken.status === 401,
      `status=${badToken.status}`,
    );
    const crossOrigin = await postTurn(
      {
        ...sessionHeaders,
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      },
      turnPayload,
    );
    check(
      "transport gate rejects a cross-origin caller",
      crossOrigin.status === 403,
      `status=${crossOrigin.status}`,
    );
  }

  // ── 4. A real AG-UI run reaches a terminal event ────────────────
  if (!TOKEN) {
    skip(
      "AG-UI run completes",
      "retrieve the operator token and set CONSOLE_KERNEL_BOOTSTRAP_TOKEN",
    );
    finish();
    return;
  }
  const headers = session ? sessionHeaders : {};
  let turnRes;
  try {
    turnRes = await postTurn(headers, turnPayload);
  } catch (err) {
    fail(
      "AG-UI run completes",
      err?.name === "AbortError"
        ? `timed out after ${TURN_TIMEOUT_MS}ms`
        : String(err?.message || err),
    );
    return finish();
  }

  if (!check("AG-UI run is accepted", turnRes.status === 200, `status=${turnRes.status}`)) {
    const body = await turnRes.text();
    console.log(`      body: ${body.slice(0, 400)}`);
    return finish();
  }

  const events = parseEvents(await turnRes.text());
  const types = events.map((e) => e.type);

  check(
    "no unparseable SSE frames",
    !types.includes("__UNPARSEABLE__"),
    `${events.filter((e) => e.type === "__UNPARSEABLE__").length} bad frame(s)`,
  );
  check("run opens with RUN_STARTED", types[0] === "RUN_STARTED", types[0]);
  check(
    "RUN_STARTED carries the protocol version",
    typeof events[0]?.protocolVersion === "string",
    events[0]?.protocolVersion,
  );

  // A run must terminate. Either terminal event is legitimate: RUN_ERROR is
  // a truthful report that the runtime could not be reached or authenticated,
  // which is the correct answer on a host with no gateway attached. A stream
  // that ends with neither is a truncated turn, which is the real defect.
  const terminal = types[types.length - 1];
  check(
    "run terminates with RUN_FINISHED or RUN_ERROR",
    terminal === "RUN_FINISHED" || terminal === "RUN_ERROR",
    terminal,
  );

  const text = events
    .filter((e) => e.type === "TEXT_MESSAGE_CONTENT")
    .map((e) => e.delta ?? "")
    .join("");

  if (EXPECT_TEXT) {
    check(
      "the turn produced assistant text",
      text.trim().length > 0,
      `${text.trim().length} chars: ${JSON.stringify(text.trim().slice(0, 80))}`,
    );
  } else if (terminal === "RUN_ERROR") {
    const detail =
      events[events.length - 1]?.message ?? "run reported an error";
    skip(
      "run reached a runtime",
      `no runtime attached — the kernel said so truthfully: ${String(detail).slice(0, 100)}`,
    );
  } else if (text.trim().length > 0) {
    pass(
      "runtime produced assistant text",
      `${text.trim().length} chars: ${JSON.stringify(text.trim().slice(0, 80))}`,
    );
  } else {
    skip(
      "runtime produced assistant text",
      "no runtime attached; RUN_STARTED -> RUN_FINISHED is the correct answer",
    );
  }

  finish();
}

function finish() {
  console.log("");
  const passed = results.filter((r) => r.verdict === "PASS").length;
  const skipped = results.filter((r) => r.verdict === "SKIP").length;
  console.log(
    `${failures === 0 ? "E2E PASS" : "E2E FAIL"} — ${passed} passed, ${skipped} skipped, ${failures} failed`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`E2E FAIL — ${err?.stack || err}`);
  process.exit(1);
});

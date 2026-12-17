// C0 live selftest: boot the kernel, hit /health + one real route
// (the probe route against a stub, then the supervisor status route
// which is safe-by-default), verify shapes, shut down.
//
// Run from agent-desktop/: node console-backend/selftest.cjs
// (tsx is available as a devDependency of the repo's toolchain; this
// script shells out to it.)

const { spawn } = require("child_process");
const path = require("path");
const { pathToFileURL } = require("url");
const { resolve } = path;

const agentDir = path.resolve(__dirname, "..");
const PORT = 6799;
const BASE = `http://127.0.0.1:${PORT}`;
// The kernel always gates /api/* with a token: an unset V2 bootstrap value
// still yields a random per-boot token, so an unauthenticated client gets 401.
// The selftest owns the child's environment, so it sets a known V2 value and
// presents it.
const TOKEN = "selftest-token";
let AUTH = {};

function fail(msg) {
  console.error(`SELFTEST FAIL — ${msg}`);
  stopChild();
  process.exit(1);
}

// 1. Boot the kernel as a real child proc. Node 24 natively strips
// TS types (--experimental-strip-types) — no tsx/esbuild loader needed
// for this import-free module family. The resolve-ts loader rewrites
// the repo's extensionless TS imports (Bundler-conventional) to .ts
// siblings so the untouched sources boot under native Node ESM.
const child = spawn(
  process.execPath,
  [
    "--experimental-strip-types",
    "--import",
    // Resolve the loader from this file's own directory. The previous value
    // was an absolute path from the author's machine, so the script could
    // only ever run on one checkout.
    pathToFileURL(resolve(__dirname, "register-loader.mjs")).href,
    "console-backend/server.ts",
  ],
  {
    cwd: agentDir,
    env: {
      ...process.env,
      CONSOLE_KERNEL_PORT: String(PORT),
      CONSOLE_KERNEL_BOOTSTRAP_TOKEN: TOKEN,
      CONSOLE_KERNEL_TOKEN_FILE: "",
      FOUNDRY_MCP_PORT: "6798",
      FOUNDRY_MCP_ADVERTISED_PORT: "6798",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  },
);
let log = "";
child.stdout.on("data", (d) => (log += d));
child.stderr.on("data", (d) => (log += d));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** @returns {void} */
function stopChild() {
  child.kill();
  child.stdout?.destroy();
  child.stderr?.destroy();
}

async function waitForHealth(tries = 120) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch {
      /* not up yet */
    }
    await wait(250);
  }
  fail(`kernel did not become healthy — log:\n${log}`);
}

(async () => {
  const health = await waitForHealth();
  if (health.status !== "ok") fail(`health status: ${JSON.stringify(health)}`);
  // Phase A: 17 hand seeds + the generic bridge (every desktop IPC
  // channel from dispatch-table.json). Floor, not exact count — the
  // bridge grows with the desktop surface.
  if (health.capabilities < 290) {
    fail(
      `expected >=290 capabilities (17 seeds + generic bridge), got ${health.capabilities}`,
    );
  }
  console.log(`PASS /health — ${health.capabilities} capabilities registered`);

  // 2. The renderer redirects missing sessions to a standalone sign-in page.
  const shellRes = await fetch(`${BASE}/`);
  const shell = await shellRes.text();
  const loginRes = await fetch(`${BASE}/sign-in`);
  const login = await loginRes.text();
  if (
    !loginRes.ok ||
    !login.includes('id="console-token"') ||
    login.includes(TOKEN) ||
    loginRes.headers.get("set-cookie") !==
      "console_token=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/"
  ) {
    fail("anonymous root load was not a secret-free login page");
  }
  if (
    !shellRes.ok ||
    !shell.includes("/console-prelude.js") ||
    !shell.includes('/shim.js') ||
    shellRes.headers.get("set-cookie") !==
      "console_token=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/"
  ) {
    fail("anonymous shell load did not contain the session prelude");
  }
  const preludeRes = await fetch(`${BASE}/console-prelude.js`);
  const prelude = await preludeRes.text();
  if (
    !preludeRes.ok ||
    !prelude.includes('location.replace("/sign-in")') ||
    prelude.includes(TOKEN)
  ) {
    fail("session prelude was not secret-free and redirecting");
  }
  const badBootstrap = await fetch(`${BASE}/api/console/bootstrap`, {
    method: "POST",
    headers: {
      origin: BASE,
      "sec-fetch-site": "same-origin",
      "x-console-token": "not-the-token",
    },
  });
  if (badBootstrap.status !== 401 || badBootstrap.headers.get("set-cookie")) {
    fail(`wrong bootstrap token returned HTTP ${badBootstrap.status}`);
  }
  console.log("PASS anonymous login page and bootstrap rejection");

  // 3. Exact same-origin bootstrap creates an opaque, expiring browser
  // session. The operator credential is never accepted on protected routes.
  const bootstrap = await fetch(`${BASE}/api/console/bootstrap`, {
    method: "POST",
    headers: {
      origin: BASE,
      "sec-fetch-site": "same-origin",
      "x-console-token": TOKEN,
    },
  });
  const session = await bootstrap.json();
  if (
    bootstrap.status !== 200 ||
    bootstrap.headers.get("set-cookie") ||
    typeof session?.sessionToken !== "string" ||
    session.sessionToken.length < 32 ||
    !Number.isFinite(session.expiresAt)
  ) {
    fail(`valid bootstrap returned HTTP ${bootstrap.status}`);
  }
  AUTH = {
    origin: BASE,
    "sec-fetch-site": "same-origin",
    "x-console-session": session.sessionToken,
    "x-console-client-id": "selftest-client",
  };
  const sessionRoute = await fetch(`${BASE}/api/console/kernelHome`, {
    method: "POST",
    headers: AUTH,
    body: "[]",
  });
  if (!sessionRoute.ok) {
    fail(`bootstrap session returned HTTP ${sessionRoute.status}`);
  }
  const cookieRoute = await fetch(`${BASE}/api/console/kernelHome`, {
    method: "POST",
    headers: {
      cookie: "console_token=legacy-operator-cookie",
      origin: BASE,
      "sec-fetch-site": "same-origin",
    },
    body: "[]",
  });
  if (cookieRoute.status !== 401) {
    fail(`legacy cookie returned HTTP ${cookieRoute.status}`);
  }
  console.log("PASS bootstrap session authenticates protected routes");

  // 4. Supervisor status (safe-by-default: no CLI touched, no spawn).
  const supRes = await fetch(`${BASE}/api/console/workspaceSupervisorStatus`, {
    method: "POST",
    headers: AUTH,
    body: "[]",
  });
  const sup = await supRes.json();
  if (!supRes.ok || typeof sup.state !== "string") {
    fail(
      `supervisor status unexpected: HTTP ${supRes.status} ${JSON.stringify(sup)}`,
    );
  }
  console.log(`PASS workspaceSupervisorStatus — ${JSON.stringify(sup.state)}`);

  // 5. workspaceProbeUrl — pure function route.
  const urlRes = await fetch(`${BASE}/api/console/workspaceProbeUrl`, {
    method: "POST",
    headers: AUTH,
  });
  const url = await urlRes.json();
  if (url !== "http://127.0.0.1:6767") {
    fail(`workspaceProbeUrl returned ${url}`);
  }
  console.log("PASS workspaceProbeUrl — loopback default");

  // 6. kernelHome (C1) — homer resolution served by the kernel.
  const homeRes = await fetch(`${BASE}/api/console/kernelHome`, {
    method: "POST",
    headers: AUTH,
  });
  const home = await homeRes.json();
  if (
    !home.success ||
    typeof home.hermesHome !== "string" ||
    !home.hermesHome
  ) {
    fail(`kernelHome unexpected: ${JSON.stringify(home)}`);
  }
  console.log(`PASS kernelHome — ${home.hermesHome}`);

  // 7. SSE push transport (Phase A): /api/events/<channel> must open
  // an event stream. The emit path (emitKernelEvent → sink.response.write) is
  // the same code the chat/progress handlers use.
  const sse = await fetch(`${BASE}/api/events/install-progress`, {
    method: "POST",
    headers: AUTH,
  });
  const ct = sse.headers.get("content-type") ?? "";
  if (!ct.includes("text/event-stream")) {
    fail(`SSE endpoint content-type: ${ct}`);
  }
  await sse.body?.cancel();
  console.log("PASS SSE transport — /api/events/<channel> opens event stream");

  stopChild();
  // Windows teardown: destroying the stdio pipes BEFORE the exit avoids
  // the libuv "UV_HANDLE_CLOSING" assertion when the child is killed
  // mid-read (assertion fires after all PASS lines — cosmetic, but it
  // flips the task exit code to 1).
  await wait(200);
  console.log("SELFTEST PASS — kernel boots, routes serve, shapes correct");
  process.exit(0);
})().catch((err) => {
  console.error(`SELFTEST FAIL — ${err}`);
  stopChild();
  process.exit(1);
});

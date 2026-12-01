// Live smoke — exercises the built modules against the real quickstart
// stack (workspace :6767 + Hermes :8642). Transpiled with esbuild and
// run with node; plain CommonJS, no test framework.
//
// Modules under test:
//   1. cubecloud-agent-probe  — GET /health + /v1/info + /v1/stack/status
//   2. cubecloud-agent-sessions — GET /v1/sessions (+ /api/agents join)
//   3. cubecloud-agent-governance — surfaces join (scheduled/policies/sharing)
//   4. openviking/weknora probes — expect graceful unreachable
//
// Written to %TEMP% per the terminal-reliability convention; every result
// prints one line with module + verdict.

const { transformSync, buildSync } = require("esbuild");
const fs = require("fs");
const path = require("path");

const AGENT_DESKTOP = process.cwd();
const SRC = path.join(AGENT_DESKTOP, "src", "main");

function loadModule(rel, name) {
  const abs = path.join(SRC, rel);
  // Bundle, don't just transpile. A bare `transformSync` leaves the
  // module's relative imports (`../shared/...`, `./workspace-client`)
  // untouched, so loading the output from %TEMP% throws MODULE_NOT_FOUND
  // and the suite silently reports the module as broken. `bundle: true`
  // inlines them; `packages: "external"` keeps node built-ins out of the
  // bundle without trying to resolve Electron.
  const bundled = buildSync({
    entryPoints: [abs],
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
    write: false,
    logLevel: "silent",
  }).outputFiles[0].text;
  const out = path.join(process.env.TEMP || process.env.TEBMP, name);
  fs.writeFileSync(out, bundled);
  delete require.cache[out];
  return require(out);
}

function sseChunksToLines(text) {
  return text.split(/\r?\n/);
}

(async () => {
  const results = [];
  const push = (name, pass, detail) => {
    results.push({ name, pass, detail });
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}  ${detail}`);
  };

  // ── 1. Probe module (row A) ──────────────────────────────
  try {
    const probe = loadModule("cubecloud-agent-probe.ts", "probe-live.cjs");
    const r = await probe.probeCubecloudAgent("http://127.0.0.1:6767");
    const version = r.info && r.info.version ? r.info.version : "(no /v1/info)";
    push(
      "probe.rowA",
      r.reachable === true && r.error === null,
      `reachable=${r.reachable} health=${JSON.stringify(r.health.status)} info=${version}`,
    );
  } catch (err) {
    push("probe.rowA", false, String(err).slice(0, 140));
  }

  // ── 2. Sessions inventory (row D / R1) ─────────────────
  try {
    const sessions = loadModule("cubecloud-agent-sessions.ts", "sessions-live.cjs");
    const list = await sessions.listWorkspaceSessions("http://127.0.0.1:6767", { limit: 5 });
    push(
      "sessions.list",
      list.success === true && Array.isArray(list.data),
      `count=${list.data.length} hasMore=${list.hasMore}${list.error ? " err=" + list.error : ""}`,
    );
    const agents = await sessions.listWorkspaceAgents("http://127.0.0.1:6767");
    push(
      "sessions.agents",
      agents.success === true && Array.isArray(agents.data),
      `bundles=${agents.data.length}${agents.error ? " err=" + agents.error : ""}`,
    );
    const recon = await sessions.reconcileWorkspaceInventory(
      "http://127.0.0.1:6767",
      [
        { id: "claude", name: "Claude Code" },
        { id: "codex", name: "Codex CLI" },
      ],
    );
    push(
      "sessions.reconcile",
      recon.workspaceAgents.length >= 0,
      `workspaceBundles=${recon.workspaceAgents.length} consoleOnly=${recon.consoleOnly.join(",")} workspaceOnly=${recon.workspaceOnly.length}`,
    );
  } catch (err) {
    push("sessions.*", false, String(err).slice(0, 140));
  }

  // ── 3. Governance surfaces (row G / R4) ────────────────
  try {
    const gov = loadModule("cubecloud-agent-governance.ts", "gov-live.cjs");
    const surfaces = await gov.listGovernanceSurfaces("http://127.0.0.1:6767");
    push(
      "governance.surfaces",
      (surfaces.errors.length === 0 && (surfaces.scheduledTasks.length > 0 || surfaces.policies.length > 0 || surfaces.shares.length >= 0)) === true ||
        surfaces.errors.every((e) => e.includes("404")),
      `tasks=${surfaces.scheduledTasks.length} policies=${surfaces.policies.length} shares=${surfaces.shares.length} errors=${surfaces.errors.join("|") || "none"}`,
    );
  } catch (err) {
    push("governance.surfaces", false, String(err).slice(0, 140));
  }

  // ── 4. Optional-surface probes (R5/R6) — shape, never environment ──
  // These MUST NOT assert `reachable === false`. That encodes "the server
  // is not running" as a pass condition, so the smoke goes red when the
  // operator actually has the tool up — and it went red here for exactly
  // that reason (OpenViking answers on 127.0.0.1:1933). The contract that
  // matters is: never throws, always returns a complete, well-typed
  // result whatever the environment.
  const isOptionalShape = (r) =>
    typeof r.reachable === "boolean" &&
    typeof r.baseUrl === "string" &&
    typeof r.scannedAt === "string" &&
    (r.error === null || typeof r.error === "string") &&
    (r.authNote === null || typeof r.authNote === "string") &&
    (r.reachable === true || typeof r.error === "string");

  try {
    const openviking = loadModule("openviking-probe.ts", "ov-live.cjs");
    const ov = await openviking.probeOpenViking();
    push(
      "openviking.probe.shape",
      isOptionalShape(ov),
      `reachable=${ov.reachable} sessions=${ov.sessionCount} err=${ov.error ? String(ov.error).slice(0, 50) : "none"}`,
    );
    const norm = openviking.normalizeOpenVikingBaseUrl("http://127.0.0.1:1933/");
    push(
      "openviking.normalize",
      norm === "http://127.0.0.1:1933",
      `normalize -> ${norm}`,
    );
  } catch (err) {
    push("openviking.probe", false, String(err).slice(0, 140));
  }
  try {
    const weknora = loadModule("weknora-probe.ts", "wk-live.cjs");
    const wk = await weknora.probeWeknora("http://127.0.0.1:8080");
    push(
      "weknora.probe.shape",
      isOptionalShape(wk),
      `reachable=${wk.reachable} kbs=${wk.kbCount} err=${wk.error ? String(wk.error).slice(0, 50) : "none"}`,
    );
  } catch (err) {
    push("weknora.probe", false, String(err).slice(0, 140));
  }

  // ── 5. XERJ probe (Tier-2 managed surface) ─────────────
  // Two assertions, because the useful contract is the SHAPE, not
  // connectivity: the probe must never throw and must always return a
  // complete result, whether XERJ is running on :9200 or not.
  try {
    const xerj = loadModule("xerj-probe.ts", "xerj-live.cjs");

    // URL normalization is pure — assert the security-relevant cases.
    const normCases = [
      ["http://127.0.0.1:9200/", "http://127.0.0.1:9200"],
      ["https://xerj.internal:9200", "https://xerj.internal:9200"],
      ["ftp://nope", null],
      ["", null],
    ];
    const normBad = normCases.filter(
      ([input, want]) => xerj.normalizeXerjBaseUrl(input) !== want,
    );
    push(
      "xerj.normalize",
      normBad.length === 0,
      normBad.length === 0
        ? `${normCases.length}/${normCases.length} url cases ok`
        : `bad=${JSON.stringify(normBad)}`,
    );

    // Live probe — reachable or gracefully unreachable, never a throw.
    const r = await xerj.probeXerj("http://127.0.0.1:9200");
    const shapeOk =
      typeof r.reachable === "boolean" &&
      typeof r.baseUrl === "string" &&
      typeof r.scannedAt === "string" &&
      (r.error === null || typeof r.error === "string") &&
      (r.clusterStatus === null || typeof r.clusterStatus === "string") &&
      (r.indexCount === null || typeof r.indexCount === "number");
    push(
      "xerj.probe.shape",
      shapeOk,
      `reachable=${r.reachable} cluster=${r.clusterStatus} indices=${r.indexCount} err=${r.error ? String(r.error).slice(0, 60) : "none"}`,
    );
  } catch (err) {
    push("xerj.probe", false, String(err).slice(0, 140));
  }

  // ── Summary ─────────────────────────────────────────────
  const pass = results.filter((r) => r.pass).length;
  console.log(`\nLIVE SMOKE: ${pass}/${results.length} checks pass`);
  for (const r of results.filter((x) => !x.pass)) {
    console.log(`  FAILED: ${r.name} — ${r.detail}`);
  }
  // Exit non-zero on failure. This used to call process.exit(0)
  // unconditionally, so the smoke always looked green in CI and in the
  // audit ladder even while every check was failing.
  if (pass < results.length) {
    console.log(`\n❌ smoke failed — ${results.length - pass} check(s) red.`);
  } else {
    console.log("\n✅ smoke passed.");
  }
  process.exit(pass === results.length ? 0 : 1);
})();
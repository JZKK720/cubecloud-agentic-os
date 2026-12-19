#!/usr/bin/env node
// Operator entry point for the edgeless console kiosk lane (compose.kiosk.yaml).
//
// Supported commands:
//
//   node scripts/console-kiosk.cjs up core|full [compose args]
//   node scripts/console-kiosk.cjs status
//   node scripts/console-kiosk.cjs down
//
// `up` requires the matching console stack project to be running first: the
// kiosk is a viewer, not a supervisor. The kiosk lives in its own Compose
// project (`cc-kiosk`) so it never disturbs the stack orchestrator's exact
// service-set readiness checks.
//
// Per console mode the script supplies:
//
//   core -> network cc_default,               upstream console-backend:6770
//   full -> network cubecloud-stack_default,  upstream pod:6770
//
// (In full mode the console shares the `pod` network namespace, so `pod` is
// the DNS name that reaches it.)

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const WINDOWS_DOCKER_PATH =
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
const KIOSK_FILE = path.join(REPO_ROOT, "compose.kiosk.yaml");
const PROJECT = "cc-kiosk";

const MODES = {
  core: {
    project: "cc",
    network: "cc_default",
    upstreamHost: "console-backend",
  },
  full: {
    project: "cubecloud-stack",
    network: "cubecloud-stack_default",
    upstreamHost: "pod",
  },
};

const ALLOWED_ACTIONS = new Set(["up", "down", "ps"]);

function usage() {
  return [
    "Usage: node scripts/console-kiosk.cjs <up core|full|down|status> [compose args]",
    "",
    "  up core|full   start the kiosk against the running console stack",
    "  down           stop and remove the kiosk container",
    "  status         show the kiosk project state",
  ].join("\n");
}

function parseCli(args) {
  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    return { action: "help", mode: null, passthrough: [] };
  }
  const action = args[0];
  if (action === "status") {
    if (args.length > 1) throw new Error("status does not accept arguments");
    return { action, mode: null, passthrough: [] };
  }
  if (action === "down") {
    return { action, mode: null, passthrough: args.slice(1) };
  }
  if (action !== "up") {
    throw new Error(usage());
  }
  const mode = args[1];
  if (!mode || !Object.prototype.hasOwnProperty.call(MODES, mode)) {
    throw new Error("up mode must be core or full");
  }
  return { action, mode, passthrough: args.slice(2) };
}

function assertNoVolumeDeletion(extra) {
  const destructive = extra.find(
    (part) =>
      part === "-v" ||
      part.startsWith("-v=") ||
      part === "--volumes" ||
      part.startsWith("--volumes="),
  );
  if (destructive) {
    throw new Error("Compose volume deletion is not supported");
  }
}

function composeArgs(mode, action, extra = []) {
  if (!Object.prototype.hasOwnProperty.call(MODES, mode)) {
    throw new Error("mode must be core or full");
  }
  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error(`unsupported Compose action: ${String(action)}`);
  }
  if (!Array.isArray(extra) || !extra.every((part) => typeof part === "string")) {
    throw new Error("Compose extra arguments must be a string array");
  }
  assertNoVolumeDeletion(extra);
  return ["compose", "-p", PROJECT, "-f", KIOSK_FILE, action, ...extra];
}

function dockerRun(argv, { capture = false, env } = {}) {
  const options = {
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    cwd: REPO_ROOT,
    env: env ?? process.env,
  };
  const candidates =
    process.platform === "win32" ? ["docker", WINDOWS_DOCKER_PATH] : ["docker"];
  for (const candidate of candidates) {
    try {
      const result = spawnSync(candidate, argv, options);
      if (
        candidate === "docker" &&
        process.platform === "win32" &&
        (result.error?.code === "ENOENT" || result.error?.code === "EACCES")
      ) {
        continue;
      }
      return result;
    } catch (error) {
      return { status: null, error, stdout: "", stderr: "" };
    }
  }
  return { status: 1, stdout: "", stderr: "docker not found" };
}

function runningProjects() {
  const result = dockerRun(
    ["compose", "ls", "--all", "--format", "json"],
    { capture: true },
  );
  if (result.status !== 0) return [];
  const text = String(result.stdout ?? "").trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows
      .filter((row) => /running/i.test(String(row.Status ?? "")))
      .map((row) => row.Name);
  } catch {
    return [];
  }
}

/** Environment that binds the kiosk to the right stack network + upstream. */
function kioskEnv(mode) {
  const descriptor = MODES[mode];
  return {
    ...process.env,
    KIOSK_NETWORK: descriptor.network,
    KIOSK_UPSTREAM_HOST: descriptor.upstreamHost,
    // Helix Foundry's UI service exists only in the full stack; the console
    // opens http://localhost:3900 and the kiosk forwards that loopback port.
    KIOSK_FOUNDRY_UPSTREAM: mode === "full" ? "site" : "",
  };
}

/** The mode whose stack network exists; used for `down`/`status`. */
function resolveModeForLifecycle() {
  const active = runningProjects();
  if (active.includes(MODES.full.project)) return "full";
  return "core";
}

function execute(parsed) {
  if (parsed.action === "help") {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  if (parsed.action === "status") {
    const mode = resolveModeForLifecycle();
    const result = dockerRun(composeArgs(mode, "ps"), {
      env: kioskEnv(mode),
    });
    return result.status ?? 1;
  }
  if (parsed.action === "down") {
    const extra = parsed.passthrough;
    assertNoVolumeDeletion(extra);
    const mode = resolveModeForLifecycle();
    const result = dockerRun(composeArgs(mode, "down", extra), {
      env: kioskEnv(mode),
    });
    return result.status ?? 1;
  }
  // up
  const descriptor = MODES[parsed.mode];
  if (!runningProjects().includes(descriptor.project)) {
    process.stderr.write(
      `[kiosk] console stack project '${descriptor.project}' is not running. ` +
        `Start it first: npm run stack:${parsed.mode}\n`,
    );
    return 1;
  }
  const result = dockerRun(
    composeArgs(parsed.mode, "up", ["-d", ...parsed.passthrough]),
    { env: kioskEnv(parsed.mode) },
  );
  if ((result.status ?? 1) !== 0) return result.status ?? 1;
  process.stdout.write(
    `[kiosk] noVNC: http://127.0.0.1:${process.env.KIOSK_NOVNC_PORT || "6080"}\n`,
  );
  return 0;
}

if (require.main === module) {
  try {
    const code = execute(parseCli(process.argv.slice(2)));
    process.exit(code);
  } catch (error) {
    process.stderr.write(`[kiosk] ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}

module.exports = {
  MODES,
  PROJECT,
  KIOSK_FILE,
  parseCli,
  composeArgs,
  kioskEnv,
  usage,
};
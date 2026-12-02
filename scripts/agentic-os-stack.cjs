#!/usr/bin/env node
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const CANONICAL_CONSOLE_VOLUME = "cc_console-data";
const CANONICAL_FOUNDRY_VOLUMES = [
  "cubecloud-foundry_secrets",
  "cubecloud-foundry_work",
  "cubecloud-foundry_storage",
  "cubecloud-foundry_mysql",
  "cubecloud-foundry_helix",
];
const LEGACY_FULL_APP_VOLUMES = [
  "cubecloud-stack_console-data",
  "cubecloud-stack_secrets",
  "cubecloud-stack_work",
  "cubecloud-stack_storage",
  "cubecloud-stack_mysql",
  "cubecloud-stack_helix",
];
const MODES = {
  core: {
    project: "cc",
    files: [
      path.join(REPO_ROOT, "compose.console.yaml"),
      path.join(REPO_ROOT, "compose.observability.yaml"),
    ],
  },
  full: {
    project: "cubecloud-stack",
    files: [
      path.join(REPO_ROOT, "compose.stack.yaml"),
      path.join(REPO_ROOT, "compose.observability.yaml"),
    ],
  },
  standaloneFoundry: {
    project: "cubecloud-foundry",
    files: [
      path.join(
        REPO_ROOT,
        "agent-desktop",
        "resources",
        "foundry",
        "compose.yaml",
      ),
    ],
  },
};
const COMPOSE_ACTIONS = new Set(["up", "down", "ps", "exec"]);

function usage() {
  return [
    "Usage: node scripts/agentic-os-stack.cjs <action> [core|full]",
    "Actions: up, down, status",
  ].join("\n");
}

function parseCli(args) {
  const action = args[0];
  const mode = args[1] ?? null;
  if (action === "status") {
    if (mode !== null) throw new Error("status does not accept a mode");
    return { action, mode: null };
  }
  if (!["up", "down"].includes(action)) {
    throw new Error(usage());
  }
  if (action === "down" && mode === null) {
    return { action, mode: null };
  }
  if (!["core", "full"].includes(mode)) throw new Error(usage());
  return { action, mode };
}

function planVolumes(volumeNames) {
  const existing = new Set(volumeNames);
  const legacyPresent = LEGACY_FULL_APP_VOLUMES.filter((volume) =>
    existing.has(volume),
  );
  if (legacyPresent.length > 0) {
    return {
      ok: false,
      error: "legacy full application volumes are present",
      present: legacyPresent,
    };
  }

  const foundryPresent = CANONICAL_FOUNDRY_VOLUMES.filter((volume) =>
    existing.has(volume),
  );
  const missingFoundry = CANONICAL_FOUNDRY_VOLUMES.filter(
    (volume) => !existing.has(volume),
  );
  if (
    foundryPresent.length > 0 &&
    foundryPresent.length < CANONICAL_FOUNDRY_VOLUMES.length
  ) {
    return {
      ok: false,
      error: "partial canonical Foundry volume family",
      present: foundryPresent,
      missing: missingFoundry,
    };
  }

  const create = [];
  if (!existing.has(CANONICAL_CONSOLE_VOLUME)) {
    create.push(CANONICAL_CONSOLE_VOLUME);
  }
  if (foundryPresent.length === 0) {
    create.push(...CANONICAL_FOUNDRY_VOLUMES);
  }
  return { ok: true, create };
}

function planSwitch(runningProjects, requestedMode) {
  if (!["core", "full"].includes(requestedMode)) {
    return { ok: false, error: "requested mode must be core or full" };
  }

  const running = new Set(runningProjects);
  const coreRunning = running.has("cc");
  const fullRunning = running.has("cubecloud-stack");
  if (coreRunning && fullRunning) {
    return { ok: false, error: "core and full modes are both running" };
  }

  const previousMode = coreRunning ? "core" : fullRunning ? "full" : null;
  const stopProjects =
    previousMode && previousMode !== requestedMode
      ? [previousMode === "core" ? "cc" : "cubecloud-stack"]
      : [];
  stopProjects.push("cubecloud-foundry");
  return { ok: true, previousMode, stopProjects };
}

function composeArgs(project, action, extra = []) {
  if (!Object.prototype.hasOwnProperty.call(MODES, project)) {
    throw new Error(`unknown Compose project: ${String(project)}`);
  }
  if (!COMPOSE_ACTIONS.has(action)) {
    throw new Error(`unsupported Compose action: ${String(action)}`);
  }
  if (!Array.isArray(extra) || !extra.every((part) => typeof part === "string")) {
    throw new Error("Compose extra arguments must be a string array");
  }
  if (
    extra.some(
      (part) =>
        part === "-v" ||
        part.startsWith("-v=") ||
        part === "--volumes" ||
        part.startsWith("--volumes="),
    )
  ) {
    throw new Error("Compose volume deletion is not supported");
  }

  const descriptor = MODES[project];
  const args = ["compose", "-p", descriptor.project];
  for (const file of descriptor.files) {
    args.push("-f", file);
  }
  args.push(action, ...extra);
  return args;
}

async function main() {
  const parsed = parseCli(process.argv.slice(2));
  console.log(JSON.stringify(parsed));
  return 0;
}

module.exports = {
  parseCli,
  usage,
  REPO_ROOT,
  CANONICAL_CONSOLE_VOLUME,
  CANONICAL_FOUNDRY_VOLUMES,
  LEGACY_FULL_APP_VOLUMES,
  MODES,
  planVolumes,
  planSwitch,
  composeArgs,
};
if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`[stack] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}

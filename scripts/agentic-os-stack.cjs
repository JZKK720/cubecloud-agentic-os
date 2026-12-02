#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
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
const KNOWN_PROJECTS = new Map(
  Object.entries(MODES).map(([mode, descriptor]) => [descriptor.project, mode]),
);
const CANONICAL_VOLUMES = new Set([
  CANONICAL_CONSOLE_VOLUME,
  ...CANONICAL_FOUNDRY_VOLUMES,
]);

function usage() {
  return [
    "Usage: node scripts/agentic-os-stack.cjs <action> [core|full|all]",
    "Actions: up core|full, down [core|full|all], status",
  ].join("\n");
}

function parseCli(args) {
  if (
    args.length === 1 &&
    (args[0] === "--help" || args[0] === "-h")
  ) {
    return { action: "help", mode: null };
  }
  const action = args[0];
  const mode = args[1] ?? null;
  if (args.length > 2) throw new Error(usage());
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
  if (action === "down" && mode === "all") {
    return { action, mode };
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

function dockerRun(argv, { capture = false } = {}) {
  const stdio = capture ? ["ignore", "pipe", "pipe"] : "inherit";
  return spawnSync("docker", argv, { stdio, cwd: REPO_ROOT });
}

function outputText(value) {
  if (value === undefined || value === null) return "";
  return Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
}

function resolveMode(projectOrMode) {
  if (Object.prototype.hasOwnProperty.call(MODES, projectOrMode)) {
    return projectOrMode;
  }
  if (KNOWN_PROJECTS.has(projectOrMode)) {
    return KNOWN_PROJECTS.get(projectOrMode);
  }
  throw new Error(`unknown Compose project: ${String(projectOrMode)}`);
}

function parseComposeProjects(stdout) {
  const text = outputText(stdout).trim();
  if (text === "") return [];

  let records;
  try {
    records = JSON.parse(text);
  } catch {
    records = text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  }
  if (!Array.isArray(records)) records = [records];

  const projects = [];
  for (const record of records) {
    if (record === null || typeof record !== "object") {
      throw new Error("Docker Compose returned invalid project data");
    }
    const project = record.Name ?? record.name;
    const status = record.Status ?? record.status;
    if (
      typeof project !== "string" ||
      !KNOWN_PROJECTS.has(project) ||
      (typeof status === "string" &&
        !status.toLowerCase().includes("running"))
    ) {
      continue;
    }
    if (!projects.includes(project)) projects.push(project);
  }
  return projects;
}

function createOperator({
  run = dockerRun,
  sleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  fetch = globalThis.fetch,
  write = (text) => process.stdout.write(text),
} = {}) {
  if (typeof run !== "function") throw new Error("run must be a function");
  if (typeof sleep !== "function") throw new Error("sleep must be a function");
  if (typeof fetch !== "function") {
    throw new Error("fetch must be a function");
  }
  if (typeof write !== "function") throw new Error("write must be a function");

  function runChecked(argv, { capture = false, label = "Docker" } = {}) {
    const result = run(argv, { capture });
    if (
      result &&
      typeof result === "object" &&
      "then" in result &&
      typeof result.then === "function"
    ) {
      throw new Error(`${label} runner must be synchronous`);
    }
    if (result?.error instanceof Error) {
      throw new Error(`${label} failed: ${result.error.message}`);
    }
    const status =
      typeof result === "number"
        ? result
        : result === null || result === undefined
          ? 0
          : result.status ?? 0;
    if (status !== 0) {
      const detail = result && outputText(result.stderr).trim();
      throw new Error(
        detail ? `${label} failed: ${detail}` : `${label} failed with ${status}`,
      );
    }
    return result ?? { status: 0 };
  }

  function listVolumeNames() {
    const result = runChecked(
      ["volume", "ls", "--format", "{{.Name}}"],
      { capture: true, label: "Docker volume listing" },
    );
    return outputText(result.stdout)
      .split(/\r?\n/)
      .map((name) => name.trim())
      .filter((name) => name !== "");
  }

  function ensureVolumes(plan) {
    if (!plan || plan.ok !== true) {
      throw new Error(plan?.error ?? "invalid volume plan");
    }
    if (
      !Array.isArray(plan.create) ||
      !plan.create.every(
        (name) => typeof name === "string" && CANONICAL_VOLUMES.has(name),
      )
    ) {
      throw new Error("volume plan contains a non-canonical volume");
    }
    for (const volume of plan.create) {
      runChecked(["volume", "create", volume], {
        label: `Docker volume ${volume}`,
      });
    }
  }

  function activeProjects() {
    const result = runChecked(
      ["compose", "ls", "--format", "json"],
      { capture: true, label: "Docker Compose project listing" },
    );
    return parseComposeProjects(result.stdout);
  }

  function stopProject(project) {
    const mode = resolveMode(project);
    runChecked(composeArgs(mode, "down"), {
      label: `Docker Compose stop for ${MODES[mode].project}`,
    });
  }

  function startMode(mode) {
    const resolvedMode = resolveMode(mode);
    runChecked(composeArgs(resolvedMode, "up", ["-d", "--wait"]), {
      label: `Docker Compose start for ${MODES[resolvedMode].project}`,
    });
  }

  async function withRollback(previousProjects, targetMode, transition) {
    try {
      return await transition();
    } catch (transitionError) {
      const rollbackErrors = [];
      try {
        stopProject(targetMode);
      } catch (error) {
        rollbackErrors.push(
          error instanceof Error ? error.message : String(error),
        );
      }
      for (const project of new Set(previousProjects)) {
        try {
          startMode(project);
        } catch (error) {
          rollbackErrors.push(
            error instanceof Error ? error.message : String(error),
          );
        }
      }
      if (rollbackErrors.length > 0) {
        const transitionMessage =
          transitionError instanceof Error
            ? transitionError.message
            : String(transitionError);
        throw new Error(
          `${transitionMessage}; rollback failed: ${rollbackErrors.join("; ")}`,
        );
      }
      throw transitionError;
    }
  }

  async function up(mode) {
    if (!["core", "full"].includes(mode)) {
      throw new Error("up mode must be core or full");
    }
    const runningProjects = activeProjects();
    const switchPlan = planSwitch(runningProjects, mode);
    if (!switchPlan.ok) throw new Error(switchPlan.error);

    if (mode === "full") {
      ensureVolumes(planVolumes(listVolumeNames()));
    }

    await withRollback(runningProjects, mode, async () => {
      for (const project of switchPlan.stopProjects) {
        if (runningProjects.includes(project)) {
          stopProject(project);
        }
      }
      startMode(mode);
    });
  }

  async function down(mode = "all") {
    const requested = mode ?? "all";
    const projects =
      requested === "all"
        ? ["core", "full", "standaloneFoundry"]
        : [resolveMode(requested)];
    if (
      requested !== "all" &&
      !["core", "full"].includes(projects[0])
    ) {
      throw new Error("down mode must be core, full, or all");
    }
    const runningProjects = activeProjects();
    for (const project of projects) {
      if (runningProjects.includes(MODES[project].project)) {
        stopProject(project);
      }
    }
  }

  function status() {
    return { action: "status", projects: activeProjects() };
  }

  async function execute(parsed) {
    if (parsed.action === "help") {
      write(`${usage()}\n`);
      return 0;
    }
    if (parsed.action === "up") {
      await up(parsed.mode);
      write(`${JSON.stringify({ action: "up", mode: parsed.mode })}\n`);
      return 0;
    }
    if (parsed.action === "down") {
      await down(parsed.mode);
      write(`${JSON.stringify({ action: "down", mode: parsed.mode })}\n`);
      return 0;
    }
    if (parsed.action === "status") {
      write(`${JSON.stringify(status())}\n`);
      return 0;
    }
    throw new Error(`unsupported action: ${String(parsed.action)}`);
  }

  return {
    listVolumeNames,
    ensureVolumes,
    activeProjects,
    stopProject,
    startMode,
    withRollback,
    up,
    down,
    status,
    execute,
  };
}

async function main() {
  const parsed = parseCli(process.argv.slice(2));
  return createOperator().execute(parsed);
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
  parseComposeProjects,
  createOperator,
};
if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(`[stack] ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    });
}

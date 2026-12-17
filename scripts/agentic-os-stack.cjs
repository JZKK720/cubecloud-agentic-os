#!/usr/bin/env node
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const REPO_ROOT = path.resolve(__dirname, "..");
const WINDOWS_DOCKER_PATH =
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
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
const COMPOSE_ACTIONS = new Set([
  "up",
  "down",
  "stop",
  "start",
  "ps",
  "exec",
  "port",
]);
const KNOWN_PROJECTS = new Map(
  Object.entries(MODES).map(([mode, descriptor]) => [descriptor.project, mode]),
);
const CANONICAL_VOLUMES = new Set([
  CANONICAL_CONSOLE_VOLUME,
  ...CANONICAL_FOUNDRY_VOLUMES,
]);
const READINESS_TIMEOUT_MS = 30_000;
const READINESS_POLL_INTERVAL_MS = 250;
const HTTP_REQUEST_TIMEOUT_MS = 5_000;
const DOCKER_READINESS_TIMEOUT_MS = 10_000;
const FOUNDRY_PROBE_TIMEOUT_MS = 10_000;
const DOCKER_COMMAND_TIMEOUT_MS = 120_000;
const FULL_POD_SERVICES = [
  "pod",
  "foundry",
  "ontology-agent",
  "storage",
  "mysql",
  "helix",
  "console-backend",
];
const FULL_POD_CONSUMERS = FULL_POD_SERVICES.slice(1);
// Foundry health checks allow 60 retries at 5-second intervals.
const COMPOSE_WAIT_TIMEOUT_SECONDS = 300;
// A first run may still need to pull several large images after Compose starts
// waiting, so the host process has a wider 15-minute budget.
const COMPOSE_PROCESS_TIMEOUT_MS = 15 * 60_000;
// Exact service sets from each mode's two Compose files.
const READINESS_SERVICES = {
  core: {
    running: ["console-backend", "loki", "vector"],
    completedSuccessfully: [],
  },
  full: {
    running: [
      "site",
      "pod",
      "foundry",
      "ontology-agent",
      "storage",
      "mysql",
      "helix",
      "console-backend",
      "loki",
      "vector",
    ],
    completedSuccessfully: ["init-secrets"],
  },
  standaloneFoundry: {
    running: [
      "site",
      "pod",
      "foundry",
      "ontology-agent",
      "storage",
      "mysql",
      "helix",
    ],
    completedSuccessfully: ["init-secrets"],
  },
};
const CONSOLE_PORT_SERVICES = {
  core: "console-backend",
  full: "pod",
};
const FOUNDRY_PROBE_SCRIPT = String.raw`(async () => {
  const fs = require("node:fs");
  const tokenFile = process.env.FOUNDRY_TOKEN_FILE;
  const port = process.env.FOUNDRY_API_PORT;
  if (!tokenFile || !port) throw new Error("missing Foundry configuration");
  const token = fs.readFileSync(tokenFile, "utf8").trim();
  if (!token) throw new Error("missing Foundry token");
  const response = await fetch(
    "http://127.0.0.1:" + port + "/v1/whoami",
    {
      headers: { authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status !== 200) throw new Error("Foundry probe failed");
  const body = await response.json();
  const ownerCount = body?.user ? 1 : 0;
  const workspaceCount = Array.isArray(body?.workspaces)
    ? body.workspaces.length
    : 0;
  if (ownerCount !== 1) throw new Error("Foundry owner missing");
  process.stdout.write(JSON.stringify({ ownerCount, workspaceCount }) + "\n");
})().catch(() => process.exit(1));`;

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
    (action === "stop" || action === "start") &&
    extra.length > 0
  ) {
    throw new Error(`Compose ${action} requires fixed project arguments`);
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

function planStartMode(mode, { noBuild = false } = {}) {
  const resolvedMode = resolveMode(mode);
  if (typeof noBuild !== "boolean") {
    throw new Error("Compose noBuild plan option must be a boolean");
  }
  const baseUpArgs = [
    "-d",
    "--wait",
    "--wait-timeout",
    String(COMPOSE_WAIT_TIMEOUT_SECONDS),
  ];
  if (noBuild) baseUpArgs.push("--no-build");
  const commands = [composeArgs(resolvedMode, "up", baseUpArgs)];
  if (resolvedMode === "full") {
    const recreateArgs = [
      "-d",
      "--no-deps",
      "--force-recreate",
      ...(noBuild ? ["--no-build"] : []),
      ...FULL_POD_SERVICES,
    ];
    commands.push(composeArgs(resolvedMode, "up", recreateArgs));
  }
  return commands;
}

function containerReference(record) {
  for (const key of ["ID", "Id", "id", "Name", "name"]) {
    const value = record?.[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return null;
}

function sameContainerId(left, right) {
  if (left === right) return true;
  if (left.length < 12 || right.length < 12) return false;
  return left.startsWith(right) || right.startsWith(left);
}

function assertFullPodNetworkInspection(inspections) {
  const pod = inspections?.pod;
  const podId = typeof pod?.Id === "string" ? pod.Id.trim() : "";
  if (podId === "") {
    throw new Error("full stack pod network mismatch: pod container ID missing");
  }
  const expectedNetworkMode = `container:${podId}`;

  for (const service of FULL_POD_CONSUMERS) {
    const inspection = inspections?.[service];
    if (!inspection) {
      throw new Error(
        `full stack pod network mismatch: ${service} container inspection missing`,
      );
    }
    const networkMode = inspection.HostConfig?.NetworkMode;
    if (networkMode !== expectedNetworkMode) {
      throw new Error(
        `full stack pod network mismatch: ${service} ` +
          `HostConfig.NetworkMode ${String(networkMode)} does not equal ` +
          expectedNetworkMode,
      );
    }
  }
}

function dockerRun(
  argv,
  {
    capture = false,
    timeoutMs = DOCKER_COMMAND_TIMEOUT_MS,
    env,
    spawn = spawnSync,
    platform = process.platform,
  } = {},
) {
  const stdio = capture ? ["ignore", "pipe", "pipe"] : "inherit";
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new Error("Docker command timeout must be a non-negative number");
  }
  const options = {
    stdio,
    cwd: REPO_ROOT,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
  };
  if (env !== undefined) {
    if (
      !env ||
      typeof env !== "object" ||
      Array.isArray(env) ||
      !Object.values(env).every((value) => typeof value === "string")
    ) {
      throw new Error("Docker env overrides must be a string map");
    }
    options.env = { ...process.env, ...env };
  }
  const candidates =
    platform === "win32" ? ["docker", WINDOWS_DOCKER_PATH] : ["docker"];
  let lastResult;
  for (const candidate of candidates) {
    try {
      const result = spawn(candidate, argv, options);
      lastResult = result;
      const code = result?.error?.code;
      if (
        candidate === "docker" &&
        platform === "win32" &&
        (code === "ENOENT" || code === "EACCES")
      ) {
        continue;
      }
      return result;
    } catch (error) {
      lastResult = {
        status: null,
        error,
        stdout: "",
        stderr: "",
      };
      if (
        candidate === "docker" &&
        platform === "win32" &&
        (error?.code === "ENOENT" || error?.code === "EACCES")
      ) {
        continue;
      }
      return lastResult;
    }
  }
  return lastResult;
}

function readinessAttemptCount(timeoutMs) {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new Error("readiness timeout must be a non-negative number");
  }
  return Math.max(
    1,
    Math.ceil(timeoutMs / READINESS_POLL_INTERVAL_MS),
  );
}

async function settleWithin(promise, timeoutMs, message) {
  let timer;
  const deadline = Math.max(1, timeoutMs);
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), deadline);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function outputText(value) {
  if (value === undefined || value === null) return "";
  return Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
}

function parseComposeRecords(stdout, kind = "service") {
  const text = outputText(stdout).trim();
  if (text === "") return [];
  let records;
  try {
    const parsed = JSON.parse(text);
    records = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    records = text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  }
  if (
    !records.every(
      (record) =>
        record &&
        typeof record === "object" &&
        !Array.isArray(record),
    )
  ) {
    throw new Error(`Docker Compose returned invalid ${kind} data`);
  }
  return records;
}

function parsePublishedLoopbackPort(stdout) {
  const ports = new Set();
  for (const line of outputText(stdout).split(/\r?\n/)) {
    const match = /^127\.0\.0\.1:(\d+)$/.exec(line.trim());
    if (!match) continue;
    const port = Number(match[1]);
    if (Number.isInteger(port) && port >= 1 && port <= 65_535) {
      ports.add(port);
    }
  }
  if (ports.size !== 1) {
    throw new Error(
      "Docker Compose console port did not publish one loopback port",
    );
  }
  return ports.values().next().value;
}

function serviceReadinessFailure(records, expected) {
  const expectedServices = [
    ...expected.running,
    ...expected.completedSuccessfully,
  ];
  const expectedSet = new Set(expectedServices);
  const byService = new Map();
  for (const record of records) {
    const service = record.Service ?? record.service;
    if (typeof service !== "string" || service === "") {
      return "invalid service record";
    }
    if (!expectedSet.has(service)) {
      return `unexpected service: ${service}`;
    }
    if (byService.has(service)) {
      return `duplicate service: ${service}`;
    }
    byService.set(service, record);
  }
  for (const service of expectedServices) {
    if (!byService.has(service)) return `missing service: ${service}`;
  }
  for (const service of expected.running) {
    const record = byService.get(service);
    const state = outputText(record.State ?? record.state)
      .trim()
      .toLowerCase();
    const status = outputText(record.Status ?? record.status);
    if (state !== "running" && (state !== "" || !/^Up(?:\s|$)/i.test(status))) {
      return `service not running: ${service}`;
    }
    const health = outputText(record.Health ?? record.health)
      .trim()
      .toLowerCase();
    if (health !== "" && health !== "healthy") {
      return `service not healthy: ${service} (${health})`;
    }
  }
  for (const service of expected.completedSuccessfully) {
    const record = byService.get(service);
    const state = outputText(record.State ?? record.state).toLowerCase();
    const exitCode = record.ExitCode ?? record.exitCode;
    const completed = state === "exited" && (
      exitCode !== undefined && exitCode !== null
        ? Number(exitCode) === 0
        : /^Exited\s+\(0\)(?:\s|$)/i.test(
            outputText(record.Status ?? record.status),
          )
    );
    if (!completed) {
      return `service not completed successfully: ${service}`;
    }
  }
  return null;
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

function parseComposeProjects(stdout, runningOnly = true) {
  const records = parseComposeRecords(stdout, "project");
  const projects = [];
  for (const record of records) {
    const project = record.Name ?? record.name;
    const status = record.Status ?? record.status;
    if (
      typeof project !== "string" ||
      !KNOWN_PROJECTS.has(project) ||
      (runningOnly &&
        (typeof status !== "string" ||
          !status.toLowerCase().includes("running")))
    ) {
      continue;
    }
    if (!projects.includes(project)) projects.push(project);
  }
  return projects;
}

function parseComposeProjectInventory(stdout) {
  return parseComposeProjects(stdout, false);
}

function createOperator({
  run = dockerRun,
  env,
  sleep = (milliseconds) =>
    new Promise((resolve) => setTimeout(resolve, milliseconds)),
  fetch = globalThis.fetch,
  write = (text) => process.stdout.write(text),
  readinessTimeoutMs = READINESS_TIMEOUT_MS,
} = {}) {
  const operatorEnv = env ?? process.env;
  if (typeof run !== "function") throw new Error("run must be a function");
  if (typeof sleep !== "function") throw new Error("sleep must be a function");
  if (typeof fetch !== "function") {
    throw new Error("fetch must be a function");
  }
  if (typeof write !== "function") throw new Error("write must be a function");
  if (
    !Number.isFinite(readinessTimeoutMs) ||
    readinessTimeoutMs < 0
  ) {
    throw new Error("readinessTimeoutMs must be a non-negative number");
  }

  function runChecked(
    argv,
    {
      capture = false,
      label = "Docker",
      timeoutMs = DOCKER_COMMAND_TIMEOUT_MS,
      env,
      revealStderr = true,
    } = {},
  ) {
    const runOptions = { capture, timeoutMs };
    if (env !== undefined) runOptions.env = env;
    const result = run(argv, runOptions);
    if (
      result &&
      typeof result === "object" &&
      "then" in result &&
      typeof result.then === "function"
    ) {
      throw new Error(`${label} runner must be synchronous`);
    }
    if (result?.error instanceof Error) {
      throw new Error(
        revealStderr
          ? `${label} failed: ${result.error.message}`
          : `${label} failed`,
      );
    }
    const status =
      typeof result === "number"
        ? result
        : result === null || result === undefined
          ? 0
          : result.status ?? 0;
    if (status !== 0) {
      const detail =
        revealStderr && result
          ? outputText(result.stderr).trim()
          : "";
      throw new Error(
        detail ? `${label} failed: ${detail}` : `${label} failed with ${status}`,
      );
    }
    return result ?? { status: 0 };
  }

  async function pollReadiness(label, timeoutMs, check) {
    const attempts = readinessAttemptCount(timeoutMs);
    const deadline = Date.now() + timeoutMs;
    let lastFailure = "no result";

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const failure = await check(Math.max(1, deadline - Date.now()));
        if (failure === null) return;
        lastFailure = failure;
      } catch (error) {
        lastFailure =
          error instanceof Error ? error.message : String(error);
      }
      if (attempt + 1 >= attempts) break;
      const beforeSleepMs = deadline - Date.now();
      if (beforeSleepMs <= 0) break;
      await sleep(
        Math.min(READINESS_POLL_INTERVAL_MS, beforeSleepMs),
      );
    }
    throw new Error(`${label} within ${timeoutMs}ms (${lastFailure})`);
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

  function listComposeProjects(runningOnly) {
    const result = runChecked(
      ["compose", "ls", "--all", "--format", "json"],
      { capture: true, label: "Docker Compose project listing" },
    );
    return parseComposeProjects(result.stdout, runningOnly);
  }

  function activeProjects() {
    return listComposeProjects(true);
  }

  function projectInventory() {
    return listComposeProjects(false);
  }

  function stopProject(project) {
    const mode = resolveMode(project);
    runChecked(composeArgs(mode, "stop"), {
      label: `Docker Compose stop for ${MODES[mode].project}`,
    });
  }

  function downProject(project) {
    const mode = resolveMode(project);
    runChecked(composeArgs(mode, "down"), {
      label: `Docker Compose removal for ${MODES[mode].project}`,
    });
  }

  function startStoppedProject(project) {
    const mode = resolveMode(project);
    runChecked(composeArgs(mode, "start"), {
      label: `Docker Compose start for ${MODES[mode].project}`,
    });
  }

  function startMode(mode) {
    const resolvedMode = resolveMode(mode);
    const runOptions = {
      label: `Docker Compose start for ${MODES[resolvedMode].project}`,
      timeoutMs: COMPOSE_PROCESS_TIMEOUT_MS,
    };
    if (env !== undefined) runOptions.env = env;
    const commands = planStartMode(resolvedMode, {
      noBuild: operatorEnv.CUBECLOUD_STACK_LOCAL_DEPLOY === "1",
    });
    for (const argv of commands) {
      runChecked(argv, runOptions);
    }
    if (resolvedMode === "full") {
      assertFullPodNetwork();
    }
  }

  function assertFullPodNetwork() {
    const listed = runChecked(
      composeArgs("full", "ps", [
        "--all",
        "--format",
        "json",
        ...FULL_POD_SERVICES,
      ]),
      {
        capture: true,
        label: "Docker Compose full pod service listing",
        timeoutMs: DOCKER_READINESS_TIMEOUT_MS,
      },
    );
    const records = parseComposeRecords(listed.stdout);
    const references = [];
    for (const service of FULL_POD_SERVICES) {
      const matches = records.filter(
        (record) => (record.Service ?? record.service) === service,
      );
      if (matches.length !== 1) {
        throw new Error(
          `full stack pod network mismatch: expected one ${service} container, ` +
            `found ${matches.length}`,
        );
      }
      const reference = containerReference(matches[0]);
      if (!reference) {
        throw new Error(
          `full stack pod network mismatch: ${service} container ID missing`,
        );
      }
      references.push(reference);
    }

    const inspected = runChecked(
      ["inspect", "--type", "container", ...references],
      {
        capture: true,
        label: "Docker full pod network inspection",
        timeoutMs: DOCKER_READINESS_TIMEOUT_MS,
      },
    );
    const inspectionRecords = parseComposeRecords(
      inspected.stdout,
      "container",
    );
    if (inspectionRecords.length !== FULL_POD_SERVICES.length) {
      throw new Error(
        "full stack pod network mismatch: Docker returned an unexpected " +
          `container inspection count ${inspectionRecords.length}`,
      );
    }
    const inspections = {};
    for (const [index, service] of FULL_POD_SERVICES.entries()) {
      const inspection = inspectionRecords[index];
      const inspectionId = containerReference(inspection);
      if (!inspectionId || !sameContainerId(inspectionId, references[index])) {
        throw new Error(
          `full stack pod network mismatch: ${service} inspection does not ` +
            "match its Compose container",
        );
      }
      inspections[service] = inspection;
    }
    assertFullPodNetworkInspection(inspections);
  }

  async function waitForHttp(url, timeoutMs, headers) {
    if (typeof url !== "string" || url === "") {
      throw new Error("readiness URL must be a non-empty string");
    }
    await pollReadiness(`${url} did not return HTTP 200`, timeoutMs, async (remainingMs) => {
      const controller = new AbortController();
      try {
        const request = Promise.resolve().then(() =>
          fetch(url, {
            ...(headers === undefined ? {} : { headers }),
            redirect: "manual",
            signal: controller.signal,
          }),
        );
        const response = await settleWithin(
          request,
          Math.min(HTTP_REQUEST_TIMEOUT_MS, remainingMs),
          "HTTP request timed out",
        );
        return response?.status === 200
          ? null
          : Number.isFinite(response?.status)
          ? `HTTP ${response.status}`
          : "invalid HTTP response";
      } finally {
        controller.abort();
      }
    });
  }

  async function waitForServices(
    mode,
    composeFiles,
    timeoutMs = readinessTimeoutMs,
  ) {
    const resolvedMode = resolveMode(mode);
    if (!Object.prototype.hasOwnProperty.call(READINESS_SERVICES, resolvedMode)) {
      throw new Error(
        "readiness mode must be core, full, or standalone Foundry",
      );
    }
    const descriptorFiles = MODES[resolvedMode].files;
    if (
      !Array.isArray(composeFiles) ||
      composeFiles.length !== descriptorFiles.length ||
      composeFiles.some((file, index) => file !== descriptorFiles[index])
    ) {
      throw new Error("readiness Compose files must match the mode descriptor");
    }

    const expected = READINESS_SERVICES[resolvedMode];
    await pollReadiness(`${mode} services not ready`, timeoutMs, (remainingMs) => {
      const result = runChecked(
        composeArgs(resolvedMode, "ps", ["--all", "--format", "json"]),
        {
          capture: true,
          label: `Docker Compose service listing for ${MODES[resolvedMode].project}`,
          timeoutMs: Math.min(DOCKER_READINESS_TIMEOUT_MS, remainingMs),
        },
      );
      return serviceReadinessFailure(
        parseComposeRecords(result.stdout),
        expected,
      );
    });
  }

  async function assertFoundryInsideConsole() {
    let summary;
    try {
      const result = runChecked(
        composeArgs("full", "exec", [
          "-T",
          "console-backend",
          "node",
          "-e",
          FOUNDRY_PROBE_SCRIPT,
        ]),
        {
          capture: true,
          label: "Foundry in-console probe",
          timeoutMs: FOUNDRY_PROBE_TIMEOUT_MS,
          revealStderr: false,
        },
      );
      summary = JSON.parse(outputText(result.stdout).trim());
    } catch {
      throw new Error("Foundry in-console probe failed");
    }

    const keys =
      summary && typeof summary === "object"
        ? Object.keys(summary).sort()
        : [];
    if (
      keys.join(",") !== "ownerCount,workspaceCount" ||
      summary.ownerCount !== 1 ||
      !Number.isInteger(summary.workspaceCount) ||
      summary.workspaceCount < 0
    ) {
      throw new Error("Foundry in-console probe failed");
    }
    write(
      `${JSON.stringify({
        action: "foundry-ready",
        ownerCount: summary.ownerCount,
        workspaceCount: summary.workspaceCount,
      })}\n`,
    );
  }

  function publishedPort(mode, service, containerPort, label) {
    return parsePublishedLoopbackPort(
      runChecked(
        composeArgs(mode, "port", [service, String(containerPort)]),
        {
          capture: true,
          label,
          timeoutMs: DOCKER_READINESS_TIMEOUT_MS,
        },
      ).stdout,
    );
  }

  function publishedConsolePort(mode) {
    const resolvedMode = resolveMode(mode);
    if (!Object.prototype.hasOwnProperty.call(CONSOLE_PORT_SERVICES, resolvedMode)) {
      throw new Error("console readiness mode must be core or full");
    }
    return publishedPort(
      resolvedMode,
      CONSOLE_PORT_SERVICES[resolvedMode],
      6770,
      `Docker Compose console port for ${MODES[resolvedMode].project}`,
    );
  }

  async function assertFoundrySiteReady(mode) {
    const resolvedMode = resolveMode(mode);
    if (!["full", "standaloneFoundry"].includes(resolvedMode)) {
      throw new Error("Foundry site readiness mode must be full or standalone");
    }
    const port = publishedPort(
      resolvedMode,
      "site",
      3000,
      `Docker Compose Foundry site port for ${MODES[resolvedMode].project}`,
    );
    await waitForHttp(
      `http://127.0.0.1:${port}/ask`,
      readinessTimeoutMs,
      { Host: `localhost:${port}` },
    );
  }

  async function assertReady(mode) {
    const resolvedMode = resolveMode(mode);
    if (!["core", "full"].includes(resolvedMode)) {
      throw new Error("readiness mode must be core or full");
    }

    await waitForServices(
      resolvedMode,
      MODES[resolvedMode].files,
      readinessTimeoutMs,
    );
    const consolePort = publishedConsolePort(resolvedMode);
    await Promise.all(
      [
        `http://127.0.0.1:${consolePort}/health`,
        "http://127.0.0.1:3100/ready",
        "http://127.0.0.1:9598/health",
      ].map((url) => waitForHttp(url, readinessTimeoutMs)),
    );
    if (resolvedMode === "full") {
      await Promise.all([
        assertFoundryInsideConsole(),
        assertFoundrySiteReady("full"),
      ]);
    }
  }

  async function assertStandaloneFoundryReady() {
    await waitForServices(
      "standaloneFoundry",
      MODES.standaloneFoundry.files,
      readinessTimeoutMs,
    );
    await assertFoundrySiteReady("standaloneFoundry");
  }

  async function assertProjectReady(project) {
    const mode = resolveMode(project);
    if (mode === "standaloneFoundry") {
      await assertStandaloneFoundryReady();
      return;
    }
    await assertReady(mode);
  }

  async function assertProjectsReady(projects) {
    const readinessErrors = [];
    for (const project of projects) {
      try {
        await assertProjectReady(project);
      } catch (error) {
        readinessErrors.push(
          `${project}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    if (readinessErrors.length > 0) {
      throw new Error(
        `running Compose projects are not ready: ${
          readinessErrors.join("; ")
        }`,
      );
    }
  }

  async function restoreStoppedProjects(stoppedModes) {
    const rollbackErrors = [];
    for (const stoppedMode of stoppedModes) {
      try {
        startStoppedProject(stoppedMode);
        if (stoppedMode === "standaloneFoundry") {
          await assertStandaloneFoundryReady();
        } else {
          await assertReady(stoppedMode);
        }
      } catch (error) {
        rollbackErrors.push(
          `${MODES[stoppedMode].project}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    return rollbackErrors;
  }

  async function withRollback(
    previousProjects,
    targetMode,
    transition,
    removeTargetOnFailure = true,
  ) {
    const previousModes = [...new Set(previousProjects.map(resolveMode))];
    const stoppedModes = [];
    try {
      for (const mode of previousModes) {
        stoppedModes.push(mode);
        stopProject(mode);
      }
    } catch (stopError) {
      const rollbackErrors = await restoreStoppedProjects(stoppedModes);
      const stopMessage =
        stopError instanceof Error ? stopError.message : String(stopError);
      if (rollbackErrors.length > 0) {
        throw new Error(
          `${stopMessage}; rollback failed: ${rollbackErrors.join("; ")}`,
        );
      }
      throw stopError;
    }

    let transitionResult;
    try {
      transitionResult = await transition();
    } catch (transitionError) {
      const rollbackErrors = [];
      if (removeTargetOnFailure) {
        try {
          downProject(targetMode);
        } catch (error) {
          rollbackErrors.push(
            `${MODES[resolveMode(targetMode)].project}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      rollbackErrors.push(...await restoreStoppedProjects(stoppedModes));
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

    const cleanupErrors = [];
    for (const mode of stoppedModes) {
      try {
        downProject(mode);
      } catch (error) {
        const priorProject = MODES[mode].project;
        cleanupErrors.push(
          `${priorProject}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    if (cleanupErrors.length > 0) {
      if (!removeTargetOnFailure) {
        const rollbackErrors = await restoreStoppedProjects(stoppedModes);
        if (rollbackErrors.length > 0) {
          cleanupErrors.push(
            `rollback failed: ${rollbackErrors.join("; ")}`,
          );
        }
      }
      const targetProject = MODES[resolveMode(targetMode)].project;
      throw new Error(
        `${targetProject} is ready, but cleanup of prior Compose projects ` +
          `failed: ${cleanupErrors.join("; ")}; recover with: ` +
          "node scripts/agentic-os-stack.cjs down all",
      );
    }
    return transitionResult;
  }

  async function up(mode) {
    if (!["core", "full"].includes(mode)) {
      throw new Error("up mode must be core or full");
    }
    const runningProjects = activeProjects();
    const switchPlan = planSwitch(runningProjects, mode);
    if (!switchPlan.ok) throw new Error(switchPlan.error);

    await assertProjectsReady(runningProjects);

    const sameMode = switchPlan.previousMode === mode;
    const reconcileActiveFull =
      sameMode &&
      mode === "full" &&
      operatorEnv.CUBECLOUD_STACK_LOCAL_DEPLOY === "1";
    if (!sameMode && mode === "full") {
      ensureVolumes(planVolumes(listVolumeNames()));
    }

    const previousProjects = switchPlan.stopProjects.filter((project) =>
      runningProjects.includes(project),
    );
    if (
      sameMode &&
      !reconcileActiveFull &&
      previousProjects.length === 0
    ) {
      return;
    }

    await withRollback(
      previousProjects,
      mode,
      async () => {
        if (!sameMode || reconcileActiveFull) startMode(mode);
        await assertReady(mode);
      },
      !sameMode,
    );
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
    const inventoryProjects = projectInventory();
    for (const project of projects) {
      if (inventoryProjects.includes(MODES[project].project)) {
        downProject(project);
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
    projectInventory,
    stopProject,
    downProject,
    startStoppedProject,
    startMode,
    assertFullPodNetwork,
    waitForHttp,
    waitForServices,
    assertFoundryInsideConsole,
    assertFoundrySiteReady,
    assertStandaloneFoundryReady,
    assertProjectReady,
    assertProjectsReady,
    assertReady,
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
  WINDOWS_DOCKER_PATH,
  CANONICAL_CONSOLE_VOLUME,
  CANONICAL_FOUNDRY_VOLUMES,
  LEGACY_FULL_APP_VOLUMES,
  FOUNDRY_PROBE_SCRIPT,
  FULL_POD_SERVICES,
  READINESS_TIMEOUT_MS,
  DOCKER_COMMAND_TIMEOUT_MS,
  COMPOSE_WAIT_TIMEOUT_SECONDS,
  COMPOSE_PROCESS_TIMEOUT_MS,
  MODES,
  planVolumes,
  planSwitch,
  planStartMode,
  composeArgs,
  assertFullPodNetworkInspection,
  dockerRun,
  parseComposeRecords,
  parsePublishedLoopbackPort,
  parseComposeProjects,
  parseComposeProjectInventory,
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

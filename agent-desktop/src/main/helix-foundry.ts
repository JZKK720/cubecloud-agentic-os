/**
 * Helix Foundry client — read-only discovery and health.
 *
 * Phase 1 of the adoption plan
 * (`docs/plans/2026-11-02-helix-foundry-adoption-and-surface-consolidation-plan.md`
 * §5.1): prove the sidecar is *there* and readable, and write nothing.
 * `lifecycle()` and the ontology screens are Phase 2/3.
 *
 * Why discovery is a container lookup and not an HTTP probe
 * ---------------------------------------------------------
 * The pinned compose file publishes its loopback-only REST port from the
 * shared `pod` network namespace, while the health listener stays internal.
 * Docker's own view of our compose project is therefore the source of truth
 * for identity and for the actual host port; the global default is not proof
 * that a particular running project published the API there.
 *
 * An HTTP probe is actively wrong here. Measured 2026-11-02: a foreign
 * container (`open-webui`) held 0.0.0.0:3000 and answered HTTP 200 for
 * *both* `Host: localhost:3000` and `Host: 127.0.0.1:3000`, so a
 * Host-header check that Foundry's own site performs would have
 * cheerfully reported "Foundry is up" for a completely unrelated app.
 *
 * A container whose project is ours but whose image is not the digest we
 * pinned is reported as `auth-required`, not `found`: it is reachable,
 * and the operator must decide whether to trust what is answering.
 *
 * Cubecloud original work (2026). Distributed under the repo's dual
 * license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.
 */

import { execFile } from "child_process";
import { existsSync } from "fs";
import { createServer } from "net";
import { join } from "path";
import {
  readAppBlock,
  writeAppBlock,
} from "./managed-apps/config-blocks";

const WINDOWS_DOCKER_PATH =
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
/** Fast queries (`docker ps`). */
const DOCKER_TIMEOUT_MS = 8_000;
/**
 * Lifecycle verbs. `compose up --wait` blocks until every healthcheck passes,
 * and a first start also pulls several GB — 8 s is not enough and a timeout
 * here looks exactly like a failed start. Measured 2026-11-02: a warm start
 * takes ~36 s; a cold pull can take minutes.
 */
const COMPOSE_TIMEOUT_MS = 15 * 60_000;

/** The compose project name in `resources/foundry/compose.yaml`. */
export const FOUNDRY_COMPOSE_PROJECT = "cubecloud-foundry";
/** The compose project name for the operator-managed joined deployment. */
export const FOUNDRY_JOINED_COMPOSE_PROJECT = "cubecloud-stack";

const FOUNDRY_COMPOSE_PROJECTS = [
  FOUNDRY_COMPOSE_PROJECT,
  FOUNDRY_JOINED_COMPOSE_PROJECT,
] as const;

/** The port the desktop tries first. 3000 is contended; see below. */
export const FOUNDRY_DEFAULT_PORT = 3000;

/** Default REST port; Docker-observed deployments must publish this themselves. */
export const FOUNDRY_API_PORT = Number(process.env.FOUNDRY_API_PORT) || 18_081;

/** The services the pinned compose file defines. */
export const FOUNDRY_SERVICES = [
  "init-secrets",
  "site",
  "pod",
  "foundry",
  "ontology-agent",
  "storage",
  "mysql",
  "helix",
] as const;

/** The image the site must be running, from the pinned compose file. */
export const FOUNDRY_SITE_IMAGE =
  "ghcr.io/helixdb/foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea";

export interface FoundryContainer {
  service: string;
  image: string;
  state: string;
  status: string;
}

/** The digest pinned in FOUNDRY_SITE_IMAGE, or null if it carries none. */
export function pinnedSiteDigest(): string | null {
  return extractDigest(FOUNDRY_SITE_IMAGE);
}

/**
 * Pull the sha256 out of any of the three image strings Docker hands back:
 *   "ghcr.io/x:0.1.2"            -> null (tag only, unresolved)
 *   "ghcr.io/x:0.1.2@sha256:ab" -> "ab"
 *   "sha256:ab"                 -> "ab"
 */
export function extractDigest(image: string): string | null {
  const match = image.match(/(?:^|@)sha256:([a-f0-9]{64})$/i);
  return match ? match[1]!.toLowerCase() : null;
}

export type FoundryDiscoveryState = "running" | "stopped" | "no-docker";
export type FoundryDeployment =
  | "standalone"
  | "joined"
  | "none"
  | "conflict";

export interface FoundryDiscovery {
  deployment: FoundryDeployment;
  siteUrl: string | null;
  apiUrl: string | null;
  canStart: boolean;
  canStop: boolean;
  canOpen: boolean;
  knownProjects: string[];
  state: FoundryDiscoveryState;
  /** Compose project the containers belong to, as Docker reports it. */
  project: string;
  containers: FoundryContainer[];
  /** True when `site` runs the image the pinned compose file names. */
  imagePinned: boolean;
  detail: string;
  error: string | null;
  scannedAt: string;
}

/**
 * Ask Foundry's own readiness endpoint. Returns `true` when it answers 200,
 * `false` when it answers anything else, and `null` when there is nothing to
 * ask — the case that distinguishes "joined stack with no docker CLI" from
 * "Docker is genuinely missing".
 */
async function probeApiReadiness(): Promise<boolean | null> {
  const host = process.env.FOUNDRY_API_HOST || "127.0.0.1";
  // Foundry's health listener is separate from its REST listener (:8083 vs
  // :8081) and is the one that answers /readyz. Both are loopback inside the
  // joined pod.
  const healthPort = process.env.FOUNDRY_HEALTH_PORT || "8083";
  try {
    const res = await fetch(`http://${host}:${healthPort}/readyz`, {
      signal: AbortSignal.timeout(3_000),
    });
    return res.ok;
  } catch {
    return null;
  }
}

function isMissingBinaryError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "ENOENT" || code === "EACCES";
}

/**
 * Run docker and resolve its stdout. An explicit Promise wrapper rather than
 * `promisify(execFile)`: execFile carries `util.promisify.custom`, and any
 * substitution of it (a test double, a wrapper) silently changes what the
 * promise resolves to. Spelling the callback out keeps the contract local.
 */
function runDockerCommand(
  args: string[],
  binary: string,
  env?: Record<string, string>,
  timeoutMs: number = DOCKER_TIMEOUT_MS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      args,
      {
        maxBuffer: 8 * 1024 * 1024,
        timeout: timeoutMs,
        windowsHide: true,
        env: env ? { ...process.env, ...env } : process.env,
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(String(stdout));
        // `docker compose` writes its progress to stderr and still exits 0 on
        // success, so a rejection here really is a failure — but the reason is
        // in stderr, not in error.message. Attach it, or the caller reports
        // "Command failed: docker compose ..." and hides the cause.
        const detail = String(stderr || "").trim();
        if (detail) {
          (error as Error & { stderr?: string }).stderr = detail;
        }
        reject(error);
      },
    );
  });
}

async function runDocker(
  args: string[],
  env?: Record<string, string>,
  timeoutMs?: number,
): Promise<string> {
  const candidates =
    process.platform === "win32" ? ["docker", WINDOWS_DOCKER_PATH] : ["docker"];
  let lastError: unknown;

  for (const candidate of candidates) {
    try {
      return await runDockerCommand(args, candidate, env, timeoutMs);
    } catch (error) {
      lastError = error;
      if (!isMissingBinaryError(error)) break;
    }
  }
  throw lastError;
}

/**
 * One JSON object per line. `docker ps` prints `{{json .}}` rows, and a
 * daemon that is up but has nothing to show prints nothing at all.
 */
function parsePsRows(stdout: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") {
        rows.push(parsed as Record<string, unknown>);
      }
    } catch {
      // A truncated row is not a finding; skip it.
    }
  }
  return rows;
}

function labelOf(row: Record<string, unknown>, key: string): string {
  const labels = row.Labels;
  if (typeof labels !== "string") return "";
  for (const pair of labels.split(",")) {
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    if (pair.slice(0, eq) === key) return pair.slice(eq + 1);
  }
  return "";
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function validPort(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 65_535
  ) {
    return null;
  }
  return value;
}

function extractLoopbackPublishedPort(
  ports: string,
  containerPort: number,
): number | null {
  for (const segment of ports.split(",")) {
    const match =
      /^\s*(?:127\.0\.0\.1|\[::1\]|::1):(\d+)->(\d+)\/tcp\s*$/i.exec(
        segment,
      );
    if (!match || Number(match[2]) !== containerPort) continue;
    const port = validPort(Number(match[1]));
    if (port !== null) return port;
  }
  return null;
}

function loopbackUrl(port: number | null): string | null {
  const safePort = validPort(port);
  return safePort === null ? null : `http://127.0.0.1:${safePort}`;
}

function siteUrl(port: number | null): string | null {
  const safePort = validPort(port);
  return safePort === null ? null : `http://localhost:${safePort}`;
}

function configuredSiteUrl(value: string | undefined): string | null {
  const configured = value?.trim();
  if (!configured) return null;
  const match =
    /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)\/?$/.exec(configured);
  if (!match) return configured;
  return siteUrl(Number(match[1]));
}

export interface HelixFoundryStoredConfig extends Record<string, unknown> {
  sitePort?: number;
}

function readStoredStandaloneSitePort(): number | null {
  const saved = readAppBlock<HelixFoundryStoredConfig>("helixFoundry");
  return validPort(saved?.sitePort);
}

export type DockerRunner = (
  args: string[],
  env?: Record<string, string>,
  timeoutMs?: number,
) => Promise<string>;

interface FoundryProjectInspection {
  project: string;
  containers: FoundryContainer[];
  imagePinned: boolean;
  running: number;
  siteRunning: boolean;
  sitePort: number | null;
  apiPort: number | null;
}

function inspectProject(
  project: string,
  stdout: string,
): FoundryProjectInspection {
  const containers: FoundryContainer[] = [];
  let sitePort: number | null = null;
  let apiPort: number | null = null;
  for (const row of parsePsRows(stdout)) {
    if (labelOf(row, "com.docker.compose.project") !== project) continue;
    const service = labelOf(row, "com.docker.compose.service");
    const state = str(row.State);
    containers.push({
      service,
      image: str(row.Image),
      state,
      status: str(row.Status),
    });
    if (state === "running") {
      if (service === "site" && sitePort === null) {
        sitePort = extractLoopbackPublishedPort(str(row.Ports), 3000);
      }
      if (service === "pod" && apiPort === null) {
        apiPort = extractLoopbackPublishedPort(str(row.Ports), 8081);
      }
    }
  }
  containers.sort((a, b) => a.service.localeCompare(b.service));

  const site = containers.find((container) => container.service === "site");
  const expected = pinnedSiteDigest();
  const actual = site ? extractDigest(site.image) : null;

  return {
    project,
    containers,
    imagePinned: Boolean(expected && actual && actual === expected),
    running: containers.filter((container) => container.state === "running")
      .length,
    siteRunning: site?.state === "running",
    sitePort,
    apiPort,
  };
}

/**
 * Ask Docker for our compose project's containers.
 *
 * `runner` is a parameter rather than a module-level import on purpose: the
 * decision logic in `inspectFoundry` is what matters, and it should be
 * testable without spawning Docker. The default is the real command.
 */
export async function inspectFoundry(
  runner: DockerRunner = runDocker,
): Promise<FoundryDiscovery> {
  const scannedAt = new Date().toISOString();
  const empty = (
    state: FoundryDiscoveryState,
    detail: string,
    error: string | null,
  ): FoundryDiscovery => ({
    deployment: "none",
    siteUrl: null,
    apiUrl: null,
    canStart: state === "stopped",
    canStop: false,
    canOpen: false,
    knownProjects: [],
    state,
    project: FOUNDRY_COMPOSE_PROJECT,
    containers: [],
    imagePinned: false,
    detail,
    error,
    scannedAt,
  });

  const projectResults = await Promise.all(
    FOUNDRY_COMPOSE_PROJECTS.map(async (project) => {
      try {
        const stdout = await runner([
          "ps",
          "-a",
          "--no-trunc",
          "--filter",
          `label=com.docker.compose.project=${project}`,
          "--format",
          "{{json .}}",
        ]);
        return { project, inspection: inspectProject(project, stdout) };
      } catch (error) {
        return { project, error };
      }
    }),
  );

  const failure = projectResults.find((result) => "error" in result);
  if (failure && "error" in failure) {
    const missing = isMissingBinaryError(failure.error);
    // Joined stack: the console runs inside Foundry's netns and has no docker
    // CLI at all, so Docker is the wrong source of truth there. The API's own
    // readiness endpoint is authoritative: `foundry` serves /readyz only once
    // its store and graph are up.
    const probe = await probeApiReadiness();
    if (probe !== null) {
      const configuredSiteOrigin = configuredSiteUrl(
        process.env.FOUNDRY_SITE_URL,
      );
      return {
        deployment: "joined",
        siteUrl: configuredSiteOrigin,
        apiUrl: loopbackUrl(FOUNDRY_API_PORT),
        canStart: false,
        canStop: false,
        canOpen: Boolean(configuredSiteOrigin),
        knownProjects: [FOUNDRY_JOINED_COMPOSE_PROJECT],
        state: probe ? "running" : "stopped",
        project: FOUNDRY_JOINED_COMPOSE_PROJECT,
        containers: [],
        // Inside the namespace the console cannot verify the digest; the
        // compose file pins it, so report pinned only when we could not check
        // and the API answers — and say so in the detail.
        imagePinned: probe,
        detail: probe
          ? "Running (joined stack; image pinned by compose, not verifiable from inside the pod)"
          : "Not running",
        error: null,
        scannedAt,
      };
    }
    return empty(
      "no-docker",
      missing
        ? "Docker is not installed or not on PATH."
        : "Could not reach the Docker daemon.",
      missing ? "docker-missing" : "docker-unreachable",
    );
  }

  const inspections = projectResults.flatMap((result) =>
    "error" in result ? [] : [result.inspection],
  );
  const knownProjects = inspections
    .filter((inspection) => inspection.containers.length > 0)
    .map((inspection) => inspection.project);
  const runningProjects = inspections.filter(
    (inspection) => inspection.siteRunning,
  );

  if (runningProjects.length > 1) {
    return {
      deployment: "conflict",
      siteUrl: null,
      apiUrl: null,
      canStart: false,
      canStop: false,
      canOpen: false,
      knownProjects,
      state: "running",
      project: FOUNDRY_COMPOSE_PROJECT,
      containers: runningProjects
        .flatMap((inspection) => inspection.containers)
        .sort((a, b) => a.service.localeCompare(b.service)),
      imagePinned: runningProjects.every(
        (inspection) => inspection.imagePinned,
      ),
      detail:
        "Multiple Foundry deployments are running. Stop one project before using Foundry.",
      error: "deployment-conflict",
      scannedAt,
    };
  }

  const active = runningProjects[0];
  const stopped = active
    ? null
    : inspections.find(
        (inspection) =>
          inspection.project === FOUNDRY_COMPOSE_PROJECT &&
          inspection.containers.length > 0,
      ) ??
      inspections.find((inspection) => inspection.containers.length > 0);

  if (!active) {
    const found = stopped;
    if (!found) {
      return {
        ...empty(
          "stopped",
          "Helix Foundry is not running. Start it from the Tools screen.",
          null,
        ),
        knownProjects,
      };
    }
    return {
      ...empty(
        "stopped",
        `The project exists but its site is not running (${found.running}/${found.containers.length} up).`,
        null,
      ),
      canStart: found.project === FOUNDRY_COMPOSE_PROJECT,
      project: found.project,
      containers: found.containers,
      imagePinned: found.imagePinned,
      knownProjects,
    };
  }

  const deployment: FoundryDeployment =
    active.project === FOUNDRY_JOINED_COMPOSE_PROJECT ? "joined" : "standalone";
  const healthy = active.siteRunning && active.imagePinned;
  const discoveredSiteUrl =
    siteUrl(
      active.sitePort ??
        (deployment === "standalone"
          ? readStoredStandaloneSitePort()
          : null),
    ) ??
    (deployment === "joined"
      ? configuredSiteUrl(process.env.FOUNDRY_SITE_URL)
      : null);
  const apiUrl = loopbackUrl(active.apiPort);

  return {
    deployment,
    siteUrl: discoveredSiteUrl,
    apiUrl,
    canStart: false,
    canStop: deployment === "standalone",
    canOpen: Boolean(discoveredSiteUrl),
    knownProjects,
    state: "running",
    project: active.project,
    containers: active.containers,
    imagePinned: active.imagePinned,
    detail: healthy
      ? `Running — ${active.running}/${active.containers.length} services up, site image pinned`
      : `Site is up on an image that is not the pinned one — verify before use`,
    error: healthy ? null : "image-not-pinned",
    scannedAt,
  };
}

// ─── Lifecycle (Phase 2) ───────────────────────────────────────────────
//
// The desktop may start the stack, but nothing here is reachable from an
// unattended turn: the caller is an operator pressing a button. Two rules
// are load-bearing.
//
// 1. `down -v` is never issued. It deletes the `secrets` volume, and with it
//    every connector credential the operator has entered. Upstream says so
//    in its own compose header; this module simply never has the option.
//
// 2. The site port is probed, not assumed. 3000 is heavily contended — on
//    the machine this was written on, a foreign container held it and a
//    loopback bind failed EADDRINUSE. The port feeds three coupled places
//    in the compose file (published port, FOUNDRY_ORIGIN, S3
//    allowedOrigins), so it is chosen once and passed to all three.


/** Whether `port` can be bound on the loopback interface right now. */
export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, "127.0.0.1");
  });
}

/**
 * The first free port at or after `from`. Bounded so a wedged range cannot
 * spin: the operator gets an honest failure instead of a hang.
 */
export async function findFreePort(
  from = FOUNDRY_DEFAULT_PORT,
  attempts = 20,
): Promise<number | null> {
  for (let port = from; port < from + attempts; port++) {
    if (await isPortFree(port)) return port;
  }
  return null;
}

/** Resolve the compose file that ships beside the built app. */
function resolveComposeFile(explicit?: string): string | null {
  // An explicit path is an instruction, not a candidate: honour it as-is so a
  // caller can point at a build-time copy we cannot see from here.
  if (explicit) return explicit;
  // No `__dirname` here on purpose: this module is loaded both by the Electron
  // main bundle (CJS, where __dirname exists) and by the console kernel
  // (`node --experimental-strip-types`, ESM). A bare `__dirname` in an ESM
  // graph throws ERR_AMBIGUOUS_MODULE_SYNTAX, so the path is resolved from
  // values that mean the same thing in both worlds.
  const candidates = [
    process.env.CUBECLOUD_FOUNDRY_COMPOSE,
    process.resourcesPath ? join(process.resourcesPath, "foundry", "compose.yaml") : null,
    process.resourcesPath
      ? join(
          process.resourcesPath,
          "app.asar.unpacked",
          "resources",
          "foundry",
          "compose.yaml",
        )
      : null,
    join(process.cwd(), "resources", "foundry", "compose.yaml"),
    join(process.cwd(), "agent-desktop", "resources", "foundry", "compose.yaml"),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

export type FoundryActionOutcome =
  | { ok: true; detail: string }
  | { ok: false; error: string; detail: string };

export interface FoundryStartOptions {
  runner?: DockerRunner;
  /** Override the port probe (tests). */
  port?: number;
  /** Override compose-file discovery (tests). */
  composeFile?: string;
}

/**
 * `docker compose up -d --wait` on the pinned file. Waits for the health
 * checks, so a resolved promise means the site's /readyz answered.
 */
export async function startFoundry(
  options: FoundryStartOptions = {},
): Promise<FoundryActionOutcome> {
  const composeFile = resolveComposeFile(options.composeFile);
  if (!composeFile) {
    return {
      ok: false,
      error: "compose-file-missing",
      detail: "The Foundry compose definition is missing from this build.",
    };
  }

  const port = options.port ?? (await findFreePort());
  if (port === null) {
    return {
      ok: false,
      error: "no-free-port",
      detail: "No free loopback port in the 3000-3019 range.",
    };
  }

  const runner = options.runner ?? runDocker;
  try {
    // The port is handed to compose, not merely probed: the compose file reads
    // FOUNDRY_PORT for three coupled values (published port, FOUNDRY_ORIGIN,
    // S3 allowedOrigins). Probing without passing it starts the site on its
    // default and reports the wrong URL — measured 2026-11-02.
    await runner(
      [
        "compose",
        "-f",
        composeFile,
        "-p",
        FOUNDRY_COMPOSE_PROJECT,
        "up",
        "-d",
        "--wait",
        "--pull",
        "missing",
      ],
      { FOUNDRY_PORT: String(port) },
      COMPOSE_TIMEOUT_MS,
    );
    writeAppBlock<HelixFoundryStoredConfig>("helixFoundry", { sitePort: port });
  } catch (error) {
    const err = error as Error & { stderr?: string };
    // stderr carries compose's own reason; error.message only names the command.
    const message = (err.stderr || err.message || String(error)).trim();
    // A first start pulls several GB; the most common failure is a pull.
    return {
      ok: false,
      error: /pull|manifest|denied|unauthorized/i.test(message)
        ? "image-pull-failed"
        : "compose-up-failed",
      detail: message.slice(-1200),
    };
  }

  return {
    ok: true,
    detail: `Started on http://localhost:${port}`,
  };
}

/**
 * `docker compose stop`. Containers and volumes survive, so a restart is
 * cheap and no credential is lost. Deliberately not `down`.
 */
export async function stopFoundry(
  runner: DockerRunner = runDocker,
  composeFile: string | null = null,
): Promise<FoundryActionOutcome> {
  const file = composeFile ?? resolveComposeFile();
  if (!file) {
    return {
      ok: false,
      error: "compose-file-missing",
      detail: "The Foundry compose definition is missing from this build.",
    };
  }
  try {
    await runner([
      "compose",
      "-f",
      file,
      "-p",
      FOUNDRY_COMPOSE_PROJECT,
      "stop",
    ]);
    return { ok: true, detail: "Stopped. Volumes and credentials are intact." };
  } catch (error) {
    const err = error as Error & { stderr?: string };
    const message = (err.stderr || err.message || String(error)).trim();
    return { ok: false, error: "compose-stop-failed", detail: message.slice(-1200) };
  }
}

// ─── Data access (Phase 3 read path) ────────────────────────────────────
//
// Publishing the REST port was necessary but not sufficient: every call needs
// the site token as a bearer, and that token lives in the `secrets` volume,
// owned by foundry's uid. A host process cannot read it.
//
// Rather than mount the secrets volume into a third container, read it through
// the `site` container, which already mounts it read-only for exactly this
// purpose (`FOUNDRY_LOCAL_TOKEN_FILE`). One `docker exec cat`, no new container,
// no new mount.
//
// The token is returned only to trusted main/kernel call sites. It is not
// logged, put in an error message, or returned in any shape the renderer sees.

const FOUNDRY_API_HOST = "127.0.0.1";
const API_TIMEOUT_MS = 10_000;

export interface FoundryWorkspaceSummary {
  workspaceId: string;
  role: string;
}

/** The owner's token, read out of the selected site's mounted secret. */
export async function readSiteToken(
  runner: DockerRunner = runDocker,
  project?: string,
): Promise<string | null> {
  // In the joined stack the console runs *inside* Foundry's network namespace
  // and has no docker CLI, so `docker exec` is not available. There the
  // secrets volume is mounted read-only and the token is just a file; the
  // `site` service is the group that may read it (`--reader site-token=1000`).
  const tokenFile = process.env.FOUNDRY_TOKEN_FILE?.trim();
  let activeProject = project?.trim() || null;
  if (!activeProject && tokenFile) {
    activeProject = FOUNDRY_JOINED_COMPOSE_PROJECT;
  }
  if (tokenFile && activeProject === FOUNDRY_JOINED_COMPOSE_PROJECT) {
    try {
      const { readFileSync } = await import("fs");
      const token = readFileSync(tokenFile, "utf-8").trim();
      return token.length >= 32 ? token : null;
    } catch {
      return null;
    }
  }

  if (!activeProject) {
    const found = await inspectFoundry(runner);
    if (
      found.state !== "running" ||
      (found.deployment !== "standalone" && found.deployment !== "joined")
    ) {
      return null;
    }
    activeProject = found.project;
  }

  if (
    activeProject !== FOUNDRY_COMPOSE_PROJECT &&
    activeProject !== FOUNDRY_JOINED_COMPOSE_PROJECT
  ) {
    return null;
  }

  try {
    const out = await runner([
      "exec",
      `${activeProject}-site-1`,
      "cat",
      "/secrets/site-token",
    ]);
    const token = out.trim();
    return token.length >= 32 ? token : null;
  } catch {
    return null;
  }
}

export interface FoundryReadConnectionOptions {
  runner?: DockerRunner;
  discovery?: FoundryDiscovery;
}

export type FoundryReadConnection =
  | {
      ok: true;
      discovery: FoundryDiscovery;
      token: string;
      port: number;
    }
  | {
      ok: false;
      discovery: FoundryDiscovery;
      error: string;
    };

/**
 * Resolve one trustable read connection from the discovered compose project.
 * Nothing is read from the token store until the discovery identity and
 * loopback API origin have both passed validation.
 */
export async function resolveFoundryReadConnection(
  options: FoundryReadConnectionOptions = {},
): Promise<FoundryReadConnection> {
  const runner = options.runner ?? runDocker;
  const discovery = options.discovery ?? (await inspectFoundry(runner));
  const refuse = (error: string): FoundryReadConnection => ({
    ok: false,
    discovery,
    error,
  });

  if (discovery.deployment === "conflict") {
    return refuse("deployment-conflict");
  }
  if (discovery.state !== "running") {
    return refuse(discovery.error ?? discovery.state);
  }
  if (
    discovery.deployment !== "standalone" &&
    discovery.deployment !== "joined"
  ) {
    return refuse("not-foundry-deployment");
  }
  if (!discovery.imagePinned) {
    return refuse(discovery.error ?? "image-not-pinned");
  }
  if (!discovery.apiUrl) {
    return refuse("no-api-url");
  }

  let parsed: URL;
  try {
    parsed = new URL(discovery.apiUrl);
  } catch {
    return refuse("invalid-api-url");
  }
  const port = validPort(
    parsed.port ? Number(parsed.port) : parsed.protocol === "http:" ? 80 : null,
  );
  if (
    parsed.protocol !== "http:" ||
    parsed.hostname !== "127.0.0.1" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    port === null
  ) {
    return refuse("invalid-api-url");
  }

  const token = await readSiteToken(runner, discovery.project);
  if (!token) return refuse("no-token");

  return { ok: true, discovery, token, port };
}

/**
 * One authenticated GET against Foundry's REST API. Returns a discriminated
 * result rather than throwing: "not running", "no token" and "refused" are all
 * states the UI must be able to name separately.
 */
export async function foundryGet<T>(
  path: string,
  options: {
    token: string;
    port?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const port = options.port ?? FOUNDRY_API_PORT;
  const doFetch = options.fetchImpl ?? fetch;
  try {
    const res = await doFetch(`http://${FOUNDRY_API_HOST}:${port}${path}`, {
      headers: { Authorization: `Bearer ${options.token}` },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (res.status === 401) return { ok: false, error: "unauthenticated" };
    if (!res.ok) return { ok: false, error: `http-${res.status}` };
    return { ok: true, data: (await res.json()) as T };
  } catch (error) {
    // AbortSignal.timeout surfaces as a TimeoutError; everything else is a
    // transport failure (site not published, pod down, daemon gone).
    const name = (error as { name?: string } | null)?.name ?? "";
    return {
      ok: false,
      error: name === "TimeoutError" ? "timeout" : "unreachable",
    };
  }
}

/** The owner and their workspaces — the first call that proves auth works. */
export async function foundryWhoami(
  token: string,
  options: { port?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ ok: true; workspaces: FoundryWorkspaceSummary[]; owner: string } | { ok: false; error: string }> {
  const res = await foundryGet<{
    user?: { email?: string };
    workspaces?: Array<{ workspaceId: string; role: string }>;
  }>("/v1/whoami", { token, ...options });
  if (!res.ok) return res;
  return {
    ok: true,
    owner: res.data.user?.email ?? "owner",
    workspaces: (res.data.workspaces ?? []).map((w) => ({
      workspaceId: w.workspaceId,
      role: w.role,
    })),
  };
}

/** The workspace's ontologies. Empty is a valid, honest answer. */
export async function foundryListOntologies(
  token: string,
  workspaceId: string,
  options: { port?: number; fetchImpl?: typeof fetch } = {},
): Promise<
  | { ok: true; ontologies: unknown[]; nextPageToken: string }
  | { ok: false; error: string }
> {
  const res = await foundryGet<{ ontologies?: unknown[]; nextPageToken?: string }>(
    `/v1/workspaces/${encodeURIComponent(workspaceId)}/foundry/ontologies`,
    { token, ...options },
  );
  if (!res.ok) return res;
  return {
    ok: true,
    ontologies: res.data.ontologies ?? [],
    nextPageToken: res.data.nextPageToken ?? "",
  };
}

/** What Foundry can connect to. Useful before anything is configured. */
export async function foundryConnectorKinds(
  token: string,
  workspaceId: string,
  options: { port?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ ok: true; kinds: string[] } | { ok: false; error: string }> {
  const res = await foundryGet<{ kinds?: Array<{ kind: string }> }>(
    `/v1/workspaces/${encodeURIComponent(workspaceId)}/foundry/connector-kinds`,
    { token, ...options },
  );
  if (!res.ok) return res;
  return { ok: true, kinds: (res.data.kinds ?? []).map((k) => k.kind) };
}

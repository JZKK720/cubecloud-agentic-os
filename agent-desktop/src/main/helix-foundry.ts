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
 * The pinned compose file publishes only two host ports: the site on
 * 3000 and the SeaweedFS S3 API on 8333. Foundry's REST listener (:8081)
 * and its health listener (:8083) live inside the shared `pod` network
 * namespace and are deliberately not reachable from the host. That is
 * the right topology — the desktop should never hold a Foundry bearer
 * token just to ask whether Foundry is up — but it means the only
 * trustworthy "is our Foundry running" signal is Docker's own view of
 * our compose project.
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

const WINDOWS_DOCKER_PATH =
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
const DOCKER_TIMEOUT_MS = 8_000;

/** The compose project name in `resources/foundry/compose.yaml`. */
export const FOUNDRY_COMPOSE_PROJECT = "cubecloud-foundry";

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
  "ghcr.io/helixdb/foundry-site:0.1.2@sha256:ce174be2db7e2b2a44380c5d7b54a936139461b6e57465bf93e1412babf8172a";

export interface FoundryContainer {
  service: string;
  image: string;
  state: string;
  status: string;
}

export type FoundryDiscoveryState = "running" | "stopped" | "no-docker";

export interface FoundryDiscovery {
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
function runDockerCommand(args: string[], binary: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      args,
      { maxBuffer: 4 * 1024 * 1024, timeout: DOCKER_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
    );
  });
}

async function runDocker(args: string[]): Promise<string> {
  const candidates =
    process.platform === "win32" ? ["docker", WINDOWS_DOCKER_PATH] : ["docker"];
  let lastError: unknown;

  for (const candidate of candidates) {
    try {
      return await runDockerCommand(args, candidate);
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

export type DockerRunner = (args: string[]) => Promise<string>;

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
  const empty = (state: FoundryDiscoveryState, detail: string, error: string | null) => ({
    state,
    project: FOUNDRY_COMPOSE_PROJECT,
    containers: [] as FoundryContainer[],
    imagePinned: false,
    detail,
    error,
    scannedAt,
  });

  let stdout: string;
  try {
    stdout = await runner([
      "ps",
      "-a",
      "--filter",
      `label=com.docker.compose.project=${FOUNDRY_COMPOSE_PROJECT}`,
      "--format",
      "{{json .}}",
    ]);
  } catch (error) {
    const missing = isMissingBinaryError(error);
    return empty(
      "no-docker",
      missing
        ? "Docker is not installed or not on PATH."
        : "Could not reach the Docker daemon.",
      missing ? "docker-missing" : "docker-unreachable",
    );
  }

  const containers: FoundryContainer[] = [];
  for (const row of parsePsRows(stdout)) {
    if (labelOf(row, "com.docker.compose.project") !== FOUNDRY_COMPOSE_PROJECT) {
      continue;
    }
    containers.push({
      service: labelOf(row, "com.docker.compose.service"),
      image: str(row.Image),
      state: str(row.State),
      status: str(row.Status),
    });
  }

  if (containers.length === 0) {
    return empty(
      "stopped",
      "Helix Foundry is not running. Start it from the Tools screen.",
      null,
    );
  }

  const site = containers.find((c) => c.service === "site");
  const imagePinned = site ? site.image === FOUNDRY_SITE_IMAGE : false;
  const running = containers.filter((c) => c.state === "running").length;
  const siteRunning = site?.state === "running";
  const healthy = siteRunning && imagePinned;

  return {
    state: "running",
    project: FOUNDRY_COMPOSE_PROJECT,
    containers: containers.sort((a, b) =>
      a.service.localeCompare(b.service),
    ),
    imagePinned,
    detail: healthy
      ? `Running — ${running}/${containers.length} services up, site image pinned`
      : siteRunning
        ? `Site is up on an image that is not the pinned one — verify before use`
        : `Project exists but the site is not running (${running}/${containers.length} up)`,
    error: healthy ? null : "image-not-pinned",
    scannedAt,
  };
}

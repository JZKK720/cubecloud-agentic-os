#!/usr/bin/env node
/**
 * Build + deploy the console-backend image, and refuse to lie about it.
 *
 * WHY THIS EXISTS
 * ---------------
 * On 2026-11-03 this sequence happened twice and cost two debugging cycles:
 *
 *   1. `docker compose build console-backend` FAILED at `npm ci` (transient
 *      registry error, "exit code: 1").
 *   2. The failed build left the PREVIOUS image untouched under `:latest`.
 *      Docker does not un-tag or invalidate an image when a build fails.
 *   3. `docker compose up -d` saw `:latest`, recreated the container from the
 *      stale image, and reported healthy.
 *   4. The served index.html still pointed at the old bundle, so a "fixed"
 *      renderer appeared unfixed.
 *
 * The build output had been piped through `Select-Object -Last 2`, so the
 * failure scrolled past and only the success-looking tail was read. The real
 * defect was never the build cache - it was a silent failure plus a stale tag.
 *
 * This script makes all three impossible to miss:
 *   - build runs with unbuffered plain progress, exit code asserted
 *   - the bundle hash inside the new image is compared with the old one and
 *     with the host build, so a no-op build is called out
 *   - after deploy the bundle hash ACTUALLY SERVED over HTTP is checked
 *   - anything that does not line up exits non-zero
 *
 * Usage (from the repo root or anywhere):
 *   node agent-desktop/scripts/deploy-console.cjs            # build + deploy
 *   node agent-desktop/scripts/deploy-console.cjs --no-deploy # build + verify only
 *   node agent-desktop/scripts/deploy-console.cjs --skip-build # deploy current image
 */

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const COMPOSE = path.join(REPO_ROOT, "compose.stack.yaml");
const PROJECT = "cubecloud-stack";
const SERVICE = "console-backend";
const CONSOLE_PORT = process.env.CONSOLE_PORT || "6770";
const DEFAULT_CONSOLE_TOKEN_PATH = "/tmp/cubecloud-console/6770/operator-token";

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
// Everything except our own flags goes straight to `docker compose`.
const passthrough = args.filter(
  (a) => !["--no-deploy", "--skip-build", "--help"].includes(a),
);

function resolveConsoleIdentity(env) {
  const image = env.CONSOLE_IMAGE || "cubecloud-console-backend-ci";
  const tag = env.CONSOLE_IMAGE_TAG || "smoke";
  return { image, tag, ref: `${image}:${tag}` };
}

function sh(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd ?? REPO_ROOT,
    encoding: "utf8",
    stdio: opts.stdio ?? "pipe",
    shell: opts.shell ?? false,
    env: opts.env ?? { ...process.env },
  });
}

function imageExists(ref) {
  return sh("docker", ["image", "inspect", ref]).status === 0;
}

/** Bundle hash baked into an image, or null when it cannot be read. */
function bundleInImage(ref) {
  const r = sh("docker", [
    "run",
    "--rm",
    "--entrypoint",
    "sh",
    ref,
    "-c",
    "grep -o 'index-[A-Za-z0-9_-]*\\.js' /app/out/renderer/index.html | head -1",
  ]);
  const out = (r.stdout || "").trim();
  return out || null;
}

function imageId(ref) {
  const r = sh("docker", ["image", "inspect", ref, "--format", "{{.Id}}"]);
  return (r.stdout || "").trim() || null;
}

function runningConsoleContainerIdentity() {
  const listed = sh("docker", [
    "ps",
    "--filter",
    `label=com.docker.compose.project=${PROJECT}`,
    "--filter",
    `label=com.docker.compose.service=${SERVICE}`,
    "--filter",
    "status=running",
    "--quiet",
  ]);
  if ((listed.status ?? 1) !== 0) {
    const detail = (listed.stderr || listed.stdout || "").trim();
    throw new Error(
      `could not find the running ${PROJECT} ${SERVICE} container` +
        (detail ? `: ${detail}` : ""),
    );
  }

  const containerIds = (listed.stdout || "")
    .split(/\r?\n/)
    .map((id) => id.trim())
    .filter(Boolean);
  if (containerIds.length === 0) {
    throw new Error(`running ${PROJECT} ${SERVICE} container is missing`);
  }
  if (containerIds.length !== 1) {
    throw new Error(
      `expected one running ${PROJECT} ${SERVICE} container, found ${containerIds.length}`,
    );
  }

  const containerId = containerIds[0];
  if (!/^[0-9a-f]{12,64}$/.test(containerId)) {
    throw new Error(
      `Docker returned an invalid container ID for ${PROJECT} ${SERVICE}`,
    );
  }

  const inspected = sh("docker", [
    "inspect",
    "--type",
    "container",
    "--format",
    "{{.Image}}",
    containerId,
  ]);
  if ((inspected.status ?? 1) !== 0) {
    const detail = (inspected.stderr || inspected.stdout || "").trim();
    throw new Error(
      `could not inspect the running ${PROJECT} ${SERVICE} container` +
        (detail ? `: ${detail}` : ""),
    );
  }
  const id = (inspected.stdout || "").trim();
  if (!id) {
    throw new Error(
      `running ${PROJECT} ${SERVICE} container image ID is missing`,
    );
  }
  return { containerId, imageId: id };
}

function assertImageTagStillMatches({ expectedImageId, taggedImageId, ref }) {
  if (!expectedImageId) {
    throw new Error("pre-up image ID is missing");
  }
  if (!taggedImageId) {
    throw new Error(`local image tag ${ref} is missing after operator up`);
  }
  if (taggedImageId !== expectedImageId) {
    throw new Error(
      `local image tag ${ref} changed after operator up; ` +
        `expected ${expectedImageId}, found ${taggedImageId}`,
    );
  }
}

function assertConsoleContainerImageMatches({
  expectedImageId,
  containerImageId,
  project = PROJECT,
  service = SERVICE,
}) {
  if (!expectedImageId) {
    throw new Error("pre-up image ID is missing");
  }
  if (!containerImageId) {
    throw new Error(`running ${project} ${service} container is missing`);
  }
  if (containerImageId !== expectedImageId) {
    throw new Error(
      `running ${project} ${service} container uses image ` +
        `${containerImageId}; expected ${expectedImageId}`,
    );
  }
}

/** @returns {{ command: string, args: string[], options: object }} */
function planConsoleTokenRead({
  repoRoot = REPO_ROOT,
  compose = COMPOSE,
  project = PROJECT,
  service = SERVICE,
  tokenPath = DEFAULT_CONSOLE_TOKEN_PATH,
} = {}) {
  const configuredPath = String(tokenPath ?? "").trim();
  const resolvedPath = configuredPath || DEFAULT_CONSOLE_TOKEN_PATH;
  if (!resolvedPath.startsWith("/") || /[\0\r\n]/.test(resolvedPath)) {
    throw new Error(
      "CONSOLE_KERNEL_TOKEN_FILE must be an absolute container path",
    );
  }
  return {
    command: "docker",
    args: [
      "compose",
      "-p",
      project,
      "-f",
      compose,
      "exec",
      "-T",
      service,
      "cat",
      resolvedPath,
    ],
    options: {
      cwd: repoRoot,
      shell: false,
    },
  };
}

/** @returns {{ command: string, args: string[], options: object }} */
function planConsoleTokenInspect({ repoRoot = REPO_ROOT, containerId } = {}) {
  const verifiedContainerId = String(containerId ?? "").trim();
  if (!/^[0-9a-f]{12,64}$/.test(verifiedContainerId)) {
    throw new Error("verified running console container ID is missing");
  }
  return {
    command: "docker",
    args: [
      "inspect",
      "--type",
      "container",
      "--format",
      "{{json .Config.Env}}",
      verifiedContainerId,
    ],
    options: {
      cwd: repoRoot,
      shell: false,
    },
  };
}

/** @returns {string} */
function resolveConsoleTokenPathFromContainerEnv(stdout) {
  let environment;
  try {
    environment = JSON.parse(String(stdout ?? "").trim());
  } catch {
    throw new Error(
      "could not parse Config.Env from the running console container",
    );
  }
  if (
    !Array.isArray(environment) ||
    environment.some((entry) => typeof entry !== "string")
  ) {
    throw new Error(
      "could not parse Config.Env from the running console container",
    );
  }

  let configuredPath = "";
  for (const entry of environment) {
    const separator = entry.indexOf("=");
    if (
      separator !== -1 &&
      entry.slice(0, separator) === "CONSOLE_KERNEL_TOKEN_FILE"
    ) {
      configuredPath = entry.slice(separator + 1);
    }
  }
  return configuredPath.trim() || DEFAULT_CONSOLE_TOKEN_PATH;
}

/** Read the deployed effective token from its private container file. */
function readConsoleToken({
  repoRoot = REPO_ROOT,
  compose = COMPOSE,
  project = PROJECT,
  service = SERVICE,
  containerId,
  run = sh,
} = {}) {
  const inspectPlan = planConsoleTokenInspect({ repoRoot, containerId });
  const inspected = run(
    inspectPlan.command,
    inspectPlan.args,
    inspectPlan.options,
  );
  if ((inspected.status ?? 1) !== 0) {
    throw new Error(
      `could not inspect Config.Env in the running ${service} container`,
    );
  }
  const tokenPathFromContainer = resolveConsoleTokenPathFromContainerEnv(
    inspected.stdout,
  );
  const plan = planConsoleTokenRead({
    repoRoot,
    compose,
    project,
    service,
    tokenPath: tokenPathFromContainer,
  });
  const tokenPath = plan.args[plan.args.length - 1];
  const result = run(plan.command, plan.args, plan.options);
  if ((result.status ?? 1) !== 0) {
    throw new Error(`could not read console token from ${tokenPath}`);
  }
  const token = (result.stdout || "").trim();
  if (!token) {
    throw new Error(`console token file ${tokenPath} is empty`);
  }
  return token;
}

/** @returns {Promise<{ sessionToken: string, expiresAt: number }>} */
async function bootstrapConsoleSession({ base, token, fetchImpl = fetch }) {
  const origin = base.replace(/\/+$/, "");
  const response = await fetchImpl(`${origin}/api/console/bootstrap`, {
    method: "POST",
    headers: {
      origin,
      "sec-fetch-site": "same-origin",
      "x-console-token": token,
    },
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status !== 200) {
    throw new Error(`console bootstrap returned HTTP ${response.status}`);
  }
  if (response.headers.get("set-cookie")) {
    throw new Error("console bootstrap unexpectedly set a cookie");
  }
  const session = await response.json();
  if (
    typeof session?.sessionToken !== "string" ||
    session.sessionToken.length < 32 ||
    !Number.isFinite(session.expiresAt)
  ) {
    throw new Error("console bootstrap returned an invalid session");
  }
  return { sessionToken: session.sessionToken, expiresAt: session.expiresAt };
}

/** The bundle a running console actually serves after operator bootstrap. */
async function servedBundle({
  base = `http://127.0.0.1:${CONSOLE_PORT}`,
  token,
  fetchImpl = fetch,
} = {}) {
  try {
    const origin = base.replace(/\/+$/, "");
    const session = await bootstrapConsoleSession({ base: origin, token, fetchImpl });
    const probe = await fetchImpl(`${origin}/api/console/kernelHome`, {
      method: "POST",
      headers: {
        origin,
        "sec-fetch-site": "same-origin",
        "x-console-session": session.sessionToken,
        "x-console-client-id": "deploy-console-probe",
      },
      credentials: "omit",
      cache: "no-store",
      body: "[]",
      signal: AbortSignal.timeout(10_000),
    });
    if (!probe.ok) return null;
    const res = await fetchImpl(`${origin}/`, {
      credentials: "omit",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const html = await res.text();
    const m = html.match(/index-[A-Za-z0-9_-]+\.js/);
    return m ? m[0] : null;
  } catch {
    return null;
  }
}

/** Bundle in the host build output, when one exists. */
function hostBundle() {
  const p = path.join(
    REPO_ROOT,
    "agent-desktop",
    "out",
    "renderer",
    "index.html",
  );
  if (!fs.existsSync(p)) return null;
  const m = fs.readFileSync(p, "utf8").match(/index-[A-Za-z0-9_-]+\.js/);
  return m ? m[0] : null;
}

function planConsoleEnvironment({ env, image, tag }) {
  return {
    ...env,
    CONSOLE_IMAGE: image,
    CONSOLE_IMAGE_TAG: tag,
    CONSOLE_PULL: "build",
  };
}

function planConsoleBuild({
  repoRoot,
  compose,
  service,
  passthrough = [],
  image,
  tag,
  env,
}) {
  return {
    command: "docker",
    args: ["compose", "-f", compose, "build", service, ...passthrough],
    options: {
      cwd: repoRoot,
      stdio: "inherit",
      shell: false,
      env: planConsoleEnvironment({ env, image, tag }),
    },
  };
}

function planOperatorDeploy({ nodePath, repoRoot, image, tag, env }) {
  return {
    command: nodePath,
    args: [
      path.join(repoRoot, "scripts", "agentic-os-stack.cjs"),
      "up",
      "full",
    ],
    options: {
      cwd: repoRoot,
      stdio: "inherit",
      shell: false,
      env: {
        ...planConsoleEnvironment({ env, image, tag }),
        CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
      },
    },
  };
}

async function main() {
  if (has("--help")) {
    console.log("see the header of this file");
    return 0;
  }

  const {
    image: IMAGE,
    tag: TAG,
    ref: REF,
  } = resolveConsoleIdentity(process.env);
  const before = imageExists(REF)
    ? { id: imageId(REF), bundle: bundleInImage(REF) }
    : null;
  console.log(`[deploy] image ${REF}`);
  console.log(
    `[deploy]   before: id=${before ? before.id.slice(7, 19) : "(none)"} bundle=${before ? before.bundle : "(none)"}`,
  );

  // ── 0. Host build establishes the source-of-truth hash. The Dockerfile
  // rebuilds the renderer from source, so comparing against a STALE
  // agent-desktop/out produces false alarms. Build it here first, then the
  // image bundle must match it exactly. ──
  if (!has("--skip-build")) {
    console.log(`[deploy] host build (establishes the expected bundle hash)`);
    const hostBuild = spawnSync(
      process.platform === "win32" ? "npm.cmd" : "npm",
      ["run", "build"],
      // Windows cannot spawn a .cmd directly (ENOENT / exit null); it needs
      // the shell. Safe here: fixed argv, no user input.
      {
        cwd: path.join(REPO_ROOT, "agent-desktop"),
        stdio: "inherit",
        shell: process.platform === "win32",
        env: { ...process.env },
      },
    );
    if ((hostBuild.status ?? 1) !== 0) {
      console.error(
        `[deploy] host build failed (exit ${hostBuild.status}); refusing to build an image from unverified sources`,
      );
      return hostBuild.status ?? 1;
    }
  }

  // ── 1. Build. Errors must be visible; never pipe through a tail. ──
  let buildStatus = 0;
  if (!has("--skip-build")) {
    console.log(`\n[deploy] building ${SERVICE} (full output follows)\n`);
    const buildPlan = planConsoleBuild({
      repoRoot: REPO_ROOT,
      compose: COMPOSE,
      service: SERVICE,
      passthrough,
      image: IMAGE,
      tag: TAG,
      env: process.env,
    });
    const build = sh(buildPlan.command, buildPlan.args, buildPlan.options);
    buildStatus = build.status ?? 1;
    if (buildStatus !== 0) {
      console.error(`\n[deploy] BUILD FAILED (exit ${buildStatus}).`);
      console.error(`[deploy] ${REF} still points at the PREVIOUS image.`);
      console.error(
        `[deploy] Deploying now would serve stale code, so this exits non-zero.`,
      );
      return buildStatus;
    }
  }

  // ── 2. Verify the build actually produced what the sources say. ──
  if (!imageExists(REF)) {
    console.error(`[deploy] ${REF} does not exist after build`);
    return 1;
  }
  const after = { id: imageId(REF), bundle: bundleInImage(REF) };
  if (!after.id) {
    console.error(`[deploy] could not resolve the image ID for ${REF}`);
    return 1;
  }
  console.log(
    `[deploy]   after : id=${after.id.slice(7, 19)} bundle=${after.bundle}`,
  );

  if (!after.bundle) {
    console.error(`[deploy] could not read the renderer bundle out of ${REF}`);
    console.error(`[deploy] the image is unusable; refusing to deploy`);
    return 1;
  }

  const host = hostBundle();
  if (host) {
    console.log(`[deploy]   host  : bundle=${host}`);
    if (host !== after.bundle) {
      console.error(`\n[deploy] HOST/IMAGE BUNDLE MISMATCH`);
      console.error(`[deploy]   host build produced ${host}`);
      console.error(`[deploy]   the image contains  ${after.bundle}`);
      console.error(
        `[deploy] The Dockerfile rebuilds the renderer itself, so a mismatch means`,
      );
      console.error(
        `[deploy] the image was built from different sources than agent-desktop/out.`,
      );
      console.error(
        `[deploy] Re-run without --skip-build after a clean build.`,
      );
      return 1;
    }
  }

  if (before && before.id === after.id && !has("--skip-build")) {
    console.warn(
      `\n[deploy] WARNING: the image id did not change. Nothing was rebuilt.`,
    );
    console.warn(
      `[deploy] If you edited sources, the build did not pick them up.`,
    );
  }
  if (before && before.bundle === after.bundle && !has("--skip-build")) {
    console.warn(
      `[deploy] WARNING: bundle ${after.bundle} is identical before and after the build.`,
    );
    console.warn(
      `[deploy] Comment-only edits do not change minifier output - that is expected.`,
    );
    console.warn(
      `[deploy] A behavioural edit that leaves the hash identical is NOT expected.`,
    );
  }

  if (has("--no-deploy")) {
    console.log(
      `\n[deploy] --no-deploy: verified ${REF}, left the stack alone`,
    );
    return 0;
  }

  // ── 3. Deploy through the operator so the console joins the full stack. ──
  console.log(`\n[deploy] starting the full Agentic OS stack`);
  const operator = planOperatorDeploy({
    nodePath: process.execPath,
    repoRoot: REPO_ROOT,
    image: IMAGE,
    tag: TAG,
    env: process.env,
  });
  const up = spawnSync(operator.command, operator.args, operator.options);
  if ((up.status ?? 1) !== 0) {
    console.error(`[deploy] up failed (exit ${up.status})`);
    return up.status ?? 1;
  }

  let verifiedConsoleContainerId;
  try {
    const taggedImageId = imageId(REF);
    assertImageTagStillMatches({
      expectedImageId: after.id,
      taggedImageId,
      ref: REF,
    });
    const runningContainer = runningConsoleContainerIdentity();
    assertConsoleContainerImageMatches({
      expectedImageId: after.id,
      containerImageId: runningContainer.imageId,
    });
    verifiedConsoleContainerId = runningContainer.containerId;
    console.log(
      `[deploy] verified ${REF} and the running ${PROJECT} ${SERVICE} ` +
        `both use ${after.id}`,
    );
  } catch (error) {
    console.error(`\n[deploy] DEPLOYED IMAGE VERIFICATION FAILED`);
    console.error(
      `[deploy] ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }

  // ── 4. Prove what is actually served, not what we hoped. ──
  let token;
  try {
    token = readConsoleToken({ containerId: verifiedConsoleContainerId });
  } catch (error) {
    console.error(
      `[deploy] ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
  let served = null;
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    served = await servedBundle({
      base: `http://127.0.0.1:${CONSOLE_PORT}`,
      token,
    });
    if (served) break;
  }
  console.log(`\n[deploy] served: ${served ?? "(no response)"}`);
  if (!served) {
    console.error(
      `[deploy] the console is not answering on 127.0.0.1:${CONSOLE_PORT}`,
    );
    return 1;
  }
  if (served !== after.bundle) {
    console.error(`\n[deploy] SERVED BUNDLE MISMATCH`);
    console.error(`[deploy]   image contains ${after.bundle}`);
    console.error(`[deploy]   browser gets   ${served}`);
    console.error(
      `[deploy] The old container is probably still up, or another process owns the port.`,
    );
    return 1;
  }

  console.log(`\n[deploy] OK - ${REF} is live and serving ${served}`);
  return 0;
}

module.exports = {
  assertConsoleContainerImageMatches,
  assertImageTagStillMatches,
  bootstrapConsoleSession,
  planConsoleBuild,
  planConsoleEnvironment,
  planConsoleTokenInspect,
  planConsoleTokenRead,
  planOperatorDeploy,
  readConsoleToken,
  resolveConsoleIdentity,
  servedBundle,
  sh,
};
if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error("[deploy] fatal:", err);
      process.exit(2);
    });
}

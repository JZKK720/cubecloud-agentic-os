#!/usr/bin/env node

const { mkdirSync, readFileSync, statSync, writeFileSync } = require("node:fs");
const { dirname, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");

const WINDOWS_DOCKER_PATH =
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
const ACTIONS = new Set([
  "inspect",
  "adopt",
  "status",
  "start",
  "stop",
  "restart",
]);
const DIGEST_PINNED_IMAGE =
  /^[A-Za-z0-9][A-Za-z0-9._/@:+-]*@sha256:[a-f0-9]{64}$/;
const DISPLAY_SAFE_IMAGE = /^[A-Za-z0-9][A-Za-z0-9._/@:+-]*$/;
const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SHELL_METACHARACTER = /[\0\r\n;&|<>`$(){}\x5b\x5d!"']/;
const DOCKER_TIMEOUT_MS = 120_000;
const DESKTOP_LIFECYCLE_MESSAGE =
  "Managed lifecycle is available in the desktop/operator CLI";

function usage() {
  return [
    "Usage:",
    "  node scripts/workspace-lifecycle.cjs inspect --project <name> \\",
    "    --compose <path> [--compose <path>...] [--composes <path,path...>] \\",
    "    [--profile <name>] [--profiles <name,name...>]",
    "  node scripts/workspace-lifecycle.cjs adopt --project <name> --deployment-id <id> \\",
    "    --compose <path> [--compose <path>...] [--composes <path,path...>] \\",
    "    --adoption-file <path> \\",
    "    --service <name> --image <name@sha256:digest> --confirm",
    "  node scripts/workspace-lifecycle.cjs <status|start|stop|restart> --adoption-file <path> \\",
    "    --project <name> --deployment-id <id>",
    "  Adoption requires --confirm or --yes; confirmation is invalid for other actions.",
  ].join("\n");
}

function safeValue(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (SHELL_METACHARACTER.test(value)) {
    throw new Error(`${label} contains an unsafe shell metacharacter`);
  }
  return value.trim();
}

function safeIdentifier(value, label) {
  const normalized = safeValue(value, label);
  if (!SAFE_IDENTIFIER.test(normalized)) {
    throw new Error(`${label} is not a valid identifier`);
  }
  return normalized;
}

function parseProfiles(value) {
  if (!Array.isArray(value)) {
    throw new Error("Compose profiles must be an array");
  }
  const normalized = value.map((profile, index) =>
    safeIdentifier(profile, `Compose profiles[${index}]`),
  );
  if (new Set(normalized).size !== normalized.length) {
    throw new Error("Compose profiles must not contain duplicates");
  }
  return normalized;
}

function safePath(value, label) {
  const normalized = safeValue(value, label);
  if (normalized.includes("\u0000")) {
    throw new Error(`${label} is unsafe`);
  }
  return resolve(normalized);
}

function digestPinnedImage(value, label = "image reference") {
  const normalized = safeValue(value, label);
  if (!DIGEST_PINNED_IMAGE.test(normalized)) {
    throw new Error(`${label} must be digest-pinned with @sha256:<digest>`);
  }
  return normalized;
}

function stringArray(
  value,
  label,
  itemValidator = (item) => item,
  allowDuplicates = false,
) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${label} must be a non-empty string array`);
  }
  const normalized = value.map((item, index) =>
    itemValidator(item, `${label}[${index}]`),
  );
  if (!allowDuplicates && new Set(normalized).size !== normalized.length) {
    throw new Error(`${label} must not contain duplicates`);
  }
  return normalized;
}

function setSingle(result, key, value) {
  if (result[key] !== undefined && result[key] !== value) {
    throw new Error(`conflicting ${key} arguments`);
  }
  result[key] = value;
}

function splitList(value) {
  return String(value)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function parse(args) {
  if (
    !Array.isArray(args) ||
    !args.every((argument) => typeof argument === "string")
  ) {
    throw new Error("argv must be a string array");
  }
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    return { action: "help" };
  }

  const action = args[0];
  if (!ACTIONS.has(action)) {
    throw new Error(`unsupported action: ${String(action)}`);
  }

  const parsed = {
    action,
    composeFiles: [],
    composeProfiles: [],
    expectedServices: [],
    expectedImages: [],
  };
  for (let index = 1; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--confirm" || argument === "--yes") {
      parsed.confirmed = true;
      continue;
    }

    const next = args[index + 1];
    if (next === undefined) {
      throw new Error(`unknown argument: ${argument}`);
    }
    index += 1;

    switch (argument) {
      case "--project":
        setSingle(parsed, "project", safeIdentifier(next, "project"));
        break;
      case "--deployment":
      case "--deployment-id":
        setSingle(
          parsed,
          "deploymentId",
          safeIdentifier(next, "deployment id"),
        );
        break;
      case "--compose-file":
      case "--file":
      case "--compose":
        parsed.composeFiles.push(safePath(next, "compose file"));
        break;
      case "--composes":
        parsed.composeFiles.push(
          ...splitList(next).map((file) => safePath(file, "compose file")),
        );
        break;
      case "--profile":
        parsed.composeProfiles.push(safeIdentifier(next, "Compose profile"));
        break;
      case "--profiles":
        parsed.composeProfiles.push(
          ...splitList(next).map((profile) =>
            safeIdentifier(profile, "Compose profile"),
          ),
        );
        break;
      case "--adoption-file":
      case "--adoption":
      case "--state-file":
      case "--state":
        setSingle(parsed, "adoptionFile", safePath(next, "adoption file"));
        break;
      case "--service":
        parsed.expectedServices.push(safeIdentifier(next, "expected service"));
        break;
      case "--services":
        parsed.expectedServices.push(
          ...splitList(next).map((service) =>
            safeIdentifier(service, "expected service"),
          ),
        );
        break;
      case "--image":
        parsed.expectedImages.push(digestPinnedImage(next, "expected image"));
        break;
      case "--images":
        parsed.expectedImages.push(
          ...splitList(next).map((image) =>
            digestPinnedImage(image, "expected image"),
          ),
        );
        break;
      default:
        throw new Error(`unknown argument: ${argument}`);
    }
  }

  if (action === "inspect" || action === "adopt") {
    if (!parsed.project) throw new Error("project is required");
    parsed.composeFiles = stringArray(
      parsed.composeFiles,
      "compose files",
      safePath,
    );
    parsed.composeProfiles = parseProfiles(parsed.composeProfiles);
  }
  if (
    action === "inspect" &&
    (parsed.deploymentId !== undefined ||
      parsed.adoptionFile !== undefined ||
      parsed.confirmed)
  ) {
    throw new Error("unexpected argument for inspect");
  }
  if (action === "adopt") {
    if (!parsed.deploymentId) throw new Error("deployment id is required");
    if (!parsed.adoptionFile) throw new Error("adoption file is required");
    if (parsed.confirmed !== true) {
      throw new Error("adopt requires --confirm or --yes");
    }
    parsed.expectedServices = stringArray(
      parsed.expectedServices,
      "expected services",
      safeIdentifier,
    );
    parsed.expectedImages = stringArray(
      parsed.expectedImages,
      "expected images",
      digestPinnedImage,
      true,
    );
    if (parsed.expectedServices.length !== parsed.expectedImages.length) {
      throw new Error(
        "expected services and expected images must have matching counts",
      );
    }
    parsed.serviceImages = Object.fromEntries(
      parsed.expectedServices.map((service, index) => [
        service,
        parsed.expectedImages[index],
      ]),
    );
    parsed.expectedServices = expectedServicesFor(parsed.serviceImages);
    parsed.expectedImages = expectedImagesFor(parsed.serviceImages);
  } else if (
    parsed.expectedServices.length > 0 ||
    parsed.expectedImages.length > 0
  ) {
    throw new Error("expected services and images are only valid for adopt");
  }
  if (
    action === "status" ||
    action === "start" ||
    action === "stop" ||
    action === "restart"
  ) {
    if (!parsed.adoptionFile) throw new Error("adoption file is required");
    if (!parsed.project) throw new Error("project is required");
    if (!parsed.deploymentId) throw new Error("deployment id is required");
    if (
      parsed.composeFiles.length > 0 ||
      parsed.composeProfiles.length > 0 ||
      parsed.confirmed
    ) {
      throw new Error(`unexpected argument for ${action}`);
    }
  }
  return parsed;
}

function normalizeParsed(input) {
  if (Array.isArray(input)) return parse(input);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("lifecycle input must be parsed argv");
  }
  return input;
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function equalArrays(actual, expected) {
  const a = actual.slice().sort();
  const b = expected.slice().sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function equalOrderedArrays(actual, expected) {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  );
}

function expectedServicesFor(serviceImages) {
  return Object.keys(serviceImages).sort();
}

function expectedImagesFor(serviceImages) {
  return Object.values(serviceImages).sort();
}

function validateServiceImageMap(value, label, imageValidator) {
  if (!isRecord(value) || Object.keys(value).length === 0) {
    throw new Error(`${label} must be a non-empty service-to-image map`);
  }
  return Object.fromEntries(
    Object.entries(value).map(([service, image]) => [
      safeIdentifier(service, `${label} service`),
      imageValidator(image, `${label} image for service ${service}`),
    ]),
  );
}

function equalServiceImages(actual, expected) {
  const actualServices = expectedServicesFor(actual);
  const expectedServices = expectedServicesFor(expected);
  return (
    actualServices.length === expectedServices.length &&
    actualServices.every(
      (service, index) =>
        service === expectedServices[index] &&
        actual[service] === expected[service],
    )
  );
}

function validateAdoption(value) {
  if (isRecord(value) && value.schemaVersion === 1) {
    throw new Error(
      "legacy workspace adoption schemaVersion 1 is unsupported; re-adopt this workspace",
    );
  }
  if (
    isRecord(value) &&
    Object.hasOwn(value, "composeFile") &&
    !Object.hasOwn(value, "composeFiles")
  ) {
    throw new Error(
      "legacy single-file workspace adoption is unsupported; re-adopt this workspace",
    );
  }
  if (
    !isRecord(value) ||
    value.schemaVersion !== 2 ||
    !safeIdentifier(value.deploymentId, "deployment id") ||
    !safeIdentifier(value.composeProject, "compose project") ||
    !stringArray(value.composeFiles, "compose files", safePath) ||
    !parseProfiles(value.composeProfiles ?? []) ||
    typeof value.adoptedAt !== "string" ||
    value.adoptedAt.trim() === "" ||
    !Number.isFinite(Date.parse(value.adoptedAt))
  ) {
    throw new Error("invalid workspace adoption");
  }

  const serviceImages = validateServiceImageMap(
    value.serviceImages,
    "service images",
    digestPinnedImage,
  );
  stringArray(value.expectedServices, "expected services", safeIdentifier);
  stringArray(value.expectedImages, "expected images", digestPinnedImage, true);
  if (
    !equalOrderedArrays(
      value.expectedServices,
      expectedServicesFor(serviceImages),
    ) ||
    !equalOrderedArrays(value.expectedImages, expectedImagesFor(serviceImages))
  ) {
    throw new Error("invalid workspace adoption");
  }
  return value;
}

function parseComposeConfig(stdout) {
  let config;
  try {
    config = JSON.parse(String(stdout ?? "").trim());
  } catch {
    throw new Error("Docker Compose config returned invalid JSON");
  }
  if (
    !isRecord(config) ||
    typeof config.name !== "string" ||
    !isRecord(config.services)
  ) {
    throw new Error("Docker Compose config is missing project/services");
  }
  const services = Object.keys(config.services).sort();
  if (services.length === 0) {
    throw new Error("Docker Compose config has no services");
  }
  services.forEach((service) => safeIdentifier(service, "Compose service"));
  const images = services.map((service) => {
    const descriptor = config.services[service];
    const image = isRecord(descriptor) ? descriptor.image : undefined;
    if (typeof image !== "string" || image.trim() === "") {
      throw new Error(`Docker Compose service ${service} has no image`);
    }
    return safeValue(image, `image for service ${service}`);
  });
  const serviceImages = Object.fromEntries(
    services.map((service, index) => [service, images[index]]),
  );
  const optionalServices = services
    .filter((service) => {
      const descriptor = config.services[service];
      return isRecord(descriptor) && descriptor.restart === "no";
    })
    .sort();
  return {
    project: safeIdentifier(config.name, "Compose project"),
    serviceImages,
    services,
    images: images.slice().sort(),
    optionalServices,
  };
}

function validateInspection(inspection, { project, serviceImages }) {
  if (inspection.project !== project) {
    throw new Error("deployment/project mismatch");
  }
  const inspectedServiceImages = validateServiceImageMap(
    inspection.serviceImages,
    "inspected service images",
    safeValue,
  );
  const expectedServiceImages = validateServiceImageMap(
    serviceImages,
    "expected service images",
    safeValue,
  );
  if (
    !equalOrderedArrays(
      inspection.services,
      expectedServicesFor(inspectedServiceImages),
    ) ||
    !equalOrderedArrays(
      inspection.images,
      expectedImagesFor(inspectedServiceImages),
    )
  ) {
    throw new Error("invalid Docker Compose config inspection");
  }
  if (
    !equalArrays(
      expectedServicesFor(inspectedServiceImages),
      expectedServicesFor(expectedServiceImages),
    )
  ) {
    throw new Error("expected services mismatch");
  }
  if (!equalServiceImages(inspectedServiceImages, expectedServiceImages)) {
    throw new Error("expected images mismatch: service image mapping mismatch");
  }
  expectedImagesFor(expectedServiceImages).forEach((image) =>
    digestPinnedImage(image, "expected image"),
  );
  return inspection;
}

function createAdoption(
  parsed,
  inspection,
  now = () => new Date().toISOString(),
) {
  stringArray(parsed.expectedServices, "expected services", safeIdentifier);
  stringArray(
    parsed.expectedImages,
    "expected images",
    digestPinnedImage,
    true,
  );
  const serviceImages = validateServiceImageMap(
    parsed.serviceImages,
    "service images",
    digestPinnedImage,
  );
  if (
    !equalOrderedArrays(
      parsed.expectedServices,
      expectedServicesFor(serviceImages),
    ) ||
    !equalOrderedArrays(parsed.expectedImages, expectedImagesFor(serviceImages))
  ) {
    throw new Error("invalid workspace adoption candidate");
  }
  validateInspection(inspection, {
    project: parsed.project,
    serviceImages,
  });
  const adoption = {
    schemaVersion: 2,
    deploymentId: safeIdentifier(parsed.deploymentId, "deployment id"),
    composeProject: safeIdentifier(parsed.project, "compose project"),
    composeFiles: stringArray(
      parsed.composeFiles,
      "compose files",
      safePath,
    ),
    composeProfiles: parseProfiles(parsed.composeProfiles ?? []),
    serviceImages,
    expectedServices: expectedServicesFor(serviceImages),
    expectedImages: expectedImagesFor(serviceImages),
    adoptedAt: safeValue(now(), "adoption timestamp"),
  };
  validateAdoption(adoption);
  return adoption;
}

function composeArgs(project, composeFiles, action, composeProfiles = []) {
  if (!ACTIONS.has(action)) {
    throw new Error(`unsupported action: ${String(action)}`);
  }
  const args = [
    "compose",
    "-p",
    safeIdentifier(project, "compose project"),
    ...stringArray(composeFiles, "compose files", safePath).flatMap(
      (composeFile) => ["-f", composeFile],
    ),
    ...parseProfiles(composeProfiles).flatMap((profile) => [
      "--profile",
      profile,
    ]),
  ];
  if (action === "inspect" || action === "adopt") {
    return [...args, "config", "--format", "json"];
  }
  if (action === "status") {
    return [...args, "ps", "--all", "--format", "json"];
  }
  if (action === "start" || action === "stop" || action === "restart") {
    return [...args, action];
  }
  throw new Error(`unsupported action: ${String(action)}`);
}

function plan(input, adoption = null) {
  const parsed = normalizeParsed(input);
  if (!ACTIONS.has(parsed.action)) {
    throw new Error(`unsupported action: ${String(parsed.action)}`);
  }
  if (parsed.action === "inspect" || parsed.action === "adopt") {
    return composeArgs(
      parsed.project,
      parsed.composeFiles,
      parsed.action,
      parsed.composeProfiles,
    );
  }
  validateAdoption(adoption);
  assertAdoptionMatchesParsed(adoption, parsed);
  return composeArgs(
    adoption.composeProject,
    adoption.composeFiles,
    parsed.action,
    adoption.composeProfiles ?? [],
  );
}

function assertAdoptionMatchesParsed(adoption, parsed) {
  if (
    parsed.project !== undefined &&
    parsed.project !== adoption.composeProject
  ) {
    throw new Error("deployment/project mismatch");
  }
  if (
    parsed.deploymentId !== undefined &&
    parsed.deploymentId !== adoption.deploymentId
  ) {
    throw new Error("deployment/project mismatch");
  }
}

function defaultDocker(argv) {
  const options = {
    encoding: "utf8",
    shell: false,
    timeout: DOCKER_TIMEOUT_MS,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  };
  const candidates =
    process.platform === "win32" ? ["docker", WINDOWS_DOCKER_PATH] : ["docker"];
  let lastResult;
  for (const candidate of candidates) {
    lastResult = spawnSync(candidate, argv, options);
    const code = lastResult.error?.code;
    if (
      candidate === "docker" &&
      process.platform === "win32" &&
      (code === "ENOENT" || code === "EACCES")
    ) {
      continue;
    }
    return lastResult;
  }
  return lastResult;
}

function defaultFileSystem() {
  return {
    isFile(file) {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    },
    readText(file) {
      return readFileSync(file, "utf8");
    },
    writeText(file, text) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
    },
  };
}

async function dockerChecked(docker, argv) {
  const result = await docker(argv);
  if (result?.error) {
    throw new Error(`Docker lifecycle command failed: ${result.error.message}`);
  }
  const status = result?.status ?? 0;
  if (status !== 0) {
    const stderr = String(result?.stderr ?? "").trim();
    throw new Error(
      stderr || `Docker lifecycle command failed with status ${status}`,
    );
  }
  return String(result?.stdout ?? "");
}

function readAdoption(fileSystem, adoptionFile) {
  let raw;
  try {
    raw = fileSystem.readText(adoptionFile);
  } catch (error) {
    throw new Error(
      `failed to read workspace adoption: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("invalid workspace adoption JSON");
  }
  return validateAdoption(parsed);
}

function ensureComposeFiles(fileSystem, composeFiles) {
  for (const composeFile of composeFiles) {
    if (!fileSystem.isFile(composeFile)) {
      throw new Error("one or more compose files do not exist or are not files");
    }
  }
}

function parseComposeRecords(stdout) {
  const text = String(stdout ?? "").trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
  }
}

function isDisplaySafeImage(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !SHELL_METACHARACTER.test(value) &&
    DISPLAY_SAFE_IMAGE.test(value)
  );
}

function inspectComposeContainers(stdout, adoption, optionalServices = []) {
  const records = parseComposeRecords(stdout);
  const serviceImages = {};
  for (const record of records) {
    if (!isRecord(record)) {
      throw new Error("Docker Compose status returned invalid container data");
    }
    const project = record.Project ?? record.project;
    const service = record.Service ?? record.service;
    const image = record.Image ?? record.image;
    if (
      typeof project !== "string" ||
      !SAFE_IDENTIFIER.test(project) ||
      typeof service !== "string" ||
      !SAFE_IDENTIFIER.test(service) ||
      !isDisplaySafeImage(image)
    ) {
      throw new Error("Docker Compose status returned invalid container data");
    }
    if (project !== adoption.composeProject) {
      throw new Error("deployment/project mismatch");
    }
    if (Object.hasOwn(serviceImages, service)) {
      throw new Error("Docker Compose status returned duplicate services");
    }
    serviceImages[service] = image;
  }
  const optional = new Set(optionalServices);
  const missing = expectedServicesFor(adoption.serviceImages).filter(
    (service) => !Object.hasOwn(serviceImages, service),
  );
  const unexpected = Object.keys(serviceImages).filter(
    (service) => !Object.hasOwn(adoption.serviceImages, service),
  );
  if (
    unexpected.length > 0 ||
    missing.some((service) => !optional.has(service))
  ) {
    throw new Error("expected services mismatch");
  }
  for (const [service, image] of Object.entries(serviceImages)) {
    if (adoption.serviceImages[service] !== image) {
      throw new Error("container image mismatch");
    }
  }
  return records;
}

/** Discover the Compose profiles behind containers that actually exist.
 *  Mirrors the desktop's discoverActiveWorkspaceComposeProfiles so the
 *  operator CLI does not need `--profile` when the stack is already up.
 *  Best-effort: a build that cannot list profiles falls back to none. */
async function discoverActiveProfiles(
  docker,
  project,
  composeFiles,
  baseInspection,
) {
  const baseArgs = composeArgs(project, composeFiles, "inspect");
  const listArgs = [...baseArgs.slice(0, -3), "config", "--profiles"];
  let available;
  try {
    const listed = await dockerChecked(docker, listArgs);
    available = String(listed ?? "")
      .split(/\r?\n/)
      .map((profile) => profile.trim())
      .filter((profile) => SAFE_IDENTIFIER.test(profile));
  } catch {
    return [];
  }
  if (available.length === 0) return [];
  let services;
  try {
    services = new Set(
      parseComposeRecords(
        await dockerChecked(
          docker,
          composeArgs(project, composeFiles, "status"),
        ),
      ).map((record) => record.Service ?? record.service),
    );
  } catch {
    return [];
  }
  const baseServices = new Set(baseInspection.services);
  const active = [];
  for (const profile of available) {
    try {
      const inspected = parseComposeConfig(
        await dockerChecked(
          docker,
          composeArgs(project, composeFiles, "inspect", [profile]),
        ),
      );
      if (
        inspected.services.some(
          (service) => !baseServices.has(service) && services.has(service),
        )
      ) {
        active.push(profile);
      }
    } catch {
      continue;
    }
  }
  return active;
}

async function inspect(input, dependencies) {
  const parsed = normalizeParsed(input);
  const fileSystem = dependencies.fileSystem ?? defaultFileSystem();
  const docker = dependencies.docker ?? defaultDocker;
  ensureComposeFiles(fileSystem, parsed.composeFiles);
  const stdout = await dockerChecked(
    docker,
    plan({ ...parsed, action: "inspect" }),
  );
  const inspection = parseComposeConfig(stdout);
  // No --profile was passed: discover the profiles whose containers already
  // exist, exactly as the desktop does, so the operator CLI does not need to
  // repeat the flags the live deployment was started with.
  if (parsed.composeProfiles.length > 0) {
    return { ...inspection, composeProfiles: parsed.composeProfiles };
  }
  const active = await discoverActiveProfiles(
    docker,
    parsed.project,
    parsed.composeFiles,
    inspection,
  );
  if (active.length === 0) {
    return { ...inspection, composeProfiles: [] };
  }
  const withProfiles = parseComposeConfig(
    await dockerChecked(
      docker,
      composeArgs(parsed.project, parsed.composeFiles, "inspect", active),
    ),
  );
  return { ...withProfiles, composeProfiles: active };
}

async function run(input, dependencies = {}) {
  const parsed = normalizeParsed(input);
  if (parsed.action === "help") {
    return { ok: true, help: usage() };
  }
  if (parsed.action === "adopt" && parsed.confirmed !== true) {
    throw new Error("adopt requires --confirm or --yes");
  }
  if (parsed.action !== "adopt" && parsed.confirmed !== undefined) {
    throw new Error(`unexpected argument for ${parsed.action}`);
  }

  const fileSystem = dependencies.fileSystem ?? defaultFileSystem();
  const docker = dependencies.docker ?? defaultDocker;
  const now = dependencies.now ?? (() => new Date().toISOString());

  if (parsed.action === "inspect") {
    const inspected = await inspect(parsed, { fileSystem, docker });
    if (inspected.project !== parsed.project) {
      throw new Error("deployment/project mismatch");
    }
    return {
      ok: true,
      action: "inspect",
      project: inspected.project,
      serviceImages: inspected.serviceImages,
      services: inspected.services,
      images: inspected.images,
      optionalServices: inspected.optionalServices,
      composeProfiles: inspected.composeProfiles,
    };
  }

  if (parsed.action === "adopt") {
    if (
      parsed.composeFiles.some(
        (composeFile) => resolve(parsed.adoptionFile) === resolve(composeFile),
      )
    ) {
      throw new Error("adoption file must not replace a compose file");
    }
    const inspected = await inspect(parsed, { fileSystem, docker });
    const adoption = createAdoption(
      { ...parsed, composeProfiles: inspected.composeProfiles },
      inspected,
      now,
    );
    const statusOutput = await dockerChecked(
      docker,
      composeArgs(
        adoption.composeProject,
        adoption.composeFiles,
        "status",
        adoption.composeProfiles,
      ),
    );
    inspectComposeContainers(statusOutput, adoption, inspected.optionalServices);
    fileSystem.writeText(
      parsed.adoptionFile,
      `${JSON.stringify(adoption, null, 2)}\n`,
    );
    return {
      ok: true,
      action: "adopt",
      deploymentId: adoption.deploymentId,
      composeProject: adoption.composeProject,
      serviceImages: adoption.serviceImages,
      composeProfiles: adoption.composeProfiles,
      services: adoption.expectedServices,
      images: adoption.expectedImages,
    };
  }

  const adoption = readAdoption(fileSystem, parsed.adoptionFile);
  assertAdoptionMatchesParsed(adoption, parsed);
  ensureComposeFiles(fileSystem, adoption.composeFiles);
  const inspectionArgv = composeArgs(
    adoption.composeProject,
    adoption.composeFiles,
    "inspect",
    adoption.composeProfiles ?? [],
  );
  const inspection = parseComposeConfig(
    await dockerChecked(docker, inspectionArgv),
  );
  validateInspection(inspection, {
    project: adoption.composeProject,
    serviceImages: adoption.serviceImages,
  });

  const statusArgv = composeArgs(
    adoption.composeProject,
    adoption.composeFiles,
    "status",
    adoption.composeProfiles ?? [],
  );
  const statusOutput = await dockerChecked(docker, statusArgv);
  const containers = inspectComposeContainers(
    statusOutput,
    adoption,
    inspection.optionalServices,
  );
  if (parsed.action === "status") {
    return {
      ok: true,
      action: parsed.action,
      deploymentId: adoption.deploymentId,
      composeProject: adoption.composeProject,
      containers,
    };
  }

  await dockerChecked(docker, plan(parsed, adoption));
  return {
    ok: true,
    action: parsed.action,
    deploymentId: adoption.deploymentId,
    composeProject: adoption.composeProject,
  };
}

async function main() {
  const result = await run(process.argv.slice(2));
  if (typeof result.help === "string") {
    process.stdout.write(`${result.help}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }
  return 0;
}

module.exports = {
  ACTIONS: [...ACTIONS],
  DESKTOP_LIFECYCLE_MESSAGE,
  WINDOWS_DOCKER_PATH,
  usage,
  parse,
  parseCli: parse,
  validateAdoption,
  parseComposeConfig,
  validateInspection,
  createAdoption,
  composeArgs,
  plan,
  inspect,
  run,
  runLifecycle: run,
  main,
};

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(
        `[workspace-lifecycle] ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      process.exit(1);
    });
}

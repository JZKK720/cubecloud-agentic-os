import { execFile } from "node:child_process";
import { chmodSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { WorkspaceControlManifest } from "../shared/workspace-control";
import {
  normalizeTrustedWorkspaceOrigin,
  type CubecloudAgentProbeResult,
} from "./cubecloud-agent-probe";
import {
  startWorkspaceSupervisor,
  stopWorkspaceSupervisor,
  type WorkspaceSupervisorStatus,
} from "./cubecloud-agent-supervisor";
import { HERMES_HOME } from "./homer";
import { safeWriteFile } from "./utils";
import {
  createWorkspaceActionId,
  recordWorkspaceAction,
  workspaceAuditErrorMessage,
  type WorkspaceAuditOptions,
} from "./workspace-audit";

const WINDOWS_DOCKER_PATH =
  "C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe";
const DOCKER_TIMEOUT_MS = 120_000;
const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const DIGEST_PINNED_IMAGE =
  /^[A-Za-z0-9][A-Za-z0-9._/@:+-]*@sha256:[a-f0-9]{64}$/;
const DISPLAY_SAFE_IMAGE = /^[A-Za-z0-9][A-Za-z0-9._/@:+-]*$/;
const SHELL_METACHARACTER = /[\0\r\n;&|<>`$(){}\x5b\x5d!"']/;

export type WorkspaceLifecycleMode =
  | "external-attach"
  | "local-cli"
  | "managed-compose";

export type WorkspaceLifecycleAction =
  | "inspect"
  | "adopt"
  | "status"
  | "start"
  | "stop"
  | "restart";

export type WorkspaceLifecycleRecoveryAction = Extract<
  WorkspaceLifecycleAction,
  "inspect" | "status" | "start"
>;

export interface WorkspaceAdoption {
  schemaVersion: 2;
  deploymentId: string;
  composeProject: string;
  composeFiles: string[];
  composeProfiles?: string[];
  serviceImages: Record<string, string>;
  expectedServices: string[];
  expectedImages: string[];
  adoptedAt: string;
}

export interface WorkspaceLifecycleAuthority {
  schemaVersion: 2;
  targetOrigin: string;
  workspaceId: string;
  deploymentId: string;
  lifecycleOwner: "docker-compose" | "local-cli";
  lifecycleMode: WorkspaceLifecycleMode;
  composeProject: string;
  serviceImages: Record<string, string> | null;
  verifiedAt: string;
  mode: WorkspaceLifecycleMode;
}

export interface WorkspaceLifecycleState {
  mode: WorkspaceLifecycleMode;
  actions: WorkspaceLifecycleAction[];
}

export interface WorkspaceComposeInspection {
  project: string;
  serviceImages: Record<string, string>;
  services: string[];
  images: string[];
  optionalServices: string[];
}

export interface WorkspaceAdoptionCandidate {
  composeFiles: string[];
  composeProfiles?: string[];
  serviceImages: Record<string, string>;
  expectedServices: string[];
  expectedImages: string[];
}

export interface WorkspaceLifecycleAdoptionSummary {
  deploymentId: string;
  composeProject: string;
  composeProfiles: string[];
  serviceImages: Record<string, string>;
  services: string[];
  images: string[];
  dataVolumePolicy: string;
  rollbackBehavior: string;
}

export interface WorkspaceLifecycleAdoptionPrompt {
  chooseComposeFiles: () => Promise<string[] | null>;
  confirmAdoption: (
    summary: WorkspaceLifecycleAdoptionSummary,
  ) => Promise<boolean>;
}

export type WorkspaceDockerRunner = (argv: string[]) => Promise<
  | string
  | {
      status?: number | null;
      stdout?: string | Buffer;
      stderr?: string | Buffer;
      error?: Error;
    }
>;

export interface WorkspaceLocalCliActionResult {
  ok?: boolean;
  running?: boolean;
  state?: WorkspaceSupervisorStatus["state"];
  error?: string | null;
  lastError?: string | null;
  reason?: string | null;
}

export interface WorkspaceLocalCliRunnerObject {
  start: () => Promise<WorkspaceLocalCliActionResult>;
  stop: () => Promise<WorkspaceLocalCliActionResult>;
}

export type WorkspaceLocalCliRunner =
  | WorkspaceLocalCliRunnerObject
  | ((action: "start" | "stop") => Promise<WorkspaceLocalCliActionResult>);

export interface WorkspaceLifecycleOptions {
  adoption?: WorkspaceAdoption | null;
  authority?: WorkspaceLifecycleAuthority | null;
  homeDir?: string;
  auditOptions?: WorkspaceAuditOptions;
  docker?: WorkspaceDockerRunner;
  composeFileExists?: (composeFile: string) => boolean;
  localCli?: WorkspaceLocalCliRunner;
  authorityNow?: () => string;
  manifestSource?: "live" | "persisted-authority";
  targetOrigin?: string;
}

export interface WorkspaceLifecycleRecoveryOptions extends WorkspaceLifecycleOptions {
}

export function isWorkspaceLifecycleOfflineRecoveryEligible(
  probe: Pick<
    CubecloudAgentProbeResult,
    | "reachable"
    | "transportUnreachable"
    | "manifest"
    | "manifestRefused"
    | "contractDrift"
  >,
): boolean {
  return (
    probe.reachable === false &&
    probe.transportUnreachable === true &&
    probe.manifest === null &&
    probe.manifestRefused === false &&
    probe.contractDrift === "unsupported"
  );
}

export interface PublicWorkspaceLifecycleState extends WorkspaceLifecycleState {
  adopted: boolean;
  deploymentId?: string;
  composeProject?: string;
  serviceImages?: Record<string, string>;
  expectedServices?: string[];
  expectedImages?: string[];
  adoptedAt?: string;
}

export interface WorkspaceLifecycleResult {
  ok: boolean;
  desktopOnly?: boolean;
  blocked?: boolean;
  cancelled?: boolean;
  error: string | null;
  action?: WorkspaceLifecycleAction;
  state?: PublicWorkspaceLifecycleState;
  containers?: unknown[];
  auditError?: string;
  authorityError?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeValue(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    !SHELL_METACHARACTER.test(value)
  );
}

function isSafeIdentifier(value: unknown): value is string {
  return isSafeValue(value) && SAFE_IDENTIFIER.test(value);
}

function isDigestPinnedImage(value: unknown): value is string {
  return isSafeValue(value) && DIGEST_PINNED_IMAGE.test(value);
}

function isDisplaySafeImage(value: unknown): value is string {
  return isSafeValue(value) && DISPLAY_SAFE_IMAGE.test(value);
}

function isStringArray(
  value: unknown,
  predicate: (item: unknown) => item is string,
): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => predicate(item)) &&
    new Set(value).size === value.length
  );
}

function isComposeFileArray(value: unknown): value is string[] {
  return isStringArray(value, isSafeValue);
}

function isComposeProfileArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => isSafeIdentifier(item)) &&
    new Set(value).size === value.length
  );
}

function isImageArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => isDigestPinnedImage(item))
  );
}

function isDisplayImageArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => isDisplaySafeImage(item))
  );
}

function isServiceImageMap(
  value: unknown,
  imagePredicate: (item: unknown) => item is string,
): value is Record<string, string> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length > 0 &&
    entries.every(
      ([service, image]) => isSafeIdentifier(service) && imagePredicate(image),
    )
  );
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const keys = Object.keys(value);
  return (
    keys.length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

function derivedExpectedServices(
  serviceImages: Record<string, string>,
): string[] {
  return Object.keys(serviceImages).sort();
}

function derivedExpectedImages(
  serviceImages: Record<string, string>,
): string[] {
  return Object.values(serviceImages).sort();
}

function assertWorkspaceAdoptionCandidate(
  candidate: WorkspaceAdoptionCandidate,
): void {
  if (
    !candidate ||
    !isComposeFileArray(candidate.composeFiles) ||
    (candidate.composeProfiles !== undefined &&
      !isComposeProfileArray(candidate.composeProfiles)) ||
    !isStringArray(candidate.expectedServices, isSafeIdentifier) ||
    !isDisplayImageArray(candidate.expectedImages) ||
    !isServiceImageMap(candidate.serviceImages, isDisplaySafeImage)
  ) {
    throw new Error("invalid workspace adoption candidate");
  }
  if (
    !candidate.expectedImages.every(isDigestPinnedImage) ||
    !isServiceImageMap(candidate.serviceImages, isDigestPinnedImage)
  ) {
    throw new Error("expected images must be digest-pinned");
  }
  if (
    !equalOrderedArrays(
      candidate.expectedServices,
      derivedExpectedServices(candidate.serviceImages),
    ) ||
    !equalOrderedArrays(
      candidate.expectedImages,
      derivedExpectedImages(candidate.serviceImages),
    )
  ) {
    throw new Error("invalid workspace adoption candidate");
  }
}

export function isWorkspaceAdoption(
  value: unknown,
): value is WorkspaceAdoption {
  const requiredKeys = [
    "schemaVersion",
    "deploymentId",
    "composeProject",
    "composeFiles",
    "serviceImages",
    "expectedServices",
    "expectedImages",
    "adoptedAt",
  ];
  if (
    !isRecord(value) ||
    !requiredKeys.every((key) => Object.hasOwn(value, key)) ||
    !Object.keys(value).every(
      (key) => requiredKeys.includes(key) || key === "composeProfiles",
    ) ||
    value.schemaVersion !== 2 ||
    !isSafeIdentifier(value.deploymentId) ||
    !isSafeIdentifier(value.composeProject) ||
    !isComposeFileArray(value.composeFiles) ||
    (value.composeProfiles !== undefined &&
      !isComposeProfileArray(value.composeProfiles)) ||
    !isServiceImageMap(value.serviceImages, isDigestPinnedImage) ||
    !isStringArray(value.expectedServices, isSafeIdentifier) ||
    !isImageArray(value.expectedImages) ||
    typeof value.adoptedAt !== "string" ||
    value.adoptedAt.trim() === "" ||
    !Number.isFinite(Date.parse(value.adoptedAt)) ||
    !equalOrderedArrays(
      value.expectedServices,
      derivedExpectedServices(value.serviceImages),
    ) ||
    !equalOrderedArrays(
      value.expectedImages,
      derivedExpectedImages(value.serviceImages),
    )
  ) {
    return false;
  }
  return true;
}

export function assertWorkspaceAdoption(
  value: unknown,
): asserts value is WorkspaceAdoption {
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
  if (!isWorkspaceAdoption(value)) {
    throw new Error("invalid workspace adoption");
  }
}

export function isWorkspaceLifecycleAuthority(
  value: unknown,
): value is WorkspaceLifecycleAuthority {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "schemaVersion",
      "targetOrigin",
      "workspaceId",
      "deploymentId",
      "lifecycleOwner",
      "lifecycleMode",
      "composeProject",
      "serviceImages",
      "verifiedAt",
      "mode",
    ]) ||
    value.schemaVersion !== 2 ||
    typeof value.targetOrigin !== "string" ||
    normalizeTrustedWorkspaceOrigin(value.targetOrigin) !== value.targetOrigin ||
    !isSafeValue(value.workspaceId) ||
    !isSafeIdentifier(value.deploymentId) ||
    typeof value.verifiedAt !== "string" ||
    value.verifiedAt.trim() === "" ||
    !Number.isFinite(Date.parse(value.verifiedAt))
  ) {
    return false;
  }

  if (
    value.lifecycleOwner === "docker-compose" &&
    (value.lifecycleMode === "external-attach" ||
      value.lifecycleMode === "managed-compose")
  ) {
    return (
      isSafeIdentifier(value.composeProject) &&
      (value.mode === "managed-compose" ||
        value.mode === value.lifecycleMode) &&
      (value.serviceImages === null ||
        isServiceImageMap(value.serviceImages, isDigestPinnedImage))
    );
  }

  return (
    value.lifecycleOwner === "local-cli" &&
    value.lifecycleMode === "local-cli" &&
    value.composeProject === "" &&
    value.serviceImages === null &&
    value.mode === "local-cli"
  );
}

export function assertWorkspaceLifecycleAuthority(
  value: unknown,
): asserts value is WorkspaceLifecycleAuthority {
  if (isRecord(value) && value.schemaVersion === 1) {
    throw new Error(
      "legacy workspace lifecycle authority schemaVersion 1 is unsupported; reconnect this workspace",
    );
  }
  if (
    isRecord(value) &&
    value.schemaVersion === 2 &&
    (!Object.hasOwn(value, "targetOrigin") ||
      !Object.hasOwn(value, "workspaceId"))
  ) {
    throw new Error(
      "legacy workspace lifecycle authority is unsupported; reconnect this workspace",
    );
  }
  if (!isWorkspaceLifecycleAuthority(value)) {
    throw new Error("invalid workspace lifecycle authority");
  }
}

function equalArrays(actual: string[], expected: string[]): boolean {
  const a = [...actual].sort();
  const b = [...expected].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function equalOrderedArrays(actual: string[], expected: string[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  );
}

function equalServiceImages(
  actual: Record<string, string>,
  expected: Record<string, string>,
): boolean {
  const actualServices = Object.keys(actual).sort();
  const expectedServices = Object.keys(expected).sort();
  return (
    actualServices.length === expectedServices.length &&
    actualServices.every(
      (service, index) =>
        service === expectedServices[index] &&
        actual[service] === expected[service],
    )
  );
}

function cloneServiceImages(
  serviceImages: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    derivedExpectedServices(serviceImages).map((service) => [
      service,
      serviceImages[service],
    ]),
  );
}

function assertWorkspaceComposeInspection(
  inspection: WorkspaceComposeInspection,
): void {
  if (
    !inspection ||
    !isSafeIdentifier(inspection.project) ||
    !isServiceImageMap(inspection.serviceImages, isDisplaySafeImage) ||
    !isStringArray(inspection.services, isSafeIdentifier) ||
    !isDisplayImageArray(inspection.images) ||
    !equalOrderedArrays(
      inspection.services,
      derivedExpectedServices(inspection.serviceImages),
    ) ||
    !equalOrderedArrays(
      inspection.images,
      derivedExpectedImages(inspection.serviceImages),
    ) ||
    !isOptionalServiceArray(inspection.optionalServices) ||
    !inspection.optionalServices.every((service) =>
      Object.hasOwn(inspection.serviceImages, service),
    )
  ) {
    throw new Error("invalid Docker Compose config inspection");
  }
}

function isOptionalServiceArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item) => isSafeIdentifier(item)) &&
    new Set(value).size === value.length &&
    equalOrderedArrays(value, [...value].sort())
  );
}

function assertManifestMatchesAdoption(
  manifest: WorkspaceControlManifest,
  adoption: WorkspaceAdoption,
): void {
  if (
    adoption.deploymentId !== manifest.server.deployment_id ||
    adoption.composeProject !== manifest.lifecycle.compose_project
  ) {
    throw new Error("deployment/project mismatch");
  }
}

export function resolveWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  adoption: WorkspaceAdoption | null,
): WorkspaceLifecycleState {
  const mode = manifest.lifecycle.mode;
  if (mode === "local-cli") {
    if (!isWorkspaceLocalCliManifest(manifest)) {
      throw new Error("local-cli lifecycle mode must be owned by local-cli");
    }
    return {
      mode,
      actions: ["inspect", "start", "stop"],
    };
  }

  if (adoption !== null) {
    assertWorkspaceAdoption(adoption);
  }

  if (mode !== "external-attach" && mode !== "managed-compose") {
    throw new Error(`unsupported workspace lifecycle mode: ${mode}`);
  }

  if (adoption !== null) {
    assertManifestMatchesAdoption(manifest, adoption);
    if (manifest.lifecycle.adoptable || mode === "managed-compose") {
      return {
        mode: "managed-compose",
        actions: ["inspect", "start", "stop", "restart"],
      };
    }
  }

  return {
    mode,
    actions: ["inspect"],
  };
}

export function isWorkspaceLocalCliManifest(
  manifest: WorkspaceControlManifest,
): boolean {
  return (
    manifest.lifecycle.mode === "local-cli" &&
    manifest.lifecycle.owner === "local-cli"
  );
}

export function publicWorkspaceLifecycleState(
  manifest: WorkspaceControlManifest,
  adoption: WorkspaceAdoption | null,
): PublicWorkspaceLifecycleState {
  const state = resolveWorkspaceLifecycle(manifest, adoption);
  if (state.mode === "local-cli" || adoption === null) {
    return { ...state, adopted: false };
  }
  return {
    ...state,
    adopted: true,
    deploymentId: adoption.deploymentId,
    composeProject: adoption.composeProject,
    serviceImages: cloneServiceImages(adoption.serviceImages),
    expectedServices: [...adoption.expectedServices],
    expectedImages: [...adoption.expectedImages],
    adoptedAt: adoption.adoptedAt,
  };
}

export function workspaceAdoptionPath(homeDir = HERMES_HOME): string {
  return join(homeDir, "desktop", "workspace-adoption.json");
}

export function workspaceLifecycleAuthorityPath(homeDir = HERMES_HOME): string {
  return join(homeDir, "desktop", "workspace-lifecycle-authority.json");
}

export function readWorkspaceAdoption(
  homeDir = HERMES_HOME,
): WorkspaceAdoption | null {
  const file = workspaceAdoptionPath(homeDir);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  assertWorkspaceAdoption(parsed);
  return parsed;
}

export function readWorkspaceLifecycleAuthority(
  homeDir = HERMES_HOME,
): WorkspaceLifecycleAuthority | null {
  const file = workspaceLifecycleAuthorityPath(homeDir);
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("invalid workspace lifecycle authority JSON");
  }
  assertWorkspaceLifecycleAuthority(parsed);
  return parsed;
}

export function createWorkspaceLifecycleAuthority(
  manifest: WorkspaceControlManifest,
  targetOrigin: string,
  now: () => string = () => new Date().toISOString(),
  state?: PublicWorkspaceLifecycleState | null,
): WorkspaceLifecycleAuthority {
  const normalizedTargetOrigin =
    normalizeTrustedWorkspaceOrigin(targetOrigin);
  if (normalizedTargetOrigin === null) {
    throw new Error("invalid workspace lifecycle target origin");
  }
  const lifecycleOwner = manifest.lifecycle.owner;
  const lifecycleMode = manifest.lifecycle.mode;
  const composeProject = manifest.lifecycle.compose_project;
  if (
    !(
      (lifecycleOwner === "docker-compose" &&
        (lifecycleMode === "external-attach" ||
          lifecycleMode === "managed-compose")) ||
      (lifecycleOwner === "local-cli" && lifecycleMode === "local-cli")
    )
  ) {
    throw new Error("unsupported workspace lifecycle authority");
  }

  const authority: WorkspaceLifecycleAuthority = {
    schemaVersion: 2,
    targetOrigin: normalizedTargetOrigin,
    workspaceId: manifest.workspace.id,
    deploymentId: manifest.server.deployment_id,
    lifecycleOwner,
    lifecycleMode,
    composeProject,
    serviceImages:
      state?.adopted === true && state.serviceImages
        ? cloneServiceImages(state.serviceImages)
        : null,
    verifiedAt: now(),
    mode: state?.mode ?? lifecycleMode,
  };
  assertWorkspaceLifecycleAuthority(authority);
  return authority;
}

export function writeWorkspaceLifecycleAuthority(
  authority: WorkspaceLifecycleAuthority,
  homeDir = HERMES_HOME,
): void {
  assertWorkspaceLifecycleAuthority(authority);
  const file = workspaceLifecycleAuthorityPath(homeDir);
  safeWriteFile(file, `${JSON.stringify(authority, null, 2)}\n`);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows uses the per-user profile ACL.
  }
}

export function persistWorkspaceLifecycleAuthority(
  manifest: WorkspaceControlManifest,
  targetOrigin: string,
  homeDir = HERMES_HOME,
  now: () => string = () => new Date().toISOString(),
  state?: PublicWorkspaceLifecycleState | null,
): WorkspaceLifecycleAuthority {
  const authority = createWorkspaceLifecycleAuthority(
    manifest,
    targetOrigin,
    now,
    state,
  );
  writeWorkspaceLifecycleAuthority(authority, homeDir);
  return authority;
}

export function writeWorkspaceAdoption(
  adoption: WorkspaceAdoption,
  homeDir = HERMES_HOME,
): void {
  assertWorkspaceAdoption(adoption);
  const file = workspaceAdoptionPath(homeDir);
  safeWriteFile(file, `${JSON.stringify(adoption, null, 2)}\n`);
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows uses the per-user profile ACL.
  }
}

function assertAdoptableManifest(manifest: WorkspaceControlManifest): void {
  if (manifest.lifecycle.owner !== "docker-compose") {
    throw new Error(
      `workspace lifecycle is owned by ${manifest.lifecycle.owner || "an undeclared owner"}`,
    );
  }
  if (
    manifest.lifecycle.mode !== "external-attach" &&
    manifest.lifecycle.mode !== "managed-compose"
  ) {
    throw new Error("workspace lifecycle is not Compose-managed");
  }
  if (
    !manifest.lifecycle.adoptable &&
    manifest.lifecycle.mode !== "managed-compose"
  ) {
    throw new Error("workspace lifecycle is not adoptable");
  }
  if (
    !isSafeIdentifier(manifest.server.deployment_id) ||
    !isSafeIdentifier(manifest.lifecycle.compose_project)
  ) {
    throw new Error("invalid deployment/project identity");
  }
}

function composeBaseArgs(
  project: string,
  composeFiles: string[],
  composeProfiles: string[] = [],
): string[] {
  if (
    !isSafeIdentifier(project) ||
    !isComposeFileArray(composeFiles) ||
    !isComposeProfileArray(composeProfiles)
  ) {
    throw new Error("invalid Compose project or files");
  }
  return [
    "compose",
    "-p",
    project,
    ...composeFiles.flatMap((composeFile) => ["-f", composeFile]),
    ...composeProfiles.flatMap((profile) => ["--profile", profile]),
  ];
}

export function planWorkspaceComposeAction(
  action: WorkspaceLifecycleAction,
  adoption: WorkspaceAdoption,
): string[] {
  assertWorkspaceAdoption(adoption);
  const base = composeBaseArgs(
    adoption.composeProject,
    adoption.composeFiles,
    adoption.composeProfiles ?? [],
  );
  if (action === "inspect" || action === "adopt") {
    return [...base, "config", "--format", "json"];
  }
  if (action === "status") {
    return [...base, "ps", "--all", "--format", "json"];
  }
  if (action === "start" || action === "stop" || action === "restart") {
    return [...base, action];
  }
  throw new Error(`unsupported workspace lifecycle action: ${String(action)}`);
}

export function parseWorkspaceComposeConfig(
  stdout: string | Buffer,
): WorkspaceComposeInspection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(stdout).trim());
  } catch {
    throw new Error("Docker Compose config returned invalid JSON");
  }
  if (
    !isRecord(parsed) ||
    !isSafeIdentifier(parsed.name) ||
    !isRecord(parsed.services)
  ) {
    throw new Error("Docker Compose config is missing project/services");
  }
  const serviceMap = parsed.services;
  const services = Object.keys(serviceMap).sort();
  if (services.length === 0 || !services.every(isSafeIdentifier)) {
    throw new Error("Docker Compose config has invalid services");
  }
  const images = services.map((service) => {
    const descriptor = serviceMap[service];
    if (!isRecord(descriptor) || !isSafeValue(descriptor.image)) {
      throw new Error(`Docker Compose service ${service} has no image`);
    }
    return descriptor.image;
  });
  const serviceImages = Object.fromEntries(
    services.map((service, index) => [service, images[index]]),
  );
  const optionalServices = services.filter((service) => {
    const descriptor = serviceMap[service];
    return isRecord(descriptor) && descriptor.restart === "no";
  });
  return {
    project: parsed.name,
    serviceImages,
    services,
    images: [...images].sort(),
    optionalServices,
  };
}

function parseWorkspaceComposeProfiles(stdout: string | Buffer): string[] {
  const profiles = String(stdout)
    .split(/\r?\n/)
    .map((profile) => profile.trim())
    .filter(Boolean);
  if (!isComposeProfileArray(profiles)) {
    throw new Error("Docker Compose returned invalid profiles");
  }
  return [...profiles].sort();
}

function parseWorkspaceComposeServices(stdout: string | Buffer): string[] {
  const raw = String(stdout).trim();
  if (!raw) return [];
  let records: unknown[];
  try {
    const parsed: unknown = JSON.parse(raw);
    records = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    records = raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line) as unknown);
  }
  const services = records.map((record) => {
    if (!isRecord(record) || !isSafeIdentifier(record.Service)) {
      throw new Error("Docker Compose ps returned invalid service data");
    }
    return record.Service;
  });
  return [...new Set(services)].sort();
}

async function discoverActiveWorkspaceComposeProfiles(
  project: string,
  composeFiles: string[],
  baseInspection: WorkspaceComposeInspection,
  docker: WorkspaceDockerRunner,
): Promise<string[]> {
  const baseArgs = composeBaseArgs(project, composeFiles);
  const available = parseWorkspaceComposeProfiles(
    await dockerStdout(docker, [...baseArgs, "config", "--profiles"]),
  );
  if (available.length === 0) return [];

  const createdServices = new Set(
    parseWorkspaceComposeServices(
      await dockerStdout(docker, [
        ...baseArgs,
        "ps",
        "--all",
        "--format",
        "json",
      ]),
    ),
  );
  const baseServices = new Set(baseInspection.services);
  const active: string[] = [];
  for (const profile of available) {
    const inspected = parseWorkspaceComposeConfig(
      await dockerStdout(docker, [
        ...composeBaseArgs(project, composeFiles, [profile]),
        "config",
        "--format",
        "json",
      ]),
    );
    if (
      inspected.services.some(
        (service) => !baseServices.has(service) && createdServices.has(service),
      )
    ) {
      active.push(profile);
    }
  }
  return active;
}

export async function inspectWorkspaceComposeFiles(
  manifest: WorkspaceControlManifest,
  composeFiles: string[],
  options: Pick<WorkspaceLifecycleOptions, "docker" | "composeFileExists"> = {},
): Promise<WorkspaceAdoptionCandidate> {
  assertAdoptableManifest(manifest);
  if (!isComposeFileArray(composeFiles)) {
    throw new Error("invalid workspace adoption candidate");
  }
  const exists = options.composeFileExists ?? composeFileExists;
  if (!composeFiles.every((composeFile) => exists(composeFile))) {
    throw new Error("one or more compose files do not exist or are not files");
  }
  const baseInspection = parseWorkspaceComposeConfig(
    await dockerStdout(options.docker ?? defaultDocker, [
      ...composeBaseArgs(manifest.lifecycle.compose_project, composeFiles),
      "config",
      "--format",
      "json",
    ]),
  );
  if (baseInspection.project !== manifest.lifecycle.compose_project) {
    throw new Error("deployment/project mismatch");
  }
  const docker = options.docker ?? defaultDocker;
  const composeProfiles = await discoverActiveWorkspaceComposeProfiles(
    manifest.lifecycle.compose_project,
    composeFiles,
    baseInspection,
    docker,
  );
  const inspection =
    composeProfiles.length === 0
      ? baseInspection
      : parseWorkspaceComposeConfig(
          await dockerStdout(docker, [
            ...composeBaseArgs(
              manifest.lifecycle.compose_project,
              composeFiles,
              composeProfiles,
            ),
            "config",
            "--format",
            "json",
          ]),
        );
  if (inspection.project !== manifest.lifecycle.compose_project) {
    throw new Error("deployment/project mismatch");
  }
  if (!inspection.images.every(isDigestPinnedImage)) {
    throw new Error("expected images must be digest-pinned");
  }

  const candidate: WorkspaceAdoptionCandidate = {
    composeFiles: [...composeFiles],
    composeProfiles,
    serviceImages: cloneServiceImages(inspection.serviceImages),
    expectedServices: derivedExpectedServices(inspection.serviceImages),
    expectedImages: derivedExpectedImages(inspection.serviceImages),
  };
  assertWorkspaceAdoptionCandidate(candidate);
  return candidate;
}

export const inspectWorkspaceComposeFile = inspectWorkspaceComposeFiles;

export function publicWorkspaceLifecycleAdoptionSummary(
  manifest: WorkspaceControlManifest,
  candidate: WorkspaceAdoptionCandidate,
): WorkspaceLifecycleAdoptionSummary {
  assertAdoptableManifest(manifest);
  assertWorkspaceAdoptionCandidate(candidate);
  return {
    deploymentId: manifest.server.deployment_id,
    composeProject: manifest.lifecycle.compose_project,
    composeProfiles: [...(candidate.composeProfiles ?? [])],
    serviceImages: cloneServiceImages(candidate.serviceImages),
    services: [...candidate.expectedServices],
    images: [...candidate.expectedImages],
    dataVolumePolicy:
      "Data volumes are retained. Lifecycle controls never run down or remove volumes.",
    rollbackBehavior:
      "Cancel or failure leaves the current adoption unchanged. Adoption does not start, stop, or restart services.",
  };
}

function assertInspectionMatchesAdoption(
  adoption: WorkspaceAdoption,
  inspection: WorkspaceComposeInspection,
): void {
  assertWorkspaceComposeInspection(inspection);
  if (inspection.project !== adoption.composeProject) {
    throw new Error("deployment/project mismatch");
  }
  if (
    !equalArrays(
      derivedExpectedServices(inspection.serviceImages),
      derivedExpectedServices(adoption.serviceImages),
    )
  ) {
    throw new Error("expected services mismatch");
  }
  if (!equalServiceImages(inspection.serviceImages, adoption.serviceImages)) {
    throw new Error("expected images mismatch: service image mapping mismatch");
  }
}

export function createWorkspaceAdoption(
  manifest: WorkspaceControlManifest,
  candidate: WorkspaceAdoptionCandidate,
  inspection: WorkspaceComposeInspection,
  now: () => string = () => new Date().toISOString(),
): WorkspaceAdoption {
  assertAdoptableManifest(manifest);
  assertWorkspaceAdoptionCandidate(candidate);
  assertWorkspaceComposeInspection(inspection);
  if (inspection.project !== manifest.lifecycle.compose_project) {
    throw new Error("deployment/project mismatch");
  }
  if (
    !equalArrays(
      derivedExpectedServices(inspection.serviceImages),
      derivedExpectedServices(candidate.serviceImages),
    )
  ) {
    throw new Error("expected services mismatch");
  }
  if (!equalServiceImages(inspection.serviceImages, candidate.serviceImages)) {
    throw new Error("expected images mismatch: service image mapping mismatch");
  }
  if (
    !isServiceImageMap(inspection.serviceImages, isDigestPinnedImage) ||
    !inspection.images.every(isDigestPinnedImage)
  ) {
    throw new Error("expected images must be digest-pinned");
  }

  const adoption: WorkspaceAdoption = {
    schemaVersion: 2,
    deploymentId: manifest.server.deployment_id,
    composeProject: manifest.lifecycle.compose_project,
    composeFiles: [...candidate.composeFiles],
    composeProfiles: [...(candidate.composeProfiles ?? [])],
    serviceImages: cloneServiceImages(candidate.serviceImages),
    expectedServices: derivedExpectedServices(candidate.serviceImages),
    expectedImages: derivedExpectedImages(candidate.serviceImages),
    adoptedAt: now(),
  };
  assertWorkspaceAdoption(adoption);
  return adoption;
}

function isMissingBinaryError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "EACCES";
}

function runDockerCommand(binary: string, argv: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      binary,
      argv,
      {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        timeout: DOCKER_TIMEOUT_MS,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(String(stdout));
        const detail = String(stderr ?? "").trim();
        if (detail) {
          (error as Error & { stderr?: string }).stderr = detail;
        }
        reject(error);
      },
    );
  });
}

async function defaultDocker(argv: string[]): Promise<string> {
  const candidates =
    process.platform === "win32" ? ["docker", WINDOWS_DOCKER_PATH] : ["docker"];
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      return await runDockerCommand(candidate, argv);
    } catch (error) {
      lastError = error;
      if (!isMissingBinaryError(error)) break;
    }
  }
  throw lastError;
}

async function dockerStdout(
  runner: WorkspaceDockerRunner,
  argv: string[],
): Promise<string> {
  const result = await runner(argv);
  if (typeof result === "string" || Buffer.isBuffer(result)) {
    return String(result);
  }
  if (result.error) {
    throw result.error;
  }
  if (
    result.status !== undefined &&
    result.status !== null &&
    result.status !== 0
  ) {
    const detail = String(result.stderr ?? "").trim();
    throw new Error(
      detail || `Docker lifecycle command failed with status ${result.status}`,
    );
  }
  return String(result.stdout ?? "");
}

function composeFileExists(composeFile: string): boolean {
  try {
    return statSync(composeFile).isFile();
  } catch {
    return false;
  }
}

function adoptionForOptions(
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions,
): WorkspaceAdoption | null {
  const adoption =
    options.adoption === undefined
      ? readWorkspaceAdoption(options.homeDir)
      : options.adoption;
  if (adoption !== null) {
    assertWorkspaceAdoption(adoption);
    assertManifestMatchesAdoption(manifest, adoption);
  }
  return adoption;
}

function assertCurrentLifecycleAuthority(
  manifest: WorkspaceControlManifest,
  adoption: WorkspaceAdoption | null,
  options: WorkspaceLifecycleOptions,
): void {
  if (options.targetOrigin === undefined) return;
  const authority =
    options.authority === undefined
      ? readWorkspaceLifecycleAuthority(options.homeDir)
      : options.authority;
  if (authority === null) return;
  assertAuthorityMatchesManifest(
    authority,
    manifest,
    adoption,
    options.targetOrigin,
  );
}

export async function inspectWorkspaceAdoption(
  manifest: WorkspaceControlManifest,
  adoption: WorkspaceAdoption,
  options: Pick<WorkspaceLifecycleOptions, "docker" | "composeFileExists"> = {},
): Promise<WorkspaceComposeInspection> {
  assertAdoptableManifest(manifest);
  assertWorkspaceAdoption(adoption);
  assertManifestMatchesAdoption(manifest, adoption);
  const exists = options.composeFileExists ?? composeFileExists;
  if (!adoption.composeFiles.every((composeFile) => exists(composeFile))) {
    throw new Error("one or more compose files do not exist or are not files");
  }
  const inspection = parseWorkspaceComposeConfig(
    await dockerStdout(
      options.docker ?? defaultDocker,
      planWorkspaceComposeAction("inspect", adoption),
    ),
  );
  assertInspectionMatchesAdoption(adoption, inspection);
  return inspection;
}

export async function adoptWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  candidate: WorkspaceAdoptionCandidate,
  options: Omit<WorkspaceLifecycleOptions, "adoption"> = {},
): Promise<WorkspaceLifecycleResult> {
  const actionId = createWorkspaceActionId();
  try {
    assertAdoptableManifest(manifest);
    assertWorkspaceAdoptionCandidate(candidate);
    const exists = options.composeFileExists ?? composeFileExists;
    if (
      !candidate.composeFiles.every((composeFile) => exists(composeFile))
    ) {
      throw new Error("one or more compose files do not exist or are not files");
    }
    const inspectionPlan = composeBaseArgs(
      manifest.lifecycle.compose_project,
      candidate.composeFiles,
      candidate.composeProfiles ?? [],
    );
    const inspection = parseWorkspaceComposeConfig(
      await dockerStdout(options.docker ?? defaultDocker, [
        ...inspectionPlan,
        "config",
        "--format",
        "json",
      ]),
    );
    const adoption = createWorkspaceAdoption(manifest, candidate, inspection);
    await inspectWorkspaceContainers(
      adoption,
      options.docker ?? defaultDocker,
      inspection.optionalServices,
    );
    writeWorkspaceAdoption(adoption, options.homeDir);
    return finishLifecycleAudit(
      {
        ok: true,
        error: null,
        action: "adopt",
        state: publicWorkspaceLifecycleState(manifest, adoption),
      },
      actionId,
      "adopt",
      manifest,
      options,
    );
  } catch (error) {
    return finishLifecycleAudit(
      {
        ok: false,
        desktopOnly: false,
        error: redactLifecycleError(error, candidate?.composeFiles),
      },
      actionId,
      "adopt",
      manifest,
      options,
    );
  }
}

export async function adoptWorkspaceLifecycleWithPrompt(
  manifest: WorkspaceControlManifest,
  prompt: WorkspaceLifecycleAdoptionPrompt,
  options: Omit<WorkspaceLifecycleOptions, "adoption"> = {},
): Promise<WorkspaceLifecycleResult> {
  const actionId = createWorkspaceActionId();
  let composeFiles: string[] | undefined;
  try {
    composeFiles = (await prompt.chooseComposeFiles()) ?? undefined;
    if (composeFiles === undefined) {
      return finishLifecycleAudit(
        {
          ok: false,
          cancelled: true,
          desktopOnly: false,
          error: null,
        },
        actionId,
        "adopt",
        manifest,
        options,
      );
    }
    const candidate = await inspectWorkspaceComposeFiles(
      manifest,
      composeFiles,
      options,
    );
    const confirmed = await prompt.confirmAdoption(
      publicWorkspaceLifecycleAdoptionSummary(manifest, candidate),
    );
    if (!confirmed) {
      return finishLifecycleAudit(
        {
          ok: false,
          cancelled: true,
          desktopOnly: false,
          error: null,
        },
        actionId,
        "adopt",
        manifest,
        options,
      );
    }
    return adoptWorkspaceLifecycle(manifest, candidate, options);
  } catch (error) {
    return finishLifecycleAudit(
      lifecycleAdoptionError(error, composeFiles),
      actionId,
      "adopt",
      manifest,
      options,
    );
  }
}

function lifecycleAdoptionError(
  error: unknown,
  composeFiles?: readonly string[],
): WorkspaceLifecycleResult {
  return {
    ok: false,
    desktopOnly: false,
    error: redactLifecycleError(error, composeFiles),
  };
}

function finishLifecycleAuthority(
  result: WorkspaceLifecycleResult,
  manifest: WorkspaceControlManifest | null,
  options: Pick<
    WorkspaceLifecycleOptions,
    "homeDir" | "authorityNow" | "manifestSource"
      | "targetOrigin"
  >,
): WorkspaceLifecycleResult {
  if (
    manifest === null ||
    !result.ok ||
    result.cancelled ||
    result.state === undefined ||
    options.manifestSource !== "live" ||
    options.targetOrigin === undefined
  ) {
    return result;
  }
  try {
    persistWorkspaceLifecycleAuthority(
      manifest,
      options.targetOrigin,
      options.homeDir,
      options.authorityNow,
      result.state,
    );
    return result;
  } catch {
    return {
      ...result,
      authorityError: "workspace lifecycle authority write failed",
    };
  }
}

function redactLifecycleError(
  error: unknown,
  composeFiles?: readonly string[],
): string {
  let message = error instanceof Error ? error.message : String(error);
  for (const composeFile of composeFiles ?? []) {
    for (const path of new Set([composeFile, resolve(composeFile)])) {
      message = message.replaceAll(path, "[compose file]");
    }
  }
  return message;
}

function publicComposeContainer(record: unknown): Record<string, unknown> {
  if (!isRecord(record)) return {};
  const fields = [
    "Project",
    "Name",
    "Service",
    "State",
    "Status",
    "Health",
    "Image",
    "Publishers",
  ];
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const value = record[field] ?? record[field.toLowerCase()];
    if (value !== undefined) result[field] = value;
  }
  return result;
}

function parseComposeContainers(stdout: string): unknown[] {
  const text = stdout.trim();
  if (text === "") return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return text
      .split(/\r?\n/)
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as unknown);
  }
}

async function inspectWorkspaceContainers(
  adoption: WorkspaceAdoption,
  runner: WorkspaceDockerRunner,
  optionalServices: readonly string[] = [],
): Promise<unknown[]> {
  const records = parseComposeContainers(
    await dockerStdout(runner, planWorkspaceComposeAction("status", adoption)),
  );
  const serviceImages: Record<string, string> = {};
  for (const record of records) {
    if (!isRecord(record)) {
      throw new Error("Docker Compose status returned invalid container data");
    }
    const project = record.Project ?? record.project;
    const service = record.Service ?? record.service;
    const image = record.Image ?? record.image;
    if (!isSafeIdentifier(project)) {
      throw new Error("Docker Compose status returned invalid container data");
    }
    if (project !== adoption.composeProject) {
      throw new Error("deployment/project mismatch");
    }
    if (!isSafeIdentifier(service) || !isDisplaySafeImage(image)) {
      throw new Error("Docker Compose status returned invalid container data");
    }
    if (Object.hasOwn(serviceImages, service)) {
      throw new Error("Docker Compose status returned duplicate services");
    }
    serviceImages[service] = image;
  }
  const optional = new Set(optionalServices);
  const missing = derivedExpectedServices(adoption.serviceImages).filter(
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

export async function statusWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  let adoption: WorkspaceAdoption | null = null;
  try {
    adoption = isWorkspaceLocalCliManifest(manifest)
      ? null
      : adoptionForOptions(manifest, options);
    assertCurrentLifecycleAuthority(manifest, adoption, options);
    const state = publicWorkspaceLifecycleState(manifest, adoption);
    if (adoption === null) {
      return finishLifecycleAuthority(
        { ok: true, error: null, action: "status", state },
        manifest,
        options,
      );
    }
    const inspection = await inspectWorkspaceAdoption(
      manifest,
      adoption,
      options,
    );
    const records = await inspectWorkspaceContainers(
      adoption,
      options.docker ?? defaultDocker,
      inspection.optionalServices,
    );
    return finishLifecycleAuthority(
      {
        ok: true,
        error: null,
        action: "status",
        state,
        containers: records.map(publicComposeContainer),
      },
      manifest,
      options,
    );
  } catch (error) {
    return lifecycleAdoptionError(error, adoption?.composeFiles);
  }
}

export async function inspectWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  let adoption: WorkspaceAdoption | null = null;
  try {
    adoption = isWorkspaceLocalCliManifest(manifest)
      ? null
      : adoptionForOptions(manifest, options);
    assertCurrentLifecycleAuthority(manifest, adoption, options);
    if (adoption !== null) {
      await inspectWorkspaceAdoption(manifest, adoption, options);
    }
    return finishLifecycleAuthority(
      {
        ok: true,
        error: null,
        action: "inspect",
        state: publicWorkspaceLifecycleState(manifest, adoption),
      },
      manifest,
      options,
    );
  } catch (error) {
    return lifecycleAdoptionError(error, adoption?.composeFiles);
  }
}

export async function runWorkspaceLifecycleAction(
  action: "start" | "stop" | "restart",
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  const actionId = createWorkspaceActionId();
  let adoption: WorkspaceAdoption | null = null;
  try {
    if (
      manifest.lifecycle.mode === "local-cli" &&
      !isWorkspaceLocalCliManifest(manifest)
    ) {
      return finishLifecycleAudit(
        {
          ok: false,
          blocked: true,
          error: "local-cli lifecycle mode must be owned by local-cli",
          desktopOnly: false,
          action,
        },
        actionId,
        action,
        manifest,
        options,
      );
    }
    if (isWorkspaceLocalCliManifest(manifest)) {
      assertCurrentLifecycleAuthority(manifest, null, options);
      if (action === "restart") {
        return finishLifecycleAudit(
          {
            ok: false,
            error: "local-cli lifecycle does not support restart",
            desktopOnly: false,
          },
          actionId,
          action,
          manifest,
          options,
        );
      }
      const runner = options.localCli ?? defaultWorkspaceLocalCliRunner;
      const response =
        typeof runner === "function"
          ? await runner(action)
          : await runner[action]();
      const localError =
        response.error ?? response.lastError ?? response.reason ?? null;
      const localResult =
        localError === null &&
        (response.ok === true ||
          (response.ok !== false &&
            (action === "start"
              ? response.running === true ||
                response.state === "running" ||
                response.state === "starting"
              : response.running === false && response.state === "stopped")));
      if (!localResult) {
        return finishLifecycleAudit(
          {
            ok: false,
            error: localError ?? `local-cli workspace ${action} failed`,
            desktopOnly: false,
            action,
            state: publicWorkspaceLifecycleState(manifest, null),
          },
          actionId,
          action,
          manifest,
          options,
        );
      }
      return finishLifecycleAudit(
        {
          ok: true,
          error: null,
          action,
          state: publicWorkspaceLifecycleState(manifest, null),
        },
        actionId,
        action,
        manifest,
        options,
      );
    }

    adoption = adoptionForOptions(manifest, options);
    assertCurrentLifecycleAuthority(manifest, adoption, options);
    if (adoption === null) {
      return finishLifecycleAudit(
        {
          ok: false,
          error: "workspace lifecycle has not been adopted",
          desktopOnly: false,
        },
        actionId,
        action,
        manifest,
        options,
      );
    }
    const inspection = await inspectWorkspaceAdoption(
      manifest,
      adoption,
      options,
    );
    await inspectWorkspaceContainers(
      adoption,
      options.docker ?? defaultDocker,
      inspection.optionalServices,
    );
    await dockerStdout(
      options.docker ?? defaultDocker,
      planWorkspaceComposeAction(action, adoption),
    );
    return finishLifecycleAudit(
      {
        ok: true,
        error: null,
        action,
        state: publicWorkspaceLifecycleState(manifest, adoption),
      },
      actionId,
      action,
      manifest,
      options,
    );
  } catch (error) {
    return finishLifecycleAudit(
      lifecycleAdoptionError(error, adoption?.composeFiles),
      actionId,
      action,
      manifest,
      options,
    );
  }
}

async function finishLifecycleAudit(
  result: WorkspaceLifecycleResult,
  actionId: string,
  action: "adopt" | "start" | "stop" | "restart",
  manifest: WorkspaceControlManifest | null,
  options: Pick<
    WorkspaceLifecycleOptions,
    | "homeDir"
    | "auditOptions"
    | "authorityNow"
    | "manifestSource"
    | "targetOrigin"
  >,
): Promise<WorkspaceLifecycleResult> {
  const auditOptions: WorkspaceAuditOptions = {
    ...(options.auditOptions ?? {}),
    homeDir: options.auditOptions?.homeDir ?? options.homeDir,
  };
  try {
    const deploymentId = manifest?.server.deployment_id;
    await recordWorkspaceAction(
      {
        actionId,
        actor: "local-operator",
        deploymentId,
        action: `lifecycle.${action}`,
        scope: "workspace.lifecycle.control",
        target: deploymentId
          ? `deployment:${deploymentId}`
          : "deployment:unknown",
        result: result.ok
          ? "success"
          : result.cancelled
            ? "cancelled"
            : "failure",
        blocked: result.blocked === true ? true : undefined,
      },
      auditOptions,
    );
    return finishLifecycleAuthority(result, manifest, options);
  } catch (error) {
    return finishLifecycleAuthority(
      {
        ...result,
        auditError: workspaceAuditErrorMessage(error),
      },
      manifest,
      options,
    );
  }
}

function manifestFromWorkspaceLifecycleAuthority(
  authority: WorkspaceLifecycleAuthority,
): WorkspaceControlManifest {
  return {
    schema_version: 1,
    server: {
      name: "cubecloud-agent",
      version: "",
      build_commit: null,
      deployment_id: authority.deploymentId,
    },
    auth: {
      enabled: false,
      mode: "",
      delegation: "none",
      delegated_scopes: [],
    },
    workspace: {
      id: authority.workspaceId,
      label: "",
    },
    runtime: {
      provider: "",
      base_url: "",
    },
    lifecycle: {
      owner: authority.lifecycleOwner,
      mode: authority.lifecycleMode,
      compose_project: authority.composeProject,
      adoptable: authority.lifecycleOwner === "docker-compose",
    },
    contract: {
      openapi_version: "",
      openapi_hash: "",
      operation_count: 0,
    },
    capabilities: [],
  };
}

function assertAuthorityMatchesAdoption(
  authority: WorkspaceLifecycleAuthority,
  adoption: WorkspaceAdoption,
): void {
  assertWorkspaceLifecycleAuthority(authority);
  assertWorkspaceAdoption(adoption);
  if (
    authority.lifecycleOwner !== "docker-compose" ||
    (authority.lifecycleMode !== "external-attach" &&
      authority.lifecycleMode !== "managed-compose") ||
    authority.mode !== "managed-compose" ||
    authority.serviceImages === null ||
    authority.deploymentId !== adoption.deploymentId ||
    authority.composeProject !== adoption.composeProject ||
    !equalServiceImages(authority.serviceImages, adoption.serviceImages)
  ) {
    throw new Error("workspace lifecycle authority/adoption mismatch");
  }
}

function assertAuthorityMatchesManifest(
  authority: WorkspaceLifecycleAuthority,
  manifest: WorkspaceControlManifest,
  adoption: WorkspaceAdoption | null,
  targetOrigin: string,
): void {
  assertWorkspaceLifecycleAuthority(authority);
  const normalizedTargetOrigin = normalizeTrustedWorkspaceOrigin(targetOrigin);
  if (
    normalizedTargetOrigin === null ||
    authority.targetOrigin !== normalizedTargetOrigin
  ) {
    throw new Error("workspace lifecycle target origin mismatch");
  }
  if (authority.workspaceId !== manifest.workspace.id) {
    throw new Error("workspace lifecycle workspace identity mismatch");
  }
  if (
    authority.deploymentId !== manifest.server.deployment_id ||
    authority.lifecycleOwner !== manifest.lifecycle.owner ||
    authority.lifecycleMode !== manifest.lifecycle.mode ||
    authority.composeProject !== manifest.lifecycle.compose_project
  ) {
    throw new Error("workspace lifecycle authority/target mismatch");
  }

  if (adoption !== null) {
    assertAuthorityMatchesAdoption(authority, adoption);
    return;
  }
  if (authority.serviceImages !== null) {
    throw new Error("workspace lifecycle authority/adoption mismatch");
  }
}

function limitRecoveredLifecycleActions(
  result: WorkspaceLifecycleResult,
): WorkspaceLifecycleResult {
  if (result.state === undefined) return result;
  return {
    ...result,
    state: {
      ...result.state,
      actions: result.state.actions.filter(
        (action) => action === "inspect" || action === "start",
      ),
    },
  };
}

function lifecycleRecoveryError(
  action: WorkspaceLifecycleRecoveryAction,
  error: unknown,
  composeFiles?: readonly string[],
): WorkspaceLifecycleResult {
  return {
    ok: false,
    blocked: true,
    desktopOnly: false,
    action,
    error: redactLifecycleError(error, composeFiles),
  };
}

export async function recoverWorkspaceLifecycleFromAuthority(
  action: WorkspaceLifecycleRecoveryAction,
  options: WorkspaceLifecycleRecoveryOptions = {},
): Promise<WorkspaceLifecycleResult> {
  if (action !== "inspect" && action !== "status" && action !== "start") {
    return lifecycleRecoveryError(
      action,
      new Error(
        "offline lifecycle recovery supports only inspect, status, and start",
      ),
    );
  }

  let authority: WorkspaceLifecycleAuthority | null;
  let adoption: WorkspaceAdoption | null = null;
  let manifest: WorkspaceControlManifest;
  try {
    authority =
      options.authority === undefined
        ? readWorkspaceLifecycleAuthority(options.homeDir)
        : options.authority;
    if (authority === null) {
      throw new Error(
        "workspace lifecycle recovery requires a persisted verified authority",
      );
    }
    assertWorkspaceLifecycleAuthority(authority);
    const targetOrigin = normalizeTrustedWorkspaceOrigin(options.targetOrigin);
    if (targetOrigin === null) {
      throw new Error("workspace lifecycle target origin is required");
    }
    if (authority.targetOrigin !== targetOrigin) {
      throw new Error("workspace lifecycle target origin mismatch");
    }

    if (authority.lifecycleOwner === "docker-compose") {
      adoption =
        options.adoption === undefined
          ? readWorkspaceAdoption(options.homeDir)
          : options.adoption;
      if (adoption === null) {
        throw new Error(
          "workspace lifecycle recovery requires a matching schema-v2 adoption",
        );
      }
      assertAuthorityMatchesAdoption(authority, adoption);
    }

    manifest = manifestFromWorkspaceLifecycleAuthority(authority);
  } catch (error) {
    return lifecycleRecoveryError(action, error, adoption?.composeFiles);
  }

  const recoveryOptions: WorkspaceLifecycleOptions = {
    ...options,
    authority,
    adoption,
    targetOrigin: normalizeTrustedWorkspaceOrigin(options.targetOrigin)!,
    manifestSource: "persisted-authority",
  };
  if (action === "inspect") {
    return limitRecoveredLifecycleActions({
      ok: true,
      error: null,
      action,
      state: publicWorkspaceLifecycleState(manifest, adoption),
    });
  }

  const result =
    action === "status"
      ? await statusWorkspaceLifecycle(manifest, recoveryOptions)
      : await startWorkspaceLifecycle(manifest, recoveryOptions);
  return limitRecoveredLifecycleActions(result);
}

export function startWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  return runWorkspaceLifecycleAction("start", manifest, options);
}

export function stopWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  return runWorkspaceLifecycleAction("stop", manifest, options);
}

export function restartWorkspaceLifecycle(
  manifest: WorkspaceControlManifest,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  return runWorkspaceLifecycleAction("restart", manifest, options);
}

export async function runLegacyWorkspaceSupervisorAction(
  action: "start" | "stop",
  manifest: WorkspaceControlManifest | null,
  options: WorkspaceLifecycleOptions = {},
): Promise<WorkspaceLifecycleResult> {
  if (manifest !== null && isWorkspaceLocalCliManifest(manifest)) {
    return runWorkspaceLifecycleAction(action, manifest, options);
  }

  return finishLifecycleAudit(
    {
      ok: false,
      blocked: true,
      error:
        "workspace supervisor action blocked: compatible local-cli manifest required",
      desktopOnly: false,
      action,
    },
    createWorkspaceActionId(),
    action,
    manifest,
    options,
  );
}

const defaultWorkspaceLocalCliRunner: WorkspaceLocalCliRunnerObject = {
  start: () => startWorkspaceSupervisor(),
  stop: () => stopWorkspaceSupervisor(),
};

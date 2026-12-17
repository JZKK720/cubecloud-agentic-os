export interface WorkspaceControlServer {
  name: string;
  version: string;
  build_commit: string | null;
  deployment_id: string;
}

export interface WorkspaceControlAuth {
  enabled: boolean;
  mode: string;
  delegation: "none" | "device" | "unsupported";
  delegated_scopes: string[];
}

export interface WorkspaceControlWorkspace {
  id: string;
  label: string;
}

export interface WorkspaceControlRuntime {
  provider: string;
  base_url: string;
}

export interface WorkspaceControlLifecycle {
  owner: string;
  mode: string;
  compose_project: string;
  adoptable: boolean;
}

export interface WorkspaceControlContract {
  openapi_version: string;
  openapi_hash: string;
  operation_count: number;
}

export interface WorkspaceControlCapability {
  id: string;
  owner: string;
  read_only: boolean;
  methods: string[];
  path_prefixes: string[];
  scopes: string[];
}

export interface WorkspaceControlManifest {
  schema_version: 1;
  server: WorkspaceControlServer;
  auth: WorkspaceControlAuth;
  workspace: WorkspaceControlWorkspace;
  runtime: WorkspaceControlRuntime;
  lifecycle: WorkspaceControlLifecycle;
  contract: WorkspaceControlContract;
  capabilities: WorkspaceControlCapability[];
}

export type WorkspaceContractDrift = "none" | "hash-mismatch" | "unsupported";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isWorkspaceControlServer(
  value: unknown,
): value is WorkspaceControlServer {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.version === "string" &&
    (typeof value.build_commit === "string" || value.build_commit === null) &&
    typeof value.deployment_id === "string"
  );
}

function isWorkspaceControlAuth(value: unknown): value is WorkspaceControlAuth {
  return (
    isRecord(value) &&
    typeof value.enabled === "boolean" &&
    typeof value.mode === "string" &&
    (value.delegation === "none" ||
      value.delegation === "device" ||
      value.delegation === "unsupported") &&
    isStringArray(value.delegated_scopes)
  );
}

function isWorkspaceControlWorkspace(
  value: unknown,
): value is WorkspaceControlWorkspace {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string"
  );
}

function isWorkspaceControlRuntime(
  value: unknown,
): value is WorkspaceControlRuntime {
  return (
    isRecord(value) &&
    typeof value.provider === "string" &&
    typeof value.base_url === "string"
  );
}

function isWorkspaceControlLifecycle(
  value: unknown,
): value is WorkspaceControlLifecycle {
  return (
    isRecord(value) &&
    typeof value.owner === "string" &&
    typeof value.mode === "string" &&
    typeof value.compose_project === "string" &&
    typeof value.adoptable === "boolean"
  );
}

function isWorkspaceControlContract(
  value: unknown,
): value is WorkspaceControlContract {
  return (
    isRecord(value) &&
    typeof value.openapi_version === "string" &&
    typeof value.openapi_hash === "string" &&
    typeof value.operation_count === "number" &&
    Number.isInteger(value.operation_count) &&
    value.operation_count >= 0
  );
}

function isWorkspaceControlCapability(
  value: unknown,
): value is WorkspaceControlCapability {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.owner === "string" &&
    typeof value.read_only === "boolean" &&
    isStringArray(value.methods) &&
    isStringArray(value.path_prefixes) &&
    isStringArray(value.scopes)
  );
}

export function isWorkspaceControlManifest(
  value: unknown,
): value is WorkspaceControlManifest {
  return (
    isRecord(value) &&
    value.schema_version === 1 &&
    isWorkspaceControlServer(value.server) &&
    isWorkspaceControlAuth(value.auth) &&
    isWorkspaceControlWorkspace(value.workspace) &&
    isWorkspaceControlRuntime(value.runtime) &&
    isWorkspaceControlLifecycle(value.lifecycle) &&
    isWorkspaceControlContract(value.contract) &&
    Array.isArray(value.capabilities) &&
    value.capabilities.every(isWorkspaceControlCapability)
  );
}

export function parseWorkspaceControlManifest(
  value: unknown,
): WorkspaceControlManifest | null {
  return isWorkspaceControlManifest(value) ? value : null;
}

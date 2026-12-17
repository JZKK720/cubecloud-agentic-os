import { workspaceOperationPath } from "../shared/workspace-contract.generated";
import { WORKSPACE_MCP_MANAGE_SCOPE } from "../shared/workspace-scopes";
import {
  verifyWorkspaceControlContract,
  type WorkspaceControlContractVerification,
} from "./cubecloud-agent-probe";
import {
  HELIX_FOUNDRY_MCP_TOOL_NAMES,
  getHelixFoundryMcpRegistration,
  type HelixFoundryMcpRegistration,
} from "./mcp/helix-foundry-mcp-server";
import {
  classifyWorkspaceResponse,
  type WorkspaceResponseClass,
} from "./workspace-client";
import {
  createWorkspaceActionId,
  recordWorkspaceAction,
  workspaceAuditErrorMessage,
  type WorkspaceAuditOptions,
} from "./workspace-audit";

const SERVER_NAME = "helix-foundry";
const REQUEST_TIMEOUT_MS = 10_000;
const SAFE_WORKSPACE_MCP_WRITE_FAILURES = [
  {
    status: 400,
    code: "invalid_input",
    message: "Built-in agents are read-only through this endpoint.",
    reason: "session_read_only",
    error:
      "The selected session is bound to a built-in read-only agent. Use a session-scoped editable agent before registering.",
  },
] as const;

type WorkspaceHelixMcpFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface WorkspaceHelixMcpDependencies {
  fetchImpl?: WorkspaceHelixMcpFetch;
  getRegistration?: () => HelixFoundryMcpRegistration | null;
  verifyContract?: (
    baseUrl: string,
    authHeaders?: Record<string, string> | null,
  ) => Promise<WorkspaceControlContractVerification>;
  auditOptions?: WorkspaceAuditOptions;
}

export interface WorkspaceHelixMcpStatus {
  available: boolean;
  url: string | null;
  toolNames: string[];
}

export type WorkspaceHelixMcpRegisterReason =
  | WorkspaceResponseClass
  | "already_present"
  | "audit_failure"
  | "broker_unavailable"
  | "contract_guard"
  | "invalid_session"
  | "session_read_only"
  | "updated";

export interface WorkspaceHelixMcpRegisterResult {
  ok: boolean;
  registered: boolean;
  updated: boolean;
  alreadyPresent: boolean;
  status: number | null;
  reason: WorkspaceHelixMcpRegisterReason;
  error: string | null;
  auditError?: string;
}

export function getWorkspaceHelixMcpStatus(
  dependencies: Pick<WorkspaceHelixMcpDependencies, "getRegistration"> = {},
): WorkspaceHelixMcpStatus {
  const registration = (
    dependencies.getRegistration ?? getHelixFoundryMcpRegistration
  )();
  if (!isUsableRegistration(registration)) {
    return { available: false, url: null, toolNames: [] };
  }
  return {
    available: true,
    url: registration.url,
    toolNames: [...HELIX_FOUNDRY_MCP_TOOL_NAMES],
  };
}

export async function registerHelixMcp(
  baseUrl: string,
  sessionId: string,
  authHeaders?: Record<string, string> | null,
  dependencies: WorkspaceHelixMcpDependencies = {},
): Promise<WorkspaceHelixMcpRegisterResult> {
  const actionId = createWorkspaceActionId();
  const targetSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!targetSessionId) {
    return finishHelixAudit(
      failure("invalid_session", null, "sessionId is required"),
      actionId,
      "helix.mcp.register",
      targetSessionId,
      null,
      dependencies,
    );
  }

  const registration = (
    dependencies.getRegistration ?? getHelixFoundryMcpRegistration
  )();
  if (!isUsableRegistration(registration)) {
    return finishHelixAudit(
      failure(
        "broker_unavailable",
        null,
        "Helix Foundry MCP broker is unavailable",
      ),
      actionId,
      "helix.mcp.register",
      targetSessionId,
      null,
      dependencies,
    );
  }

  const base = baseUrl.replace(/\/+$/, "");
  const verifyContract =
    dependencies.verifyContract ?? verifyWorkspaceControlContract;
  let verification: WorkspaceControlContractVerification;
  try {
    verification = await verifyContract(base, authHeaders);
  } catch {
    return finishHelixAudit(
      failure(
        "contract_guard",
        null,
        "Workspace control contract could not be verified",
      ),
      actionId,
      "helix.mcp.register",
      targetSessionId,
      null,
      dependencies,
    );
  }
  if (!verification.allowed) {
    return finishHelixAudit(
      failure(
        "contract_guard",
        null,
        verification.error ?? "Workspace control contract could not be verified",
      ),
      actionId,
      "helix.mcp.register",
      targetSessionId,
      null,
      dependencies,
    );
  }

  const fetchImpl = dependencies.fetchImpl ?? globalThis.fetch;
  const route = workspaceOperationPath("listMcpServers", {
    session_id: targetSessionId,
  });
  let listResponse: Response;
  try {
    listResponse = await timedFetch(fetchImpl, `${base}${route}`, {
      method: "GET",
      headers: {
        accept: "application/json",
        ...(authHeaders ?? {}),
        "X-Cubecloud-Action-Id": actionId,
      },
    });
  } catch {
    return finishHelixAudit(
      failure(
        "unreachable",
        null,
        "Workspace is unreachable while checking Helix Foundry MCP registration",
      ),
      actionId,
      "helix.mcp.list",
      targetSessionId,
      null,
      dependencies,
      "preflight",
    );
  }

  if (!listResponse.ok) {
    return finishHelixAudit(
      classifyFailure(listResponse.status, "checking Helix Foundry MCP"),
      actionId,
      "helix.mcp.list",
      targetSessionId,
      listResponse.headers.get("X-Request-Id"),
      dependencies,
      "preflight",
    );
  }
  const listedServers = await listResponse.json().catch(() => null);
  const auditedList = await finishHelixAudit(
    {
      ok: true,
      registered: false,
      updated: false,
      alreadyPresent: false,
      status: listResponse.status,
      reason: "ok",
      error: null,
    },
    actionId,
    "helix.mcp.list",
    targetSessionId,
    listResponse.headers.get("X-Request-Id"),
    dependencies,
    "preflight",
  );
  if (auditedList.auditError) {
    return auditedList;
  }

  return reconcileHelixMcpRegistration({
    operation: serverNames(listedServers).includes(SERVER_NAME)
      ? "update"
      : "create",
    base,
    targetSessionId,
    authHeaders,
    registration,
    actionId,
    fetchImpl,
    dependencies,
  });
}

async function finishHelixAudit(
  result: WorkspaceHelixMcpRegisterResult,
  actionId: string,
  action: string,
  sessionId: string,
  requestId: string | null,
  dependencies: WorkspaceHelixMcpDependencies,
  auditFailureMode: "preserve" | "preflight" = "preserve",
): Promise<WorkspaceHelixMcpRegisterResult> {
  try {
    await recordWorkspaceAction(
      {
        actionId,
        requestId,
        actor: "local-operator",
        action,
        scope: WORKSPACE_MCP_MANAGE_SCOPE,
        target: sessionId ? `session:${sessionId}` : "session:unknown",
        result: result.ok ? "success" : "failure",
        status: result.status ?? undefined,
      },
      dependencies.auditOptions,
    );
    return result;
  } catch (error) {
    const auditError = workspaceAuditErrorMessage(error);
    if (auditFailureMode === "preflight") {
      return {
        ok: false,
        registered: false,
        updated: false,
        alreadyPresent: false,
        status: result.status,
        reason: "audit_failure",
        error:
          "Helix Foundry MCP registration was not applied because the audit preflight failed",
        auditError,
      };
    }
    return {
      ...result,
      auditError,
    };
  }
}

export const getHelixMcpStatus = getWorkspaceHelixMcpStatus;
export const registerWorkspaceHelixMcp = registerHelixMcp;

function isUsableRegistration(
  registration: HelixFoundryMcpRegistration | null,
): registration is HelixFoundryMcpRegistration {
  return (
    registration !== null &&
    typeof registration.url === "string" &&
    registration.url.trim().length > 0 &&
    typeof registration.registrationToken === "string" &&
    registration.registrationToken.trim().length > 0
  );
}

function serverNames(body: unknown): string[] {
  const rows = Array.isArray(body)
    ? body
    : body && typeof body === "object"
      ? ((body as { data?: unknown; mcp_servers?: unknown }).data ??
        (body as { data?: unknown; mcp_servers?: unknown }).mcp_servers)
      : null;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const name = (row as { name?: unknown }).name;
    return typeof name === "string" ? [name] : [];
  });
}

type HelixMcpWriteOperation = "create" | "update";

async function reconcileHelixMcpRegistration({
  operation: initialOperation,
  base,
  targetSessionId,
  authHeaders,
  registration,
  actionId,
  fetchImpl,
  dependencies,
}: {
  operation: HelixMcpWriteOperation;
  base: string;
  targetSessionId: string;
  authHeaders?: Record<string, string> | null;
  registration: HelixFoundryMcpRegistration;
  actionId: string;
  fetchImpl: WorkspaceHelixMcpFetch;
  dependencies: WorkspaceHelixMcpDependencies;
}): Promise<WorkspaceHelixMcpRegisterResult> {
  let operation = initialOperation;
  let response: Response;
  const send = (): Promise<Response> =>
    writeHelixMcpRegistration(
      fetchImpl,
      base,
      targetSessionId,
      authHeaders,
      registration,
      actionId,
      operation,
    );
  try {
    response = await send();
    if (operation === "update" && response.status === 404) {
      operation = "create";
      response = await send();
      if (response.status === 409) {
        operation = "update";
        response = await send();
      }
    } else if (operation === "create" && response.status === 409) {
      operation = "update";
      response = await send();
      if (response.status === 404) {
        operation = "create";
        response = await send();
      }
    }
  } catch {
    return finishHelixAudit(
      failure(
        "unreachable",
        null,
        `Workspace is unreachable while ${operation === "update" ? "updating" : "registering"} Helix Foundry MCP`,
      ),
      actionId,
      `helix.mcp.${operation}`,
      targetSessionId,
      null,
      dependencies,
    );
  }

  if (!response.ok) {
    const safeFailure = await classifySafeWriteFailure(response);
    return finishHelixAudit(
      safeFailure ??
        classifyFailure(
          response.status,
          `${operation === "update" ? "updating" : "registering"} Helix Foundry MCP`,
        ),
      actionId,
      `helix.mcp.${operation}`,
      targetSessionId,
      response.headers.get("X-Request-Id"),
      dependencies,
    );
  }

  return finishHelixAudit(
    {
      ok: true,
      registered: operation === "create",
      updated: operation === "update",
      alreadyPresent: false,
      status: response.status,
      reason: operation === "update" ? "updated" : "ok",
      error: null,
    },
    actionId,
    `helix.mcp.${operation}`,
    targetSessionId,
    response.headers.get("X-Request-Id"),
    dependencies,
  );
}

function writeHelixMcpRegistration(
  fetchImpl: WorkspaceHelixMcpFetch,
  base: string,
  sessionId: string,
  authHeaders: Record<string, string> | null | undefined,
  registration: HelixFoundryMcpRegistration,
  actionId: string,
  operation: HelixMcpWriteOperation,
): Promise<Response> {
  const route =
    operation === "update"
      ? workspaceOperationPath("updateMcpServer", {
          session_id: sessionId,
          server_name: SERVER_NAME,
        })
      : workspaceOperationPath("createMcpServer", {
          session_id: sessionId,
        });
  return timedFetch(fetchImpl, `${base}${route}`, {
    method: operation === "update" ? "PUT" : "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      ...(authHeaders ?? {}),
      "X-Cubecloud-Action-Id": actionId,
    },
    body: JSON.stringify({
      name: SERVER_NAME,
      transport: "http",
      url: registration.url,
      headers: {
        Authorization: `Bearer ${registration.registrationToken}`,
      },
    }),
  });
}

async function timedFetch(
  fetchImpl: WorkspaceHelixMcpFetch,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function classifyFailure(
  status: number,
  operation: string,
): WorkspaceHelixMcpRegisterResult {
  const reason = classifyWorkspaceResponse(status);
  if (reason === "unauthenticated") {
    return failure(
      reason,
      status,
      `Workspace is not signed in (${operation}, HTTP 401)`,
    );
  }
  if (reason === "out_of_scope") {
    return failure(
      reason,
      status,
      `Workspace credential is outside the delegated scope for MCP management (${operation}, HTTP 403)`,
    );
  }
  return failure(reason, status, `${operation} failed with HTTP ${status}`);
}

async function classifySafeWriteFailure(
  response: Response,
): Promise<WorkspaceHelixMcpRegisterResult | null> {
  if (response.status !== 400) return null;
  const body = await response.json().catch(() => null);
  if (!body || typeof body !== "object") return null;
  const rawError = (body as { error?: unknown }).error;
  if (!rawError || typeof rawError !== "object") return null;
  const code = (rawError as { code?: unknown }).code;
  const message = (rawError as { message?: unknown }).message;
  const allowed = SAFE_WORKSPACE_MCP_WRITE_FAILURES.find(
    (entry) =>
      entry.status === response.status &&
      entry.code === code &&
      entry.message === message,
  );
  return allowed
    ? failure(allowed.reason, response.status, allowed.error)
    : null;
}

function failure(
  reason: WorkspaceHelixMcpRegisterReason,
  status: number | null,
  error: string,
): WorkspaceHelixMcpRegisterResult {
  return {
    ok: false,
    registered: false,
    updated: false,
    alreadyPresent: false,
    status,
    reason,
    error,
  };
}

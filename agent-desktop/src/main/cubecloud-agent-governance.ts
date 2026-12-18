// cubecloud-agent governance relay — P6 / contract row G of the
// control-console plan
// (`docs/plans/2026-10-06-cubecloud-agent-integration-plan.md` §5.2) with
// the approval-inbox duties from the coordination matrix (R4 view + G).
//
// What the console DOES deliver (one deliberate write):
//   - Human approval verdicts → POST /v1/sessions/{sid}/elicitations/
//     {eid}/resolve (the resource-scoped URL the workspace docs mandate;
//     keeps the verdict out of the in-band event channel so policy ASK
//     gates cannot conflate it). Body = MCP ElicitationResult
//     `{ action: "accept" | "decline" | "cancel", content? }` → 202.
//     Mirrored-child requests carry params.target_session_id — the
//     verdict goes to THAT session, per API.md.
//
// What the console only READS (GET):
//   - GET /v1/sessions/{id}?include_items=true → snapshot
//     `pending_elicitations[]` parsed into a renderer-friendly shape
//     (form/url modes, policy context, mirrored-child target).
//   - GET /v1/scheduled_tasks, /v1/policy-registry, /v1/sharing → the
//     governance-surface view (row R4's registry-view duty, fixture-
//     tolerant: older builds answer 404 and are skipped with a recorded
//     error, never a throw).
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { classifyWorkspaceResponse, type WorkspaceResponseClass } from "./workspace-client";
import {
  verifyWorkspaceControlContract,
  WORKSPACE_CONTROL_CONTRACT_UNSUPPORTED_ERROR,
} from "./cubecloud-agent-probe";
import { workspaceOperationPath } from "../shared/workspace-contract.generated";
import {
  createWorkspaceActionId,
  recordWorkspaceAction,
  workspaceAuditErrorMessage,
  type WorkspaceAuditOptions,
} from "./workspace-audit";

export type GovernanceVerdictAction = "accept" | "decline" | "cancel";
export interface GovernanceVerdictBody {
  action: GovernanceVerdictAction;
  content?: unknown;
}

export function validateGovernanceVerdictBody(
  value: unknown,
): GovernanceVerdictBody {
  const record =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const action = record?.action;
  if (action !== "accept" && action !== "decline" && action !== "cancel") {
    throw new TypeError(
      "governance verdict action must be one of: accept, decline, cancel",
    );
  }
  const verdict: GovernanceVerdictBody = { action };
  if (record && Object.prototype.hasOwnProperty.call(record, "content")) {
    verdict.content = record.content;
  }
  return verdict;
}

const GOVERNANCE_TIMEOUT_MS = 10_000;

export interface PendingElicitation {
  elicitationId: string;
  mode: "form" | "url";
  message: string | null;
  /** JSON-Schema block for form mode (camelCase per MCP). */
  requestedSchema: unknown;
  /** External URL for url mode. */
  url: string | null;
  phase: string | null;
  policyName: string | null;
  contentPreview: string | null;
  /** Mirrored-child routing: the session that must receive the verdict. */
  targetSessionId: string | null;
}

export interface PendingElicitationResult {
  success: boolean;
  requests: PendingElicitation[];
  error?: string;
}

export interface GovernanceResolveResult {
  success: boolean;
  /** Server echo (202) — true when delivered async. */
  queued: boolean | null;
  /** Whether 6767 reported the verdict reached a parked elicitation owned
   *  by this session. `null` when an older 6767 omits the field (unknown,
   *  never treated as unmatched). */
  matched?: boolean | null;
  /** Why 6767 did or did not match (`harness_future`, `parked_harness`,
   *  `tombstoned`, `session_mismatch`, ...). `null` when unreported. */
  matchReason?: string | null;
  error?: string;
  /** Original network error text, when the failure was a network one. */
  cause?: string | null;
  /** Present only when the control action could not be durably audited. */
  auditError?: string;
}

export interface GovernanceSurfaceItem {
  id: string | null;
  name: string;
  mode: string | null;
  nextRun: number | null;
}

export interface GovernanceSharingSummary {
  mode: string | null;
  editable: boolean | null;
  options: string[];
  publicSharingEnabled: boolean | null;
  publicSharingEditable: boolean | null;
}

export interface GovernanceSurfacesResult {
  scheduledTasks: GovernanceSurfaceItem[];
  /** policyName + mode rows from the policy registry. */
  policies: Array<{ name: string; mode: string | null }>;
  /** Live sharing settings. Null when an older build returns a list only. */
  sharing: GovernanceSharingSummary | null;
  /** Legacy list payload, retained for compatibility with older consumers. */
  shares: unknown[];
  /** Per-surface fetch failures (older builds 404 — tolerated). */
  errors: string[];
  /** True only when every surface answered. The UI cannot infer this from
   *  `errors` alone, because "all three 403'd" and "the server has no policies"
   *  produce the same empty arrays. */
  success?: boolean;
  /** True when at least one surface answered and at least one did not. */
  partial?: boolean;
  /** Worst outcome across the three surfaces, in precedence order:
   *  unauthenticated > out_of_scope > server_error > unsupported > ok. */
  reason?: WorkspaceResponseClass;
  status?: number | null;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function withTimeoutRace<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout after ${timeoutMs}ms`)),
      timeoutMs,
    );
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function fetchJson(
  url: string,
  init: RequestInit = {},
  authHeaders?: Record<string, string> | null,
): Promise<{
  ok: boolean;
  status: number | null;
  body: unknown;
  error: string | null;
  requestId: string | null;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOVERNANCE_TIMEOUT_MS);
  try {
    const response: Response = await withTimeoutRace(
      fetch(url, {
        ...init,
        headers: { ...(authHeaders ?? {}), ...(init.headers as Record<string, string> | undefined) },
        signal: controller.signal,
      }),
      GOVERNANCE_TIMEOUT_MS,
    );
    const body = response.ok
      ? ((await withTimeoutRace(
          response.json().catch(() => null),
          GOVERNANCE_TIMEOUT_MS,
        )) as unknown)
      : null;
    return {
      ok: response.ok,
      status: response.status,
      body,
      error: null,
      requestId: response.headers.get("X-Request-Id"),
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      body: null,
      error: String(err),
      requestId: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Prefer the original error text (e.g. ECONNREFUSED) over a generic
 *  "unreachable" when both are available. */
function describeFailure(
  result: Awaited<ReturnType<typeof fetchJson>>,
  label: string,
): string {
  if (result.error) return `${label}: ${result.error}`;
  return `HTTP ${result.status ?? "unreachable"} — ${label}`;
}

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseElicitation(raw: unknown): PendingElicitation | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record.type !== "response.elicitation_request") return null;
  const elicitationId = asStringOrNull(record.elicitation_id);
  if (!elicitationId) return null;
  const params =
    typeof record.params === "object" && record.params !== null
      ? (record.params as Record<string, unknown>)
      : {};
  const mode = params.mode === "url" ? "url" : params.mode === "form" ? "form" : null;
  return {
    elicitationId,
    mode: mode ?? "form",
    message: asStringOrNull(params.message),
    requestedSchema: params.requestedSchema ?? null,
    url: asStringOrNull(params.url),
    phase: asStringOrNull(params.phase),
    policyName: asStringOrNull(params.policy_name),
    contentPreview: asStringOrNull(params.content_preview),
    // Mirrored-child routing (API.md): the verdict goes to the child.
    targetSessionId: asStringOrNull(params.target_session_id),
  };
}

/** GET the snapshot and lift its pending_elicitations into the inbox
 *  shape. Never throws. */
export async function listPendingElicitations(
  baseUrl: string,
  sessionId: string,
  authHeaders?: Record<string, string> | null,
): Promise<PendingElicitationResult> {
  if (!sessionId || !sessionId.trim()) {
    return { success: false, requests: [], error: "sessionId is required" };
  }
  const path = workspaceOperationPath("sessionSnapshot", {
    session_id: sessionId,
  });
  try {
    const { ok, status, body } = await fetchJson(
      `${trimTrailingSlash(baseUrl)}${path}?include_items=true`,
      {},
      authHeaders,
    );
    if (!ok || typeof body !== "object" || body === null) {
      return {
        success: false,
        requests: [],
        error: `HTTP ${status ?? "unreachable"} from ${path}`,
      };
    }
    const pending = (body as Record<string, unknown>).pending_elicitations;
    const rows = Array.isArray(pending) ? pending : [];
    return {
      success: true,
      requests: rows
        .map(parseElicitation)
        .filter((r): r is PendingElicitation => r !== null),
    };
  } catch (err) {
    return { success: false, requests: [], error: String(err) };
  }
}

/** Deliver the human verdict to the resource-scoped resolve URL. This is
 *  the module's ONE write — the approval-inbox deliver path (contract
 *  row G). Never throws. */
export async function resolveElicitation(
  baseUrl: string,
  sessionId: string,
  elicitationId: string,
  verdict: { action: "accept" | "decline" | "cancel"; content?: unknown },
  authHeaders?: Record<string, string> | null,
  auditOptions: WorkspaceAuditOptions = {},
): Promise<GovernanceResolveResult> {
  const actionId = createWorkspaceActionId();
  if (!elicitationId || !elicitationId.trim()) {
    return finishGovernanceAudit(
      { success: false, queued: null, error: "elicitationId is required" },
      actionId,
      sessionId,
      null,
      auditOptions,
    );
  }
  let verdictBody: GovernanceVerdictBody;
  try {
    verdictBody = validateGovernanceVerdictBody(verdict);
  } catch (error) {
    return finishGovernanceAudit(
      {
        success: false,
        queued: null,
        error: error instanceof Error ? error.message : String(error),
      },
      actionId,
      sessionId,
      null,
      auditOptions,
    );
  }
  try {
    const verification = await verifyWorkspaceControlContract(
      baseUrl,
      authHeaders,
    );
    if (!verification.allowed) {
      return finishGovernanceAudit(
        {
          success: false,
          queued: null,
          error:
            verification.error ?? WORKSPACE_CONTROL_CONTRACT_UNSUPPORTED_ERROR,
          cause: null,
        },
        actionId,
        sessionId,
        null,
        auditOptions,
      );
    }
    const path = workspaceOperationPath("resolveElicitation", {
      session_id: sessionId,
      elicitation_id: elicitationId,
    });
    const fetchResult = await fetchJson(
      `${trimTrailingSlash(baseUrl)}${path}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Cubecloud-Action-Id": actionId,
        },
        body: JSON.stringify(verdictBody),
      },
      authHeaders,
    );
    const { ok, body, error: fetchError } = fetchResult;
    if (!ok) {
      return finishGovernanceAudit(
        {
          success: false,
          queued: null,
          error: describeFailure(fetchResult, path),
          // Preserve the original cause for the renderer's detail line.
          cause: fetchError,
        },
        actionId,
        sessionId,
        fetchResult.requestId,
        auditOptions,
      );
    }
    const queued =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).queued === true
        : null;
    const bodyRecord =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : null;
    const matched =
      typeof bodyRecord?.matched === "boolean" ? bodyRecord.matched : null;
    const matchReason =
      typeof bodyRecord?.match_reason === "string" &&
      bodyRecord.match_reason.trim() !== ""
        ? bodyRecord.match_reason
        : null;
    if (matched === false) {
      return finishGovernanceAudit(
        {
          success: false,
          queued,
          matched,
          matchReason,
          error: `Workspace reported no matching elicitation (${matchReason ?? "unmatched"})`,
        },
        actionId,
        sessionId,
        fetchResult.requestId,
        auditOptions,
      );
    }
    return finishGovernanceAudit(
      { success: true, queued, matched, matchReason },
      actionId,
      sessionId,
      fetchResult.requestId,
      auditOptions,
    );
  } catch (err) {
    return finishGovernanceAudit(
      { success: false, queued: null, error: String(err) },
      actionId,
      sessionId,
      null,
      auditOptions,
    );
  }
}

async function finishGovernanceAudit(
  result: GovernanceResolveResult,
  actionId: string,
  sessionId: string,
  requestId: string | null,
  auditOptions: WorkspaceAuditOptions,
): Promise<GovernanceResolveResult> {
  try {
    await recordWorkspaceAction(
      {
        actionId,
        requestId,
        actor: "local-operator",
        action: "governance.resolve",
        scope: "workspace.governance.resolve",
        target: `session:${sessionId}`,
        result: result.success ? "success" : "failure",
        ...(result.matched !== undefined && result.matched !== null
          ? { matched: result.matched }
          : {}),
        ...(result.matchReason ? { matchReason: result.matchReason } : {}),
        ...(result.error ? { error: result.error } : {}),
      },
      auditOptions,
    );
    return result;
  } catch (error) {
    return {
      ...result,
      auditError: workspaceAuditErrorMessage(error),
    };
  }
}

function extractArray(
  body: unknown,
  keys: string[],
): Array<Record<string, unknown>> {
  if (Array.isArray(body)) {
    return body as Array<Record<string, unknown>>;
  }
  if (typeof body !== "object" || body === null) return [];
  // Shape A: a top-level paginated array ({data: [...]}).
  const topData = (body as Record<string, unknown>).data;
  if (Array.isArray(topData)) {
    return topData as Array<Record<string, unknown>>;
  }
  // Shape B: named key at the top level.
  for (const key of keys) {
    const direct = Array.isArray((body as Record<string, unknown>)[key])
      ? ((body as Record<string, unknown>)[key] as Array<Record<string, unknown>>)
      : undefined;
    if (direct) return direct;
  }
  // Shape C: named key inside `data` ({data: {scheduled_tasks: [...]}}).
  if (typeof topData === "object" && topData !== null) {
    for (const key of keys) {
      const inner = (topData as Record<string, unknown>)[key];
      if (Array.isArray(inner)) {
        return inner as Array<Record<string, unknown>>;
      }
    }
  }
  return [];
}

function asBooleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function parseSharingSummary(body: unknown): GovernanceSharingSummary | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return null;
  }
  let raw = body as Record<string, unknown>;
  if (typeof raw.data === "object" && raw.data !== null && !Array.isArray(raw.data)) {
    raw = raw.data as Record<string, unknown>;
  }

  const knownKeys = [
    "sharing_mode",
    "mode",
    "editable",
    "options",
    "public_sharing_enabled",
    "public_sharing",
    "public_sharing_editable",
  ];
  if (raw.object !== "sharing" && !knownKeys.some((key) => key in raw)) {
    return null;
  }

  const options = Array.isArray(raw.options)
    ? raw.options.filter((value): value is string => typeof value === "string")
    : [];
  return {
    mode:
      asStringOrNull(raw.sharing_mode) ??
      asStringOrNull(raw.mode),
    editable: asBooleanOrNull(raw.editable),
    options,
    publicSharingEnabled:
      asBooleanOrNull(raw.public_sharing_enabled) ??
      asBooleanOrNull(raw.public_sharing),
    publicSharingEditable: asBooleanOrNull(raw.public_sharing_editable),
  };
}

/** The row-R4/row-G governance view: one stable join of scheduled tasks,
 *  the policy registry, and sharing. Older builds 404 individual
 *  surfaces — recorded in `errors`, never thrown.
 *
 *  Path note: the workspace registers `/v1/scheduled-tasks` (hyphen).
 *  The underscore form `/v1/scheduled_tasks` is a live 404 — measured
 *  against :6767 (hyphen 200, underscore 404). This module used the
 *  underscore form, so the Scheduled Tasks half of the view was empty in
 *  production while the unit test mocked the same wrong string and
 *  stayed green. Path is now pinned by a test. */
export async function listGovernanceSurfaces(
  baseUrl: string,
  authHeaders?: Record<string, string> | null,
): Promise<GovernanceSurfacesResult> {
  const base = trimTrailingSlash(baseUrl);
  const errors: string[] = [];

  const [tasks, policies, sharing] = await Promise.all([
    fetchJson(
      `${base}${workspaceOperationPath("listScheduledTasks")}`,
      {},
      authHeaders,
    ),
    fetchJson(
      `${base}${workspaceOperationPath("policyRegistry")}`,
      {},
      authHeaders,
    ),
    fetchJson(
      `${base}${workspaceOperationPath("sharingStatus")}`,
      {},
      authHeaders,
    ),
  ]);

  const scheduledTasks = extractArray(tasks.body, [
    "scheduled_tasks",
    "tasks",
  ]).map((raw) => ({
    id: asStringOrNull(raw.id),
    name: asStringOrNull(raw.name) ?? asStringOrNull(raw.id) ?? "(unnamed)",
    mode: asStringOrNull(raw.mode),
    nextRun:
      typeof raw.next_run === "number"
        ? raw.next_run
        : typeof raw.next_run_at === "number"
          ? (raw.next_run_at as number)
          : null,
  }));

  const policyRows: Array<{ name: string; mode: string | null }> = [];
  for (const raw of extractArray(policies.body, ["policies"])) {
    const name = asStringOrNull(raw.name) ?? asStringOrNull(raw.id);
    if (!name) continue;
    policyRows.push({
      name,
      mode: asStringOrNull(raw.mode) ?? asStringOrNull(raw.state),
    });
  }

  const sharingSummary = parseSharingSummary(sharing.body);
  const shares = extractArray(sharing.body, ["shares", "sharings", "data"]);

  // A multi-user workspace can answer 401 (no credential) or 403 (credential
  // valid but fail-closed outside `_DELEGATED_ALLOWED_PREFIXES` — design doc
  // §10.2). Both must be LOUD. Rendering either as an empty governance view is
  // the silent failure that made the underscore-path bug survive a green suite.
  const describe = (
    label: string,
    result: { ok: boolean; status: number | null; error: string | null },
  ): string | null => {
    if (result.ok) return null;
    if (result.status === null) {
      return `${label}: ${result.error ?? "unreachable"}`;
    }
    const kind = classifyWorkspaceResponse(result.status);
    if (kind === "unauthenticated") return `${label}: not signed in (HTTP 401)`;
    if (kind === "out_of_scope") return `${label}: outside delegated scope (HTTP 403)`;
    return `${label} HTTP ${result.status}`;
  };

  for (const [label, result] of [
    ["scheduled-tasks", tasks],
    ["policy-registry", policies],
    ["sharing", sharing],
  ] as const) {
    const message = describe(label, result);
    if (message) errors.push(message);
  }

  // Summarise across the three so the panel does not have to re-derive the
  // worst case — and so "no policies" stays distinguishable from "403".
  const all = [tasks, policies, sharing];
  const successCount = all.filter((r) => r.ok).length;
  const success = successCount === all.length;
  const partial = successCount > 0 && successCount < all.length;
  const reasonOf = (result: { ok: boolean; status: number | null }): WorkspaceResponseClass =>
    result.ok ? "ok" : classifyWorkspaceResponse(result.status);
  const RANK: Record<WorkspaceResponseClass, number> = {
    ok: 0,
    unsupported: 1,
    server_error: 2,
    unreachable: 3,
    out_of_scope: 4,
    unauthenticated: 5,
  };
  let worst: WorkspaceResponseClass = "ok";
  for (const result of all) {
    const kind = reasonOf(result);
    if (RANK[kind] > RANK[worst]) worst = kind;
  }
  const worstStatus =
    all.find((r) => reasonOf(r) === worst && !r.ok)?.status ?? (success ? 200 : null);

  return {
    scheduledTasks,
    policies: policyRows,
    sharing: sharingSummary,
    shares,
    errors,
    success,
    partial,
    reason: worst,
    status: worstStatus,
  };
}
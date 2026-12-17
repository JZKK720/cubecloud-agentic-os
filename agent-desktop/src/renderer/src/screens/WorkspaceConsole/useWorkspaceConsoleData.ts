// Workspace console data hook - Phase C (design §3, M1-M4).
//
// One loader for the workspace console panels. Every call is independent and
// fail-soft: a dead workspace yields null / [] plus an error string,
// never a thrown render (capability-honest, matching the ManagedApp
// contract rules). The console is a VIEWER of workspace-owned state -
// the only write anywhere in this surface is the approval verdict
// delivered by ApprovalsPanel.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  WorkspaceContractDrift,
  WorkspaceControlManifest,
} from "../../../../shared/workspace-control";

/** `classifyWorkspaceResponse` vocabulary plus `stubbed`.
 *
 *  `stubbed` is the kernel's `notBridged` envelope. It belongs in the same
 *  enum because, from the operator's seat, "this build cannot do it" and "your
 *  credential is refused" are both *named failures* - and neither is allowed to
 *  render as "there is nothing here". */
export type ReadStatus =
  | "ok"
  | "partial"
  | "unauthenticated"
  | "out_of_scope"
  | "unsupported"
  | "server_error"
  | "unreachable"
  | "stubbed";

/** Every read in this screen resolves to one of these. The point is that a
 *  failure cannot be expressed as an empty array - it has to carry a status.
 *  Before this, the hook kept `.data` and threw the rest away, so an expired
 *  credential rendered identically to an empty server. */
export interface ReadOutcome<T> {
  status: ReadStatus;
  data: T;
  error: string | null;
}

function ok<T>(data: T): ReadOutcome<T> {
  return { status: "ok", data, error: null };
}

/** The kernel's unmapped-manual envelope is the single stub marker. Kept in one
 *  place so a future panel cannot forget to check it. */
export function isNotBridged(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Record<string, unknown>).notBridged === true
  );
}

/** Map a module result onto an outcome. `status`/`reason` come from the main
 *  process (computed via `classifyWorkspaceResponse`) so the renderer never
 *  re-derives the HTTP semantics and drifts.
 *
 *  On a MISSING `success`: the honest answer is "no evidence of failure", not
 *  "failed". Every reader in this repo sets `success` explicitly, so an absent
 *  flag means a legacy/partial shape - and inventing a failure for it would be
 *  the same lie in the opposite direction as inventing an empty list. The
 *  per-surface `errors[]` still carries any partial degradation.
 */
function fromResult<T>(
  result:
    | {
        success?: boolean;
        status?: number | null;
        reason?: string;
        error?: string | null;
        notBridged?: boolean;
        partial?: boolean;
        errors?: string[];
      }
    | null
    | undefined,
  data: T,
  label: string,
): ReadOutcome<T> {
  if (isNotBridged(result)) {
    return {
      status: "stubbed",
      data,
      error: result?.error ?? `${label} is not available in this build`,
    };
  }
  if (result?.partial === true) {
    const errors = Array.isArray(result.errors)
      ? result.errors.filter((error) => typeof error === "string" && error.length > 0)
      : [];
    return {
      status: "partial",
      data,
      error:
        result.error ??
        (errors.length > 0 ? errors.join("; ") : null),
    };
  }
  if (result?.success !== false) return ok(data);
  const reason = result?.reason;
  const status: ReadStatus =
    reason === "unauthenticated" ||
    reason === "out_of_scope" ||
    reason === "unsupported" ||
    reason === "server_error" ||
    reason === "unreachable" ||
    reason === "stubbed"
      ? reason
      : "unreachable";
  return { status, data, error: result?.error ?? `${label} unavailable` };
}

/** A thrown IPC call is an unreachable transport, never an auth verdict. */
function failed<T>(data: T, error: unknown, label: string): ReadOutcome<T> {
  return {
    status: "unreachable",
    data,
    error: `${label}: ${String(error)}`,
  };
}

export interface WorkspaceConsoleProbe {
  reachable: boolean;
  transportUnreachable: boolean;
  baseUrl: string;
  version: string | null;
  error: string | null;
  scannedAt: string;
  contractDrift: WorkspaceContractDrift;
  healthRefusal: "unauthenticated" | "out_of_scope" | null;
  healthStatus: number | null;
  /** The server is up but refused /v1/info - a signed-out state, not a missing
   *  route. Surfaced so Overview can say so instead of showing a bare
   *  "Reachable" with no identity. */
  infoRefused?: boolean;
  stackRefused?: boolean;
  manifestRefused: boolean;
  manifestRefusal: "unauthenticated" | "out_of_scope" | null;
  manifestStatus: number | null;
}

type Supervisor = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceSupervisorStatus"]>
>;
type Sessions = Awaited<
  ReturnType<Window["hermesAPI"]["listWorkspaceSessions"]>
>["data"];
type Agents = Awaited<
  ReturnType<Window["hermesAPI"]["listWorkspaceAgents"]>
>["data"];
type Surfaces = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceGovernanceSurfaces"]>
>;
type Elicitations = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceGovernanceElicitations"]>
>["requests"];
type CredentialStatus = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceCredentialStatus"]>
>;
type LifecycleStatus = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceLifecycleInspect"]>
>;
type WorkspaceProbeResult = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceProbe"]>
>;
type WorkspaceAuditListResult = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceAuditList"]>
>;

function probeHealthRefusal(
  result: WorkspaceProbeResult,
): WorkspaceConsoleProbe["healthRefusal"] {
  if (
    result.healthRefusal === "unauthenticated" ||
    result.healthRefusal === "out_of_scope"
  ) {
    return result.healthRefusal;
  }
  if (result.healthStatus === 401) return "unauthenticated";
  if (result.healthStatus === 403) return "out_of_scope";
  return null;
}

function probeManifestRefusal(
  result: WorkspaceProbeResult,
): WorkspaceConsoleProbe["manifestRefusal"] {
  if (
    result.manifestRefusal === "unauthenticated" ||
    result.manifestRefusal === "out_of_scope"
  ) {
    return result.manifestRefusal;
  }
  if (result.manifestStatus === 401) return "unauthenticated";
  if (result.manifestStatus === 403) return "out_of_scope";
  return result.manifestRefused ? "unauthenticated" : null;
}

function probeRefusal(
  result: WorkspaceProbeResult,
): WorkspaceConsoleProbe["healthRefusal"] {
  const healthRefusal = probeHealthRefusal(result);
  const manifestRefusal = probeManifestRefusal(result);
  if (
    healthRefusal === "unauthenticated" ||
    manifestRefusal === "unauthenticated"
  ) {
    return "unauthenticated";
  }
  return healthRefusal ?? manifestRefusal;
}

function consoleProbe(result: WorkspaceProbeResult): WorkspaceConsoleProbe {
  return {
    reachable: result.reachable,
    transportUnreachable: result.transportUnreachable,
    baseUrl: result.baseUrl,
    version:
      result.info && typeof result.info.version === "string"
        ? result.info.version
        : null,
    error: result.error,
    scannedAt: result.scannedAt,
    contractDrift: result.contractDrift,
    healthRefusal: probeHealthRefusal(result),
    healthStatus: result.healthStatus ?? null,
    infoRefused: result.infoRefused,
    stackRefused: result.stackRefused,
    manifestRefused: result.manifestRefused,
    manifestRefusal: probeManifestRefusal(result),
    manifestStatus: result.manifestStatus ?? null,
  };
}

function manifestOutcome(
  result: WorkspaceProbeResult,
): ReadOutcome<WorkspaceControlManifest | null> {
  if (result.manifest) return ok(result.manifest);
  const refusal = probeRefusal(result);
  if (refusal === "unauthenticated") {
    return {
      status: "unauthenticated",
      data: null,
      error:
        result.error ??
        (probeHealthRefusal(result)
          ? "Workspace health endpoint requires authentication"
          : "Workspace control manifest requires authentication"),
    };
  }
  if (refusal === "out_of_scope") {
    return {
      status: "out_of_scope",
      data: null,
      error:
        result.error ??
        (probeHealthRefusal(result)
          ? "Workspace health endpoint is outside delegated scope"
          : "Workspace control manifest is outside delegated scope"),
    };
  }
  if (
    result.manifestStatus !== null &&
    result.manifestStatus !== undefined &&
    result.manifestStatus !== 404 &&
    result.manifestStatus !== 405 &&
    result.manifestStatus !== 501 &&
    (result.manifestStatus < 200 || result.manifestStatus >= 300)
  ) {
    return {
      status: "server_error",
      data: null,
      error:
        result.error ??
        `Workspace control manifest failed with HTTP ${result.manifestStatus}`,
    };
  }
  if (result.manifestStatus === null) {
    return {
      status: "unreachable",
      data: null,
      error: result.error ?? "Workspace control manifest request did not complete",
    };
  }
  if (result.reachable) {
    return {
      status: "unsupported",
      data: null,
      error: "Workspace control manifest is unsupported",
    };
  }
  return {
    status: "unreachable",
    data: null,
    error: result.error ?? "Workspace control manifest unavailable",
  };
}

function probeHasRefreshEvidence(result: WorkspaceProbeResult): boolean {
  return (
    probeHealthRefusal(result) !== null ||
    result.manifest !== null ||
    typeof result.manifestStatus === "number" ||
    probeManifestRefusal(result) !== null
  );
}

export type WorkspaceAuditListRow = WorkspaceAuditListResult["rows"][number];
export const WORKSPACE_AUDIT_ROW_LIMIT = 100;

export interface WorkspaceConsoleState {
  loading: boolean;
  refreshing: boolean;
  probe: WorkspaceConsoleProbe | null;
  manifest: ReadOutcome<WorkspaceControlManifest | null>;
  supervisor: Supervisor | null;
  sessions: ReadOutcome<Sessions>;
  agents: ReadOutcome<Agents>;
  surfaces: ReadOutcome<Surfaces | null>;
  elicitations: Elicitations;
  elicitationError: string | null;
  /** Whether the desktop holds a per-user delegated token for this origin.
   *  A multi-user workspace 401s every read without one, so the console needs
   *  to distinguish "signed out" from "unreachable" to say anything true. */
  identity: CredentialStatus | null;
  lifecycle: LifecycleStatus | null;
  audit: ReadOutcome<WorkspaceAuditListRow[]>;
  auditLoading: boolean;
  reload: () => Promise<void>;
}

export function useWorkspaceConsoleData(
  sessionId: string | null,
): WorkspaceConsoleState {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [probe, setProbe] = useState<WorkspaceConsoleProbe | null>(null);
  const [manifest, setManifest] = useState<
    ReadOutcome<WorkspaceControlManifest | null>
  >(() => ok<WorkspaceControlManifest | null>(null));
  const [supervisor, setSupervisor] = useState<Supervisor | null>(null);
  const [sessions, setSessions] = useState<ReadOutcome<Sessions>>(() =>
    ok<Sessions>([]),
  );
  const [agents, setAgents] = useState<ReadOutcome<Agents>>(() =>
    ok<Agents>([]),
  );
  const [surfaces, setSurfaces] = useState<ReadOutcome<Surfaces | null>>(() =>
    ok<Surfaces | null>(null),
  );
  const [elicitations, setElicitations] = useState<Elicitations>([]);
  const [elicitationError, setElicitationError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<CredentialStatus | null>(null);
  const [lifecycle, setLifecycle] = useState<LifecycleStatus | null>(null);
  const [audit, setAudit] = useState<ReadOutcome<WorkspaceAuditListRow[]>>(() =>
    ok<WorkspaceAuditListRow[]>([]),
  );
  const [auditLoading, setAuditLoading] = useState(true);
  const loadedOnce = useRef(false);
  const reloadGeneration = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const generation = ++reloadGeneration.current;
    const isCurrent = (): boolean => reloadGeneration.current === generation;
    const commit = (update: () => void): void => {
      if (isCurrent()) update();
    };
    if (loadedOnce.current) {
      commit(() => setRefreshing(true));
    } else {
      commit(() => setLoading(true));
    }
    commit(() => setAuditLoading(true));
    const auditPromise = (async (): Promise<void> => {
      try {
        const result =
          await window.hermesAPI.workspaceAuditList(
            WORKSPACE_AUDIT_ROW_LIMIT,
          );
        if (isNotBridged(result)) {
          commit(() =>
            setAudit({
              status: "stubbed",
              data: [],
              error:
                (result as { error?: string }).error ??
                "Workspace audit is not available in this build",
            }),
          );
          return;
        }
        if (!result.ok) {
          commit(() =>
            setAudit({
              status: "server_error",
              data: [],
              error: result.error ?? "Workspace audit could not be read",
            }),
          );
          return;
        }
        commit(() =>
          setAudit(
            ok(
              Array.isArray(result.rows)
                ? result.rows.slice(0, WORKSPACE_AUDIT_ROW_LIMIT)
                : [],
            ),
          ),
        );
      } catch (error) {
        commit(() =>
          setAudit(
            failed<WorkspaceAuditListRow[]>(
              [],
              error,
              "workspace audit",
            ),
          ),
        );
      } finally {
        commit(() => setAuditLoading(false));
      }
    })();

    // Resolve the origin once; the M3 list calls require it.
    let base = "";
    let probeResult: WorkspaceProbeResult | null = null;
    let probeError: unknown = null;
    try {
      const result = await window.hermesAPI.workspaceProbe();
      probeResult = result;
      base = result.baseUrl;
      commit(() => setProbe(consoleProbe(result)));
    } catch (error) {
      probeError = error;
      commit(() => setProbe(null));
    }
    if (!isCurrent()) {
      await auditPromise;
      return;
    }
    if (!base) {
      try {
        base = await window.hermesAPI.workspaceProbeUrl();
      } catch {
        base = "";
      }
    }
    if (!isCurrent()) {
      await auditPromise;
      return;
    }

    try {
      const next = await window.hermesAPI.workspaceLifecycleInspect(base);
      commit(() => setLifecycle(next));
    } catch (error) {
      commit(() =>
        setLifecycle({
          ok: false,
          desktopOnly: false,
          error: `workspace lifecycle: ${String(error)}`,
        }),
      );
    }
    try {
      const next = await window.hermesAPI.workspaceSupervisorStatus();
      commit(() => setSupervisor(next));
    } catch {
      commit(() => setSupervisor(null));
    }
    let resolvedIdentity: CredentialStatus | null = null;
    try {
      resolvedIdentity = await window.hermesAPI.workspaceCredentialStatus(base);
      commit(() => setIdentity(resolvedIdentity));
    } catch {
      commit(() => setIdentity(null));
    }
    if (probeResult) {
      commit(() => setManifest(manifestOutcome(probeResult)));
    } else {
      commit(() =>
        setManifest(
          failed<WorkspaceControlManifest | null>(
            null,
            probeError,
            "workspace control manifest",
          ),
        ),
      );
    }
    try {
      const result = await window.hermesAPI.listWorkspaceSessions(base, {});
      commit(() =>
        setSessions(fromResult(result, result.data ?? [], "/v1/sessions")),
      );
    } catch (err) {
      commit(() => setSessions(failed<Sessions>([], err, "/v1/sessions")));
    }
    try {
      const result = await window.hermesAPI.listWorkspaceAgents(base);
      commit(() => setAgents(fromResult(result, result.data ?? [], "/v1/agents")));
    } catch (err) {
      commit(() => setAgents(failed<Agents>([], err, "/v1/agents")));
    }
    if (probeResult && probeRefusal(probeResult) === "unauthenticated") {
      let retriedProbe: WorkspaceProbeResult | null = null;
      try {
        retriedProbe = await window.hermesAPI.workspaceProbe(base);
      } catch {
        retriedProbe = null;
      }
      try {
        resolvedIdentity =
          await window.hermesAPI.workspaceCredentialStatus(base);
        commit(() => setIdentity(resolvedIdentity));
      } catch {
        // Keep the pre-read identity; a failed retry is not evidence it changed.
      }
      if (retriedProbe && probeHasRefreshEvidence(retriedProbe)) {
        commit(() => {
          setProbe(consoleProbe(retriedProbe));
          setManifest(manifestOutcome(retriedProbe));
        });
      }
    }
    try {
      // The SAME resolved origin the two reads above use. Passing `null` here
      // meant one screen could read sessions from one server and governance
      // from another.
      const result = await window.hermesAPI.workspaceGovernanceSurfaces(base);
      commit(() =>
        setSurfaces(
          fromResult(result, result as Surfaces | null, "/v1/policy-registry"),
        ),
      );
    } catch (err) {
      commit(() =>
        setSurfaces(failed<Surfaces | null>(null, err, "governance surfaces")),
      );
    }
    if (sessionId) {
      try {
        const res = await window.hermesAPI.workspaceGovernanceElicitations(
          base,
          sessionId,
        );
        commit(() => {
          setElicitations(res.requests);
          setElicitationError(res.success ? null : (res.error ?? "unavailable"));
        });
      } catch (err) {
        commit(() => {
          setElicitations([]);
          setElicitationError(String(err));
        });
      }
    } else {
      commit(() => {
        setElicitations([]);
        setElicitationError(null);
      });
    }

    if (!isCurrent()) {
      await auditPromise;
      return;
    }
    loadedOnce.current = true;
    commit(() => setLoading(false));
    await auditPromise;
    commit(() => setRefreshing(false));
  }, [sessionId]);

  useEffect(() => {
    void reload();
    return () => {
      reloadGeneration.current += 1;
    };
  }, [reload]);

  return {
    loading,
    refreshing,
    probe,
    manifest,
    supervisor,
    sessions,
    agents,
    surfaces,
    elicitations,
    elicitationError,
    identity,
    lifecycle,
    audit,
    auditLoading,
    reload,
  };
}

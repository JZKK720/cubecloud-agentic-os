// Workspace console data hook — Phase C (design §3, M1–M4).
//
// One loader for the five panels. Every call is independent and
// fail-soft: a dead workspace yields null / [] plus an error string,
// never a thrown render (capability-honest, matching the ManagedApp
// contract rules). The console is a VIEWER of workspace-owned state —
// the only write anywhere in this surface is the approval verdict
// delivered by ApprovalsPanel.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { useCallback, useEffect, useState } from "react";

/** `classifyWorkspaceResponse` vocabulary plus `stubbed`.
 *
 *  `stubbed` is the kernel's `notBridged` envelope. It belongs in the same
 *  enum because, from the operator's seat, "this build cannot do it" and "your
 *  credential is refused" are both *named failures* — and neither is allowed to
 *  render as "there is nothing here". */
export type ReadStatus =
  | "ok"
  | "unauthenticated"
  | "out_of_scope"
  | "unsupported"
  | "server_error"
  | "unreachable"
  | "stubbed";

/** Every read in this screen resolves to one of these. The point is that a
 *  failure cannot be expressed as an empty array — it has to carry a status.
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
 *  flag means a legacy/partial shape — and inventing a failure for it would be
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
  baseUrl: string;
  version: string | null;
  error: string | null;
  scannedAt: string;
  /** The server is up but refused /v1/info — a signed-out state, not a missing
   *  route. Surfaced so Overview can say so instead of showing a bare
   *  "Reachable" with no identity. */
  infoRefused?: boolean;
  stackRefused?: boolean;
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

export interface WorkspaceConsoleState {
  loading: boolean;
  probe: WorkspaceConsoleProbe | null;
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
  reload: () => Promise<void>;
}

export function useWorkspaceConsoleData(
  sessionId: string | null,
): WorkspaceConsoleState {
  const [loading, setLoading] = useState(true);
  const [probe, setProbe] = useState<WorkspaceConsoleProbe | null>(null);
  const [supervisor, setSupervisor] = useState<Supervisor | null>(null);
  const [sessions, setSessions] = useState<ReadOutcome<Sessions>>(() => ok<Sessions>([]));
  const [agents, setAgents] = useState<ReadOutcome<Agents>>(() => ok<Agents>([]));
  const [surfaces, setSurfaces] = useState<ReadOutcome<Surfaces | null>>(() =>
    ok<Surfaces | null>(null),
  );
  const [elicitations, setElicitations] = useState<Elicitations>([]);
  const [elicitationError, setElicitationError] = useState<string | null>(
    null,
  );
  const [identity, setIdentity] = useState<CredentialStatus | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    setLoading(true);

    // Resolve the origin once; the M3 list calls require it.
    let base = "";
    try {
      const result = await window.hermesAPI.workspaceProbe();
      base = result.baseUrl;
      setProbe({
        reachable: result.reachable,
        baseUrl: result.baseUrl,
        version:
          result.info && typeof result.info.version === "string"
            ? result.info.version
            : null,
        error: result.error,
        scannedAt: result.scannedAt,
        infoRefused: result.infoRefused,
        stackRefused: result.stackRefused,
      });
    } catch {
      setProbe(null);
    }
    if (!base) {
      try {
        base = await window.hermesAPI.workspaceProbeUrl();
      } catch {
        base = "";
      }
    }

    try {
      setSupervisor(await window.hermesAPI.workspaceSupervisorStatus());
    } catch {
      setSupervisor(null);
    }
    try {
      setIdentity(await window.hermesAPI.workspaceCredentialStatus(base));
    } catch {
      setIdentity(null);
    }
    try {
      const result = await window.hermesAPI.listWorkspaceSessions(base, {});
      setSessions(fromResult(result, result.data ?? [], "/v1/sessions"));
    } catch (err) {
      setSessions(failed<Sessions>([], err, "/v1/sessions"));
    }
    try {
      const result = await window.hermesAPI.listWorkspaceAgents(base);
      setAgents(fromResult(result, result.data ?? [], "/v1/agents"));
    } catch (err) {
      setAgents(failed<Agents>([], err, "/v1/agents"));
    }
    try {
      // The SAME resolved origin the two reads above use. Passing `null` here
      // meant one screen could read sessions from one server and governance
      // from another.
      const result = await window.hermesAPI.workspaceGovernanceSurfaces(base);
      setSurfaces(
        fromResult(result, result as Surfaces | null, "/v1/policy-registry"),
      );
    } catch (err) {
      setSurfaces(failed<Surfaces | null>(null, err, "governance surfaces"));
    }
    if (sessionId) {
      try {
        const res = await window.hermesAPI.workspaceGovernanceElicitations(
          base,
          sessionId,
        );
        setElicitations(res.requests);
        setElicitationError(res.success ? null : (res.error ?? "unavailable"));
      } catch (err) {
        setElicitations([]);
        setElicitationError(String(err));
      }
    } else {
      setElicitations([]);
      setElicitationError(null);
    }

    setLoading(false);
  }, [sessionId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return {
    loading,
    probe,
    supervisor,
    sessions,
    agents,
    surfaces,
    elicitations,
    elicitationError,
    identity,
    reload,
  };
}

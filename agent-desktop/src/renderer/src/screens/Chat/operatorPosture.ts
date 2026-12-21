// operatorPosture.ts — what the Foundry operator assistant is standing on.
//
// The Chat surface is the Foundry's operator assistant: it manages the
// console (runtime lanes, workspaces, plans, swarm, MCP, approvals) rather
// than being a general chat room. This module is the one place that reads
// the console's live state and turns it into a compact posture, so the
// empty state can show what the assistant actually has to work with.
//
// READ-ONLY: every source here is an existing IPC that the panels already
// use. No new capability is invented, and nothing here mutates the console.

interface RuntimeSnapshotLike {
  available: boolean;
  definition: { displayName: string };
}

interface PlanLike {
  dispatchedAt?: string | null;
}

interface SwarmAgentLike {
  status: string;
}

interface McpServerLike {
  enabled: boolean;
}

function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

async function settle<T>(call: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await call();
  } catch {
    return fallback;
  }
}

export interface OperatorPosture {
  /** Runtime lanes (Hermes, Raven, cubecloud-agent, …) that report available. */
  runtimesReady: number;
  /** Every runtime lane the desktop knows about. */
  runtimesTotal: number;
  /** Plans that have been dispatched and are therefore live. */
  plansActive: number;
  /** Swarm subagents currently pending or running. */
  swarmActive: number;
  /** MCP servers enrolled with the active profile. */
  mcpServers: number;
  /** Enabled MCP servers. */
  mcpEnabled: number;
  /** Tool approvals waiting for an operator decision. */
  approvalsPending: number;
  /** True when at least one source could be read (so the posture is real). */
  loaded: boolean;
}

const EMPTY: OperatorPosture = {
  runtimesReady: 0,
  runtimesTotal: 0,
  plansActive: 0,
  swarmActive: 0,
  mcpServers: 0,
  mcpEnabled: 0,
  approvalsPending: 0,
  loaded: false,
};

/** Read the console's live posture from the existing IPC surfaces. */
export async function loadOperatorPosture(
  profile?: string,
): Promise<OperatorPosture> {
  const [runtimes, plans, swarm, mcp, approvals] = await Promise.all([
    settle<RuntimeSnapshotLike[]>(
      () => window.hermesAPI.listRuntimeProviders(),
      [],
    ),
    settle<PlanLike[]>(() => window.hermesAPI.plansList(profile), []),
    settle<SwarmAgentLike[]>(() => window.hermesAPI.listSwarmAgents(), []),
    settle<McpServerLike[]>(
      () => window.hermesAPI.listMcpServers(profile),
      [],
    ),
    settle<unknown[]>(() => window.hermesAPI.approvalList(false), []),
  ]);

  const runtimeRows = asArray(runtimes);
  const planRows = asArray(plans);
  const swarmRows = asArray(swarm);
  const mcpRows = asArray(mcp);

  const loaded =
    runtimeRows.length > 0 ||
    planRows.length > 0 ||
    swarmRows.length > 0 ||
    mcpRows.length > 0;

  return {
    runtimesReady: runtimeRows.filter((r) => r && r.available).length,
    runtimesTotal: runtimeRows.length,
    plansActive: planRows.filter((p) => Boolean(p && p.dispatchedAt)).length,
    swarmActive: swarmRows.filter(
      (a) => a && (a.status === "pending" || a.status === "running"),
    ).length,
    mcpServers: mcpRows.length,
    mcpEnabled: mcpRows.filter((m) => m && m.enabled).length,
    approvalsPending: asArray(approvals).length,
    loaded,
  };
}

export { EMPTY as EMPTY_OPERATOR_POSTURE };

// @vitest-environment jsdom
//
// A console that never lies.
//
// The measured defect: `listWorkspaceSessions()` correctly returns
// `{success:false, data:[], error:"HTTP 401 …"}`, the hook keeps only `.data`,
// and the panel renders "No sessions reported." So **an expired credential is
// indistinguishable from an empty server** — and a stub is indistinguishable
// from a feature.
//
// These tests pin the contract that closes that chain:
//   - a non-ok read is a distinguishable state, carried to the panel
//   - a 401, a 403 (delegated scope), and a `notBridged` stub each render
//     DIFFERENTLY from each other and from "genuinely empty"
//   - a healthy local workspace gains ZERO new error affordances
//
// The last one is the exit ramp: if the console becomes shouty for a working
// local workspace, the change is wrong.

import React from "react";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  // Return the last key segment so assertions read as short names.
  useI18n: () => ({
    t: (key: string) => key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

const probe = vi.fn();
const supStatus = vi.fn();
const sessions = vi.fn();
const agents = vi.fn();
const surfaces = vi.fn();
const elicitations = vi.fn();
const credentialStatus = vi.fn();

const manifest = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "0.18.17",
    build_commit: "abcdef",
    deployment_id: "test",
  },
  auth: {
    enabled: false,
    mode: "single-user",
    delegation: "none",
    delegated_scopes: [],
  },
  workspace: {
    id: "workspace-1",
    label: "Test workspace",
  },
  runtime: {
    provider: "hermes",
    base_url: "http://127.0.0.1:8642",
  },
  lifecycle: {
    owner: "hermes",
    mode: "external-attach",
    compose_project: "",
    adoptable: false,
  },
  contract: {
    openapi_version: "3.1.0",
    openapi_hash: "sha256:test",
    operation_count: 1,
  },
  capabilities: [],
};

function installApi(): void {
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceProbe: probe,
      workspaceProbeUrl: vi.fn().mockResolvedValue("http://127.0.0.1:6767"),
      workspaceSupervisorStatus: supStatus,
      listWorkspaceSessions: sessions,
      listWorkspaceAgents: agents,
      workspaceGovernanceSurfaces: surfaces,
      workspaceGovernanceElicitations: elicitations,
      workspaceCredentialStatus: credentialStatus.mockResolvedValue({
        signedIn: true,
        origin: "http://127.0.0.1:6767",
        expiresAt: Date.now() + 60_000,
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
      }),
    },
  });
}

import { useWorkspaceConsoleData } from "../src/renderer/src/screens/WorkspaceConsole/useWorkspaceConsoleData";
import SessionsPanel from "../src/renderer/src/screens/WorkspaceConsole/SessionsPanel";
import PoliciesPanel from "../src/renderer/src/screens/WorkspaceConsole/PoliciesPanel";
import ApprovalsPanel from "../src/renderer/src/screens/WorkspaceConsole/ApprovalsPanel";

/** Drive the real hook and hand its live state to the real panel, so these
 *  tests exercise the hook→panel seam that was discarding the error. */
function SessionsPanelContainer(): React.JSX.Element {
  const data = useWorkspaceConsoleData(null);
  if (data.loading) return <span>loading</span>;
  return <SessionsPanel data={data} onGoToIdentity={() => {}} />;
}

function PoliciesPanelContainer(): React.JSX.Element {
  const data = useWorkspaceConsoleData(null);
  if (data.loading) return <span>loading</span>;
  return <PoliciesPanel data={data} />;
}

function ApprovalsPanelContainer(): React.JSX.Element {
  const data = useWorkspaceConsoleData("sess-1");
  if (data.loading) return <span>loading</span>;
  return (
    <ApprovalsPanel data={data} sessionId="sess-1" onGoToIdentity={() => {}} />
  );
}

/** Every call healthy, every list genuinely empty. */
function healthyButEmpty(): void {
  probe.mockResolvedValue({
    reachable: true,
    baseUrl: "http://127.0.0.1:6767",
    health: { status: "ok", body: {} },
    info: { name: "cubecloud-agent", version: "0.4.0" },
    stack: { services: [] },
    manifest,
    manifestRefused: false,
    contractDrift: "none",
    error: null,
    scannedAt: "2026-10-13T00:00:00.000Z",
  });
  supStatus.mockResolvedValue({
    state: "running",
    running: true,
    cli: "omnigent",
    reason: null,
  });
  sessions.mockResolvedValue({ success: true, data: [], hasMore: false, status: 200 });
  agents.mockResolvedValue({ success: true, data: [], hasMore: false, status: 200 });
  surfaces.mockResolvedValue({
    scheduledTasks: [],
    policies: [],
    shares: [],
    errors: [],
  });
  elicitations.mockResolvedValue({ success: true, requests: [] });
}

describe("a healthy local workspace gains no error noise (the exit ramp)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installApi();
    healthyButEmpty();
  });

  it("reports every read as ok when everything actually succeeded", async () => {
    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.sessions.status).toBe("ok");
    expect(result.current.agents.status).toBe("ok");
    expect(result.current.sessions.error).toBeNull();
    expect(result.current.agents.error).toBeNull();
    expect(result.current.manifest.status).toBe("ok");
    // Genuinely empty is still `ok` — the panels may say "none reported"
    // without apologising, because there is nothing to apologise for.
    expect(result.current.sessions.data).toEqual([]);
  });
});

describe("a failure is never rendered as an absence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installApi();
    healthyButEmpty();
  });

  it("carries a 401 through as 'unauthenticated', not an empty list", async () => {
    // This is the exact shape the main-process module already produces.
    sessions.mockResolvedValue({
      success: false,
      data: [],
      hasMore: false,
      status: 401,
      reason: "unauthenticated",
      error: "HTTP 401 from /v1/sessions",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // The panel branches on `status`, so this is what decides the render.
    expect(result.current.sessions.status).toBe("unauthenticated");
    expect(result.current.sessions.error).toContain("401");
    // And it must be distinguishable from the empty-success case, which has
    // the SAME `data` — that identity is the whole bug.
    expect(result.current.sessions.status).not.toBe("ok");
  });

  it("carries a 403 through as 'out_of_scope' — the delegated-scope boundary", async () => {
    surfaces.mockResolvedValue({
      success: false,
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: ["policy-registry: outside delegated scope (HTTP 403)"],
      status: 403,
      reason: "out_of_scope",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // §10.2: a device token is fail-closed outside _DELEGATED_ALLOWED_PREFIXES.
    // The console must name that boundary, not show an empty governance view.
    expect(result.current.surfaces.status).toBe("out_of_scope");
    expect(result.current.surfaces.error).toBeTruthy();
  });

  it("carries mixed governance results through as partial without dropping rows", async () => {
    surfaces.mockResolvedValue({
      success: false,
      partial: true,
      scheduledTasks: [
        { id: "st-1", name: "nightly-digest", mode: "cron", nextRun: 123 },
      ],
      policies: [{ name: "dangerous-commands", mode: "ask" }],
      shares: [],
      errors: ["sharing HTTP 404"],
      status: 404,
      reason: "unsupported",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.surfaces).toMatchObject({
      status: "partial",
      error: "sharing HTTP 404",
    });
    expect(result.current.surfaces.data?.policies).toEqual([
      { name: "dangerous-commands", mode: "ask" },
    ]);
  });

  it("reports a notBridged stub as 'stubbed', never as a feature", async () => {
    // The kernel's unmapped-manual envelope, verbatim.
    surfaces.mockResolvedValue({
      success: false,
      notBridged: true,
      error: "channel workspace-governance-surfaces has no kernel bridge yet",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.surfaces.status).toBe("stubbed");
    expect(result.current.surfaces.error).toContain("no kernel bridge");
  });

  it("keeps a transport failure distinct from an auth failure", async () => {
    sessions.mockRejectedValue(new Error("ECONNREFUSED"));

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // "The server is down" and "you are signed out" are different operator
    // actions; conflating them sends someone to re-authenticate a dead server.
    expect(result.current.sessions.status).toBe("unreachable");
    expect(result.current.sessions.status).not.toBe("unauthenticated");
    expect(result.current.sessions.error).toContain("ECONNREFUSED");
  });

  it("classifies a manifest 401 as signed-out even when a credential exists", async () => {
    probe.mockResolvedValue({
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      health: { status: "ok", body: {} },
      info: null,
      stack: null,
      manifest: null,
      manifestRefused: true,
      manifestRefusal: "unauthenticated",
      manifestStatus: 401,
      contractDrift: "unsupported",
      error: null,
      scannedAt: "2026-10-13T00:00:00.000Z",
    });
    credentialStatus.mockResolvedValue({
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 60_000,
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.manifest).toMatchObject({
      status: "unauthenticated",
      data: null,
    });
  });

  it("classifies a manifest 403 as out-of-scope", async () => {
    probe.mockResolvedValue({
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      health: { status: "ok", body: {} },
      info: null,
      stack: null,
      manifest: null,
      manifestRefused: true,
      manifestRefusal: "out_of_scope",
      manifestStatus: 403,
      contractDrift: "unsupported",
      error: null,
      scannedAt: "2026-10-13T00:00:00.000Z",
    });
    credentialStatus.mockResolvedValue({
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 60_000,
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.manifest).toMatchObject({
      status: "out_of_scope",
      data: null,
    });
  });
});

describe("one origin per screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installApi();
    healthyButEmpty();
  });

  it("feeds the resolved origin to every read, not null to some", async () => {
    probe.mockResolvedValue({
      reachable: true,
      baseUrl: "http://127.0.0.1:9999",
      health: { status: "ok", body: {} },
      info: { name: "cubecloud-agent", version: "0.4.0" },
      stack: null,
      manifest,
      manifestRefused: false,
      contractDrift: "none",
      error: null,
      scannedAt: "2026-10-13T00:00:00.000Z",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData("sess-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    // Sessions/agents already used the resolved base; governance and
    // elicitations passed `null`, so one screen could read from two servers.
    expect(sessions).toHaveBeenCalledWith("http://127.0.0.1:9999", expect.anything());
    expect(surfaces).toHaveBeenCalledWith("http://127.0.0.1:9999");
    expect(elicitations).toHaveBeenCalledWith("http://127.0.0.1:9999", "sess-1");
  });
});

describe("the panels render the cause, not an empty list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installApi();
    healthyButEmpty();
  });

  it("shows a sign-in affordance on a 401 instead of 'No sessions reported'", async () => {
    sessions.mockResolvedValue({
      success: false,
      data: [],
      hasMore: false,
      status: 401,
      reason: "unauthenticated",
      error: "HTTP 401 from /v1/sessions",
    });
    agents.mockResolvedValue({
      success: false,
      data: [],
      hasMore: false,
      status: 401,
      reason: "unauthenticated",
    });

    render(<SessionsPanelContainer />);

    // The exact string that used to appear for an expired credential, and must
    // not any more.
    await waitFor(() =>
      expect(screen.getAllByText("readUnauthenticated").length).toBeGreaterThan(0),
    );
    expect(screen.queryByText("sessionsEmpty")).toBeNull();
    expect(screen.queryByText("agentsEmpty")).toBeNull();
    // And the operator is offered the action that fixes it.
    expect(screen.getAllByText("readSignIn").length).toBeGreaterThan(0);
  });

  it("names the delegated-scope boundary on a 403", async () => {
    surfaces.mockResolvedValue({
      success: false,
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: ["policy-registry: outside delegated scope (HTTP 403)"],
      status: 403,
      reason: "out_of_scope",
    });

    render(<PoliciesPanelContainer />);

    await waitFor(() => expect(screen.getByText("readOutOfScope")).toBeTruthy());
    // Crucially NOT "No policies reported" — that is the §10.2 lie.
    expect(screen.queryByText("policiesEmpty")).toBeNull();
  });

  it("renders successful governance rows with a partial warning", async () => {
    surfaces.mockResolvedValue({
      success: false,
      partial: true,
      scheduledTasks: [
        { id: "st-1", name: "nightly-digest", mode: "cron", nextRun: null },
      ],
      policies: [{ name: "dangerous-commands", mode: "ask" }],
      shares: [],
      errors: ["sharing HTTP 404"],
      status: 404,
      reason: "unsupported",
    });

    const { container } = render(<PoliciesPanelContainer />);

    await waitFor(() =>
      expect(screen.getByText("dangerous-commands · ask")).toBeTruthy(),
    );
    expect(screen.getByText("nightly-digest")).toBeTruthy();
    expect(screen.getByText("readPartial")).toBeTruthy();
    expect(screen.getByText("sharing HTTP 404")).toBeTruthy();
    expect(
      container.querySelector('[data-read-state="partial"]'),
    ).not.toBeNull();
  });

  it("renders the live sharing settings object instead of treating it as empty", async () => {
    surfaces.mockResolvedValue({
      success: true,
      scheduledTasks: [],
      policies: [],
      sharing: {
        mode: "on",
        editable: true,
        options: ["on", "read_only", "restricted_read_only", "off"],
        publicSharingEnabled: true,
        publicSharingEditable: true,
      },
      shares: [],
      errors: [],
      status: 200,
      reason: "ok",
    });

    render(<PoliciesPanelContainer />);

    await waitFor(() =>
      expect(screen.getByText("sharingTitle")).toBeTruthy(),
    );
    expect(screen.getByText("sharingMode: on")).toBeTruthy();
    expect(screen.getByText("sharingOptions: on, read_only, restricted_read_only, off")).toBeTruthy();
    expect(screen.getByText("sharingPublicEnabled")).toBeTruthy();
    expect(screen.getByText("sharingModeEditable")).toBeTruthy();
    expect(screen.queryByText("sharingEmpty")).toBeNull();
  });

  it("calls a stub a stub, not a missing feature and not a permission error", async () => {
    surfaces.mockResolvedValue({
      success: false,
      notBridged: true,
      error: "channel workspace-governance-surfaces has no kernel bridge yet",
    });

    render(<PoliciesPanelContainer />);

    await waitFor(() => expect(screen.getByText("readStubbed")).toBeTruthy());
  });

  it("stays QUIET for a healthy but genuinely empty local workspace", async () => {
    render(<SessionsPanelContainer />);

    // The exit ramp. A working single-user console with nothing to show must
    // not gain error affordances — only the plain empty label.
    await waitFor(() => expect(screen.getAllByText("sessionsEmpty").length).toBeGreaterThan(0));
    expect(screen.queryByText("readUnauthenticated")).toBeNull();
    expect(screen.queryByText("readOutOfScope")).toBeNull();
    expect(screen.queryByText("readUnreachable")).toBeNull();
    expect(screen.queryByText("readStubbed")).toBeNull();
  });
});

describe("the approval inbox distinguishes 'nothing' from 'unreadable'", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installApi();
    healthyButEmpty();
  });

  it("says 'nothing waiting' when the read succeeded", async () => {
    render(<ApprovalsPanelContainer />);
    await waitFor(() =>
      expect(screen.getByText("approvalsEmpty")).toBeTruthy(),
    );
    expect(screen.queryByText("approvalsUnreadable")).toBeNull();
  });

  it("says the inbox is unreadable when the read failed", async () => {
    elicitations.mockResolvedValue({
      success: false,
      requests: [],
      error: "HTTP 403 from /v1/sessions/sess-1",
    });

    render(<ApprovalsPanelContainer />);

    // `elicitationError` was computed by the hook and never rendered, so a
    // failed inbox read showed the same reassuring "Nothing waiting on you."
    await waitFor(() =>
      expect(screen.getByText("approvalsUnreadable")).toBeTruthy(),
    );
    expect(screen.queryByText("approvalsEmpty")).toBeNull();
    expect(screen.getByText(/403/)).toBeTruthy();
  });
});

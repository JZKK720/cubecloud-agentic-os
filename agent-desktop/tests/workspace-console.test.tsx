// Phase C — WorkspaceConsole screen tests.
//
// The surface is five tabs over the shipped workspace IPC. These tests
// pin the user-facing outcome: a management surface, not a webview.
import React from "react";import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  // Return the last key segment so assertions read as short names.
  useI18n: () => ({
    t: (key: string) => key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import WorkspaceConsole from "../src/renderer/src/screens/WorkspaceConsole/WorkspaceConsole";

function installApi(over: Partial<Window["hermesAPI"]> = {}): void {
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceProbe: vi.fn().mockResolvedValue({
        reachable: true,
        baseUrl: "http://127.0.0.1:6767",
        health: { status: "ok", body: {} },
        info: { name: "cubecloud-agent", version: "0.4.0" },
        stack: null,
        error: null,
        scannedAt: "2026-10-13T00:00:00.000Z",
      }),
      workspaceProbeUrl: vi.fn().mockResolvedValue("http://127.0.0.1:6767"),
      workspaceSupervisorStatus: vi.fn().mockResolvedValue({
        state: "running",
        running: true,
        cli: "omnigent",
        reason: null,
      }),
      workspaceSupervisorLogTail: vi.fn().mockResolvedValue({
        lines: ["boot ok"],
        totalBytes: 7,
      }),
      workspaceSupervisorStop: vi.fn().mockResolvedValue({
        state: "stopped",
        running: false,
        cli: "omnigent",
        reason: null,
      }),
      workspaceSupervisorStart: vi.fn().mockResolvedValue({
        state: "running",
        running: true,
        cli: "omnigent",
        reason: null,
      }),
      listWorkspaceSessions: vi.fn().mockResolvedValue({
        success: true,
        data: [],
        hasMore: false,
      }),
      listWorkspaceAgents: vi.fn().mockResolvedValue({
        success: true,
        data: [],
        hasMore: false,
      }),
      workspaceGovernanceSurfaces: vi.fn().mockResolvedValue({
        scheduledTasks: [],
        policies: [],
        shares: [],
        errors: [],
      }),
      workspaceGovernanceElicitations: vi
        .fn()
        .mockResolvedValue({ success: true, requests: [] }),
      workspaceProvisionEnv: vi.fn().mockResolvedValue({
        env: "",
        stamp: "abc123",
        written: true,
        fingerprintedKeys: [],
        error: null,
      }),
      registerXerjMcp: vi.fn().mockResolvedValue({ ok: true }),
      workspaceGovernanceResolve: vi
        .fn()
        .mockResolvedValue({ success: true, queued: true }),
      // Device-grant surface — a local single-user workspace has no credential,
      // which is the state every existing console test asserts against.
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: false,
        origin: null,
        expiresAt: null,
        storePath: "",
      }),
      workspaceDeviceAuthorize: vi.fn().mockResolvedValue({
        success: false,
        userCode: null,
        verificationUri: null,
        verificationUriComplete: null,
        expiresIn: 0,
        interval: 5,
        reason: "unreachable",
      }),
      workspaceDevicePoll: vi.fn().mockResolvedValue({
        success: false,
        polls: 0,
        expiresAt: null,
      }),
      workspaceCredentialRefresh: vi.fn().mockResolvedValue({
        success: false,
        expiresAt: null,
      }),
      workspaceCredentialSignOut: vi.fn().mockResolvedValue({ success: true }),
      openExternal: vi.fn(),
      ...over,
    },
  });
}

beforeEach(() => installApi());

describe("WorkspaceConsole", () => {
  it("renders the reachable status and the five tabs", async () => {
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    expect(screen.getByText("tabOverview")).toBeTruthy();
    expect(screen.getByText("tabSettings")).toBeTruthy();
    expect(screen.getByText("tabSessions")).toBeTruthy();
    expect(screen.getByText("tabPolicies")).toBeTruthy();
    expect(screen.getByText("tabApprovals")).toBeTruthy();
  });

  it("stops the supervisor from the overview panel", async () => {
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("stop"));
    await waitFor(() =>
      expect(window.hermesAPI.workspaceSupervisorStop).toHaveBeenCalled(),
    );
  });

  it("never renders a webview element", async () => {
    const { container } = render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    expect(container.querySelector("webview")).toBeNull();
  });

  it("provisions the env and never echoes the secret", async () => {
    const provision = vi.fn().mockResolvedValue({
      env: "",
      stamp: "abc123",
      written: true,
      fingerprintedKeys: ["HERMES_API_KEY=abcd…wxyz"],
      error: null,
    });
    installApi({ workspaceProvisionEnv: provision });

    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("provisionHermesUrl"), {
      target: { value: "http://127.0.0.1:8642" },
    });
    fireEvent.change(screen.getByLabelText("provisionHermesKey"), {
      target: { value: "sk-secret" },
    });
    fireEvent.click(screen.getByText("provisionWrite"));

    await waitFor(() => expect(provision).toHaveBeenCalled());
    expect(screen.queryByText("sk-secret")).toBeNull();
  });

  it("installs XERJ MCP from the settings panel", async () => {
    const registerXerjMcp = vi.fn().mockResolvedValue({ ok: true });
    installApi({ registerXerjMcp });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.click(screen.getByText("xerjMcpInstall"));
    await waitFor(() => expect(registerXerjMcp).toHaveBeenCalled());
  });

  it("mirrors workspace sessions and agents read-only", async () => {
    installApi({
      listWorkspaceSessions: vi.fn().mockResolvedValue({
        success: true,
        data: [
          {
            id: "s1",
            agentId: null,
            agentName: null,
            status: "idle",
            title: "First",
            createdAt: null,
            runnerId: null,
            runnerOnline: null,
            hostOnline: null,
            externalSessionId: null,
            modelOverride: null,
            gitBranch: null,
          },
        ],
        hasMore: false,
      }),
      listWorkspaceAgents: vi.fn().mockResolvedValue({
        success: true,
        data: [{ id: "a1", name: "Researcher", description: null, createdAt: null }],
        hasMore: false,
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabSessions"));
    await waitFor(() => expect(screen.getByText(/First/)).toBeTruthy());
    expect(screen.getByText("Researcher")).toBeTruthy();
  });

  it("renders policies, scheduled tasks, and a tolerant partial note", async () => {
    installApi({
      workspaceGovernanceSurfaces: vi.fn().mockResolvedValue({
        scheduledTasks: [{ id: "t1", name: "Nightly", mode: "cron", nextRun: null }],
        policies: [{ name: "ask-before-shell", mode: "ask" }],
        shares: [],
        errors: ["policy-registry HTTP 404"],
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabPolicies"));
    await waitFor(() => expect(screen.getByText(/ask-before-shell/)).toBeTruthy());
    expect(screen.getByText("Nightly")).toBeTruthy();
    expect(screen.getByText("surfacesPartial")).toBeTruthy();
  });

  it("delivers an approval verdict from the inbox", async () => {
    const resolve = vi.fn().mockResolvedValue({ success: true, queued: true });
    installApi({
      workspaceGovernanceElicitations: vi.fn().mockResolvedValue({
        success: true,
        requests: [
          {
            elicitationId: "e1",
            mode: "form",
            message: "Allow shell?",
            requestedSchema: null,
            url: null,
            phase: "policy",
            policyName: "ask-before-shell",
            contentPreview: null,
            targetSessionId: null,
          },
        ],
      }),
      workspaceGovernanceResolve: resolve,
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("governanceSession"), {
      target: { value: "sess-1" },
    });
    fireEvent.click(screen.getByText("tabApprovals"));
    await waitFor(() => expect(screen.getByText("Allow shell?")).toBeTruthy());
    fireEvent.click(screen.getByText("approve"));
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith(null, "sess-1", "e1", {
        action: "accept",
      }),
    );
  });

  // ── Device-grant sign-in (design doc §10.3) ──────────────────────

  it("offers the six tabs including identity", async () => {
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    expect(screen.getByText("tabIdentity")).toBeTruthy();
    expect(screen.getByText("tabOverview")).toBeTruthy();
    expect(screen.getByText("tabSettings")).toBeTruthy();
    expect(screen.getByText("tabSessions")).toBeTruthy();
    expect(screen.getByText("tabPolicies")).toBeTruthy();
    expect(screen.getByText("tabApprovals")).toBeTruthy();
  });

  it("shows the user code and opens the approval page when signing in", async () => {
    const authorize = vi.fn().mockResolvedValue({
      success: true,
      deviceCode: "dev-1",
      userCode: "ABCD-EFGH",
      verificationUri: "http://127.0.0.1:6767/oauth/device",
      verificationUriComplete:
        "http://127.0.0.1:6767/oauth/device?user_code=ABCD-EFGH",
      expiresIn: 600,
      interval: 1,
    });
    const poll = vi.fn().mockResolvedValue({ success: true, polls: 1, expiresAt: 1 });
    const open = vi.fn();
    installApi({
      workspaceDeviceAuthorize: authorize,
      workspaceDevicePoll: poll,
      openExternal: open,
    });

    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabIdentity"));
    fireEvent.click(screen.getByText("identitySignIn"));

    // The code the operator types into the browser is the whole UX of the flow,
    // so it must be on screen in a form that can be read off and copied.
    await waitFor(() => expect(screen.getByText("ABCD-EFGH")).toBeTruthy());
    expect(open).toHaveBeenCalledWith(
      "http://127.0.0.1:6767/oauth/device?user_code=ABCD-EFGH",
    );
    await waitFor(() => expect(poll).toHaveBeenCalled());
  });

  it("explains a rejected client instead of showing a bare failure", async () => {
    installApi({
      workspaceDeviceAuthorize: vi.fn().mockResolvedValue({
        success: false,
        deviceCode: null,
        userCode: null,
        verificationUri: null,
        verificationUriComplete: null,
        expiresIn: 0,
        interval: 5,
        reason: "invalid_client",
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabIdentity"));
    fireEvent.click(screen.getByText("identitySignIn"));
    // "invalid_client" means the CLIENT SECRET is wrong — not that the user did
    // something wrong, and not that the server is down. The message must say so.
    await waitFor(() => expect(screen.getByText("identityBadSecret")).toBeTruthy());
  });

  it("reports the live session state for the resolved origin", async () => {
    installApi({
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        origin: "http://127.0.0.1:6767",
        expiresAt: Date.UTC(2026, 9, 15, 12, 0, 0),
        storePath: "C:/Users/x/.hermes/desktop/workspace-credentials.json",
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabIdentity"));
    await waitFor(() => expect(screen.getByText("identityActive")).toBeTruthy());
    // The store path must never leak into the UI — it is not operator-facing.
    expect(screen.queryByText(/workspace-credentials\.json/)).toBeNull();
  });

  it("signs out and clears the surface", async () => {
    const signOut = vi.fn().mockResolvedValue({ success: true });
    installApi({
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        origin: "http://127.0.0.1:6767",
        expiresAt: Date.now() + 600_000,
        storePath: "",
      }),
      workspaceCredentialSignOut: signOut,
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabIdentity"));
    fireEvent.click(screen.getByText("identitySignOut"));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
  });
});

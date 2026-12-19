// Phase C — WorkspaceConsole screen tests.
//
// The surface is five tabs over the shipped workspace IPC. These tests
// pin the user-facing outcome: a management surface, not a webview.
import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  // Return the last key segment so assertions read as short names.
  useI18n: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      key === "workspaceConsole.identityRequestedAccess" ||
      key === "workspaceConsole.appliedNotAudited" ||
      key === "workspaceConsole.provisionNoWrite"
        ? options?.defaultValue ?? key.split(".").pop() ?? key
        : key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import WorkspaceConsole from "../src/renderer/src/screens/WorkspaceConsole/WorkspaceConsole";

const MANIFEST: WorkspaceControlManifest = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "0.18.17",
    build_commit: "abcdef",
    deployment_id: "cubecloud-agent-full",
  },
  auth: {
    enabled: true,
    mode: "delegated",
    delegation: "device",
    delegated_scopes: ["console.read"],
  },
  workspace: {
    id: "workspace-1",
    label: "Operations workspace",
  },
  runtime: {
    provider: "hermes",
    base_url: "http://127.0.0.1:8642",
  },
  lifecycle: {
    owner: "docker-compose",
    mode: "external-attach",
    compose_project: "cubecloud-agent-full",
    adoptable: true,
  },
  contract: {
    openapi_version: "3.1.0",
    openapi_hash: "sha256:test",
    operation_count: 157,
  },
  capabilities: [
    {
      id: "workspace-console-read",
      owner: "6767",
      read_only: true,
      methods: ["GET"],
      path_prefixes: ["/v1/sessions"],
      scopes: ["console.read"],
    },
  ],
};

const HEALTHY_PROBE = {
  reachable: true,
  baseUrl: "http://127.0.0.1:6767",
  health: { status: "ok", body: {} },
  info: { name: "cubecloud-agent", version: "0.4.0" },
  stack: null,
  manifest: MANIFEST,
  manifestRefused: false,
  contractDrift: "none",
  error: null,
  scannedAt: "2026-10-13T00:00:00.000Z",
};

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
} {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function installApi(over: Partial<Window["hermesAPI"]> = {}): void {
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceProbe: vi.fn().mockResolvedValue(HEALTHY_PROBE),
      workspaceProbeUrl: vi.fn().mockResolvedValue("http://127.0.0.1:6767"),
      workspaceConsoleUrl: vi
        .fn()
        .mockResolvedValue("http://127.0.0.1:6767"),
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
        scopes: [],
      }),
      workspaceDeviceAuthorize: vi.fn().mockResolvedValue({
        success: false,
        userCode: null,
        verificationUri: null,
        verificationUriComplete: null,
        expiresIn: 0,
        interval: 5,
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
        reason: "unreachable",
      }),
      workspaceDevicePoll: vi.fn().mockResolvedValue({
        success: false,
        polls: 0,
        expiresAt: null,
      }),
      workspaceDevicePollCancel: vi.fn().mockResolvedValue(false),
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
    render(React.createElement(WorkspaceConsole));
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    expect(screen.getByText("tabOverview")).toBeTruthy();
    expect(screen.getByText("tabSettings")).toBeTruthy();
    expect(screen.getByText("tabSessions")).toBeTruthy();
    expect(screen.getByText("tabPolicies")).toBeTruthy();
    expect(screen.getByText("tabApprovals")).toBeTruthy();
  });

  it("keeps the active panel mounted and shows a refresh indicator", async () => {
    const gate = deferred<typeof HEALTHY_PROBE>();
    const workspaceProbe = vi
      .fn()
      .mockResolvedValueOnce(HEALTHY_PROBE)
      .mockReturnValueOnce(gate.promise);
    installApi({ workspaceProbe });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());

    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("provisionHermesUrl"), {
      target: { value: "http://127.0.0.1:8642" },
    });
    fireEvent.click(screen.getByRole("button", { name: "refresh" }));

    await waitFor(() => expect(workspaceProbe).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("status").textContent).toMatch(/refreshing/i);
    expect(screen.getByLabelText("provisionHermesUrl")).toHaveValue(
      "http://127.0.0.1:8642",
    );

    await act(async () => {
      gate.resolve(HEALTHY_PROBE);
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-workspace-refreshing="true"]'),
      ).toBeNull(),
    );
  });

  it("renders manifest ownership, identity, auth, lifecycle, and contract data", async () => {
    const { container } = render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );

    expect(screen.getByText("deploymentIdentity")).toBeTruthy();
    expect(screen.getByText("authSummary")).toBeTruthy();
    expect(screen.getByText("lifecycleSummary")).toBeTruthy();
    expect(screen.getByText("contractHealth")).toBeTruthy();
    expect(screen.getByText("contractValid")).toBeTruthy();
    expect(screen.getByText("ownershipTitle")).toBeTruthy();
    expect(screen.getAllByText("cubecloud-agent-full")).toHaveLength(2);
    expect(screen.getByText("Operations workspace")).toBeTruthy();
    expect(screen.getByText("console.read")).toBeTruthy();
    expect(screen.getByText("external-attach")).toBeTruthy();
    expect(screen.getByText("sha256:test")).toBeTruthy();
    expect(
      container.querySelector(".workspace-control-header-actions[style]"),
    ).toBeNull();
  });

  it("does not expose Overview start or stop actions for external attach", async () => {
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );

    expect(screen.queryByRole("button", { name: "start" })).toBeNull();
    expect(screen.queryByRole("button", { name: "stop" })).toBeNull();
    expect(window.hermesAPI.workspaceSupervisorStart).not.toHaveBeenCalled();
    expect(window.hermesAPI.workspaceSupervisorStop).not.toHaveBeenCalled();
  });

  it.each([
    [
      "unsupported manifest",
      "contractUnsupported",
      {
        manifest: null,
        manifestRefused: false,
        contractDrift: "unsupported",
      },
    ],
    [
      "hash mismatch",
      "contractHashMismatch",
      {
        manifest: MANIFEST,
        manifestRefused: false,
        contractDrift: "hash-mismatch",
      },
    ],
    [
      "refused manifest",
      "contractRefused",
      {
        manifest: null,
        manifestRefused: true,
        contractDrift: "unsupported",
      },
    ],
    [
      "server manifest failure",
      "contractUnavailable",
      {
        manifest: null,
        manifestRefused: false,
        manifestStatus: 500,
        contractDrift: "unsupported",
        error: "manifest HTTP 500",
      },
    ],
    [
      "unreachable manifest",
      "contractUnavailable",
      {
        manifest: null,
        manifestRefused: false,
        manifestStatus: null,
        contractDrift: "unsupported",
        error: "manifest request timed out",
      },
    ],
  ])("surfaces the %s state honestly", async (_name, expected, probeState) => {
    installApi({
      workspaceProbe: vi.fn().mockResolvedValue({
        reachable: true,
        baseUrl: "http://127.0.0.1:6767",
        health: { status: "ok", body: {} },
        info: { name: "cubecloud-agent", version: "0.4.0" },
        stack: null,
        error: null,
        scannedAt: "2026-10-13T00:00:00.000Z",
        ...probeState,
      }),
    });

    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText(expected)).toBeTruthy());
  });

  it("never renders a webview element", async () => {
    const { container } = render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    expect(container.querySelector("webview")).toBeNull();
  });

  it("previews env without writing and copies the resolved preview", async () => {
    const env =
      "# cubecloud-agent provision v1 abc123\n\n" +
      "CUBECLOUD_WORKSPACE_BASE_URL=http://127.0.0.1:6767\n" +
      "HERMES_VOICE_URL=http://127.0.0.1:8642\n" +
      "HERMES_API_KEY=sk-secret\n";
    const provision = vi.fn().mockResolvedValue({
      env,
      stamp: "abc123",
      written: false,
      fingerprintedKeys: ["HERMES_API_KEY=abcd…wxyz"],
      error: null,
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    installApi({ workspaceProvisionEnv: provision });

    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("provisionHermesUrl"), {
      target: { value: "http://127.0.0.1:8642" },
    });
    fireEvent.change(screen.getByLabelText("provisionHermesKey"), {
      target: { value: "sk-secret" },
    });
    fireEvent.click(screen.getByText("provisionWrite"));

    await waitFor(() => expect(provision).toHaveBeenCalled());
    expect(provision).toHaveBeenCalledWith({
      workspaceBaseUrl: HEALTHY_PROBE.baseUrl,
      hermesBaseUrl: "http://127.0.0.1:8642",
      hermesApiKey: "sk-secret",
      localSingleUser: false,
    });
    expect(provision.mock.calls[0]).toHaveLength(1);
    expect(JSON.stringify(provision.mock.calls[0])).not.toContain(
      '"write":true',
    );
    expect(JSON.stringify(provision.mock.calls[0])).not.toContain("writePath");

    const preview = screen.getByLabelText("provisionPreviewLabel");
    expect(preview).toHaveAttribute("readonly");
    expect(preview).toHaveValue(env);
    expect(
      screen.getByText("Preview only: no files were written."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("provisionHermesKey")).toHaveValue("");

    fireEvent.click(screen.getByText("provisionCopy"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(env));
    expect(screen.getByText("provisionCopied")).toBeInTheDocument();
  });

  it("installs XERJ MCP from the settings panel", async () => {
    const registerXerjMcp = vi.fn().mockResolvedValue({ ok: true });
    installApi({ registerXerjMcp });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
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
        data: [
          { id: "a1", name: "Researcher", description: null, createdAt: null },
        ],
        hasMore: false,
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabSessions"));
    await waitFor(() => expect(screen.getByText(/First/)).toBeTruthy());
    expect(screen.getByText("Researcher")).toBeTruthy();
  });

  it("renders policies, scheduled tasks, and a tolerant partial note", async () => {
    installApi({
      workspaceGovernanceSurfaces: vi.fn().mockResolvedValue({
        scheduledTasks: [
          { id: "t1", name: "Nightly", mode: "cron", nextRun: null },
        ],
        policies: [{ name: "ask-before-shell", mode: "ask" }],
        shares: [],
        errors: ["policy-registry HTTP 404"],
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabPolicies"));
    await waitFor(() =>
      expect(screen.getByText(/ask-before-shell/)).toBeTruthy(),
    );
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
            targetSessionId: "conv-child",
          },
        ],
      }),
      workspaceGovernanceResolve: resolve,
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("governanceSession"), {
      target: { value: "sess-1" },
    });
    fireEvent.click(screen.getByText("tabApprovals"));
    await waitFor(() => expect(screen.getByText("Allow shell?")).toBeTruthy());
    fireEvent.click(screen.getByText("approve"));
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith(
        "http://127.0.0.1:6767",
        "sess-1",
        "e1",
        {
        action: "accept",
        targetSessionId: "conv-child",
        },
      ),
    );
  });

  it("warns that an applied approval was not audited without retry copy", async () => {
    const resolve = vi.fn().mockResolvedValue({
      success: true,
      queued: true,
      auditError: "workspace audit write failed",
    });
    installApi({
      workspaceGovernanceElicitations: vi.fn().mockResolvedValue({
        success: true,
        requests: [
          {
            elicitationId: "e-audit",
            mode: "form",
            message: "Allow audited shell?",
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
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("governanceSession"), {
      target: { value: "sess-1" },
    });
    fireEvent.click(screen.getByText("tabApprovals"));
    await waitFor(() =>
      expect(screen.getByText("Allow audited shell?")).toBeTruthy(),
    );

    fireEvent.click(screen.getByText("approve"));

    expect(
      await screen.findByText(/applied but not audited/i),
    ).toBeTruthy();
    expect(screen.queryByText(/retry|try again/i)).toBeNull();
  });

  it("reports an unmatched approval verdict instead of silently dropping it", async () => {
    // 6767 answers 202 with matched:false when the verdict matched nothing
    // (unknown id, tombstoned). The main process turns that into
    // success:false. The panel must surface that failure rather than
    // reloading as if the verdict had been delivered.
    const resolve = vi.fn().mockResolvedValue({
      success: false,
      queued: false,
      matched: false,
      matchReason: "tombstoned",
      error: "Workspace reported no matching elicitation (tombstoned)",
    });
    installApi({
      workspaceGovernanceElicitations: vi.fn().mockResolvedValue({
        success: true,
        requests: [
          {
            elicitationId: "e-unmatched",
            mode: "form",
            message: "Allow unmatched shell?",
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
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("governanceSession"), {
      target: { value: "sess-1" },
    });
    fireEvent.click(screen.getByText("tabApprovals"));
    await waitFor(() =>
      expect(screen.getByText("Allow unmatched shell?")).toBeTruthy(),
    );

    fireEvent.click(screen.getByText("approve"));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/no matching elicitation/i);
    expect(alert.textContent).toMatch(/tombstoned/i);
  });

  it("keeps an approval audit warning during a deferred reload", async () => {
    const gate = deferred<typeof HEALTHY_PROBE>();
    const workspaceProbe = vi
      .fn()
      .mockResolvedValueOnce(HEALTHY_PROBE)
      .mockResolvedValueOnce(HEALTHY_PROBE)
      .mockReturnValueOnce(gate.promise);
    installApi({
      workspaceProbe,
      workspaceGovernanceElicitations: vi.fn().mockResolvedValue({
        success: true,
        requests: [
          {
            elicitationId: "e-audit-deferred",
            mode: "form",
            message: "Allow deferred audited shell?",
            requestedSchema: null,
            url: null,
            phase: "policy",
            policyName: "ask-before-shell",
            contentPreview: null,
            targetSessionId: null,
          },
        ],
      }),
      workspaceGovernanceResolve: vi.fn().mockResolvedValue({
        success: true,
        queued: true,
        auditError: "workspace audit write failed",
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() => expect(screen.getByText("statusReachable")).toBeTruthy());
    fireEvent.click(screen.getByText("tabSettings"));
    fireEvent.change(screen.getByLabelText("governanceSession"), {
      target: { value: "sess-1" },
    });
    fireEvent.click(screen.getByText("tabApprovals"));
    await waitFor(() =>
      expect(screen.getByText("Allow deferred audited shell?")).toBeTruthy(),
    );

    fireEvent.click(screen.getByText("approve"));
    await waitFor(() => expect(workspaceProbe).toHaveBeenCalledTimes(3));

    expect(
      screen.getByText(/applied but not audited/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Allow deferred audited shell?")).toBeInTheDocument();

    await act(async () => {
      gate.resolve(HEALTHY_PROBE);
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-workspace-refreshing="true"]'),
      ).toBeNull(),
    );
  });

  // ── Device-grant sign-in (design doc §10.3) ──────────────────────

  it("offers the six tabs including identity", async () => {
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    expect(screen.getByText("tabIdentity")).toBeTruthy();
    expect(screen.getByText("tabOverview")).toBeTruthy();
    expect(screen.getByText("tabSettings")).toBeTruthy();
    expect(screen.getByText("tabSessions")).toBeTruthy();
    expect(screen.getByText("tabPolicies")).toBeTruthy();
    expect(screen.getByText("tabApprovals")).toBeTruthy();
  });

  it("shows the requested access scopes before sign-in without an admin label", async () => {
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));

    const heading = await screen.findByText("Requested access");
    const section = heading.closest("section");
    expect(section).not.toBeNull();
    expect(
      within(section!).getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual([
      "console.read",
      "workspace.sessions.read",
      "workspace.agents.read",
      "workspace.governance.read",
      "workspace.governance.resolve",
    ]);
    expect(screen.queryByText(/\badmin\b/i)).toBeNull();
  });

  it("opens the IPC-resolved console URL instead of the probe origin", async () => {
    const consoleUrl = vi.fn().mockResolvedValue("http://127.0.0.1:7444");
    const open = vi.fn();
    installApi({
      workspaceConsoleUrl: consoleUrl,
      openExternal: open,
    });

    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: "openExternal" }));

    await waitFor(() =>
      expect(open).toHaveBeenCalledWith("http://127.0.0.1:7444"),
    );
    expect(consoleUrl).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalledWith(HEALTHY_PROBE.baseUrl);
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
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const poll = vi
      .fn()
      .mockResolvedValue({ success: true, polls: 1, expiresAt: 1 });
    const open = vi.fn();
    installApi({
      workspaceDeviceAuthorize: authorize,
      workspaceDevicePoll: poll,
      openExternal: open,
    });

    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));
    fireEvent.click(screen.getByText("identitySignIn"));

    // The code the operator types into the browser is the whole UX of the flow,
    // so it must be on screen in a form that can be read off and copied.
    await waitFor(() => expect(screen.getByText("ABCD-EFGH")).toBeTruthy());
    expect(open).toHaveBeenCalledWith(
      "http://127.0.0.1:6767/oauth/device?user_code=ABCD-EFGH",
    );
    expect(authorize).toHaveBeenCalledWith("http://127.0.0.1:6767", {
      includeMcpScope: false,
      includeBundleScope: false,
    });
    await waitFor(() =>
      expect(poll).toHaveBeenCalledWith("http://127.0.0.1:6767", {
        deviceCode: "dev-1",
        interval: 1,
        expiresIn: 600,
        expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
      }),
    );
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
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
        reason: "invalid_client",
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));
    fireEvent.click(screen.getByText("identitySignIn"));
    // "invalid_client" means the CLIENT SECRET is wrong — not that the user did
    // something wrong, and not that the server is down. The message must say so.
    await waitFor(() =>
      expect(screen.getByText("identityBadSecret")).toBeTruthy(),
    );
  });

  it("reports the live session state for the resolved origin", async () => {
    installApi({
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        origin: "http://127.0.0.1:6767",
        expiresAt: Date.UTC(2026, 9, 15, 12, 0, 0),
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));
    await waitFor(() =>
      expect(screen.getByText("identityActive")).toBeTruthy(),
    );
    // The store path must never leak into the UI — it is not operator-facing.
    expect(screen.queryByText(/workspace-credentials\.json/)).toBeNull();
  });

  it.each([
    ["invalid_grant", "identityRefreshRequired"],
    ["credential_busy", "identityRefreshBusy"],
  ])(
    "explains refresh failure %s without claiming the session should always be re-authorized",
    async (reason, messageKey) => {
      installApi({
        workspaceCredentialStatus: vi.fn().mockResolvedValue({
          signedIn: true,
          origin: "http://127.0.0.1:6767",
          expiresAt: Date.now() + 600_000,
          scopes: [...WORKSPACE_CONSOLE_SCOPES],
        }),
        workspaceCredentialRefresh: vi.fn().mockResolvedValue({
          success: false,
          reason,
          expiresAt: null,
        }),
      });
      render(<WorkspaceConsole />);
      await waitFor(() =>
        expect(screen.getByText("statusReachable")).toBeTruthy(),
      );
      fireEvent.click(screen.getByText("tabIdentity"));
      await waitFor(() =>
        expect(screen.getByText("identityRefresh")).toBeTruthy(),
      );

      fireEvent.click(screen.getByText("identityRefresh"));

      await waitFor(() =>
        expect(screen.getByText(messageKey)).toBeTruthy(),
      );
    },
  );

  it.each([
    ["success", { success: true, expiresAt: Date.now() + 600_000 }, "identityRefreshed"],
    [
      "error",
      {
        success: false,
        reason: "credential_busy",
        expiresAt: null,
      },
      "identityRefreshBusy",
    ],
  ] as const)(
    "keeps identity %s feedback during a deferred reload",
    async (_outcome, refreshResult, message) => {
      const gate = deferred<typeof HEALTHY_PROBE>();
      const workspaceProbe = vi
        .fn()
        .mockResolvedValueOnce(HEALTHY_PROBE)
        .mockReturnValueOnce(gate.promise);
      installApi({
        workspaceProbe,
        workspaceCredentialStatus: vi.fn().mockResolvedValue({
          signedIn: true,
          origin: "http://127.0.0.1:6767",
          expiresAt: Date.now() + 600_000,
          scopes: [...WORKSPACE_CONSOLE_SCOPES],
        }),
        workspaceCredentialRefresh: vi
          .fn()
          .mockResolvedValue(refreshResult),
      });
      render(<WorkspaceConsole />);
      await waitFor(() =>
        expect(screen.getByText("statusReachable")).toBeTruthy(),
      );
      fireEvent.click(screen.getByText("tabIdentity"));
      await waitFor(() =>
        expect(screen.getByText("identityRefresh")).toBeTruthy(),
      );

      fireEvent.click(screen.getByText("identityRefresh"));
      await waitFor(() => expect(workspaceProbe).toHaveBeenCalledTimes(2));

      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getByText("identityActive")).toBeInTheDocument();

      await act(async () => {
        gate.resolve(HEALTHY_PROBE);
      });
      await waitFor(() =>
        expect(
          document.querySelector('[data-workspace-refreshing="true"]'),
        ).toBeNull(),
      );
    },
  );

  it("preserves the signed-in state and displays an error when revoke fails", async () => {
    const credentialStatus = vi.fn().mockResolvedValue({
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 600_000,
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const signOut = vi.fn().mockResolvedValue({
      success: false,
      reason: "unreachable",
      error: "Workspace unavailable",
    });
    installApi({
      workspaceCredentialStatus: credentialStatus,
      workspaceCredentialSignOut: signOut,
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));
    fireEvent.click(screen.getByText("identitySignOut"));
    await waitFor(() =>
      expect(signOut).toHaveBeenCalledWith("http://127.0.0.1:6767"),
    );
    await waitFor(() => expect(credentialStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/identitySignOutFailed/)).toBeTruthy();
    expect(screen.getByText(/Workspace unavailable/)).toBeTruthy();
    expect(screen.getByText("identityActive")).toBeTruthy();
    expect(screen.getByText("identitySignOut")).toBeTruthy();
  });

  it("tells the operator to retry sign out when the credential lock is busy", async () => {
    installApi({
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        origin: "http://127.0.0.1:6767",
        expiresAt: Date.now() + 600_000,
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
      }),
      workspaceCredentialSignOut: vi.fn().mockResolvedValue({
        success: false,
        reason: "credential_busy",
      }),
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));
    await waitFor(() =>
      expect(screen.getByText("identitySignOut")).toBeTruthy(),
    );

    fireEvent.click(screen.getByText("identitySignOut"));

    await waitFor(() =>
      expect(screen.getByText("identitySignOutBusy")).toBeTruthy(),
    );
    expect(screen.getByText("identityActive")).toBeTruthy();
  });

  it("reloads signed out after a successful revoke", async () => {
    let signedIn = true;
    const credentialStatus = vi.fn().mockImplementation(async () => ({
      signedIn,
      origin: signedIn ? "http://127.0.0.1:6767" : null,
      expiresAt: signedIn ? Date.now() + 600_000 : null,
      scopes: signedIn ? [...WORKSPACE_CONSOLE_SCOPES] : [],
    }));
    const signOut = vi.fn().mockImplementation(async () => {
      signedIn = false;
      return { success: true };
    });
    installApi({
      workspaceCredentialStatus: credentialStatus,
      workspaceCredentialSignOut: signOut,
    });
    render(<WorkspaceConsole />);
    await waitFor(() =>
      expect(screen.getByText("statusReachable")).toBeTruthy(),
    );
    fireEvent.click(screen.getByText("tabIdentity"));
    await waitFor(() => expect(screen.getByText("identityActive")).toBeTruthy());

    fireEvent.click(screen.getByText("identitySignOut"));

    await waitFor(() =>
      expect(signOut).toHaveBeenCalledWith("http://127.0.0.1:6767"),
    );
    await waitFor(() => expect(credentialStatus).toHaveBeenCalledTimes(2));
    expect(screen.getByText("identityNone")).toBeTruthy();
    expect(screen.queryByText("identityActive")).toBeNull();
    expect(screen.queryByText("identitySignOut")).toBeNull();
    expect(screen.getByText("identitySignIn")).toBeTruthy();
  });
});

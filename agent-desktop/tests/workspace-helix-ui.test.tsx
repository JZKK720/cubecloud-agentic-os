// @vitest-environment jsdom

import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";
import {
  WORKSPACE_BUNDLE_PROMOTE_SCOPE,
  WORKSPACE_CONSOLE_SCOPES,
} from "../src/shared/workspace-scopes";
import type { WorkspaceConsoleState } from "../src/renderer/src/screens/WorkspaceConsole/useWorkspaceConsoleData";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import SessionsPanel from "../src/renderer/src/screens/WorkspaceConsole/SessionsPanel";
import IntegrationsPanel from "../src/renderer/src/screens/WorkspaceConsole/IntegrationsPanel";
import WorkspaceConsole from "../src/renderer/src/screens/WorkspaceConsole/WorkspaceConsole";

const BASE_URL = "http://127.0.0.1:6767";
const BROKER_URL = "http://127.0.0.1:6785/mcp";
const SESSION_ID = "session-helix-1";
const TOOL_NAMES = [
  "foundry_list_workspaces",
  "foundry_list_ontologies",
  "foundry_list_connector_kinds",
] as const;
const MCP_SCOPES = [
  ...WORKSPACE_CONSOLE_SCOPES,
  "workspace.mcp.manage",
] as const;

type HelixStatus = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceHelixMcpStatus"]>
>;
type HelixRegisterResult = Awaited<
  ReturnType<Window["hermesAPI"]["workspaceHelixMcpRegister"]>
>;

const AVAILABLE_STATUS: HelixStatus = {
  available: true,
  url: BROKER_URL,
  toolNames: [...TOOL_NAMES],
};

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
    mode: "accounts",
    delegation: "device",
    delegated_scopes: [
      "console.read",
      "workspace.sessions.read",
      "workspace.sessions.write",
    ],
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
    openapi_version: "3.2.0",
    openapi_hash: "sha256:test",
    operation_count: 157,
  },
  capabilities: [],
};

function registerResult(
  overrides: Partial<HelixRegisterResult> = {},
): HelixRegisterResult {
  return {
    ok: true,
    registered: true,
    updated: false,
    alreadyPresent: false,
    status: 200,
    reason: "ok",
    error: null,
    ...overrides,
  };
}

function installHelixApi(
  status:
    | HelixStatus
    | ReturnType<typeof vi.fn<() => Promise<HelixStatus>>> = AVAILABLE_STATUS,
  registration = vi
    .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
    .mockResolvedValue(registerResult()),
  promotion = vi.fn().mockResolvedValue({
    success: true,
    agentId: "agent-editable-1",
    agentName: "helix-editor",
    sessionId: "session-editable-1",
    conflict: false,
    error: null,
  }),
): {
  status: ReturnType<typeof vi.fn<() => Promise<HelixStatus>>>;
  register: ReturnType<
    typeof vi.fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>
  >;
  promote: ReturnType<typeof vi.fn>;
} {
  const statusMock =
    typeof status === "function" ? status : vi.fn().mockResolvedValue(status);
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceHelixMcpStatus: statusMock,
      workspaceHelixMcpRegister: registration,
      agentBundlePromote: promotion,
      workspaceOpenvikingMcpStatus: vi.fn().mockResolvedValue({
        available: true,
        url: "http://127.0.0.1:6787/mcp",
        toolNames: [
          "openviking_search",
          "openviking_list",
          "openviking_read",
          "openviking_health",
        ],
      }),
      workspaceOpenvikingMcpRegister: vi.fn().mockResolvedValue(
        registerResult(),
      ),
    },
  });
  return { status: statusMock, register: registration, promote: promotion };
}

function installMcpAuthorizationApi(): {
  authorize: ReturnType<
    typeof vi.fn<Window["hermesAPI"]["workspaceDeviceAuthorize"]>
  >;
  poll: ReturnType<typeof vi.fn<Window["hermesAPI"]["workspaceDevicePoll"]>>;
  openExternal: ReturnType<typeof vi.fn>;
  register: ReturnType<
    typeof vi.fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>
  >;
  promote: ReturnType<typeof vi.fn>;
} {
  const authorize = vi
    .fn<Window["hermesAPI"]["workspaceDeviceAuthorize"]>()
    .mockResolvedValue({
      success: true,
      deviceCode: "device-mcp-1",
      userCode: "MCP1-2345",
      verificationUri: `${BASE_URL}/oauth/device`,
      verificationUriComplete: `${BASE_URL}/oauth/device?user_code=MCP1-2345`,
      expiresIn: 600,
      interval: 5,
      scopes: [...MCP_SCOPES],
    });
  const poll = vi
    .fn<Window["hermesAPI"]["workspaceDevicePoll"]>()
    .mockResolvedValue({
      success: true,
      polls: 1,
      expiresAt: Date.UTC(2026, 11, 14),
    });
  const openExternal = vi.fn();
  const { register, promote } = installHelixApi();
  Object.assign(window.hermesAPI, {
    workspaceDeviceAuthorize: authorize,
    workspaceDevicePoll: poll,
    workspaceDevicePollCancel: vi.fn().mockResolvedValue(false),
    openExternal,
  });
  return { authorize, poll, openExternal, register, promote };
}

function consoleState(
  sessions: WorkspaceConsoleState["sessions"]["data"] = [],
): WorkspaceConsoleState {
  return {
    loading: false,
    refreshing: false,
    probe: {
      reachable: true,
      baseUrl: BASE_URL,
      version: "0.18.17",
      error: null,
      scannedAt: "2026-12-13T00:00:00.000Z",
      contractDrift: "none",
    },
    manifest: { status: "ok", data: MANIFEST, error: null },
    supervisor: null,
    sessions: { status: "ok", data: sessions, error: null },
    agents: { status: "ok", data: [], error: null },
    surfaces: {
      status: "ok",
      data: {
        scheduledTasks: [],
        policies: [],
        shares: [],
        errors: [],
      },
      error: null,
    },
    elicitations: [],
    elicitationError: null,
    identity: {
      signedIn: true,
      origin: BASE_URL,
      expiresAt: Date.UTC(2026, 11, 14),
      scopes: [],
    },
    lifecycle: null,
    reload: vi.fn().mockResolvedValue(undefined),
  };
}

function installConsoleApi(agent?: {
  id: string;
  mcpServersEditable: boolean | null;
}): {
  status: ReturnType<typeof vi.fn<() => Promise<HelixStatus>>>;
  register: ReturnType<
    typeof vi.fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>
  >;
} {
  const status = vi.fn().mockResolvedValue(AVAILABLE_STATUS);
  const register = vi
    .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
    .mockResolvedValue(registerResult());

  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceProbe: vi.fn().mockResolvedValue({
        reachable: true,
        baseUrl: BASE_URL,
        health: { status: "ok", body: {} },
        info: { version: "0.18.17" },
        stack: null,
        manifest: MANIFEST,
        manifestRefused: false,
        contractDrift: "none",
        error: null,
        scannedAt: "2026-12-13T00:00:00.000Z",
      }),
      workspaceProbeUrl: vi.fn().mockResolvedValue(BASE_URL),
      workspaceLifecycleInspect: vi.fn().mockResolvedValue({
        ok: true,
        error: null,
        action: "inspect",
        state: {
          mode: "external-attach",
          actions: ["inspect"],
          adopted: false,
        },
      }),
      workspaceSupervisorStatus: vi.fn().mockResolvedValue(null),
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        origin: BASE_URL,
        expiresAt: Date.UTC(2026, 11, 14),
        scopes: [...MCP_SCOPES],
      }),
      listWorkspaceSessions: vi.fn().mockResolvedValue({
        success: true,
        data: [
          {
            id: SESSION_ID,
            agentId: agent?.id ?? null,
            agentName: null,
            status: "idle",
            title: "Research operator",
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
        data: agent
          ? [
              {
                id: agent.id,
                name: "Built-in research agent",
                description: null,
                createdAt: null,
                mcpServersEditable: agent.mcpServersEditable,
              },
            ]
          : [],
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
      workspaceHelixMcpStatus: status,
      workspaceHelixMcpRegister: register,
      openExternal: vi.fn(),
    },
  });
  return { status, register };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("workspace Helix integration UI", () => {
  it("starts in loading without writing during panel load", () => {
    const deferred = new Promise<HelixStatus>(() => {});
    const status = vi.fn().mockReturnValue(deferred);
    const { register } = installHelixApi(status);

    const { container } = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );

    expect(
      container
        .querySelector(".workspace-integrations")
        ?.getAttribute("data-integration-state"),
    ).toBe("loading");
    expect(screen.getByRole("status").textContent).toMatch(/checking/i);
    expect(status).toHaveBeenCalledTimes(1);
    expect(register).not.toHaveBeenCalled();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("renders unavailable honestly and keeps the action disabled", async () => {
    const { register } = installHelixApi({
      available: false,
      url: null,
      toolNames: [],
    });

    const { container } = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "unavailable"),
    );
    expect(screen.getByText("Helix Foundry broker unavailable.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Review registration" }),
    ).toBeDisabled();
    expect(register).not.toHaveBeenCalled();
  });

  it("authorizes the missing MCP scope for accounts device delegation without auto-registering", async () => {
    const { authorize, poll, openExternal, register } =
      installMcpAuthorizationApi();
    register.mockResolvedValue(
      registerResult({
        registered: false,
        updated: true,
        alreadyPresent: true,
        reason: "updated",
      }),
    );
    const reload = vi.fn().mockResolvedValue(undefined);
    const { container, rerender } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        manifest={MANIFEST}
        grantedScopes={[
          ...WORKSPACE_CONSOLE_SCOPES,
          WORKSPACE_BUNDLE_PROMOTE_SCOPE,
        ]}
        onReload={reload}
      />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "authorization-required"),
    );
    expect(screen.getByText("MCP access required")).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Authorize MCP access" }),
    );

    await waitFor(() =>
      expect(authorize).toHaveBeenCalledWith(BASE_URL, {
        includeMcpScope: true,
        includeBundleScope: true,
      }),
    );
    await waitFor(() =>
      expect(openExternal).toHaveBeenCalledWith(
        `${BASE_URL}/oauth/device?user_code=MCP1-2345`,
      ),
    );
    await waitFor(() =>
      expect(poll).toHaveBeenCalledWith(BASE_URL, {
        deviceCode: "device-mcp-1",
        interval: 5,
        expiresIn: 600,
        expectedScopes: [...MCP_SCOPES],
      }),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(authorize.mock.invocationCallOrder[0]).toBeLessThan(
      openExternal.mock.invocationCallOrder[0],
    );
    expect(openExternal.mock.invocationCallOrder[0]).toBeLessThan(
      poll.mock.invocationCallOrder[0],
    );
    expect(poll.mock.invocationCallOrder[0]).toBeLessThan(
      reload.mock.invocationCallOrder[0],
    );
    rerender(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        manifest={MANIFEST}
        grantedScopes={[
          ...MCP_SCOPES,
          WORKSPACE_BUNDLE_PROMOTE_SCOPE,
        ]}
        onReload={reload}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );
    expect(register).not.toHaveBeenCalled();
    expect(screen.queryByText("Integration already registered")).toBeNull();
    expect(screen.queryByText("access-mcp")).toBeNull();
    expect(screen.queryByText("refresh-mcp")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    expect(register).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm registration" }),
    );
    await waitFor(() =>
      expect(register).toHaveBeenCalledWith(BASE_URL, SESSION_ID),
    );
    await waitFor(() =>
      expect(screen.getByText("Integration updated")).toBeTruthy(),
    );
    expect(screen.queryByText("Integration already registered")).toBeNull();
  });

  it("cancels a pending MCP authorization poll during cleanup", async () => {
    let resolvePoll:
      | ((result: {
          success: boolean;
          polls: number;
          expiresAt: number | null;
        }) => void)
      | null = null;
    const polling = new Promise<{
      success: boolean;
      polls: number;
      expiresAt: number | null;
    }>((resolve) => {
      resolvePoll = resolve;
    });
    const { authorize } = installMcpAuthorizationApi();
    const cancel = vi.fn().mockResolvedValue(true);
    const poll = vi.fn().mockReturnValue(polling);
    const reload = vi.fn().mockResolvedValue(undefined);
    Object.assign(window.hermesAPI, {
      workspaceDevicePoll: poll,
      workspaceDevicePollCancel: cancel,
    });

    const { unmount } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        manifest={MANIFEST}
        grantedScopes={[...WORKSPACE_CONSOLE_SCOPES]}
        onReload={reload}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Authorize MCP access" }),
    );
    await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
    expect(authorize).toHaveBeenCalledTimes(1);

    unmount();
    await waitFor(() =>
      expect(cancel).toHaveBeenCalledWith(BASE_URL, "device-mcp-1"),
    );
    resolvePoll!({
      success: true,
      polls: 1,
      expiresAt: Date.UTC(2026, 11, 14),
    });
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
  });

  it("claims already present only for an explicit no-write result", async () => {
    installHelixApi(
      AVAILABLE_STATUS,
      vi
        .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
        .mockResolvedValue(
          registerResult({
            registered: false,
            updated: false,
            alreadyPresent: true,
            reason: "already_present",
            status: 200,
          }),
        ),
    );

    render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );
    expect(screen.queryByText("Integration already registered")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm registration" }),
    );

    await waitFor(() =>
      expect(screen.getByText("Integration already registered")).toBeTruthy(),
    );
  });

  it.each(["accounts", "oidc", "header"] as const)(
    "does not start device authorization for unsupported %s delegation",
    async (mode) => {
      const manifest: WorkspaceControlManifest = {
        ...MANIFEST,
        auth: {
          ...MANIFEST.auth,
          mode,
          delegation: "unsupported",
        },
      };
      const { authorize, register } = installMcpAuthorizationApi();
      const { container } = render(
        <IntegrationsPanel
          baseUrl={BASE_URL}
          sessionId={SESSION_ID}
          manifest={manifest}
          grantedScopes={[...WORKSPACE_CONSOLE_SCOPES]}
        />,
      );

      await waitFor(() =>
        expect(
          container.querySelector("[data-integration-state]"),
        ).toHaveAttribute(
          "data-integration-state",
          "authorization-unsupported",
        ),
      );
      expect(screen.getByText("MCP authorization unavailable")).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Authorize MCP access" }),
      ).toBeNull();
      expect(
        screen.getByRole("button", { name: "Review registration" }),
      ).toBeDisabled();
      expect(authorize).not.toHaveBeenCalled();
      expect(register).not.toHaveBeenCalled();
    },
  );

  it.each(["accounts", "oidc", "header"] as const)(
    "keeps registration available for granted %s scope",
    async (mode) => {
      const manifest: WorkspaceControlManifest = {
        ...MANIFEST,
        auth: {
          ...MANIFEST.auth,
          mode,
          delegation: "unsupported",
        },
      };
      const { authorize, register } = installMcpAuthorizationApi();

      render(
        <IntegrationsPanel
          baseUrl={BASE_URL}
          sessionId={SESSION_ID}
          manifest={manifest}
          grantedScopes={[...MCP_SCOPES]}
        />,
      );

      await waitFor(() =>
        expect(screen.getByText("Ready to register")).toBeTruthy(),
      );
      expect(
        screen.getByRole("button", { name: "Review registration" }),
      ).toBeEnabled();
      expect(authorize).not.toHaveBeenCalled();
      expect(register).not.toHaveBeenCalled();
    },
  );

  it("keeps local single-user registration available without MCP authorization", async () => {
    const { register } = installHelixApi();
    const localManifest: WorkspaceControlManifest = {
      ...MANIFEST,
      auth: {
        enabled: false,
        mode: "single-user",
        delegation: "none",
        delegated_scopes: [],
      },
    };

    render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        manifest={localManifest}
        grantedScopes={[]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );
    expect(
      screen.queryByRole("button", { name: "Authorize MCP access" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Review registration" }),
    ).toBeEnabled();
    expect(register).not.toHaveBeenCalled();
  });

  it("never selects a session and shows a disabled ready action", async () => {
    const { register } = installHelixApi();
    const { container } = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={null} />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "no-session"),
    );
    expect(screen.getByText("No session selected")).toBeTruthy();
    expect(screen.getByText(BROKER_URL)).toBeTruthy();
    expect(screen.queryByLabelText(/token/i)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Review registration" }),
    ).toBeDisabled();
    expect(register).not.toHaveBeenCalled();
  });

  it("blocks registration when the bound session agent is read-only", async () => {
    const { register } = installHelixApi();
    const { container } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={false}
      />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "session-read-only"),
    );
    expect(screen.getByText("Bound agent is read-only")).toBeTruthy();
    expect(screen.getByText(/session-scoped editable agent/i)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Review registration" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    expect(register).not.toHaveBeenCalled();
  });

  it("promotes an editable session-scoped agent when the bound agent is read-only", async () => {
    const { register, promote } = installHelixApi();
    const reload = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={false}
        manifest={MANIFEST}
        grantedScopes={[
          ...MCP_SCOPES,
          WORKSPACE_BUNDLE_PROMOTE_SCOPE,
        ]}
        onReload={reload}
      />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "session-read-only"),
    );

    // The promote form collects the agent name, harness and model explicitly —
    // the desktop never invents a persona or model on the operator's behalf.
    const promoteButton = screen.getByRole("button", {
      name: "Create editable agent",
    });
    expect(promoteButton).toBeDisabled();

    const nameInput = screen.getByLabelText("Agent name");
    const modelInput = screen.getByLabelText("Model");
    const harnessSelect = screen.getByLabelText("Harness");

    fireEvent.change(nameInput, { target: { value: "helix-editor" } });
    fireEvent.change(modelInput, { target: { value: "hermes-agent" } });
    fireEvent.change(harnessSelect, { target: { value: "claude-sdk" } });

    expect(promoteButton).toBeEnabled();
    fireEvent.click(promoteButton);

    await waitFor(() =>
      expect(promote).toHaveBeenCalledWith(BASE_URL, {
        name: "helix-editor",
        prompt: expect.any(String),
        harness: "claude-sdk",
        model: "hermes-agent",
      }),
    );
    expect(register).not.toHaveBeenCalled();
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(
      screen.getByText(/Editable agent created/i),
    ).toBeTruthy();
  });

  it("offers the promote flow without bundle scope by authorizing it first", async () => {
    const { authorize, poll, openExternal, promote } =
      installMcpAuthorizationApi();
    const { container } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={false}
        manifest={MANIFEST}
        grantedScopes={[...MCP_SCOPES]}
        onReload={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "session-read-only"),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Authorize bundle access" }),
    );
    await waitFor(() =>
      expect(authorize).toHaveBeenCalledWith(BASE_URL, {
        includeMcpScope: true,
        includeBundleScope: true,
      }),
    );
    await waitFor(() => expect(openExternal).toHaveBeenCalled());
    await waitFor(() => expect(poll).toHaveBeenCalled());
    expect(promote).not.toHaveBeenCalled();
  });

  it("reviews and confirms the OpenViking MCP registration before writing", async () => {
    const { register } = installHelixApi();
    const openvikingRegister = vi.fn().mockResolvedValue(registerResult());
    Object.assign(window.hermesAPI, {
      workspaceOpenvikingMcpRegister: openvikingRegister,
    });
    const { container } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Review OpenViking registration" }),
      ).toBeEnabled(),
    );
    expect(screen.getByText("OpenViking broker ready")).toBeTruthy();

    // One click must NOT write: the operator reviews the target + tools first.
    fireEvent.click(
      screen.getByRole("button", { name: "Review OpenViking registration" }),
    );
    expect(openvikingRegister).not.toHaveBeenCalled();
    const review = screen.getByRole("group", {
      name: "Confirm OpenViking MCP registration",
    });
    expect(within(review).getByText(SESSION_ID)).toBeTruthy();
    expect(
      within(review)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "openviking_search",
      "openviking_list",
      "openviking_read",
      "openviking_health",
    ]);

    fireEvent.click(
      within(review).getByRole("button", { name: "Confirm OpenViking registration" }),
    );
    await waitFor(() =>
      expect(openvikingRegister).toHaveBeenCalledWith(BASE_URL, SESSION_ID),
    );
    expect(register).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        "OpenViking MCP registered on the selected session.",
      ),
    ).toBeTruthy();
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("cancels the OpenViking confirmation without writing", async () => {
    installHelixApi();
    const openvikingRegister = vi.fn().mockResolvedValue(registerResult());
    Object.assign(window.hermesAPI, {
      workspaceOpenvikingMcpRegister: openvikingRegister,
    });
    render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Review OpenViking registration" }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Review OpenViking registration" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("group", {
        name: "Confirm OpenViking MCP registration",
      }),
    ).toBeNull();
    expect(openvikingRegister).not.toHaveBeenCalled();
  });

  it("offers to use the promoted session for integrations", async () => {
    const { register, promote } = installHelixApi();
    const reload = vi.fn().mockResolvedValue(undefined);
    const onUseSession = vi.fn();
    render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={false}
        manifest={MANIFEST}
        grantedScopes={[...MCP_SCOPES, WORKSPACE_BUNDLE_PROMOTE_SCOPE]}
        onReload={reload}
        onUseSession={onUseSession}
      />,
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Create editable agent" }),
      ).toBeTruthy(),
    );
    fireEvent.change(screen.getByLabelText("Agent name"), {
      target: { value: "helix-editor" },
    });
    fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "hermes-agent" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create editable agent" }));
    await waitFor(() =>
      expect(promote).toHaveBeenCalledWith(BASE_URL, expect.any(Object)),
    );
    expect(register).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/Editable agent created/i),
    ).toBeTruthy();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use this session for integrations",
      }),
    );
    expect(onUseSession).toHaveBeenCalledWith("session-editable-1");
    expect(register).not.toHaveBeenCalled();
  });

  it("disables OpenViking registration for a read-only built-in session", async () => {
    installHelixApi();
    render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={false}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("OpenViking broker ready")).toBeTruthy(),
    );
    expect(
      screen.queryByRole("button", { name: "Review OpenViking registration" }),
    ).toBeNull();
    expect(
      screen.getByText(
        "The selected session is bound to a built-in read-only agent. Create an editable agent above first.",
      ),
    ).toBeTruthy();
  });

  it("keeps unknown eligibility ready behind explicit confirmation", async () => {
    const { register } = installHelixApi();
    const { container } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={null}
      />,
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "ready"),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    const confirmation = screen.getByRole("group", {
      name: "Confirm Helix Foundry registration",
    });
    expect(within(confirmation).getByText(SESSION_ID)).toBeTruthy();
    expect(
      within(confirmation)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([...TOOL_NAMES]);
    expect(register).not.toHaveBeenCalled();

    const confirm = within(confirmation).getByRole("button", {
      name: "Confirm registration",
    });
    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(register).toHaveBeenCalledWith(BASE_URL, SESSION_ID),
    );
    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "registered"),
    );
    expect(screen.getByText("Integration registered")).toBeTruthy();
  });

  it("remounts ready for review and updates only after confirmation", async () => {
    const status = vi.fn().mockResolvedValue(AVAILABLE_STATUS);
    const register = vi
      .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
      .mockResolvedValue(
        registerResult({
          registered: false,
          updated: true,
          alreadyPresent: false,
          reason: "updated",
        }),
      );
    installHelixApi(status, register);

    const first = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );
    expect(register).not.toHaveBeenCalled();
    first.unmount();

    render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );
    expect(status).toHaveBeenCalledTimes(2);
    expect(register).not.toHaveBeenCalled();
    expect(screen.queryByText("Integration already registered")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    expect(register).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm registration" }),
    );

    await waitFor(() =>
      expect(register).toHaveBeenCalledWith(BASE_URL, SESSION_ID),
    );
    await waitFor(() =>
      expect(screen.getByText("Integration updated")).toBeTruthy(),
    );
    expect(screen.queryByText("Integration already registered")).toBeNull();
  });

  it("warns that an applied update was not audited without retry copy", async () => {
    installHelixApi(
      AVAILABLE_STATUS,
      vi
        .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
        .mockResolvedValue(
          registerResult({
            registered: false,
            updated: true,
            reason: "updated",
            auditError: "workspace audit write failed",
          }),
        ),
    );
    render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm registration" }),
    );

    expect(
      await screen.findByText(/applied but not audited/i),
    ).toBeTruthy();
    expect(screen.queryByText(/retry|try again/i)).toBeNull();
  });

  it.each([
    ["out_of_scope", "out-of-scope", "Registration outside delegated scope"],
    ["unauthenticated", "unauthenticated", "Workspace sign-in required"],
    ["server_error", "error", "Registration failed"],
  ] as const)(
    "renders the %s registration result honestly",
    async (reason, expectedState, expectedCopy) => {
      installHelixApi(
        AVAILABLE_STATUS,
        vi
          .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
          .mockResolvedValue(
            registerResult({
              ok: false,
              registered: false,
              status: reason === "unauthenticated" ? 401 : 403,
              reason,
              error: "redacted failure",
            }),
          ),
      );
      const { container } = render(
        <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
      );
      await waitFor(() =>
        expect(screen.getByText("Ready to register")).toBeTruthy(),
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Review registration" }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Confirm registration" }),
      );

      await waitFor(() =>
        expect(
          container.querySelector("[data-integration-state]"),
        ).toHaveAttribute("data-integration-state", expectedState),
      );
      expect(screen.getByText(expectedCopy)).toBeTruthy();
      expect(screen.queryByText("redacted failure")).toBeNull();
    },
  );

  it("renders only the controlled detail for a safe read-only 400", async () => {
    installHelixApi(
      AVAILABLE_STATUS,
      vi
        .fn<Window["hermesAPI"]["workspaceHelixMcpRegister"]>()
        .mockResolvedValue(
          registerResult({
            ok: false,
            registered: false,
            status: 400,
            reason: "session_read_only" as HelixRegisterResult["reason"],
            error: "arbitrary body and request headers must stay private",
          }),
        ),
    );
    const { container } = render(
      <IntegrationsPanel
        baseUrl={BASE_URL}
        sessionId={SESSION_ID}
        sessionMcpEditable={null}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm registration" }),
    );

    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "error"),
    );
    expect(
      screen.getByText(
        "The selected session is bound to a built-in read-only agent. Use a session-scoped editable agent before registering.",
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        "arbitrary body and request headers must stay private",
      ),
    ).toBeNull();
  });

  it("offers an explicit session action and never auto-selects", () => {
    const onUseForIntegrations = vi.fn();
    render(
      <SessionsPanel
        data={consoleState([
          {
            id: SESSION_ID,
            agentId: null,
            agentName: null,
            status: "idle",
            title: "Research operator",
            createdAt: null,
            runnerId: null,
            runnerOnline: null,
            hostOnline: null,
            externalSessionId: null,
            modelOverride: null,
            gitBranch: null,
          },
        ])}
        onUseForIntegrations={onUseForIntegrations}
      />,
    );

    expect(onUseForIntegrations).not.toHaveBeenCalled();
    const action = screen.getByRole("button", {
      name: "Use Research operator for integrations",
    });
    expect(action.textContent).toBe("Use for integrations");
    fireEvent.click(action);
    expect(onUseForIntegrations).toHaveBeenCalledWith(SESSION_ID);
  });

  it("adds an Integrations tab and wires only an explicit session selection", async () => {
    const { register } = installConsoleApi();
    render(React.createElement(WorkspaceConsole));

    fireEvent.click(
      await screen.findByRole("button", { name: "Integrations" }),
    );
    await waitFor(() =>
      expect(screen.getByText("No session selected")).toBeTruthy(),
    );
    expect(register).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Sessions & agents" }));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use Research operator for integrations",
      }),
    );

    await waitFor(() =>
      expect(screen.getByText("Ready to register")).toBeTruthy(),
    );
    expect(register).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Review registration" }),
    );
    expect(register).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm registration" }),
    );
    await waitFor(() =>
      expect(register).toHaveBeenCalledWith(BASE_URL, SESSION_ID),
    );
  });

  it("joins the selected session agent and blocks read-only registration", async () => {
    const { register } = installConsoleApi({
      id: "agent-built-in",
      mcpServersEditable: false,
    });
    render(React.createElement(WorkspaceConsole));

    fireEvent.click(
      await screen.findByRole("button", { name: "Sessions & agents" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use Research operator for integrations",
      }),
    );

    await waitFor(() =>
      expect(screen.getByText("Bound agent is read-only")).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: "Review registration" }),
    ).toBeDisabled();
    expect(register).not.toHaveBeenCalled();
  });
});

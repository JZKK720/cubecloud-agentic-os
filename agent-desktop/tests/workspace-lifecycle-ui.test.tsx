// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import WorkspaceConsole from "../src/renderer/src/screens/WorkspaceConsole/WorkspaceConsole";
import LifecyclePanel from "../src/renderer/src/screens/WorkspaceConsole/LifecyclePanel";

const ORIGIN = "http://127.0.0.1:6767";
const MANIFEST: WorkspaceControlManifest = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "0.18.17",
    build_commit: "abcdef",
    deployment_id: "cubecloud-agent-full",
  },
  auth: {
    enabled: false,
    mode: "single-user",
    delegation: "none",
    delegated_scopes: [],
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

const EXTERNAL_STATUS = {
  ok: true,
  error: null,
  action: "inspect" as const,
  state: {
    mode: "external-attach" as const,
    actions: ["inspect"] as const,
    adopted: false,
  },
};

const ADOPTED_STATUS = {
  ok: true,
  error: null,
  action: "inspect" as const,
  state: {
    mode: "managed-compose" as const,
    actions: ["inspect", "start", "stop", "restart"] as const,
    adopted: true,
    deploymentId: "cubecloud-agent-full",
    composeProject: "cubecloud-agent-full",
    serviceImages: {
      "cubecloud-agent": `ghcr.io/cubecloud/cubecloud-agent@sha256:${"a".repeat(64)}`,
      hermes: `ghcr.io/cubecloud/hermes@sha256:${"b".repeat(64)}`,
    },
    expectedServices: ["cubecloud-agent", "hermes"],
    expectedImages: [
      `ghcr.io/cubecloud/cubecloud-agent@sha256:${"a".repeat(64)}`,
      `ghcr.io/cubecloud/hermes@sha256:${"b".repeat(64)}`,
    ],
    adoptedAt: "2026-12-13T03:00:00.000Z",
  },
};

const LOCAL_CLI_MANIFEST: WorkspaceControlManifest = {
  ...MANIFEST,
  lifecycle: {
    owner: "local-cli",
    mode: "local-cli",
    compose_project: "",
    adoptable: false,
  },
};

const LOCAL_CLI_STATUS = {
  ok: true,
  error: null,
  action: "inspect" as const,
  state: {
    mode: "local-cli" as const,
    actions: ["inspect", "start", "stop"] as const,
    adopted: false,
  },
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

function installConsoleApi(
  overrides: Partial<Window["hermesAPI"]> = {},
): void {
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceProbe: vi.fn().mockResolvedValue({
        reachable: true,
        baseUrl: ORIGIN,
        health: { status: "ok", body: {} },
        info: { version: "0.18.17" },
        stack: null,
        manifest: MANIFEST,
        manifestRefused: false,
        contractDrift: "none",
        error: null,
        scannedAt: "2026-12-13T03:00:00.000Z",
      }),
      workspaceProbeUrl: vi.fn().mockResolvedValue(ORIGIN),
      workspaceSupervisorStatus: vi
        .fn()
        .mockResolvedValue({ running: false, state: "stopped" }),
      workspaceLifecycleInspect: vi.fn().mockResolvedValue(EXTERNAL_STATUS),
      workspaceLifecycleAdopt: vi.fn().mockResolvedValue(ADOPTED_STATUS),
      workspaceLifecycleStatus: vi.fn().mockResolvedValue(ADOPTED_STATUS),
      workspaceLifecycleStart: vi
        .fn()
        .mockResolvedValue({ ok: true, error: null, action: "start" }),
      workspaceLifecycleStop: vi
        .fn()
        .mockResolvedValue({ ok: true, error: null, action: "stop" }),
      workspaceLifecycleRestart: vi
        .fn()
        .mockResolvedValue({ ok: true, error: null, action: "restart" }),
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: false,
        origin: null,
        expiresAt: null,
        scopes: [],
      }),
      listWorkspaceSessions: vi
        .fn()
        .mockResolvedValue({ success: true, data: [], hasMore: false }),
      listWorkspaceAgents: vi
        .fn()
        .mockResolvedValue({ success: true, data: [], hasMore: false }),
      workspaceGovernanceSurfaces: vi.fn().mockResolvedValue({
        scheduledTasks: [],
        policies: [],
        shares: [],
        errors: [],
      }),
      workspaceGovernanceElicitations: vi
        .fn()
        .mockResolvedValue({ success: true, requests: [] }),
      openExternal: vi.fn(),
      ...overrides,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  installConsoleApi();
});

describe("workspace lifecycle UI", () => {
  it("adds the Lifecycle panel to the Workspace Console", async () => {
    render(React.createElement(WorkspaceConsole));
    fireEvent.click(await screen.findByRole("button", { name: "Lifecycle" }));

    expect(
      screen.getByRole("heading", { name: "Workspace lifecycle" }),
    ).toBeTruthy();
    expect(window.hermesAPI.workspaceLifecycleInspect).toHaveBeenCalledWith(
      ORIGIN,
    );
  });

  it("shows operator guidance instead of controls in browser mode", () => {
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={{
          ok: false,
          desktopOnly: true,
          error: "Managed lifecycle is available in the desktop/operator CLI",
        }}
      />,
    );

    expect(screen.getByText(/desktop or operator CLI/i)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /adopt workspace/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /start workspace/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /stop workspace/i }),
    ).toBeNull();
  });

  it("offers re-adoption when a legacy lifecycle state is rejected", () => {
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={{
          ok: false,
          error:
            "legacy workspace adoption schemaVersion 1 is unsupported; re-adopt this workspace",
        }}
        origin={ORIGIN}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(/re-adopt/i);
    expect(
      screen.getByRole("button", { name: "Adopt workspace" }),
    ).toBeTruthy();
  });

  it("adopts through IPC without exposing a compose path and reloads", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={EXTERNAL_STATUS}
        origin={ORIGIN}
        onReload={reload}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Adopt workspace" }));

    await waitFor(() =>
      expect(window.hermesAPI.workspaceLifecycleAdopt).toHaveBeenCalledWith(
        ORIGIN,
      ),
    );
    expect(window.hermesAPI.workspaceLifecycleAdopt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("warns when a completed adoption cannot persist its lifecycle authority", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    vi.mocked(window.hermesAPI.workspaceLifecycleAdopt).mockResolvedValue({
      ...ADOPTED_STATUS,
      authorityError: "workspace lifecycle authority write failed",
    });
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={EXTERNAL_STATUS}
        origin={ORIGIN}
        onReload={reload}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Adopt workspace" }));

    expect(
      await screen.findByText("workspace lifecycle authority write failed"),
    ).toHaveClass("workspace-console-warning");
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it("keeps lifecycle and audit warnings during a deferred reload", async () => {
    const initialProbe = {
      reachable: true,
      baseUrl: ORIGIN,
      health: { status: "ok", body: {} },
      info: { version: "0.18.17" },
      stack: null,
      manifest: MANIFEST,
      manifestRefused: false,
      contractDrift: "none",
      error: null,
      scannedAt: "2026-12-13T03:00:00.000Z",
    };
    const gate = deferred<typeof initialProbe>();
    const workspaceProbe = vi
      .fn()
      .mockResolvedValueOnce(initialProbe)
      .mockReturnValueOnce(gate.promise);
    installConsoleApi({
      workspaceProbe,
      workspaceLifecycleInspect: vi
        .fn()
        .mockResolvedValue(ADOPTED_STATUS),
      workspaceLifecycleStart: vi.fn().mockResolvedValue({
        ok: true,
        error: null,
        action: "start",
        auditError: "workspace audit write failed",
        authorityError: "workspace lifecycle authority write failed",
      }),
    });
    render(React.createElement(WorkspaceConsole));
    fireEvent.click(await screen.findByRole("button", { name: "Lifecycle" }));
    fireEvent.click(screen.getByRole("button", { name: "Start workspace" }));

    await waitFor(() => expect(workspaceProbe).toHaveBeenCalledTimes(2));
    expect(
      screen.getByText(/applied but not audited/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText("workspace lifecycle authority write failed"),
    ).toHaveClass("workspace-console-warning");
    expect(
      screen.getByRole("heading", { name: "Workspace lifecycle" }),
    ).toBeInTheDocument();

    await act(async () => {
      gate.resolve(initialProbe);
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-workspace-refreshing="true"]'),
      ).toBeNull(),
    );
  });

  it("renders an authority persistence warning returned by lifecycle status", () => {
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={{
          ...ADOPTED_STATUS,
          authorityError: "workspace lifecycle authority write failed",
        }}
        origin={ORIGIN}
      />,
    );

    expect(
      screen.getByText("workspace lifecycle authority write failed"),
    ).toHaveClass("workspace-console-warning");
  });

  it("renders and runs only the adopted actions permitted by state", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={{
          ...ADOPTED_STATUS,
          state: {
            ...ADOPTED_STATUS.state,
            actions: ["inspect", "stop", "restart"],
          },
        }}
        origin={ORIGIN}
        onReload={reload}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Start workspace" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop workspace" }));

    await waitFor(() =>
      expect(window.hermesAPI.workspaceLifecycleStop).toHaveBeenCalledWith(
        ORIGIN,
      ),
    );
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Restart workspace" }));
    expect(window.hermesAPI.workspaceLifecycleRestart).toHaveBeenCalledWith(
      ORIGIN,
    );
    expect(window.hermesAPI.workspaceLifecycleStart).not.toHaveBeenCalled();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it("renders recovered Start without offline Stop or Restart", () => {
    render(
      <LifecyclePanel
        manifest={null}
        status={{
          ...ADOPTED_STATUS,
          state: {
            ...ADOPTED_STATUS.state,
            actions: ["inspect", "start"],
          },
        }}
        origin={ORIGIN}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Start workspace" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop workspace" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Restart workspace" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Adopt workspace" }),
    ).toBeNull();
  });

  it("renders recovered Start for persisted local CLI status without a manifest", () => {
    render(
      <LifecyclePanel
        manifest={null}
        status={{
          ...LOCAL_CLI_STATUS,
          action: "status",
          state: {
            ...LOCAL_CLI_STATUS.state,
            actions: ["inspect", "start"],
          },
        }}
        origin={ORIGIN}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Start workspace" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Stop workspace" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Restart workspace" }),
    ).toBeNull();
  });

  it("warns that an applied lifecycle action was not audited without retry copy", async () => {
    vi.mocked(window.hermesAPI.workspaceLifecycleStart).mockResolvedValue({
      ok: true,
      error: null,
      action: "start",
      auditError: "workspace audit write failed",
    });
    render(
      <LifecyclePanel
        manifest={MANIFEST}
        status={ADOPTED_STATUS}
        origin={ORIGIN}
        onReload={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start workspace" }));

    expect(await screen.findByText(/applied but not audited/i)).toBeTruthy();
    expect(screen.queryByText(/retry|try again/i)).toBeNull();
  });

  it("renders and runs allowed local CLI actions without Compose adoption", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    render(
      <LifecyclePanel
        manifest={LOCAL_CLI_MANIFEST}
        status={LOCAL_CLI_STATUS}
        origin={ORIGIN}
        onReload={reload}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Start workspace" }));
    await waitFor(() =>
      expect(window.hermesAPI.workspaceLifecycleStart).toHaveBeenCalledWith(
        ORIGIN,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop workspace" }));
    await waitFor(() =>
      expect(window.hermesAPI.workspaceLifecycleStop).toHaveBeenCalledWith(
        ORIGIN,
      ),
    );
    expect(
      screen.queryByRole("button", { name: "Restart workspace" }),
    ).toBeNull();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it("removes duplicate legacy supervisor controls from Tools", () => {
    const tools = readFileSync(
      join(
        __dirname,
        "..",
        "src",
        "renderer",
        "src",
        "screens",
        "Tools",
        "Tools.tsx",
      ),
      "utf8",
    );

    expect(tools).not.toContain("workspaceSupervisorStart");
    expect(tools).not.toContain("workspaceSupervisorStop");
    expect(tools).toContain("workspaceGovernanceSurfaces(result.baseUrl)");
    expect(tools).not.toContain("workspaceGovernanceSurfaces(null)");
  });
});

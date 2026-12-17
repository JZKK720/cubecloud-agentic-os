// Task 15: the Identity panel exposes server-declared access and current
// delegated authority without confusing a scope with a capability.

import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";
import {
  WORKSPACE_CONSOLE_SCOPES,
  WORKSPACE_CONSOLE_MCP_SCOPES,
  WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES,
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

import IdentityPanel from "../src/renderer/src/screens/WorkspaceConsole/IdentityPanel";
import ScopeMatrix from "../src/renderer/src/screens/WorkspaceConsole/ScopeMatrix";

const MANIFEST: WorkspaceControlManifest = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "0.18.17",
    build_commit: "abcdef",
    deployment_id: "test",
  },
  auth: {
    enabled: true,
    mode: "delegated",
    delegation: "device",
    delegated_scopes: ["console.read", "workspace.sessions.read"],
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
    owner: "docker-compose",
    mode: "external-attach",
    compose_project: "cubecloud-agent-full",
    adoptable: true,
  },
  contract: {
    openapi_version: "3.1.0",
    openapi_hash: "sha256:test",
    operation_count: 2,
  },
  capabilities: [
    {
      id: "workspace-console-read",
      owner: "6767",
      read_only: true,
      methods: ["GET"],
      path_prefixes: ["/v1/sessions"],
      scopes: ["console.read", "workspace.sessions.read"],
    },
  ],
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

function consoleState({
  manifest = MANIFEST,
  manifestStatus = "ok",
  signedIn = false,
  scopes = [],
}: {
  manifest?: WorkspaceControlManifest;
  manifestStatus?: WorkspaceConsoleState["manifest"]["status"];
  signedIn?: boolean;
  scopes?: string[];
} = {}): WorkspaceConsoleState {
  return {
    loading: false,
    refreshing: false,
    probe: {
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      version: "0.18.17",
      error: null,
      scannedAt: "2026-12-12T00:00:00.000Z",
      contractDrift: "none",
    },
    manifest:
      manifestStatus === "ok"
        ? { status: "ok", data: manifest, error: null }
        : {
            status: manifestStatus,
            data: null,
            error: "manifest unavailable",
          },
    supervisor: null,
    sessions: { status: "ok", data: [], error: null },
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
      signedIn,
      origin: signedIn ? "http://127.0.0.1:6767" : null,
      expiresAt: signedIn ? Date.UTC(2026, 11, 13) : null,
      scopes,
    },
    lifecycle: null,
    reload: vi.fn().mockResolvedValue(undefined),
  };
}

describe("workspace scope UI", () => {
  it("marks a signed-in granted scope and another missing scope with text", () => {
    const { container } = render(
      React.createElement(ScopeMatrix, {
        manifest: MANIFEST,
        grantedScopes: ["console.read"],
        signedIn: true,
      }),
    );

    const granted = screen.getByRole("row", { name: /console\.read/i });
    expect(within(granted).getByText("Granted")).toBeTruthy();
    expect(within(granted).getByText("GET")).toBeTruthy();
    expect(within(granted).getByText("/v1/sessions")).toBeTruthy();
    expect(within(granted).getByText("Read only")).toBeTruthy();

    const missing = screen.getByRole("row", {
      name: /workspace\.sessions\.read/i,
    });
    expect(within(missing).getByText("Missing")).toBeTruthy();
    expect(
      screen.getAllByText("Not supported by this server").length,
    ).toBeGreaterThan(0);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("labels an auth-disabled single-user manifest as local authority", () => {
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
      <IdentityPanel
        data={consoleState({ manifest: localManifest, signedIn: false })}
      />,
    );

    expect(screen.getAllByText("Local authority").length).toBeGreaterThan(0);
    expect(screen.queryByText("Sign in")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(
      screen.getByRole("table", { name: "Access and scope matrix" }),
    ).toBeTruthy();
  });

  it("offers sign-in for a signed-out auth-enabled manifest", () => {
    render(
      <IdentityPanel
        data={consoleState({ manifest: MANIFEST, signedIn: false })}
      />,
    );

    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getAllByText("Sign-in required").length).toBeGreaterThan(0);
  });

  it.each(["unsupported", "unauthenticated"] as const)(
    "keeps the sign-in action when the manifest is %s",
    (manifestStatus) => {
      const { container } = render(
        <IdentityPanel
          data={consoleState({ manifestStatus, signedIn: false })}
        />,
      );

      expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
      expect(
        screen.queryByRole("table", { name: "Access and scope matrix" }),
      ).toBeNull();
      expect(container.querySelectorAll("[style]")).toHaveLength(0);
    },
  );

  it("lets a delayed device poll finish after the phase changes to polling", async () => {
    let resolvePoll:
      | ((value: {
          success: boolean;
          polls: number;
          expiresAt: number | null;
        }) => void)
      | null = null;
    const pollPromise = new Promise<{
      success: boolean;
      polls: number;
      expiresAt: number | null;
    }>((resolve) => {
      resolvePoll = resolve;
    });
    const authorize = vi.fn().mockResolvedValue({
      success: true,
      deviceCode: "device-deferred",
      userCode: "DEFR-1234",
      verificationUri: "http://127.0.0.1:6767/oauth/device",
      verificationUriComplete:
        "http://127.0.0.1:6767/oauth/device?user_code=DEFR-1234",
      expiresIn: 600,
      interval: 5,
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const poll = vi.fn().mockReturnValue(pollPromise);
    const cancel = vi.fn().mockResolvedValue(false);
    const reload = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        workspaceDeviceAuthorize: authorize,
        workspaceDevicePoll: poll,
        workspaceDevicePollCancel: cancel,
        openExternal: vi.fn(),
      },
    });
    const data = consoleState();
    data.reload = reload;

    render(<IdentityPanel data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(poll).toHaveBeenCalledTimes(1));
    resolvePoll!({
      success: true,
      polls: 1,
      expiresAt: Date.UTC(2026, 11, 13),
    });

    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Signed in.")).toBeTruthy();
    expect(screen.queryByText("DEFR-1234")).toBeNull();
    expect(poll).toHaveBeenCalledWith("http://127.0.0.1:6767", {
      deviceCode: "device-deferred",
      interval: 5,
      expiresIn: 600,
      expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
  });

  it("cancels a pending device poll during cleanup", async () => {
    let resolvePoll:
      | ((value: {
          success: boolean;
          polls: number;
          expiresAt: number | null;
        }) => void)
      | null = null;
    const pollPromise = new Promise<{
      success: boolean;
      polls: number;
      expiresAt: number | null;
    }>((resolve) => {
      resolvePoll = resolve;
    });
    const cancel = vi.fn().mockResolvedValue(true);
    const reload = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        workspaceDeviceAuthorize: vi.fn().mockResolvedValue({
          success: true,
          deviceCode: "device-cleanup",
          userCode: "CLEN-1234",
          verificationUri: "http://127.0.0.1:6767/oauth/device",
          verificationUriComplete:
            "http://127.0.0.1:6767/oauth/device?user_code=CLEN-1234",
          expiresIn: 600,
          interval: 5,
          scopes: [...WORKSPACE_CONSOLE_SCOPES],
        }),
        workspaceDevicePoll: vi.fn().mockReturnValue(pollPromise),
        workspaceDevicePollCancel: cancel,
        openExternal: vi.fn(),
      },
    });
    const data = consoleState();
    data.reload = reload;

    const { unmount } = render(<IdentityPanel data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() =>
      expect(screen.getByText("CLEN-1234")).toBeTruthy(),
    );
    unmount();

    await waitFor(() =>
      expect(cancel).toHaveBeenCalledWith(
        "http://127.0.0.1:6767",
        "device-cleanup",
      ),
    );
    resolvePoll!({
      success: true,
      polls: 1,
      expiresAt: Date.UTC(2026, 11, 13),
    });
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    "access_denied",
    "expired_token",
    "unreachable",
    "cancelled",
  ] as const)(
    "clears a terminal %s poll result and restores retry",
    async (reason) => {
      const pollResult = deferred<{
        success: boolean;
        polls: number;
        expiresAt: null;
        reason: string;
      }>();
      const reload = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(window, "hermesAPI", {
        configurable: true,
        value: {
          workspaceDeviceAuthorize: vi.fn().mockResolvedValue({
            success: true,
            deviceCode: `device-${reason}`,
            userCode: "TERM-1234",
            verificationUri: "http://127.0.0.1:6767/oauth/device",
            verificationUriComplete:
              "http://127.0.0.1:6767/oauth/device?user_code=TERM-1234",
            expiresIn: 600,
            interval: 5,
            scopes: [...WORKSPACE_CONSOLE_SCOPES],
          }),
          workspaceDevicePoll: vi.fn().mockReturnValue(pollResult.promise),
          workspaceDevicePollCancel: vi.fn().mockResolvedValue(true),
          openExternal: vi.fn(),
        },
      });
      const data = consoleState();
      data.reload = reload;

      render(<IdentityPanel data={data} />);
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(screen.getByText("TERM-1234")).toBeTruthy());

      pollResult.resolve({
        success: false,
        polls: 1,
        expiresAt: null,
        reason,
      });

      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy(),
      );
      expect(screen.queryByText("TERM-1234")).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    },
  );

  it("cancels immediately and ignores a delayed poll result", async () => {
    const pollResult = deferred<{
      success: boolean;
      polls: number;
      expiresAt: number | null;
      reason?: string;
    }>();
    const cancel = vi.fn().mockResolvedValue(true);
    const reload = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, "hermesAPI", {
      configurable: true,
      value: {
        workspaceDeviceAuthorize: vi.fn().mockResolvedValue({
          success: true,
          deviceCode: "device-cancel-now",
          userCode: "CANC-1234",
          verificationUri: "http://127.0.0.1:6767/oauth/device",
          verificationUriComplete:
            "http://127.0.0.1:6767/oauth/device?user_code=CANC-1234",
          expiresIn: 600,
          interval: 5,
          scopes: [...WORKSPACE_CONSOLE_SCOPES],
        }),
        workspaceDevicePoll: vi.fn().mockReturnValue(pollResult.promise),
        workspaceDevicePollCancel: cancel,
        openExternal: vi.fn(),
      },
    });
    const data = consoleState();
    data.reload = reload;

    render(<IdentityPanel data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByText("CANC-1234")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(cancel).toHaveBeenCalledWith(
        "http://127.0.0.1:6767",
        "device-cancel-now",
      ),
    );
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();

    pollResult.resolve({
      success: true,
      polls: 1,
      expiresAt: Date.UTC(2026, 11, 13),
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByText("Signed in.")).toBeNull();
  });

  it.each([
    ["six", [...WORKSPACE_CONSOLE_MCP_SCOPES], false],
    ["seven", [...WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES], true],
  ] as const)(
    "preserves the existing %s-scope grant during sign-in and renewal",
    async (_label, scopes, includeBundleScope) => {
      const authorize = vi.fn().mockResolvedValue({
        success: false,
        deviceCode: null,
        userCode: null,
        verificationUri: null,
        verificationUriComplete: null,
        expiresIn: 0,
        interval: 5,
        scopes: [...scopes],
        reason: "unreachable",
      });
      const refresh = vi.fn().mockResolvedValue({
        success: true,
        expiresAt: Date.UTC(2026, 11, 14),
      });
      Object.defineProperty(window, "hermesAPI", {
        configurable: true,
        value: {
          workspaceDeviceAuthorize: authorize,
          workspaceCredentialRefresh: refresh,
        },
      });
      const data = consoleState({ signedIn: true, scopes: [...scopes] });

      const { unmount } = render(<IdentityPanel data={data} />);
      fireEvent.click(screen.getByRole("button", { name: "Sign in again" }));
      await waitFor(() =>
        expect(authorize).toHaveBeenCalledWith("http://127.0.0.1:6767", {
          includeMcpScope: true,
          includeBundleScope,
        }),
      );

      unmount();
      render(<IdentityPanel data={data} />);
      fireEvent.click(screen.getByRole("button", { name: "Renew session" }));
      await waitFor(() =>
        expect(refresh).toHaveBeenCalledWith("http://127.0.0.1:6767", {
          includeMcpScope: true,
          includeBundleScope,
        }),
      );
    },
  );
});

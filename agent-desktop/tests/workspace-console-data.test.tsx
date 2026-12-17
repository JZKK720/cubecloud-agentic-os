// Phase C — workspace console data hook tests.
//
// The hook must be fail-soft: every IPC call independent, a dead
// workspace yields null/[] plus an error string, never a thrown render.

import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";

const probe = vi.fn();
const supStatus = vi.fn();
const sessions = vi.fn();
const agents = vi.fn();
const surfaces = vi.fn();
const elicitations = vi.fn();
const credentialStatus = vi.fn();
const lifecycleInspect = vi.fn();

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
      workspaceLifecycleInspect: lifecycleInspect,
      workspaceCredentialStatus: credentialStatus.mockResolvedValue({
        signedIn: false,
        origin: null,
        expiresAt: null,
        scopes: [],
      }),
    },
  });
}

import { useWorkspaceConsoleData } from "../src/renderer/src/screens/WorkspaceConsole/useWorkspaceConsoleData";

describe("useWorkspaceConsoleData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installApi();
  });

  it("loads probe + supervisor into stable state", async () => {
    probe.mockResolvedValue({
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      health: { status: "ok", body: {} },
      info: { name: "cubecloud-agent", version: "0.4.0" },
      stack: null,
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
    sessions.mockResolvedValue({ success: true, data: [], hasMore: false });
    agents.mockResolvedValue({ success: true, data: [], hasMore: false });
    surfaces.mockResolvedValue({
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: [],
    });
    lifecycleInspect.mockResolvedValue({
      ok: true,
      error: null,
      action: "inspect",
      state: {
        mode: "external-attach",
        actions: ["inspect"],
        adopted: false,
      },
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.probe?.reachable).toBe(true);
    expect(result.current.probe?.version).toBe("0.4.0");
    expect(result.current.supervisor?.running).toBe(true);
    expect(result.current.manifest.status).toBe("ok");
    expect(result.current.manifest.data?.server.deployment_id).toBe("test");
    expect(result.current.manifest.data?.lifecycle.mode).toBe(
      "external-attach",
    );
    expect(result.current.lifecycle).toMatchObject({
      ok: true,
      state: { adopted: false },
    });
  });

  it("reports a missing manifest endpoint as unsupported", async () => {
    probe.mockResolvedValue({
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      health: { status: "ok", body: {} },
      info: { name: "cubecloud-agent", version: "0.4.0" },
      stack: null,
      manifest: null,
      manifestRefused: false,
      contractDrift: "unsupported",
      error: null,
      scannedAt: "2026-10-13T00:00:00.000Z",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.manifest).toMatchObject({
      status: "unsupported",
      data: null,
    });
  });

  it.each([
    ["server_error", 500],
    ["server_error", 429],
    ["unreachable", null],
    ["unsupported", 501],
  ] as const)(
    "preserves a %s manifest failure instead of calling it unsupported",
    async (status, manifestStatus) => {
      probe.mockResolvedValue({
        reachable: true,
        transportUnreachable: false,
        baseUrl: "http://127.0.0.1:6767",
        health: { status: "ok", body: {} },
        info: { name: "cubecloud-agent", version: "0.4.0" },
        stack: null,
        manifest: null,
        manifestRefused: false,
        manifestRefusal: null,
        manifestStatus,
        contractDrift: "unsupported",
        error:
          manifestStatus === null
            ? "manifest request timed out"
            : "manifest HTTP 500",
        scannedAt: "2026-10-13T00:00:00.000Z",
      });

      const { result } = renderHook(() => useWorkspaceConsoleData(null));
      await waitFor(() => expect(result.current.loading).toBe(false));

      expect(result.current.manifest.status).toBe(status);
      expect(result.current.manifest.error).toMatch(
        manifestStatus === null
          ? /timed out/i
          : manifestStatus === 501
            ? /unsupported/i
            : /HTTP/,
      );
    },
  );

  it("reprobes a 401 after delayed authenticated refresh without misclassifying it as 403", async () => {
    const initialIdentity = {
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 1_000,
      scopes: ["console.read"],
    };
    const refreshedIdentity = {
      ...initialIdentity,
      expiresAt: Date.now() + 3_600_000,
      scopes: ["console.read", "workspace.sessions.read"],
    };
    const firstProbe = {
      reachable: true,
      transportUnreachable: false,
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
    };
    const secondProbe = {
      ...firstProbe,
      manifest,
      manifestRefused: false,
      manifestRefusal: null,
      manifestStatus: 200,
      contractDrift: "none",
      scannedAt: "2026-10-13T00:00:01.000Z",
    };
    const delayedSessions = deferred<{
      success: boolean;
      data: [];
      hasMore: boolean;
    }>();
    probe
      .mockResolvedValueOnce(firstProbe)
      .mockImplementationOnce(async () => {
        expect(sessions).toHaveBeenCalledTimes(1);
        expect(agents).toHaveBeenCalledTimes(1);
        return secondProbe;
      });
    credentialStatus
      .mockResolvedValueOnce(initialIdentity)
      .mockResolvedValueOnce(refreshedIdentity);
    supStatus.mockResolvedValue({
      state: "running",
      running: true,
      cli: "omnigent",
      reason: null,
    });
    sessions.mockReturnValue(delayedSessions.promise);
    agents.mockResolvedValue({ success: true, data: [], hasMore: false });
    surfaces.mockResolvedValue({
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: [],
    });
    lifecycleInspect.mockResolvedValue({
      ok: true,
      error: null,
      action: "inspect",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));

    await waitFor(() =>
      expect(result.current.manifest.status).toBe("unauthenticated"),
    );
    expect(result.current.identity).toEqual(initialIdentity);
    expect(probe).toHaveBeenCalledTimes(1);

    delayedSessions.resolve({ success: true, data: [], hasMore: false });
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(probe).toHaveBeenCalledTimes(2);
    expect(probe).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:6767",
    );
    expect(credentialStatus).toHaveBeenCalledTimes(2);
    expect(result.current.manifest).toMatchObject({
      status: "ok",
      data: manifest,
    });
    expect(result.current.probe).toMatchObject({
      manifestRefusal: null,
      manifestStatus: 200,
    });
    expect(result.current.identity).toEqual(refreshedIdentity);
  });

  it("reprobes a protected-health 401 after delayed session refresh", async () => {
    const initialIdentity = {
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 1_000,
      scopes: ["console.read"],
    };
    const refreshedIdentity = {
      ...initialIdentity,
      expiresAt: Date.now() + 3_600_000,
      scopes: ["console.read", "workspace.sessions.read"],
    };
    const firstProbe = {
      reachable: true,
      transportUnreachable: false,
      baseUrl: "http://127.0.0.1:6767",
      health: {
        status: null,
        body: { detail: "Authentication required" },
      },
      healthRefusal: "unauthenticated",
      healthStatus: 401,
      info: null,
      stack: null,
      manifest: null,
      manifestRefused: false,
      manifestRefusal: null,
      manifestStatus: null,
      contractDrift: "unsupported",
      error: "health HTTP 401",
      scannedAt: "2026-10-13T00:00:00.000Z",
    };
    const secondProbe = {
      ...firstProbe,
      health: { status: "ok", body: { status: "ok" } },
      healthRefusal: null,
      healthStatus: 200,
      manifest,
      manifestStatus: 200,
      contractDrift: "none",
      error: null,
      scannedAt: "2026-10-13T00:00:01.000Z",
    };
    const delayedSessions = deferred<{
      success: boolean;
      data: [];
      hasMore: boolean;
    }>();
    probe
      .mockResolvedValueOnce(firstProbe)
      .mockImplementationOnce(async () => {
        expect(sessions).toHaveBeenCalledTimes(1);
        expect(agents).toHaveBeenCalledTimes(1);
        return secondProbe;
      });
    credentialStatus
      .mockResolvedValueOnce(initialIdentity)
      .mockResolvedValueOnce(refreshedIdentity);
    supStatus.mockResolvedValue({
      state: "running",
      running: true,
      cli: "omnigent",
      reason: null,
    });
    sessions.mockReturnValue(delayedSessions.promise);
    agents.mockResolvedValue({ success: true, data: [], hasMore: false });
    surfaces.mockResolvedValue({
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: [],
    });
    lifecycleInspect.mockResolvedValue({
      ok: true,
      error: null,
      action: "inspect",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));

    await waitFor(() =>
      expect(result.current.manifest.status).toBe("unauthenticated"),
    );
    expect(result.current.probe).toMatchObject({
      healthRefusal: "unauthenticated",
      healthStatus: 401,
      error: "health HTTP 401",
    });
    expect(probe).toHaveBeenCalledTimes(1);

    delayedSessions.resolve({ success: true, data: [], hasMore: false });
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(probe).toHaveBeenCalledTimes(2);
    expect(probe).toHaveBeenNthCalledWith(
      2,
      "http://127.0.0.1:6767",
    );
    expect(credentialStatus).toHaveBeenCalledTimes(2);
    expect(result.current.manifest).toMatchObject({
      status: "ok",
      data: manifest,
    });
    expect(result.current.probe).toMatchObject({
      healthRefusal: null,
      healthStatus: 200,
      manifestStatus: 200,
      error: null,
    });
    expect(result.current.identity).toEqual(refreshedIdentity);
  });

  it("keeps the initial 401 when a post-refresh probe yields no manifest evidence", async () => {
    probe
      .mockResolvedValueOnce({
        reachable: true,
        transportUnreachable: false,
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
      })
      .mockResolvedValueOnce({
        reachable: true,
        transportUnreachable: false,
        baseUrl: "http://127.0.0.1:6767",
        health: { status: "ok", body: { status: "ok" } },
        healthRefusal: null,
        healthStatus: 200,
        info: null,
        stack: null,
        manifest: null,
        manifestRefused: false,
        manifestRefusal: null,
        manifestStatus: null,
        contractDrift: "unsupported",
        error: null,
        scannedAt: "2026-10-13T00:00:01.000Z",
      });
    const rotatedIdentity = {
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 3_600_000,
      scopes: ["console.read", "workspace.sessions.read"],
    };
    credentialStatus.mockResolvedValueOnce({
      ...rotatedIdentity,
      expiresAt: Date.now() + 1_000,
    });
    credentialStatus.mockResolvedValueOnce(rotatedIdentity);
    supStatus.mockResolvedValue(null);
    sessions.mockResolvedValue({ success: true, data: [], hasMore: false });
    agents.mockResolvedValue({ success: true, data: [], hasMore: false });
    surfaces.mockResolvedValue({
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: [],
    });
    lifecycleInspect.mockResolvedValue({
      ok: true,
      error: null,
      action: "inspect",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.manifest).toMatchObject({
      status: "unauthenticated",
      data: null,
    });
    expect(result.current.probe).toMatchObject({
      manifestRefusal: "unauthenticated",
      manifestStatus: 401,
    });
    expect(result.current.identity).toEqual(rotatedIdentity);
  });

  it("classifies a manifest 403 as out-of-scope without a credential", async () => {
    probe.mockResolvedValue({
      reachable: true,
      transportUnreachable: false,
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
      signedIn: false,
      origin: null,
      expiresAt: null,
      scopes: [],
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.manifest).toMatchObject({
      status: "out_of_scope",
      data: null,
    });
    expect(result.current.probe).toMatchObject({
      manifestRefusal: "out_of_scope",
      manifestStatus: 403,
    });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(credentialStatus).toHaveBeenCalledTimes(1);
  });

  it("classifies a protected-health 403 as out-of-scope without retrying", async () => {
    probe.mockResolvedValue({
      reachable: true,
      transportUnreachable: false,
      baseUrl: "http://127.0.0.1:6767",
      health: {
        status: null,
        body: { detail: "Outside delegated scope" },
      },
      healthRefusal: "out_of_scope",
      healthStatus: 403,
      info: null,
      stack: null,
      manifest: null,
      manifestRefused: false,
      manifestRefusal: null,
      manifestStatus: null,
      contractDrift: "unsupported",
      error: "health HTTP 403",
      scannedAt: "2026-10-13T00:00:00.000Z",
    });
    credentialStatus.mockResolvedValue({
      signedIn: true,
      origin: "http://127.0.0.1:6767",
      expiresAt: Date.now() + 60_000,
      scopes: ["console.read"],
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.manifest).toMatchObject({
      status: "out_of_scope",
      data: null,
      error: "health HTTP 403",
    });
    expect(result.current.probe).toMatchObject({
      reachable: true,
      transportUnreachable: false,
      healthRefusal: "out_of_scope",
      healthStatus: 403,
      error: "health HTTP 403",
    });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(credentialStatus).toHaveBeenCalledTimes(1);
  });

  it("degrades to a NAMED failure (never throws) when a call rejects", async () => {
    probe.mockRejectedValue(new Error("boom"));
    supStatus.mockRejectedValue(new Error("boom"));
    sessions.mockRejectedValue(new Error("boom"));
    agents.mockRejectedValue(new Error("boom"));
    surfaces.mockRejectedValue(new Error("boom"));
    elicitations.mockRejectedValue(new Error("boom"));
    lifecycleInspect.mockRejectedValue(new Error("boom"));

    const { result } = renderHook(() => useWorkspaceConsoleData("sess-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.probe).toBeNull();
    expect(result.current.elicitationError).toBeTruthy();

    // The old assertion here was `expect(result.current.sessions).toEqual([])`.
    // That is precisely the shape that let an expired credential render as
    // "No sessions reported." The read now degrades to an EMPTY LIST *plus a
    // named status* — still never throwing, but no longer indistinguishable
    // from a working server with nothing to show.
    expect(result.current.sessions.data).toEqual([]);
    expect(result.current.sessions.status).toBe("unreachable");
    expect(result.current.sessions.error).toContain("boom");
    expect(result.current.agents.status).toBe("unreachable");
    expect(result.current.surfaces.status).toBe("unreachable");
    expect(result.current.manifest.status).toBe("unreachable");
    expect(result.current.lifecycle).toMatchObject({
      ok: false,
      error: "workspace lifecycle: Error: boom",
    });
  });

  it("keeps loaded data visible while a background reload is deferred", async () => {
    const initialProbe = {
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      health: { status: "ok", body: {} },
      info: { name: "cubecloud-agent", version: "0.4.0" },
      stack: null,
      manifest,
      manifestRefused: false,
      contractDrift: "none",
      error: null,
      scannedAt: "2026-10-13T00:00:00.000Z",
    };
    const reload = deferred<typeof initialProbe>();
    probe.mockResolvedValueOnce(initialProbe).mockReturnValueOnce(reload.promise);
    supStatus.mockResolvedValue({
      state: "running",
      running: true,
      cli: "omnigent",
      reason: null,
    });
    sessions.mockResolvedValue({ success: true, data: [], hasMore: false });
    agents.mockResolvedValue({ success: true, data: [], hasMore: false });
    surfaces.mockResolvedValue({
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: [],
    });
    lifecycleInspect.mockResolvedValue({
      ok: true,
      error: null,
      action: "inspect",
      state: {
        mode: "external-attach",
        actions: ["inspect"],
        adopted: false,
      },
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let reloadPromise!: Promise<void>;
    act(() => {
      reloadPromise = result.current.reload();
    });
    await waitFor(() => expect(result.current.refreshing).toBe(true));

    expect(result.current.loading).toBe(false);
    expect(result.current.probe?.version).toBe("0.4.0");
    expect(result.current.manifest.data).toEqual(manifest);
    expect(result.current.sessions.status).toBe("ok");

    reload.resolve(initialProbe);
    await act(async () => {
      await reloadPromise;
    });
    expect(result.current.refreshing).toBe(false);
  });

  it("does not let an older overlapping reload replace newer data", async () => {
    const initialProbe = {
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      health: { status: "ok", body: {} },
      info: { name: "cubecloud-agent", version: "initial" },
      stack: null,
      manifest,
      manifestRefused: false,
      contractDrift: "none",
      error: null,
      scannedAt: "2026-10-13T00:00:00.000Z",
    };
    const staleProbe = deferred<typeof initialProbe>();
    const latestProbe = {
      ...initialProbe,
      info: { ...initialProbe.info, version: "latest" },
      scannedAt: "2026-10-13T00:00:02.000Z",
    };
    probe
      .mockResolvedValueOnce(initialProbe)
      .mockReturnValueOnce(staleProbe.promise)
      .mockResolvedValueOnce(latestProbe);
    supStatus.mockResolvedValue({
      state: "running",
      running: true,
      cli: "omnigent",
      reason: null,
    });
    sessions.mockResolvedValue({ success: true, data: [], hasMore: false });
    agents.mockResolvedValue({ success: true, data: [], hasMore: false });
    surfaces.mockResolvedValue({
      scheduledTasks: [],
      policies: [],
      shares: [],
      errors: [],
    });
    lifecycleInspect.mockResolvedValue({
      ok: true,
      error: null,
      action: "inspect",
    });

    const { result } = renderHook(() => useWorkspaceConsoleData(null));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let staleReload!: Promise<void>;
    let latestReload!: Promise<void>;
    act(() => {
      staleReload = result.current.reload();
      latestReload = result.current.reload();
    });
    await act(async () => {
      await latestReload;
    });
    expect(result.current.probe?.version).toBe("latest");

    staleProbe.resolve({
      ...initialProbe,
      info: { ...initialProbe.info, version: "stale" },
      scannedAt: "2026-10-13T00:00:01.000Z",
    });
    await act(async () => {
      await staleReload;
    });

    expect(result.current.probe?.version).toBe("latest");
    expect(result.current.refreshing).toBe(false);
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", () => {
  const messages: Record<string, string> = {
    "foundry.title": "Helix Foundry",
    "foundry.summary": "Foundry inventory and lifecycle status.",
    "foundry.refresh": "Refresh",
    "foundry.refreshing": "Refreshing...",
    "foundry.start": "Start",
    "foundry.starting": "Starting...",
    "foundry.stop": "Stop",
    "foundry.stopping": "Stopping...",
    "foundry.open": "Open UI",
    "foundry.opening": "Opening...",
    "foundry.statusRunning": "Running",
    "foundry.statusStopped": "Stopped",
    "foundry.statusConflict": "Conflict",
    "foundry.statusNoDocker": "No Docker",
    "foundry.deployment": "Deployment",
    "foundry.deploymentStandalone": "Standalone",
    "foundry.deploymentJoined": "Joined",
    "foundry.deploymentNone": "None",
    "foundry.attachOnly": "Attach-only",
    "foundry.project": "Project",
    "foundry.notDetected": "Not detected",
    "foundry.siteEndpoint": "Site endpoint",
    "foundry.apiEndpoint": "API endpoint",
    "foundry.unavailableValue": "Unavailable",
    "foundry.pinStatus": "Image pin",
    "foundry.pinPinned": "Pinned",
    "foundry.pinNotPinned": "Not pinned",
    "foundry.pinUnverified": "Unverified",
    "foundry.inventoryStatus": "Inventory: {{status}}",
    "foundry.inventoryUnavailable": "Inventory unavailable.",
    "foundry.inventoryLoadError":
      "Unable to load Foundry inventory: {{detail}}",
    "foundry.inspectError":
      "Unable to inspect Helix Foundry: {{detail}}",
    "foundry.lifecycleDesktopOnly":
      "Lifecycle actions require the Cubecloud Foundry process.",
    "foundry.startError": "Unable to start Helix Foundry: {{detail}}",
    "foundry.stopError": "Unable to stop Helix Foundry: {{detail}}",
    "foundry.openError": "Unable to open Foundry: {{detail}}",
    "foundry.unknownOwner": "unknown",
    "foundry.unavailable": "Foundry is not reachable",
    "foundry.unavailableHint": "Start Foundry, then refresh.",
    "foundry.workspaces": "Workspaces",
    "foundry.owner": "Signed in as",
    "foundry.noWorkspaces": "No workspaces.",
    "foundry.ontologies": "Ontologies",
    "foundry.noOntologies": "No ontologies.",
    "foundry.connectors": "Available connector kinds",
    "foundry.noKinds": "No connector kinds.",
  };
  const t = (key: string, options?: Record<string, unknown>): string =>
    Object.entries(options ?? {}).reduce(
      (message, [name, value]) =>
        message.replaceAll(`{{${name}}}`, String(value)),
      messages[key] ?? key,
    );

  return {
    useI18n: () => ({
      locale: "en",
      setLocale: () => {},
      t,
    }),
  };
});

import Foundry from "./Foundry";

type Discovery = Awaited<
  ReturnType<Window["hermesAPI"]["helixFoundryInspect"]>
>;

type FoundryApiMocks = {
  helixFoundryInspect: ReturnType<typeof vi.fn>;
  helixFoundryInventory: ReturnType<typeof vi.fn>;
  helixFoundryStart: ReturnType<typeof vi.fn>;
  helixFoundryStop: ReturnType<typeof vi.fn>;
  openExternal: ReturnType<typeof vi.fn>;
  foundryWorkspaces: ReturnType<typeof vi.fn>;
  foundryOntologies: ReturnType<typeof vi.fn>;
  foundryConnectorKinds: ReturnType<typeof vi.fn>;
};

const STANDALONE_RUNNING: Discovery = {
  deployment: "standalone",
  siteUrl: "http://127.0.0.1:3900",
  apiUrl: "http://127.0.0.1:18081",
  canStart: false,
  canStop: true,
  canOpen: true,
  knownProjects: ["cubecloud-foundry"],
  state: "running",
  project: "cubecloud-foundry",
  containers: [
    {
      service: "site",
      image:
        "ghcr.io/helixdb/foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea",
      state: "running",
      status: "Up 2 minutes (healthy)",
    },
  ],
  imagePinned: true,
  detail: "Running - 1/1 services up, site image pinned",
  error: null,
  scannedAt: "2026-12-02T01:00:00.000Z",
};

const STANDALONE_STOPPED: Discovery = {
  ...STANDALONE_RUNNING,
  siteUrl: null,
  apiUrl: null,
  canStop: false,
  canOpen: false,
  state: "stopped",
  containers: [],
  imagePinned: false,
  detail: "Helix Foundry is not running.",
  canStart: true,
};

function installFoundryApi(
  inspect: ReturnType<typeof vi.fn>,
  overrides: Partial<FoundryApiMocks> = {},
): FoundryApiMocks {
  const api: FoundryApiMocks = {
    helixFoundryInspect: inspect,
    helixFoundryInventory:
      overrides.helixFoundryInventory ??
      vi.fn().mockResolvedValue({
        ok: true,
        data: {
          dataAccess: "ok",
          owner: "Ada",
          workspaceId: "workspace-1",
          ontologyCount: 1,
          connectorKinds: ["postgres"],
        },
        error: null,
      }),
    helixFoundryStart:
      overrides.helixFoundryStart ??
      vi.fn().mockResolvedValue({
        ok: true,
        detail: "Started.",
      }),
    helixFoundryStop:
      overrides.helixFoundryStop ??
      vi.fn().mockResolvedValue({
        ok: true,
        detail: "Stopped.",
      }),
    openExternal:
      overrides.openExternal ?? vi.fn().mockResolvedValue(undefined),
    foundryWorkspaces:
      overrides.foundryWorkspaces ??
      vi.fn().mockResolvedValue({
        ok: true,
        owner: "Ada",
        workspaces: [{ workspaceId: "workspace-1", role: "owner" }],
      }),
    foundryOntologies:
      overrides.foundryOntologies ??
      vi.fn().mockResolvedValue({
        ok: true,
        ontologies: [{ name: "Orders" }],
        nextPageToken: "",
      }),
    foundryConnectorKinds:
      overrides.foundryConnectorKinds ??
      vi.fn().mockResolvedValue({
        ok: true,
        kinds: ["postgres"],
      }),
  };

  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });

  return api;
}

describe("Foundry operator pane", () => {
  it("shows standalone running controls and re-probes after Stop", async () => {
    const inspect = vi
      .fn()
      .mockResolvedValueOnce(STANDALONE_RUNNING)
      .mockResolvedValue(STANDALONE_STOPPED);
    const api = installFoundryApi(inspect);

    render(<Foundry />);

    expect(await screen.findByText("Standalone")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("cubecloud-foundry")).toBeInTheDocument();
    expect(screen.getByText("http://127.0.0.1:3900")).toBeInTheDocument();
    expect(screen.getByText("http://127.0.0.1:18081")).toBeInTheDocument();
    expect(screen.getByText("Pinned")).toBeInTheDocument();
    expect(await screen.findByText("workspace-1")).toBeInTheDocument();
    expect(await screen.findByText("Orders")).toBeInTheDocument();
    expect(screen.queryByText('{"name":"Orders"}')).not.toBeInTheDocument();
    expect(await screen.findByText("postgres")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open UI" }));
    await waitFor(() => {
      expect(api.openExternal).toHaveBeenCalledWith("http://127.0.0.1:3900");
    });

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(api.helixFoundryStop).toHaveBeenCalledOnce();
      expect(inspect).toHaveBeenCalledTimes(2);
    });
    expect(
      await screen.findByRole("button", { name: "Start" }),
    ).toBeInTheDocument();
  });

  it("shows Start for standalone stopped and re-probes after Start", async () => {
    const inspect = vi
      .fn()
      .mockResolvedValueOnce(STANDALONE_STOPPED)
      .mockResolvedValue(STANDALONE_RUNNING);
    const api = installFoundryApi(inspect);

    render(<Foundry />);

    expect(
      await screen.findByRole("button", { name: "Start" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open UI" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    await waitFor(() => {
      expect(api.helixFoundryStart).toHaveBeenCalledOnce();
      expect(inspect).toHaveBeenCalledTimes(2);
    });
    expect(
      await screen.findByRole("button", { name: "Stop" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open UI" })).toBeInTheDocument();
  });

  it("shows Start on a fresh install with no compose project yet", async () => {
    const fresh: Discovery = {
      ...STANDALONE_STOPPED,
      deployment: "none",
      knownProjects: [],
    };
    installFoundryApi(vi.fn().mockResolvedValue(fresh));

    render(<Foundry />);

    expect(
      await screen.findByRole("button", { name: "Start" }),
    ).toBeInTheDocument();
  });

  it("labels joined deployments attach-only without lifecycle controls", async () => {
    const joined: Discovery = {
      ...STANDALONE_RUNNING,
      deployment: "joined",
      project: "cubecloud-stack",
      siteUrl: "http://127.0.0.1:3900",
      canStart: true,
      canStop: true,
      knownProjects: ["cubecloud-stack"],
    };
    const inspect = vi.fn().mockResolvedValue(joined);
    const api = installFoundryApi(inspect);

    render(<Foundry />);

    expect(await screen.findByText("Attach-only")).toBeInTheDocument();
    expect(screen.getByText("Joined")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Start" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open UI" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => {
      expect(inspect).toHaveBeenCalledTimes(2);
      expect(api.helixFoundryInventory).toHaveBeenCalledTimes(2);
    });
  });

  it("reports a deployment conflict without claiming it is running", async () => {
    const conflict: Discovery = {
      ...STANDALONE_RUNNING,
      deployment: "conflict",
      siteUrl: null,
      apiUrl: null,
      canStart: true,
      canStop: true,
      canOpen: false,
      knownProjects: ["cubecloud-foundry", "cubecloud-stack"],
      detail:
        "Multiple Foundry deployments are running. Stop one project before using Foundry.",
      error: "deployment-conflict",
    };
    installFoundryApi(vi.fn().mockResolvedValue(conflict));

    render(<Foundry />);

    expect(await screen.findByRole("status")).toHaveTextContent("Conflict");
    expect(
      screen.getByText(
        "Multiple Foundry deployments are running. Stop one project before using Foundry.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Running")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Start" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open UI" }),
    ).not.toBeInTheDocument();
  });

  it("shows the exact no-Docker reason without lifecycle controls", async () => {
    const reason = "Docker is not installed or not on PATH.";
    const noDocker: Discovery = {
      ...STANDALONE_STOPPED,
      deployment: "none",
      project: "",
      knownProjects: [],
      state: "no-docker",
      canStart: true,
      canStop: true,
      detail: reason,
      error: "docker-missing",
    };
    const api = installFoundryApi(vi.fn().mockResolvedValue(noDocker));

    render(<Foundry />);

    expect(await screen.findByText("No Docker")).toBeInTheDocument();
    expect(screen.getByText(reason)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Start" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Stop" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open UI" }),
    ).not.toBeInTheDocument();
    expect(api.helixFoundryInventory).not.toHaveBeenCalled();
    expect(api.foundryWorkspaces).not.toHaveBeenCalled();
  });

  it("shows desktop-only lifecycle results as a limitation and still refreshes", async () => {
    const limitation =
      "Foundry lifecycle requires the Cubecloud Foundry process with Docker access";
    const inspect = vi.fn().mockResolvedValue(STANDALONE_STOPPED);
    const api = installFoundryApi(inspect, {
      helixFoundryStart: vi.fn().mockResolvedValue({
        ok: false,
        desktopOnly: true,
        detail: limitation,
        error: limitation,
      }),
    });

    render(<Foundry />);

    fireEvent.click(await screen.findByRole("button", { name: "Start" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(limitation);
    await waitFor(() => {
      expect(api.helixFoundryStart).toHaveBeenCalledOnce();
      expect(inspect).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
  });
});

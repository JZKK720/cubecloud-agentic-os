// @vitest-environment jsdom

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const fallback =
        typeof options?.defaultValue === "string"
          ? options.defaultValue
          : (key.split(".").pop() ?? key);
      return Object.entries(options ?? {}).reduce(
        (value, [name, replacement]) =>
          value.replaceAll(`{{${name}}}`, String(replacement)),
        fallback,
      );
    },
    locale: "en",
    setLocale: () => {},
  }),
}));

import AuditPanel from "../src/renderer/src/screens/WorkspaceConsole/AuditPanel";
import ContractSummary from "../src/renderer/src/screens/WorkspaceConsole/ContractSummary";
import IntegrationsPanel from "../src/renderer/src/screens/WorkspaceConsole/IntegrationsPanel";
import OwnershipLedger from "../src/renderer/src/screens/WorkspaceConsole/OwnershipLedger";
import ReadState from "../src/renderer/src/screens/WorkspaceConsole/ReadState";
import ScopeMatrix from "../src/renderer/src/screens/WorkspaceConsole/ScopeMatrix";
import WorkspaceConsole from "../src/renderer/src/screens/WorkspaceConsole/WorkspaceConsole";

const BASE_URL = "http://127.0.0.1:6767";
const SESSION_ID = "session-a11y";
const TOOL_NAMES = [
  "foundry_list_workspaces",
  "foundry_list_ontologies",
  "foundry_list_connector_kinds",
];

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
    delegated_scopes: ["console.read"],
  },
  workspace: {
    id: "workspace-1",
    label: "A11y workspace",
  },
  runtime: {
    provider: "hermes",
    base_url: "http://127.0.0.1:8642",
  },
  lifecycle: {
    owner: "docker-compose",
    mode: "external-attach",
    compose_project: "cubecloud-agent-test",
    adoptable: true,
  },
  contract: {
    openapi_version: "3.2.0",
    openapi_hash: "sha256:test",
    operation_count: 1,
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

const AUDIT_ROW = {
  timestamp: "2026-12-13T06:30:00.000Z",
  actionId: "action-1",
  requestId: "request-1",
  action: "workspace.lifecycle.start",
  target: "session:one",
  result: "success" as const,
};

function installConsoleApi(): void {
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
      workspaceSupervisorStatus: vi.fn().mockResolvedValue(null),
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
      workspaceCredentialStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        origin: BASE_URL,
        expiresAt: Date.UTC(2026, 11, 14),
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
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
      workspaceAuditList: vi.fn().mockResolvedValue({
        ok: true,
        rows: [AUDIT_ROW],
        error: null,
      }),
      workspaceHelixMcpStatus: vi.fn().mockResolvedValue({
        available: true,
        url: "http://127.0.0.1:6785/mcp",
        toolNames: [...TOOL_NAMES],
      }),
      workspaceHelixMcpRegister: vi.fn().mockResolvedValue({
        ok: true,
        registered: true,
        updated: false,
        alreadyPresent: false,
        status: 200,
        reason: "ok",
        error: null,
      }),
      openExternal: vi.fn(),
    },
  });
}

function installIntegrationApi(
  status:
    | Awaited<ReturnType<Window["hermesAPI"]["workspaceHelixMcpStatus"]>>
    | ReturnType<typeof vi.fn<Window["hermesAPI"]["workspaceHelixMcpStatus"]>>,
): void {
  const statusMock =
    typeof status === "function" ? status : vi.fn().mockResolvedValue(status);
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceHelixMcpStatus: statusMock,
      workspaceHelixMcpRegister: vi.fn(),
    },
  });
}

function workspaceCss(): string {
  const css = readFileSync(
    join(process.cwd(), "src", "renderer", "src", "assets", "main.css"),
    "utf8",
  );
  const start = css.indexOf("/* Workspace control panel");
  const end = css.indexOf("/* OfficeCLI", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return css.slice(start, end);
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 320,
  });
  installConsoleApi();
});

describe("WorkspaceConsole 320px accessibility", () => {
  it("keeps every workspace tab keyboard focusable in a scrollable strip", async () => {
    const { container } = render(React.createElement(WorkspaceConsole));
    await screen.findByText("Valid match");

    const navigation = screen.getByRole("navigation", {
      name: "Workspace console sections",
    });
    const tabs = within(navigation).getAllByRole("button");
    expect(tabs.length).toBeGreaterThanOrEqual(9);
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
    expect(tabs[1]).not.toHaveAttribute("aria-current");

    for (const tab of tabs) {
      expect(tab.tabIndex).toBe(0);
      tab.focus();
      expect(document.activeElement).toBe(tab);
    }

    expect(container.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  });

  it("pins the mobile tab strip to horizontal overflow with unclipped focus", () => {
    const css = workspaceCss();
    const tabsRule = css.match(/\.workspace-console-tabs\s*\{([^}]+)\}/)?.[1];
    const tabRule = css.match(/\.workspace-console-tab\s*\{([^}]+)\}/)?.[1];
    const mobileStart = css.indexOf("@media (max-width: 30rem)");
    const mobileEnd = css.indexOf("@container workspace-integrations");
    const mobile = css.slice(mobileStart, mobileEnd);

    expect(tabsRule).toMatch(/overflow-x:\s*auto/);
    expect(tabsRule).toMatch(/scroll-padding-inline:\s*var\(--space-/);
    expect(tabRule).toMatch(/flex:\s*0 0 auto/);
    expect(tabRule).toMatch(/white-space:\s*nowrap/);
    expect(tabRule).toMatch(/min-height:\s*var\(--target-min\)/);
    expect(css).toMatch(
      /\.workspace-console-tab:focus-visible\s*\{[^}]*outline-offset:\s*-2px/,
    );
    expect(mobile).not.toMatch(
      /\.workspace-console-tabs\s*\{[^}]*display:\s*grid/,
    );
    expect(mobile).not.toMatch(
      /\.workspace-console-tab\s*\{[^}]*width:\s*100%/,
    );
  });

  it("starts workspace content at the top and stretches it across the screen", () => {
    const css = workspaceCss();
    const consoleRule = css.match(/\.workspace-console\s*\{([^}]+)\}/)?.[1];

    expect(consoleRule).toMatch(/justify-content:\s*flex-start/);
    expect(consoleRule).toMatch(/align-items:\s*stretch/);
  });

  it("keeps workspace chrome from shrinking inside the constrained screen", () => {
    const css = workspaceCss();
    const childrenRule = css.match(
      /\.workspace-console-header,\s*\.workspace-console-tabs,\s*\.workspace-console-panel\s*\{([^}]+)\}/,
    )?.[1];
    const tabsRule = css.match(/\.workspace-console-tabs\s*\{([^}]+)\}/)?.[1];

    expect(childrenRule).toMatch(/flex-shrink:\s*0/);
    expect(tabsRule).toMatch(/min-height:\s*var\(--target-min\)/);
    expect(tabsRule).toMatch(/overflow-x:\s*auto/);
  });

  it("keeps ownership rows inside the 320px container without a table scroller", () => {
    const { container } = render(<OwnershipLedger manifest={MANIFEST} />);
    const region = container.querySelector(
      ".workspace-control-ledger-table-region",
    ) as HTMLElement;
    const table = screen.getByRole("table", { name: "Ownership Ledger" });
    const rows = within(table).getAllByRole("row").slice(1);

    expect(region).toBeTruthy();
    expect(region.scrollWidth).toBeLessThanOrEqual(region.clientWidth);
    for (const row of rows) {
      expect(row).toHaveClass("workspace-control-ledger-row");
      expect(row.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    }

    const css = workspaceCss();
    const containerStart = css.indexOf("@container ownership-ledger");
    const containerEnd = css.indexOf(
      "@media (max-width: 30rem)",
      containerStart,
    );
    const responsiveLedger = css.slice(containerStart, containerEnd);
    expect(responsiveLedger).toMatch(
      /\.workspace-control-ledger-table,[\s\S]*?\.workspace-control-ledger-value\s*\{[\s\S]*?display:\s*block;[\s\S]*?width:\s*100%;[\s\S]*?box-sizing:\s*border-box/,
    );
    expect(css).toMatch(
      /\.workspace-control-ledger-table\s*\{[^}]*table-layout:\s*fixed/,
    );
    expect(css).toMatch(
      /\.workspace-control-ledger-table th,[\s\S]*?\.workspace-control-ledger-table td\s*\{[^}]*overflow-wrap:\s*anywhere/,
    );
  });

  it("names all buttons and gives every rendered status a text label", async () => {
    const consoleView = render(React.createElement(WorkspaceConsole));
    await screen.findByText("Valid match");
    const consoleButtons = screen.getAllByRole("button");
    const namedConsoleButtons = screen.getAllByRole("button", { name: /\S/ });
    expect(namedConsoleButtons).toHaveLength(consoleButtons.length);
    consoleView.unmount();

    const { container } = render(
      <>
        <ContractSummary
          manifest={{ status: "ok", data: MANIFEST, error: null }}
          probe={{
            reachable: true,
            baseUrl: BASE_URL,
            version: "0.18.17",
            error: null,
            scannedAt: "2026-12-13T00:00:00.000Z",
            contractDrift: "none",
          }}
        />
        <ScopeMatrix
          manifest={MANIFEST}
          grantedScopes={["console.read"]}
          signedIn
        />
        <AuditPanel rows={[AUDIT_ROW]} />
        <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />
      </>,
    );
    await waitFor(() =>
      expect(
        container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "ready"),
    );

    const allButtons = within(container).getAllByRole("button");
    const namedButtons = within(container).getAllByRole("button", {
      name: /\S/,
    });
    expect(namedButtons).toHaveLength(allButtons.length);

    const statuses = container.querySelectorAll(
      ".workspace-control-contract-status, .workspace-audit-status, [role='status']",
    );
    expect(statuses.length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect(status.textContent?.trim()).not.toBe("");
    }
  });

  it("moves focus into integration confirmation and returns it on cancel", async () => {
    installIntegrationApi({
      available: true,
      url: "http://127.0.0.1:6785/mcp",
      toolNames: [...TOOL_NAMES],
    });
    render(<IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />);
    await screen.findByText("Ready to register");

    const review = screen.getByRole("button", {
      name: "Review registration",
    });
    fireEvent.click(review);

    const confirm = screen.getByRole("button", {
      name: "Confirm registration",
    });
    await waitFor(() => expect(document.activeElement).toBe(confirm));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Review registration" }),
      ),
    );
  });
});

describe("WorkspaceConsole state and source invariants", () => {
  it("keeps audit loading, error, empty, and ready states distinct", () => {
    const { container, rerender } = render(<AuditPanel rows={[]} loading />);
    let panel = container.querySelector(".workspace-audit");
    expect(panel).toHaveAttribute("data-audit-state", "loading");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading audit history",
    );

    rerender(<AuditPanel rows={[]} error="read failed" />);
    panel = container.querySelector(".workspace-audit");
    expect(panel).toHaveAttribute("data-audit-state", "error");
    expect(screen.getByRole("alert")).toHaveTextContent("could not be read");

    rerender(<AuditPanel rows={[]} />);
    panel = container.querySelector(".workspace-audit");
    expect(panel).toHaveAttribute("data-audit-state", "empty");
    expect(screen.getByRole("status")).toHaveTextContent(
      "No audit actions recorded",
    );

    rerender(<AuditPanel rows={[AUDIT_ROW]} />);
    panel = container.querySelector(".workspace-audit");
    expect(panel).toHaveAttribute("data-audit-state", "ready");
    expect(
      screen.getByRole("list", { name: "Audit timeline" }),
    ).toBeInTheDocument();
  });

  it("keeps read failures, empty reads, and unsupported reads distinct", () => {
    const { rerender } = render(
      <ReadState
        outcome={{ status: "ok", data: [], error: null }}
        emptyLabel="No rows."
      >
        {() => <p>Ready rows</p>}
      </ReadState>,
    );
    expect(screen.getByText("No rows.")).toBeInTheDocument();
    expect(screen.queryByText("Ready rows")).toBeNull();

    rerender(
      <ReadState
        outcome={{
          status: "unsupported",
          data: [],
          error: "HTTP 404",
        }}
        emptyLabel="No rows."
      >
        {() => <p>Ready rows</p>}
      </ReadState>,
    );
    expect(
      screen.getByText("This workspace build does not offer this surface."),
    ).toBeInTheDocument();
    expect(screen.getByText("HTTP 404")).toBeInTheDocument();
    expect(screen.queryByText("No rows.")).toBeNull();

    rerender(
      <ReadState
        outcome={{
          status: "server_error",
          data: [],
          error: "HTTP 500",
        }}
        emptyLabel="No rows."
      >
        {() => <p>Ready rows</p>}
      </ReadState>,
    );
    expect(
      screen.getByText("The workspace reported an error for this surface."),
    ).toBeInTheDocument();
    expect(screen.getByText("HTTP 500")).toBeInTheDocument();

    rerender(
      <ReadState
        outcome={{ status: "ok", data: ["one"], error: null }}
        emptyLabel="No rows."
      >
        {() => <p>Ready rows</p>}
      </ReadState>,
    );
    expect(screen.getByText("Ready rows")).toBeInTheDocument();
    expect(screen.queryByText("No rows.")).toBeNull();
  });

  it("keeps integration loading, error, unsupported, empty, and ready states distinct", async () => {
    const deferred = new Promise<never>(() => {});
    installIntegrationApi(vi.fn().mockReturnValue(deferred));
    const loading = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    expect(
      loading.container.querySelector("[data-integration-state]"),
    ).toHaveAttribute("data-integration-state", "loading");
    loading.unmount();

    installIntegrationApi(vi.fn().mockRejectedValue(new Error("broker down")));
    const failure = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(
        failure.container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "error"),
    );
    expect(screen.getByText("Registration failed")).toBeInTheDocument();
    failure.unmount();

    installIntegrationApi({
      available: true,
      url: "http://127.0.0.1:6785/mcp",
      toolNames: [TOOL_NAMES[0]],
    });
    const unsupported = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(
        unsupported.container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "unsupported"),
    );
    expect(
      screen.getByText("Helix Foundry broker contract unsupported"),
    ).toBeInTheDocument();
    unsupported.unmount();

    installIntegrationApi({
      available: true,
      url: "http://127.0.0.1:6785/mcp",
      toolNames: [...TOOL_NAMES],
    });
    const empty = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={null} />,
    );
    await waitFor(() =>
      expect(
        empty.container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "no-session"),
    );
    expect(screen.getByText("No session selected")).toBeInTheDocument();
    empty.unmount();

    const ready = render(
      <IntegrationsPanel baseUrl={BASE_URL} sessionId={SESSION_ID} />,
    );
    await waitFor(() =>
      expect(
        ready.container.querySelector("[data-integration-state]"),
      ).toHaveAttribute("data-integration-state", "ready"),
    );
    expect(screen.getByText("Ready to register")).toBeInTheDocument();
  });

  it("uses token-only WorkspaceConsole CSS and no inline component styles", () => {
    const css = workspaceCss();
    const declarations = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const root = join(
      process.cwd(),
      "src",
      "renderer",
      "src",
      "screens",
      "WorkspaceConsole",
    );
    const components = readdirSync(root)
      .filter((file) => /\.(ts|tsx)$/.test(file))
      .map((file) => [file, readFileSync(join(root, file), "utf8")] as const);

    expect(declarations).toContain("var(--space-");
    expect(declarations).toContain("var(--bg-");
    expect(declarations).toContain("var(--text-");
    expect(declarations).toContain("var(--border");
    expect(declarations).not.toMatch(/#[0-9a-fA-F]{3,8}/);
    expect(declarations).not.toContain("!important");
    expect(css).not.toMatch(/[—–]/);
    for (const [, component] of components) {
      expect(component).not.toContain("style=");
      expect(component).not.toMatch(/[—–]/);
    }
  });
});

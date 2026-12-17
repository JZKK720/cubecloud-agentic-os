// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import AuditPanel from "../src/renderer/src/screens/WorkspaceConsole/AuditPanel";
import WorkspaceConsole from "../src/renderer/src/screens/WorkspaceConsole/WorkspaceConsole";

const AUDIT_ROW = {
  timestamp: "2026-12-13T06:30:00.000Z",
  actionId: "action-1",
  requestId: "request-1",
  action: "governance.resolve",
  target: "session:one",
  result: "success" as const,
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

function auditRow(
  index: number,
  result: "success" | "failure" | "cancelled" = "success",
): {
  timestamp: string;
  actionId: string;
  requestId: string;
  action: string;
  target: string;
  result: "success" | "failure" | "cancelled";
} {
  return {
    timestamp: `2026-12-13T06:${String(index % 60).padStart(2, "0")}:00.000Z`,
    actionId: `action-${index}`,
    requestId: `request-${index}`,
    action: "workspace.lifecycle.start",
    target: `session:${index}`,
    result,
  };
}

function installConsoleApi(
  overrides: Partial<Window["hermesAPI"]> = {},
): {
  auditList: ReturnType<typeof vi.fn>;
  readFile: ReturnType<typeof vi.fn>;
} {
  const auditList = vi.fn().mockResolvedValue({
    ok: true,
    rows: [AUDIT_ROW],
    error: null,
  });
  const readFile = vi.fn();
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      workspaceProbe: vi.fn().mockResolvedValue({
        reachable: true,
        baseUrl: "http://127.0.0.1:6767",
        health: { status: "ok", body: {} },
        info: { version: "0.18.17" },
        stack: null,
        manifest: null,
        manifestRefused: false,
        contractDrift: "unsupported",
        error: null,
        scannedAt: "2026-12-13T00:00:00.000Z",
      }),
      workspaceProbeUrl: vi
        .fn()
        .mockResolvedValue("http://127.0.0.1:6767"),
      workspaceSupervisorStatus: vi.fn().mockResolvedValue(null),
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
        signedIn: false,
        origin: null,
        expiresAt: null,
        scopes: [],
      }),
      workspaceAuditList: auditList,
      readFile,
      openExternal: vi.fn(),
      ...overrides,
    },
  });
  return { auditList, readFile };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("workspace audit timeline UI", () => {
  it("renders correlation, outcome, action, target, and timestamp as text", () => {
    const { container } = render(
      <AuditPanel
        rows={[
          AUDIT_ROW,
          auditRow(2, "failure"),
          auditRow(3, "cancelled"),
        ]}
      />,
    );

    const timeline = screen.getByRole("list", { name: "Audit timeline" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("action-1")).toBeTruthy();
    expect(screen.getByText("request-1")).toBeTruthy();
    expect(screen.getByText("Success")).toBeTruthy();
    expect(screen.getByText("Failure")).toBeTruthy();
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("governance.resolve")).toBeTruthy();
    expect(screen.getByText("session:one")).toBeTruthy();
    expect(
      container.querySelector(`time[datetime="${AUDIT_ROW.timestamp}"]`)
        ?.textContent,
    ).toBe(AUDIT_ROW.timestamp);
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
  });

  it("keeps loading, empty, and read failure states distinct", () => {
    const { rerender, container } = render(
      <AuditPanel rows={[]} loading />,
    );
    expect(screen.getByRole("status").textContent).toMatch(/loading audit/i);
    expect(container.querySelector(".workspace-audit-skeleton")).not.toBeNull();
    expect(screen.queryByRole("list")).toBeNull();

    rerender(<AuditPanel rows={[]} />);
    expect(screen.getByText("No audit actions recorded.")).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(<AuditPanel rows={[]} error="workspace audit read failed" />);
    expect(screen.getByRole("alert").textContent).toMatch(
      /could not be read/i,
    );
    expect(screen.queryByText("workspace audit read failed")).toBeNull();
    expect(screen.queryByText("No audit actions recorded.")).toBeNull();
  });

  it("renders at most 100 newest rows", () => {
    const rows = Array.from({ length: 125 }, (_, index) => auditRow(index));
    render(<AuditPanel rows={rows} />);

    const timeline = screen.getByRole("list", { name: "Audit timeline" });
    expect(within(timeline).getAllByRole("listitem")).toHaveLength(100);
    expect(screen.getByText("action-99")).toBeTruthy();
    expect(screen.queryByText("action-100")).toBeNull();
  });

  it("renders only the audit allowlist and never raw row JSON", () => {
    const row = {
      ...AUDIT_ROW,
      accessToken: "super-secret-token",
      path: "C:\\private\\workspace-actions.jsonl",
      details: { authorization: "Bearer super-secret-token" },
    };
    const { container } = render(<AuditPanel rows={[row]} />);
    const text = container.textContent ?? "";

    expect(text).toContain("action-1");
    expect(text).not.toContain("super-secret-token");
    expect(text).not.toContain("workspace-actions.jsonl");
    expect(text).not.toContain(JSON.stringify(row));
    expect(container.querySelector('[title*="request-1"]')).toBeNull();
    expect(container.querySelector('[aria-hidden="true"] code')).toBeNull();
  });

  it("shows the audit skeleton even while the console's other reads load", () => {
    const pending = new Promise<never>(() => {});
    const auditList = vi.fn().mockReturnValue(pending);
    const { readFile } = installConsoleApi({
      workspaceProbe: vi.fn().mockReturnValue(pending),
      workspaceAuditList: auditList,
    });
    render(React.createElement(WorkspaceConsole));

    fireEvent.click(screen.getByRole("button", { name: "Audit" }));

    expect(screen.getByRole("status").textContent).toMatch(/loading audit/i);
    expect(auditList).toHaveBeenCalledWith(100);
    expect(readFile).not.toHaveBeenCalled();
  });

  it("loads audit through the dedicated IPC and uses no direct file API", async () => {
    const { auditList, readFile } = installConsoleApi();
    render(React.createElement(WorkspaceConsole));

    fireEvent.click(screen.getByRole("button", { name: "Audit" }));
    expect(await screen.findByText("request-1")).toBeTruthy();
    expect(auditList).toHaveBeenCalledWith(100);
    expect(readFile).not.toHaveBeenCalled();
  });

  it("keeps loaded audit rows mounted while a reload is deferred", async () => {
    const { auditList } = installConsoleApi();
    render(React.createElement(WorkspaceConsole));

    fireEvent.click(screen.getByRole("button", { name: "Audit" }));
    expect(await screen.findByText("request-1")).toBeTruthy();
    const gate = deferred<{
      ok: boolean;
      rows: typeof AUDIT_ROW[];
      error: null;
    }>();
    auditList.mockReturnValueOnce(gate.promise);

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(2));

    expect(screen.getByText("request-1")).toBeInTheDocument();
    expect(
      screen.queryByText("Loading audit history"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status").textContent).toMatch(/refreshing/i);

    await act(async () => {
      gate.resolve({ ok: true, rows: [AUDIT_ROW], error: null });
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-workspace-refreshing="true"]'),
      ).toBeNull(),
    );
  });

  it("keeps an audit read warning mounted while a reload is deferred", async () => {
    const auditList = vi.fn().mockResolvedValue({
      ok: false,
      rows: [],
      error: "workspace audit read failed",
    });
    installConsoleApi({ workspaceAuditList: auditList });
    render(React.createElement(WorkspaceConsole));
    fireEvent.click(screen.getByRole("button", { name: "Audit" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /could not be read/i,
    );
    const gate = deferred<{
      ok: boolean;
      rows: [];
      error: string;
    }>();
    auditList.mockReturnValueOnce(gate.promise);

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(auditList).toHaveBeenCalledTimes(2));

    expect(screen.getByRole("alert").textContent).toMatch(
      /could not be read/i,
    );
    expect(screen.getByRole("status").textContent).toMatch(/refreshing/i);

    await act(async () => {
      gate.resolve({
        ok: false,
        rows: [],
        error: "workspace audit read failed",
      });
    });
    await waitFor(() =>
      expect(
        document.querySelector('[data-workspace-refreshing="true"]'),
      ).toBeNull(),
    );
  });

  it("maps a failed audit read to the panel error state", async () => {
    installConsoleApi({
      workspaceAuditList: vi.fn().mockResolvedValue({
        ok: false,
        rows: [],
        error: "workspace audit read failed",
      }),
    });
    render(React.createElement(WorkspaceConsole));

    fireEvent.click(screen.getByRole("button", { name: "Audit" }));

    expect((await screen.findByRole("alert")).textContent).toMatch(
      /could not be read/i,
    );
    expect(screen.queryByText("workspace audit read failed")).toBeNull();
    expect(screen.queryByText("No audit actions recorded.")).toBeNull();
  });

  it("keeps the audit panel token-based, narrow, and free of inline styles", () => {
    const root = join(process.cwd(), "src", "renderer", "src");
    const component = readFileSync(
      join(root, "screens", "WorkspaceConsole", "AuditPanel.tsx"),
      "utf8",
    );
    const css = readFileSync(join(root, "assets", "main.css"), "utf8");
    const auditCss = css.slice(
      css.indexOf("/* Workspace audit timeline */"),
      css.indexOf("/* OfficeCLI"),
    );

    expect(component).not.toMatch(/JSON\.stringify|readFile|readWorkspaceAudit|title=/);
    expect(component).not.toContain("style=");
    expect(component).not.toMatch(/\u2014|\u2013|#[0-9a-fA-F]{3,8}/);
    expect(auditCss).toContain("@container workspace-audit (max-width: 30rem)");
    expect(auditCss).toContain("var(--space-");
    expect(auditCss).not.toContain("style=");
    expect(auditCss).not.toMatch(/\u2014|\u2013|#[0-9a-fA-F]{3,8}/);
  });
});

// Task 10: the ownership ledger explains authority without exposing controls.

import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      typeof options?.defaultValue === "string"
        ? options.defaultValue
        : (key.split(".").pop() ?? key),
    locale: "en",
    setLocale: () => {},
  }),
}));

import OwnershipLedger from "../src/renderer/src/screens/WorkspaceConsole/OwnershipLedger";

const MANIFEST: WorkspaceControlManifest = {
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
    owner: "docker-compose",
    mode: "external-attach",
    compose_project: "cubecloud-agent-full",
    adoptable: true,
  },
  contract: {
    openapi_version: "3.1.0",
    openapi_hash: "sha256:test",
    operation_count: 1,
  },
  capabilities: [],
};

describe("OwnershipLedger", () => {
  it("shows source ownership and does not present attach-only control as editable", () => {
    render(React.createElement(OwnershipLedger, { manifest: MANIFEST }));

    expect(
      screen.getByRole("heading", { name: "Ownership Ledger" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("table", { name: "Ownership Ledger" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("row", { name: /Sessions and transcripts/i }),
    ).toBeTruthy();

    const sessions = screen.getByRole("row", {
      name: /Sessions and transcripts/i,
    });
    expect(within(sessions).getByText("6767")).toBeTruthy();
    expect(within(sessions).getByText("Read only")).toBeTruthy();

    expect(
      screen.getByRole("row", { name: /Agents and runners/i }),
    ).toHaveTextContent("Read and promote by approval");
    expect(
      screen.getByRole("row", { name: /Models and providers/i }),
    ).toHaveTextContent("Foundry/Hermes");
    expect(
      screen.getByRole("row", { name: /Models and providers/i }),
    ).toHaveTextContent("Configurable");
    expect(screen.getByRole("row", { name: /Helix ontology/i })).toBeTruthy();
    expect(screen.getByRole("row", { name: /Lifecycle/i })).toHaveTextContent(
      "docker-compose",
    );
    expect(screen.getByRole("row", { name: /Lifecycle/i })).toHaveTextContent(
      "Adoption-gated",
    );
    expect(
      screen.queryByRole("button", { name: /start workspace/i }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /stop workspace/i }),
    ).toBeNull();
  });

  it("preserves a responsive table structure at 320px without inline styling", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 320,
    });

    const { container } = render(
      React.createElement(OwnershipLedger, { manifest: MANIFEST }),
    );
    const ledger = container.querySelector(".workspace-control-ledger");
    const table = screen.getByRole("table", { name: "Ownership Ledger" });
    const rows = table.querySelectorAll("tbody .workspace-control-ledger-row");

    expect(ledger).toBeTruthy();
    expect(table).toHaveClass("workspace-control-ledger-table");
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row).toHaveClass("workspace-control-ledger-row");
      const values = row.querySelectorAll(
        ".workspace-control-ledger-value[data-label]",
      );
      expect(values).toHaveLength(3);
    }
    expect(container.querySelectorAll("[style]")).toHaveLength(0);
    expect(container.querySelector(".workspace-console-card")).toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";
import { loadOperatorPosture } from "./operatorPosture";

function installApi(overrides: Record<string, unknown> = {}) {
  const api = {
    listRuntimeProviders: vi.fn().mockResolvedValue([
      { available: true, definition: { displayName: "Hermes", id: "hermes" } },
      {
        available: false,
        definition: { displayName: "Raven", id: "raven" },
      },
    ]),
    plansList: vi.fn().mockResolvedValue([
      { dispatchedAt: "2026-12-20T10:00:00Z" },
      { dispatchedAt: null },
    ]),
    listSwarmAgents: vi.fn().mockResolvedValue([
      { status: "running" },
      { status: "done" },
    ]),
    listMcpServers: vi.fn().mockResolvedValue([
      { enabled: true },
      { enabled: false },
    ]),
    approvalList: vi.fn().mockResolvedValue([{ id: "a1" }]),
    ...overrides,
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("loadOperatorPosture", () => {
  it("summarises the console's live posture from the existing IPC surfaces", async () => {
    installApi();
    const posture = await loadOperatorPosture("default");
    expect(posture).toMatchObject({
      runtimesReady: 1,
      runtimesTotal: 2,
      plansActive: 1,
      swarmActive: 1,
      mcpServers: 2,
      mcpEnabled: 1,
      approvalsPending: 1,
      loaded: true,
    });
  });

  it("never rejects when a source fails, and reports only what it could read", async () => {
    installApi({
      listRuntimeProviders: vi.fn().mockRejectedValue(new Error("boom")),
      plansList: vi.fn().mockRejectedValue(new Error("boom")),
      listSwarmAgents: vi.fn().mockRejectedValue(new Error("boom")),
      listMcpServers: vi.fn().mockRejectedValue(new Error("boom")),
      approvalList: vi.fn().mockRejectedValue(new Error("boom")),
    });
    await expect(loadOperatorPosture("default")).resolves.toMatchObject({
      loaded: false,
      runtimesReady: 0,
      runtimesTotal: 0,
    });
  });
});

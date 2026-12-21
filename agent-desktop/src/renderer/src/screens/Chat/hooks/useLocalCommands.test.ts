import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import { useLocalCommands } from "./useLocalCommands";

function installApi(overrides: Record<string, unknown> = {}) {
  const api = {
    listRuntimeProviders: vi.fn().mockResolvedValue([
      { available: true, definition: { displayName: "Hermes", id: "hermes" } },
    ]),
    plansList: vi
      .fn()
      .mockResolvedValue([{ title: "Plan A", dispatchedAt: null }]),
    listSwarmAgents: vi
      .fn()
      .mockResolvedValue([
        { id: "agent-1", status: "running", message: "Do X" },
      ]),
    listMcpServers: vi.fn().mockResolvedValue([{ enabled: true }]),
    approvalList: vi.fn().mockResolvedValue([]),
    foundryWorkspaces: vi.fn().mockResolvedValue({
      ok: true,
      owner: "owner-1",
      workspaces: [{ workspaceId: "ws-1", role: "editor" }],
    }),
    listAcpAgents: vi.fn().mockResolvedValue({
      desktop: [{ name: "Raven", command: "raven acp" }],
      cubecloud: [],
    }),
    ...overrides,
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

function setup(profile = "default") {
  const addAgentMessage = vi.fn();
  const api = installApi();
  const { result } = renderHook(() =>
    useLocalCommands({
      profile,
      usage: null,
      setFastMode: vi.fn(),
      onNewChat: vi.fn(),
      onClear: vi.fn(),
      addAgentMessage,
    }),
  );
  return { result, addAgentMessage, api };
}

describe("operator slash commands", () => {
  it("reports the console posture for /console", async () => {
    const { result, addAgentMessage } = setup();
    await act(async () => {
      await result.current.executeLocal("/console");
    });
    expect(addAgentMessage).toHaveBeenCalled();
    expect(addAgentMessage.mock.calls[0][0]).toContain(
      "**Foundry Console Posture**",
    );
    expect(addAgentMessage.mock.calls[0][0]).toContain("Runtimes");
  });

  it("lists runtime lanes for /runtimes", async () => {
    const { result, addAgentMessage } = setup();
    await act(async () => {
      await result.current.executeLocal("/runtimes");
    });
    const msg = addAgentMessage.mock.calls[0][0];
    expect(msg).toContain("Hermes");
    expect(msg).toContain("available");
  });

  it("lists workspaces for /workspaces", async () => {
    const { result, addAgentMessage } = setup();
    await act(async () => {
      await result.current.executeLocal("/workspaces");
    });
    const msg = addAgentMessage.mock.calls[0][0];
    expect(msg).toContain("ws-1");
    expect(msg).toContain("owner-1");
  });

  it("lists ACP agents for /agents", async () => {
    const { result, addAgentMessage } = setup();
    await act(async () => {
      await result.current.executeLocal("/agents");
    });
    const msg = addAgentMessage.mock.calls[0][0];
    expect(msg).toContain("Raven");
    expect(msg).toContain("raven acp");
  });
});

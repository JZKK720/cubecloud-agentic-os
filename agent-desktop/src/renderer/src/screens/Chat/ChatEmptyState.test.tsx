import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
    locale: "en",
    setLocale: () => {},
  }),
}));

vi.mock("../../assets/cubecloud-mark.svg", () => ({ default: "mark.svg" }));

import { ChatEmptyState } from "./ChatEmptyState";

function installApi() {
  const api = {
    listRuntimeProviders: vi.fn().mockResolvedValue([
      { available: true, definition: { displayName: "Hermes", id: "hermes" } },
    ]),
    plansList: vi
      .fn()
      .mockResolvedValue([{ dispatchedAt: "2026-12-20T10:00:00Z" }]),
    listSwarmAgents: vi.fn().mockResolvedValue([{ status: "running" }]),
    listMcpServers: vi.fn().mockResolvedValue([{ enabled: true }]),
    approvalList: vi.fn().mockResolvedValue([]),
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("ChatEmptyState (operator assistant)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("frames the surface as the Foundry operator assistant, not general chat", async () => {
    installApi();
    render(<ChatEmptyState onSelectSuggestion={vi.fn()} profile="default" />);
    expect(screen.getByText("chat.operatorTitle")).toBeInTheDocument();
    expect(screen.getByText("chat.operatorHint")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("chat-operator-posture")).toBeInTheDocument(),
    );
    const posture =
      screen.getByTestId("chat-operator-posture").textContent ?? "";
    expect(posture).toContain('"runtimes":1');
    expect(posture).toContain('"plans":1');
    expect(posture).toContain('"swarm":1');
    expect(posture).toContain('"mcp":1');
  });

  it("offers operator briefs that drop a control-plane prompt into the composer", async () => {
    installApi();
    const onSelect = vi.fn();
    render(<ChatEmptyState onSelectSuggestion={onSelect} profile="default" />);
    // Let the posture effect settle before interacting so the state update
    // is not left pending past the assertion.
    await waitFor(() =>
      expect(screen.getByTestId("chat-operator-posture")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText("chat.operatorBrief.runtime"));
    expect(onSelect).toHaveBeenCalledWith(
      "chat.operatorBrief.runtimePrompt",
    );
  });
});

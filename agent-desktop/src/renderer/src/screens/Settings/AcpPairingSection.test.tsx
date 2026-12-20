import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import AcpPairingSection from "./AcpPairingSection";

function installApi(overrides: Record<string, unknown> = {}) {
  const api = {
    listAcpAgents: vi.fn().mockResolvedValue({
      desktop: [{ name: "Raven", command: "raven acp" }],
      cubecloud: [{ name: "Hermes", command: "hermes acp --accept-hooks" }],
    }),
    saveAcpAgents: vi.fn().mockResolvedValue({ ok: true }),
    mutateCubecloudAcpAgent: vi.fn().mockResolvedValue({ ok: true }),
    ...overrides,
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });
  return api;
}

describe("AcpPairingSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the desktop-editable list and the cubecloud read-only list", async () => {
    installApi();
    render(<AcpPairingSection profile="default" />);
    await waitFor(() => expect(screen.getByText("Raven")).toBeInTheDocument());
    expect(screen.getByText("Hermes")).toBeInTheDocument();
    expect(screen.getByTestId("acp-pairing-section")).toBeInTheDocument();
  });

  it("adds a cubecloud agent through its own CLI bridge (mutateCubecloudAcpAgent)", async () => {
    const api = installApi();
    render(<AcpPairingSection profile="default" />);
    await waitFor(() => expect(api.listAcpAgents).toHaveBeenCalled());
    // The cubecloud block renders its own inputs; the second pair of placeholders.
    const names = screen.getAllByPlaceholderText("settings.acpPairing.namePlaceholder");
    const commands = screen.getAllByPlaceholderText("settings.acpPairing.commandPlaceholder");
    fireEvent.change(names[1], { target: { value: "Goose" } });
    fireEvent.change(commands[1], { target: { value: "goose acp" } });
    const adds = screen.getAllByText("settings.acpPairing.add");
    fireEvent.click(adds[1]);
    await waitFor(() =>
      expect(api.mutateCubecloudAcpAgent).toHaveBeenCalledWith("add", {
        name: "Goose",
        command: "goose acp",
      }),
    );
  });

  it("adds an agent via saveAcpAgents", async () => {
    const api = installApi();
    render(<AcpPairingSection profile="default" />);
    await waitFor(() => expect(api.listAcpAgents).toHaveBeenCalled());

    fireEvent.change(screen.getAllByPlaceholderText("settings.acpPairing.namePlaceholder")[0], {
      target: { value: "Codex" },
    });
    fireEvent.change(screen.getAllByPlaceholderText("settings.acpPairing.commandPlaceholder")[0], {
      target: { value: "codex acp" },
    });
    fireEvent.click(screen.getAllByText("settings.acpPairing.add")[0]);

    await waitFor(() =>
      expect(api.saveAcpAgents).toHaveBeenCalledWith(
        [
          { name: "Raven", command: "raven acp" },
          { name: "Codex", command: "codex acp" },
        ],
        "default",
      ),
    );
  });
});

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

  it("adds an agent via saveAcpAgents", async () => {
    const api = installApi();
    render(<AcpPairingSection profile="default" />);
    await waitFor(() => expect(api.listAcpAgents).toHaveBeenCalled());

    fireEvent.change(screen.getByPlaceholderText("settings.acpPairing.namePlaceholder"), {
      target: { value: "Codex" },
    });
    fireEvent.change(screen.getByPlaceholderText("settings.acpPairing.commandPlaceholder"), {
      target: { value: "codex acp" },
    });
    fireEvent.click(screen.getByText("settings.acpPairing.add"));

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

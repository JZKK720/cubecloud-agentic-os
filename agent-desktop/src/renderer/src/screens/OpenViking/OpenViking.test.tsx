import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t as translate } from "../../../../shared/i18n";

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) => translate(key, "en"),
    locale: "en",
    setLocale: () => {},
  }),
}));

import OpenViking from "./OpenViking";

const PROBE = {
  reachable: true,
  baseUrl: "http://127.0.0.1:1933",
  sessionCount: 0,
  authNote: null,
  error: null,
  scannedAt: "2026-12-19T00:00:00.000Z",
};

function installApi(overrides: Record<string, unknown> = {}): {
  configRead: ReturnType<typeof vi.fn>;
  configSave: ReturnType<typeof vi.fn>;
  probe: ReturnType<typeof vi.fn>;
  mcpStatus: ReturnType<typeof vi.fn>;
} {
  const configRead = vi.fn().mockResolvedValue({
    baseUrl: "http://127.0.0.1:1933",
    apiKeyConfigured: true,
  });
  const configSave = vi.fn().mockResolvedValue({
    ok: true,
    config: { baseUrl: "http://127.0.0.1:1933", apiKeyConfigured: true },
  });
  const probe = vi.fn().mockResolvedValue(PROBE);
  const mcpStatus = vi.fn().mockResolvedValue({
    available: true,
    url: "http://127.0.0.1:6787/mcp",
    toolNames: [
      "openviking_search",
      "openviking_list",
      "openviking_read",
      "openviking_health",
    ],
  });
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: {
      openvikingConfigRead: configRead,
      openvikingConfigSave: configSave,
      openvikingConfigProbe: probe,
      workspaceOpenvikingMcpStatus: mcpStatus,
      ...overrides,
    },
  });
  return { configRead, configSave, probe, mcpStatus };
}

describe("OpenViking operator pane", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the configured endpoint, probe result and MCP broker status", async () => {
    const api = installApi();
    render(<OpenViking />);

    expect(
      await screen.findByRole("heading", { name: "OpenViking" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByDisplayValue("http://127.0.0.1:1933")).toBeInTheDocument();
    });
    expect(api.probe).toHaveBeenCalled();
    expect(
      await screen.findByText(/Reachable/),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("http://127.0.0.1:6787/mcp"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/openviking_search, openviking_list/),
    ).toBeInTheDocument();
  });

  it("saves a new connection and re-probes", async () => {
    const api = installApi();
    render(<OpenViking />);
    const urlInput = (await screen.findByDisplayValue(
      "http://127.0.0.1:1933",
    )) as HTMLInputElement;

    fireEvent.change(urlInput, {
      target: { value: "http://openviking.local:1933" },
    });
    const keyInput = screen.getByLabelText("User API key");
    fireEvent.change(keyInput, { target: { value: "secret-key" } });
    fireEvent.click(
      screen.getByRole("button", { name: /OpenViking connection|Save/i }),
    );

    await waitFor(() => {
      expect(api.configSave).toHaveBeenCalledWith({
        baseUrl: "http://openviking.local:1933",
        apiKey: "secret-key",
      });
    });
  });

  it("rejects a non-origin URL without calling save", async () => {
    const api = installApi();
    render(<OpenViking />);
    const urlInput = (await screen.findByDisplayValue(
      "http://127.0.0.1:1933",
    )) as HTMLInputElement;

    fireEvent.change(urlInput, {
      target: { value: "http://127.0.0.1:1933/viking/path" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Save/i }),
    );

    expect(api.configSave).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/Enter a valid http\(s\) URL/),
    ).toBeInTheDocument();
  });

  it("reports the broker as unavailable when the probe fails", async () => {
    installApi({
      workspaceOpenvikingMcpStatus: vi.fn().mockRejectedValue(new Error("boom")),
    });
    render(<OpenViking />);

    expect(
      await screen.findByText(/OpenViking broker status unavailable/),
    ).toBeInTheDocument();
  });
});

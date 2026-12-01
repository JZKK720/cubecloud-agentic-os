import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../components/useI18n", () => {
  const messages: Record<string, string> = {
    "runtime.xerjPane.title": "Localized Xerj",
    "runtime.xerjPane.summary":
      "Configure and verify the managed search service.",
    "runtime.xerjPane.lastScan": "Last scan: {{value}}",
    "runtime.xerjPane.never": "Never",
    "runtime.xerjPane.connectionBadge": "Connection: {{status}}",
    "runtime.xerjPane.connection": "Connection",
    "runtime.xerjPane.loading": "Loading connection settings...",
    "runtime.xerjPane.baseUrl": "Base URL",
    "runtime.xerjPane.baseUrlPlaceholder": "http://127.0.0.1:9200",
    "runtime.xerjPane.authorizationHeader": "Authorization header",
    "runtime.xerjPane.authorizationPlaceholder":
      "Enter a replacement value",
    "runtime.xerjPane.authConfigured":
      "A saved value is configured. Leave this empty to preserve it.",
    "runtime.xerjPane.authMissing": "No saved authorization.",
    "runtime.xerjPane.clearAuthorization": "Clear saved authorization",
    "runtime.xerjPane.saveConnection": "Save connection",
    "runtime.xerjPane.saving": "Saving...",
    "runtime.xerjPane.testConnection": "Test connection",
    "runtime.xerjPane.testing": "Testing...",
    "runtime.xerjPane.testingStatus": "Testing",
    "runtime.xerjPane.reachable": "Reachable",
    "runtime.xerjPane.unreachable": "Unreachable",
    "runtime.xerjPane.notTested": "Not tested",
    "runtime.xerjPane.connectionTest": "Connection test",
    "runtime.xerjPane.noTest": "No connection test has run yet.",
    "runtime.xerjPane.version": "Version",
    "runtime.xerjPane.clusterStatus": "Cluster status",
    "runtime.xerjPane.indexCount": "Index count",
    "runtime.xerjPane.authorization": "Authorization",
    "runtime.xerjPane.unavailableValue": "Unavailable",
    "runtime.xerjPane.noAuthorizationLimit":
      "No authorization limitation reported.",
    "runtime.xerjPane.mcpRegistration": "MCP registration",
    "runtime.xerjPane.mcpDescription":
      "Install or refresh the local XERJ MCP entry using the saved connection settings.",
    "runtime.xerjPane.installMcp": "Install / re-register MCP",
    "runtime.xerjPane.installing": "Installing...",
    "runtime.xerjPane.openMcp": "Open MCP screen",
    "runtime.xerjPane.invalidBaseUrl":
      "Base URL must be an http(s) origin without credentials, path, query, or fragment.",
    "runtime.xerjPane.loadError":
      "Unable to load XERJ connection settings: {{detail}}",
    "runtime.xerjPane.saveErrorFallback":
      "Unable to save XERJ connection settings.",
    "runtime.xerjPane.saveError":
      "Unable to save XERJ connection settings: {{detail}}",
    "runtime.xerjPane.saveSuccess": "Connection settings saved.",
    "runtime.xerjPane.clearErrorFallback":
      "Unable to clear the saved authorization.",
    "runtime.xerjPane.clearError":
      "Unable to clear the saved authorization: {{detail}}",
    "runtime.xerjPane.clearSuccess": "Saved authorization cleared.",
    "runtime.xerjPane.testError":
      "Unable to test the XERJ connection: {{detail}}",
    "runtime.xerjPane.installErrorFallback":
      "Unable to install or re-register XERJ MCP.",
    "runtime.xerjPane.installError":
      "Unable to install or re-register XERJ MCP: {{detail}}",
    "runtime.xerjPane.installSuccess":
      "XERJ MCP installed or re-registered.",
  };
  const t = (key: string, options?: Record<string, unknown>): string => {
    return Object.entries(options ?? {}).reduce(
      (message, [name, value]) =>
        message.replaceAll(`{{${name}}}`, String(value)),
      messages[key] ?? key,
    );
  };

  return {
    useI18n: () => ({
      locale: "en",
      setLocale: () => {},
      t,
    }),
  };
});

import Xerj from "./Xerj";

type XerjApiMocks = {
  xerjConfigRead: ReturnType<typeof vi.fn>;
  xerjConfigSave: ReturnType<typeof vi.fn>;
  xerjProbe: ReturnType<typeof vi.fn>;
  xerjProbeConfigured: ReturnType<typeof vi.fn>;
  registerXerjMcp: ReturnType<typeof vi.fn>;
};

const DEFAULT_CONFIG = {
  baseUrl: "http://127.0.0.1:9200",
  authConfigured: false,
};

function installXerjApi(
  overrides: Partial<XerjApiMocks> = {},
): XerjApiMocks {
  const api: XerjApiMocks = {
    xerjConfigRead:
      overrides.xerjConfigRead ?? vi.fn().mockResolvedValue(DEFAULT_CONFIG),
    xerjConfigSave:
      overrides.xerjConfigSave ??
      vi.fn().mockResolvedValue({
        ok: true,
        config: DEFAULT_CONFIG,
      }),
    xerjProbe: overrides.xerjProbe ?? vi.fn(),
    xerjProbeConfigured:
      overrides.xerjProbeConfigured ??
      vi.fn().mockResolvedValue({
        reachable: true,
        baseUrl: DEFAULT_CONFIG.baseUrl,
        version: null,
        clusterStatus: null,
        indexCount: null,
        authNote: null,
        error: null,
        scannedAt: "2026-12-01T12:00:00.000Z",
      }),
    registerXerjMcp:
      overrides.registerXerjMcp ?? vi.fn().mockResolvedValue({ ok: true }),
  };

  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });

  return api;
}

async function renderLoadedXerj(): Promise<void> {
  render(<Xerj />);
  await screen.findByLabelText("Base URL");
}

describe("Xerj operator pane", () => {
  it("renders localized pane copy", async () => {
    installXerjApi();

    render(<Xerj />);

    expect(await screen.findByText("Localized Xerj")).toBeInTheDocument();
  });

  it("loads public config without rendering the saved authorization value", async () => {
    const existingSecret = "ApiKey existing-secret-value";
    installXerjApi({
      xerjConfigRead: vi.fn().mockResolvedValue({
        baseUrl: "https://xerj.example.test:9443",
        authConfigured: true,
        authHeader: existingSecret,
      }),
    });

    const { container } = render(<Xerj />);

    await waitFor(() => {
      expect(screen.getByLabelText("Base URL")).toHaveValue(
        "https://xerj.example.test:9443",
      );
    });

    const authInput = screen.getByLabelText("Authorization header");
    expect(authInput).toHaveAttribute("type", "password");
    expect(authInput).toHaveValue("");
    expect(screen.getByText(/saved value is configured/i)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(existingSecret);
  });

  it("shows loading and then the empty inventory state", async () => {
    let resolveRead:
      | ((config: typeof DEFAULT_CONFIG) => void)
      | undefined;
    installXerjApi({
      xerjConfigRead: vi.fn().mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRead = resolve;
          }),
      ),
    });

    render(<Xerj />);
    expect(
      screen.getByText("Loading connection settings..."),
    ).toBeInTheDocument();

    await act(async () => {
      resolveRead?.(DEFAULT_CONFIG);
    });

    expect(
      await screen.findByText("No connection test has run yet."),
    ).toBeInTheDocument();
  });

  it("renders a read error without exposing a secret", async () => {
    installXerjApi({
      xerjConfigRead: vi.fn().mockRejectedValue(new Error("config unavailable")),
    });

    render(<Xerj />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to load XERJ connection settings: config unavailable",
    );
  });

  it.each([
    "ftp://127.0.0.1:9200",
    "https://xerj.example.test/search",
    "https://xerj.example.test?tenant=one",
    "https://user:secret@xerj.example.test",
  ])("rejects a non-origin base URL before saving: %s", async (baseUrl) => {
    const api = installXerjApi();
    await renderLoadedXerj();

    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: baseUrl },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Base URL must be an http(s) origin without credentials, path, query, or fragment.",
    );
    expect(api.xerjConfigSave).not.toHaveBeenCalled();
  });

  it("saves a normalized origin and a newly entered masked auth value", async () => {
    const authHeader = "ApiKey replacement-secret";
    const save = vi.fn().mockResolvedValue({
      ok: true,
      config: {
        baseUrl: "https://xerj.example.test:9443",
        authConfigured: true,
      },
    });
    installXerjApi({ xerjConfigSave: save });
    const { container } = render(<Xerj />);
    await screen.findByLabelText("Base URL");

    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://xerj.example.test:9443/" },
    });
    fireEvent.change(screen.getByLabelText("Authorization header"), {
      target: { value: authHeader },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({
        baseUrl: "https://xerj.example.test:9443",
        authHeader,
      });
    });
    expect(screen.getByLabelText("Authorization header")).toHaveValue("");
    expect(container).not.toHaveTextContent(authHeader);
  });

  it("shows an origin-change save error and does not register MCP", async () => {
    const originChangeError =
      "XERJ authorization header must be explicitly replaced or cleared when the base origin changes";
    const save = vi.fn().mockResolvedValue({
      ok: false,
      error: originChangeError,
    });
    const api = installXerjApi({
      xerjConfigRead: vi.fn().mockResolvedValue({
        baseUrl: "https://xerj.example.test:9443",
        authConfigured: true,
      }),
      xerjConfigSave: save,
    });
    await renderLoadedXerj();

    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://search.example.test:9555" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({
        baseUrl: "https://search.example.test:9555",
      });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(originChangeError);
    expect(api.registerXerjMcp).not.toHaveBeenCalled();
  });

  it("clears saved auth only through the explicit clear action", async () => {
    const save = vi.fn().mockResolvedValue({
      ok: true,
      config: {
        baseUrl: DEFAULT_CONFIG.baseUrl,
        authConfigured: false,
      },
    });
    installXerjApi({
      xerjConfigRead: vi.fn().mockResolvedValue({
        baseUrl: DEFAULT_CONFIG.baseUrl,
        authConfigured: true,
      }),
      xerjConfigSave: save,
    });
    await renderLoadedXerj();

    fireEvent.click(
      screen.getByRole("button", { name: "Clear saved authorization" }),
    );

    await waitFor(() => {
      expect(save).toHaveBeenCalledWith({ clearAuth: true });
    });
    expect(screen.getByText(/no saved authorization/i)).toBeInTheDocument();
  });

  it("tests saved-auth mode through the configured probe without sending a secret", async () => {
    const probe = vi.fn().mockResolvedValue({
      reachable: true,
      baseUrl: "https://xerj.example.test",
      version: "8.15.2",
      clusterStatus: "green",
      indexCount: 7,
      authNote: "Inventory returned with authorization.",
      error: null,
      scannedAt: "2026-12-01T12:34:56.000Z",
    });
    const api = installXerjApi({
      xerjConfigRead: vi.fn().mockResolvedValue({
        baseUrl: "https://xerj.example.test",
        authConfigured: true,
      }),
      xerjProbeConfigured: probe,
    });
    await renderLoadedXerj();

    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(probe.mock.calls).toEqual([["https://xerj.example.test"]]);
    });
    expect(probe.mock.calls[0]).not.toContainEqual(
      expect.objectContaining({ authHeader: expect.anything() }),
    );
    expect(api.xerjProbe).not.toHaveBeenCalled();
    expect(screen.getByText("Reachable")).toBeInTheDocument();
    expect(screen.getByText("8.15.2")).toBeInTheDocument();
    expect(screen.getByText("green")).toBeInTheDocument();
    expect(screen.getByText("7")).toBeInTheDocument();
    expect(
      screen.getByText("Inventory returned with authorization."),
    ).toBeInTheDocument();
    expect(screen.getByText(/2026-12-01/)).toBeInTheDocument();
  });

  it("passes only an entered replacement to the configured probe", async () => {
    const probe = vi.fn().mockResolvedValue({
      reachable: false,
      baseUrl: "http://127.0.0.1:9201",
      version: null,
      clusterStatus: null,
      indexCount: null,
      authNote: null,
      error: "Connection refused",
      scannedAt: "2026-12-01T12:00:00.000Z",
    });
    const api = installXerjApi({
      xerjConfigRead: vi.fn().mockResolvedValue({
        baseUrl: "http://127.0.0.1:9201",
        authConfigured: false,
      }),
      xerjProbeConfigured: probe,
    });
    await renderLoadedXerj();

    fireEvent.change(screen.getByLabelText("Authorization header"), {
      target: { value: "Bearer temporary-value" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));

    await waitFor(() => {
      expect(probe.mock.calls).toEqual([
        [
          "http://127.0.0.1:9201",
          {
            authHeader: "Bearer temporary-value",
          },
        ],
      ]);
    });
    expect(api.xerjProbe).not.toHaveBeenCalled();
    expect(screen.getByText("Unreachable")).toBeInTheDocument();
    expect(screen.getByText("Connection refused")).toBeInTheDocument();
  });

  it("installs the MCP entry and opens the MCP pane", async () => {
    const registerXerjMcp = vi.fn().mockResolvedValue({ ok: true });
    const onOpenMcp = vi.fn();
    installXerjApi({ registerXerjMcp });
    render(<Xerj onOpenMcp={onOpenMcp} />);
    await screen.findByLabelText("Base URL");

    fireEvent.click(
      screen.getByRole("button", { name: "Install / re-register MCP" }),
    );
    await waitFor(() => {
      expect(registerXerjMcp).toHaveBeenCalledWith();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open MCP screen" }));
    expect(onOpenMcp).toHaveBeenCalledOnce();
  });
});

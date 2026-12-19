// @vitest-environment jsdom
//
// Tools screen — OpenViking status truthfulness.
//
// Regression target: the Tools screen's initial load called BOTH
// `openvikingConfigProbe()` (config-aware: URL + saved API key) and, inside
// `loadWorkspace()`'s tail, the keyless `openvikingProbe()` with no
// arguments. The keyless probe always reports `authNote` ("needs valid
// credentials") whenever the server is up and the key isn't supplied, and it
// ran LAST (after four awaited calls), overwriting the config-aware result.
// The operator consequently saw a false "needs API key" warning on a
// correctly-configured OpenViking.

import { render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/renderer/src/components/useI18n", () => ({
  useI18n: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key.split(".").pop() ?? key,
    locale: "en",
    setLocale: () => {},
  }),
}));

import Tools from "../src/renderer/src/screens/Tools/Tools";

const AUTH_NOTE =
  "Reachable but the session inventory needs valid credentials (API key) — set one in the OpenViking panel config.";

function installApi(overrides: Record<string, unknown> = {}): {
  configProbe: ReturnType<typeof vi.fn>;
  keylessProbe: ReturnType<typeof vi.fn>;
} {
  const configProbe = vi.fn().mockResolvedValue({
    reachable: true,
    baseUrl: "http://host.docker.internal:1933",
    sessionCount: 0,
    authNote: null,
    error: null,
    scannedAt: "2026-12-19T00:00:00.000Z",
  });
  const keylessProbe = vi.fn().mockResolvedValue({
    reachable: true,
    baseUrl: "http://host.docker.internal:1933",
    sessionCount: null,
    authNote: AUTH_NOTE,
    error: null,
    scannedAt: "2026-12-19T00:00:00.000Z",
  });
  const api: Record<string, unknown> = {
    getToolsets: vi.fn().mockResolvedValue([]),
    setToolsetEnabled: vi.fn().mockResolvedValue(true),
    agentReachProbe: vi.fn().mockResolvedValue({
      installed: false,
      version: null,
      detectedCommand: null,
      channels: [],
      error: null,
    }),
    workspaceProbe: vi.fn().mockResolvedValue({
      reachable: true,
      baseUrl: "http://127.0.0.1:6767",
      info: { version: "0.18.17" },
      error: null,
      scannedAt: "2026-12-19T00:00:00.000Z",
    }),
    workspaceGovernanceSurfaces: vi.fn().mockResolvedValue({
      policies: [],
      scheduledTasks: [],
      errors: [],
    }),
    layaProbe: vi.fn().mockResolvedValue({
      installed: false,
      healthy: false,
      version: null,
      summary: null,
    }),
    weknoraProbe: vi.fn().mockResolvedValue({
      reachable: false,
      baseUrl: "",
      kbCount: null,
      authNote: null,
      error: "not configured",
    }),
    openvikingConfigRead: vi.fn().mockResolvedValue({
      baseUrl: "http://127.0.0.1:1933",
      apiKeyConfigured: true,
    }),
    openvikingConfigSave: vi.fn(),
    openvikingConfigProbe: configProbe,
    openvikingProbe: keylessProbe,
    discoverLast30Days: vi.fn().mockResolvedValue({
      found: false,
      scriptPath: null,
      cliOnPath: false,
      version: null,
    }),
    gbrainProbe: vi.fn().mockResolvedValue({
      installed: false,
      healthy: false,
      version: null,
      failingChecks: 0,
      totalChecks: 0,
      summary: "",
    }),
    discoverBrowserHarness: vi.fn().mockResolvedValue({
      installed: false,
      detectedCommand: null,
    }),
    browserHarnessDoctor: vi.fn(),
    discoverAgentClis: vi.fn().mockResolvedValue({ items: [] }),
    graphifyDiscover: vi.fn().mockResolvedValue({
      installed: false,
      detectedCommand: null,
    }),
    graphifyVersion: vi.fn(),
    helixFoundryInspect: vi.fn().mockResolvedValue({
      state: "stopped",
      imagePinned: true,
      containers: [],
    }),
    helixFoundryInventory: vi.fn(),
    officecliRun: vi.fn(),
    officecliView: vi.fn(),
    listManagedApps: vi.fn().mockResolvedValue({ apps: [], error: null }),
    ...overrides,
  };
  Object.defineProperty(window, "hermesAPI", {
    configurable: true,
    value: api,
  });
  return { configProbe, keylessProbe };
}

describe("Tools screen — OpenViking status", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the configured (keyed) probe result, not a false auth warning", async () => {
    installApi();
    render(<Tools />);

    await waitFor(() => {
      expect(screen.getByText(/OpenViking \(context database\)/)).toBeTruthy();
    });

    // Give every mount-time probe a chance to settle (loadWorkspace awaits
    // several calls before the OpenViking block that used to overwrite).
    await waitFor(
      () => {
        expect(screen.queryByText(new RegExp(AUTH_NOTE.slice(0, 40)))).toBeNull();
      },
      { timeout: 3000 },
    );
    // The config-aware result must win: "0 sessions" is rendered and the auth
    // note is absent.
    expect(screen.getByText(/0 sessions/)).toBeTruthy();
  });
});

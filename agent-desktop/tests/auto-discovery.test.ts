// V2.10.86 — auto-discovery host override.
//
// Purpose: prove `scanLocalhostRuntimes()` is not container-blind.
//
// A container's `127.0.0.1` is the container itself. Before this change
// the scan hard-coded loopback for every port, so inside the console
// container every probe was ECONNREFUSED even when the host's Hermes was
// answering on `host.docker.internal:8642`. The chat path already
// honoured `CONSOLE_RUNTIME_BASE_URL` (getApiUrlWithEnvOverride in
// hermes.ts); discovery did not.
//
// These tests pin the fix at the boundary that matters: the probe URL.
// `diagnoseRemoteConnection` is spied so we assert on the URL the scan
// would dial, without needing a real gateway on any port.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as configModule from "../src/main/config";

vi.spyOn(configModule, "getConnectionConfig").mockReturnValue({
  mode: "local",
  remoteUrl: "",
  apiKey: "",
  hasApiKey: false,
  apiKeyLength: 0,
  gatewayRuntimePreset: "hermes",
  ssh: null,
});

import * as hermesModule from "../src/main/hermes";
import { scanLocalhostRuntimes } from "../src/main/auto-discovery";

const diagnoseSpy = vi.spyOn(hermesModule, "diagnoseRemoteConnection");

/** Every URL the scan attempted to dial, for the current call. */
function dialledUrls(): string[] {
  return diagnoseSpy.mock.calls.map((call) => String(call[0]));
}

describe("scanLocalhostRuntimes host resolution", () => {
  const originalEnv = process.env.CONSOLE_RUNTIME_BASE_URL;

  beforeEach(() => {
    diagnoseSpy.mockReset();
    diagnoseSpy.mockResolvedValue({
      ok: false,
      runtime: "hermes",
      code: "unreachable",
      statusCode: null,
    } as never);
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.CONSOLE_RUNTIME_BASE_URL;
    else process.env.CONSOLE_RUNTIME_BASE_URL = originalEnv;
  });

  it("probes host.docker.internal when CONSOLE_RUNTIME_BASE_URL is set", async () => {
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    await scanLocalhostRuntimes();

    const urls = dialledUrls();
    expect(urls.length).toBeGreaterThan(0);
    // The fix: the host from the override, on each scan target's own port.
    expect(urls).toContain("http://host.docker.internal:8642");
    expect(urls.some((u) => u.startsWith("http://host.docker.internal:"))).toBe(true);
    // 8644 is the webhook receiver (no /v1 surface) and was removed from the
    // scan targets in V2.10.92 — asserting it here is what let the false
    // positive through in the first place.
    expect(urls).not.toContain("http://host.docker.internal:8644");
  });

  it("takes only the host from the override, not its port", async () => {
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    await scanLocalhostRuntimes();

    // A naive `${override}:${port}` join would produce the doubled port.
    expect(dialledUrls().some((u) => u.includes("8642:8642"))).toBe(false);
  });

  it("still probes loopback so an in-container gateway is found", async () => {
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    await scanLocalhostRuntimes();

    expect(
      dialledUrls().some((u) => u.startsWith("http://127.0.0.1:")),
    ).toBe(true);
  });

  it("falls back to loopback only when the override is unset", async () => {
    delete process.env.CONSOLE_RUNTIME_BASE_URL;

    await scanLocalhostRuntimes();

    const urls = dialledUrls();
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => u.startsWith("http://127.0.0.1:"))).toBe(true);
  });

  it("ignores a non-URL override rather than producing a broken probe", async () => {
    process.env.CONSOLE_RUNTIME_BASE_URL = "not-a-url";

    await scanLocalhostRuntimes();

    expect(dialledUrls().every((u) => u.startsWith("http://127.0.0.1:"))).toBe(
      true,
    );
  });

  it("honours the process override in remote mode", async () => {
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";
    vi.spyOn(configModule, "getConnectionConfig").mockReturnValueOnce({
      mode: "remote",
      remoteUrl: "http://remote.example:8642",
      apiKey: "",
      hasApiKey: false,
      apiKeyLength: 0,
      gatewayRuntimePreset: "hermes",
      ssh: null,
    });

    await scanLocalhostRuntimes();

    expect(
      dialledUrls().some((u) =>
        u.startsWith("http://host.docker.internal:"),
      ),
    ).toBe(true);
  });

  it("ignores the override in SSH mode", async () => {
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";
    vi.spyOn(configModule, "getConnectionConfig").mockReturnValueOnce({
      mode: "ssh",
      remoteUrl: "",
      apiKey: "",
      hasApiKey: false,
      apiKeyLength: 0,
      gatewayRuntimePreset: "hermes",
      ssh: {
        host: "ssh.example",
        port: 22,
        username: "operator",
        keyPath: "",
        remotePort: 8642,
        localPort: 18642,
      },
    });

    await scanLocalhostRuntimes();

    expect(
      dialledUrls().every((u) => u.startsWith("http://127.0.0.1:")),
    ).toBe(true);
  });
});

// V2.10.92 — the webhook-port false positive.
//
// Measured on the live stack: port 8644 on the Hermes host is the *webhook*
// receiver, not a gateway. It answers `/health` with 200
// ({"status":"ok","platform":"webhook"}) but `/v1/models` with 404, so there
// is no OpenAI-compatible surface there. Because `diagnoseRemoteConnection`
// treats any `/health` 200 as a healthy gateway, discovery advertised
// `host.docker.internal:8644` as a healthy Hermes runtime and the UI then
// showed a "runtime unreachable" banner once a real chat request was made.
//
// 8644 is a plausible webhook port (Slack/Stripe style), so probing it at all
// is what produces the wrong answer. It must not be a scan target.
describe("scanLocalhostRuntimes target ports", () => {
  const originalEnv = process.env.CONSOLE_RUNTIME_BASE_URL;

  beforeEach(() => {
    diagnoseSpy.mockReset();
    diagnoseSpy.mockResolvedValue({
      ok: false,
      runtime: "hermes",
      code: "unreachable",
      statusCode: null,
    } as never);
  });

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.CONSOLE_RUNTIME_BASE_URL;
    else process.env.CONSOLE_RUNTIME_BASE_URL = originalEnv;
  });

  it("never probes 8644 (the webhook receiver, which has no /v1 surface)", async () => {
    await scanLocalhostRuntimes();
    expect(dialledUrls().filter((u) => u.endsWith(":8644"))).toEqual([]);
  });
});

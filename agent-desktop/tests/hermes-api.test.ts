import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── Shared state for capturing HTTP requests (hoisted before mocks) ──

const { capturedRequests, makeMockRequest } = vi.hoisted(() => {
  const capturedRequests: Array<{
    url: string;
    options: Record<string, unknown>;
    body: string;
  }> = [];

  function makeMockRequest(
    url: string,
    options: Record<string, unknown>,
  ): {
    write: (body: string) => void;
    end: () => void;
    on: (event: string, cb: () => void) => void;
    destroy: () => void;
  } {
    return {
      write: (body: string) => {
        capturedRequests.push({ url, options, body });
      },
      end: () => {},
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      on: (_event: string, _cb: () => void) => {},
      destroy: () => {},
    };
  }

  return {
    capturedRequests,
    makeMockRequest,
  };
});

// ── Mock Node.js http/https modules ──

vi.mock("http", () => ({
  default: {
    request: (url: string, options: Record<string, unknown>) =>
      makeMockRequest(url, options),
  },
}));

vi.mock("https", () => ({
  default: {
    request: (url: string, options: Record<string, unknown>) =>
      makeMockRequest(url, options),
  },
}));

// ── Mock project dependencies ──

const { TEST_HOME } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const os = require("os");
  return {
    TEST_HOME: path.join(os.tmpdir(), `hermes-api-test-${Date.now()}`),
  };
});

const { mockConnectionConfig, mockApiServerKey } = vi.hoisted(() => {
  return {
    mockConnectionConfig: {
      mode: "remote" as const,
      remoteUrl: "http://test-api.example.com",
      apiKey: "test-key",
      ssh: {
        host: "",
        port: 22,
        username: "",
        keyPath: "",
        remotePort: 8642,
        localPort: 18642,
      },
    },
    mockApiServerKey: {
      value: "",
    },
  };
});

vi.mock("../src/main/installer", () => ({
  HERMES_HOME: TEST_HOME,
  HERMES_PYTHON: "/usr/bin/python3",
  HERMES_REPO: "/dev/null",
  hermesCliArgs: () => ["/dev/null"],
  getEnhancedPath: () => process.env.PATH || "",
}));

vi.mock("../src/main/config", () => ({
  // Present so code paths that read operator toggles (agent.laya_guard,
  // agent.laya_route) do not throw. Undefined means 'off', which is the
  // documented default.
  getConfigValue: (): string | undefined => undefined,
  getModelConfig: () => ({ model: "test-model", provider: "openrouter" }),
  readEnv: () => ({}),
  readDesktopConfig: () => ({}),
  writeDesktopConfig: () => {},
  getConnectionConfig: () => mockConnectionConfig,
  getApiServerKey: () => mockApiServerKey.value,
}));

vi.mock("../src/main/ssh-tunnel", () => ({
  getSshTunnelUrl: () => null,
  isSshTunnelActive: () => false,
  isSshTunnelHealthy: () => Promise.resolve(false),
  startSshTunnel: () => Promise.resolve(),
}));

vi.mock("../src/main/utils", () => ({
  stripAnsi: (s: string) => s,
}));

// G2: hermes.ts now imports ./memory for the memory-inject middleware.
vi.mock("../src/main/memory", () => ({
  readMemory: () => ({ memory: { entries: [] } }),
}));

vi.mock("../src/main/models", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/main/models")>();
  return {
    ...actual,
    readModels: () => [],
  };
});

vi.mock("../src/main/process-options", () => ({
  HIDDEN_SUBPROCESS_OPTIONS: {},
}));

// Headroom is async in finalizePreparedRequest (await loadHeadroomConfig +
// await compressForChat). Without these mocks the await chain stalls in the
// test environment (no real HERMES_HOME, no sidecar) and startPreparedRequest
// never fires, so capturedRequests stays empty and every assertion on
// chatRequest fails with "expected undefined to be defined". Mock Headroom as
// disabled so finalizePreparedRequest resolves immediately.
vi.mock("../src/main/headroom", () => ({
  loadHeadroomConfig: () => Promise.resolve({ enabled: false }),
}));

vi.mock("../src/main/headroom-chat", () => ({
  compressForChat: () => Promise.resolve({ compressed: false }),
  isOllamaLikeProvider: () => false,
}));

// ── Import module under test ──

import {
  sendMessage,
  stopHealthPolling as realStopHealthPolling,
  getApiUrlWithEnvOverride,
  resolveRuntimeTarget,
  getProfileAuthHeader,
  setSshRemoteApiKey,
  isRemoteMode,
} from "../src/main/hermes";

// sendMessageViaApi fires its HTTP request from a fire-and-forget async
// IIFE (void (async () => { await finalizePreparedRequest(); startPreparedRequest(); })()).
// await sendMessage(...) resolves as soon as the handle is returned, before
// the IIFE flushes. Flush a few macrotasks so the mocked http.request's
// req.write(body) fires and capturedRequests is populated before assertions.
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

describe("sendMessageViaApi forwards resumeSessionId", () => {
  beforeEach(() => {
    capturedRequests.length = 0;
  });

  afterEach(() => {
    realStopHealthPolling();
    capturedRequests.length = 0;
  });

  it("includes session_id in request body when resumeSessionId is provided", async () => {
    const testSessionId = "session-abc-123";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      testSessionId,
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const parsed = JSON.parse(chatRequest!.body);

    expect(parsed.session_id).toBe(testSessionId);
  });

  it("does not include session_id field when resumeSessionId is absent", async () => {
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const parsed = JSON.parse(chatRequest!.body);

    expect(parsed).not.toHaveProperty("session_id");
  });

  it("does not send empty string session_id when resumeSessionId is empty string", async () => {
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      "",
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const parsed = JSON.parse(chatRequest!.body);

    expect(parsed).not.toHaveProperty("session_id");
  });

  it("sends the X-Hermes-Session-Id request header when resuming", async () => {
    const testSessionId = "session-abc-123";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      testSessionId,
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const headers = chatRequest!.options.headers as Record<string, string>;

    // The gateway resumes an existing session from this request header;
    // the session_id body field is ignored. Without it every request
    // forks a new server-side session (issue #226).
    expect(headers["X-Hermes-Session-Id"]).toBe(testSessionId);
  });

  it("generates a fresh `desk-`-prefixed X-Hermes-Session-Id when no resumeSessionId is passed", async () => {
    // Pin the new-chat session-id behaviour: instead of letting the
    // gateway fall back to its `_derive_chat_session_id` fingerprint
    // (sha256(system_prompt + first_user_message)[:16]), the desktop
    // generates `desk-<ms>-<uuid>` per fresh chat and ships it via the
    // header. The fingerprint collides across all chats whose first
    // message is the same — see NousResearch/hermes-agent#7484.
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const headers = chatRequest!.options.headers as Record<string, string>;

    expect(headers).toHaveProperty("X-Hermes-Session-Id");
    expect(headers["X-Hermes-Session-Id"]).toMatch(
      /^desk-\d{13,}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("generates a different X-Hermes-Session-Id on each fresh send (no fingerprint collision)", async () => {
    // The same first message twice MUST NOT produce the same session
    // id — the whole point of the fix.
    await sendMessage(
      "Hello there",
      { onChunk: () => {}, onDone: () => {}, onError: () => {} },
      "default",
      undefined,
    );
    await sendMessage(
      "Hello there",
      { onChunk: () => {}, onDone: () => {}, onError: () => {} },
      "default",
      undefined,
    );

    await flush();

    const chatRequests = capturedRequests.filter((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequests.length).toBeGreaterThanOrEqual(2);
    const ids = chatRequests.map(
      (r) =>
        (r.options.headers as Record<string, string>)["X-Hermes-Session-Id"],
    );
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBeTruthy();
    expect(ids[0]).not.toBe(ids[1]);
  });
});

describe("sendMessageViaApi routes to IronClaw", () => {
  // IronClaw is an OpenAI-compatible gateway on port 3231. When the user
  // attaches IronClaw via Settings → Remote, the desktop stores the URL
  // (e.g. http://127.0.0.1:3231/api/health) in remoteUrl and the bearer
  // token in apiKey, tagged with gatewayRuntimePreset: "ironclaw".
  // diagnoseRemoteConnection detects IronClaw and caches runtimeKind =
  // "ironclaw". The main chat path must then:
  //   - hit /v1/chat/completions on the bare host (not /api/health/v1/...)
  //   - send Authorization: Bearer <token>
  //   - send the session id as the `user` body field (not session_id)
  //   - NOT send X-Hermes-Session-Id (that's Hermes-specific)
  beforeEach(() => {
    capturedRequests.length = 0;
  });

  afterEach(() => {
    realStopHealthPolling();
    capturedRequests.length = 0;
  });

  it("strips /api/health from the IronClaw URL so chat hits /v1/chat/completions", async () => {
    // The user pastes http://127.0.0.1:3231/api/health (the preset's
    // remoteExampleUrl). normaliseRemoteUrl must strip /api/health so
    // the chat request resolves to .../v1/chat/completions, not
    // .../api/health/v1/chat/completions.
    const { normaliseRemoteUrl } = await import("../src/main/hermes");
    expect(normaliseRemoteUrl("http://127.0.0.1:3231/api/health")).toBe(
      "http://127.0.0.1:3231",
    );
    // /v1 stripping still works
    expect(normaliseRemoteUrl("http://127.0.0.1:18789/v1")).toBe(
      "http://127.0.0.1:18789",
    );
    // Bare host is untouched
    expect(normaliseRemoteUrl("http://127.0.0.1:8642")).toBe(
      "http://127.0.0.1:8642",
    );
  });
});

describe("sendMessageViaApi uses the local API key for loopback remote URLs", () => {
  beforeEach(() => {
    capturedRequests.length = 0;
    mockConnectionConfig.mode = "remote";
    mockConnectionConfig.remoteUrl = "http://127.0.0.1:8642";
    mockConnectionConfig.apiKey = "";
    mockApiServerKey.value = "local-api-secret";
  });

  afterEach(() => {
    realStopHealthPolling();
    capturedRequests.length = 0;
    mockApiServerKey.value = "";
  });

  it("sends the local API server key when remote mode points at localhost", async () => {
    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const headers = chatRequest!.options.headers as Record<string, string>;

    expect(headers.Authorization).toBe("Bearer local-api-secret");
  });

  it("sends the local API server key when remote URL is host.docker.internal", async () => {
    mockConnectionConfig.remoteUrl = "http://host.docker.internal:8642";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );

    await flush();

    const chatRequest = capturedRequests.find((r) =>
      r.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    const headers = chatRequest!.options.headers as Record<string, string>;

    expect(headers.Authorization).toBe("Bearer local-api-secret");
  });
});

// The console kernel runs inside a container, whose loopback is its own.
// `127.0.0.1:8642` therefore resolves to nothing and every AG-UI turn
// returned RUN_STARTED -> RUN_FINISHED with no text: the turn failed
// silently, which reads to a consumer as "the model said nothing".
// CONSOLE_RUNTIME_BASE_URL lets the process be told where the runtime
// actually is, without persisting a machine-specific address to the
// config file that the desktop shares.
describe("getApiUrlWithEnvOverride honours the container runtime address", () => {
  const originalEnv = process.env.CONSOLE_RUNTIME_BASE_URL;
  const originalKey = process.env.HERMES_API_SERVER_KEY;

  afterEach(() => {
    if (originalEnv === undefined) delete process.env.CONSOLE_RUNTIME_BASE_URL;
    else process.env.CONSOLE_RUNTIME_BASE_URL = originalEnv;
    if (originalKey === undefined) delete process.env.HERMES_API_SERVER_KEY;
    else process.env.HERMES_API_SERVER_KEY = originalKey;
    mockApiServerKey.value = "";
    // Restore the default remote mock used by the rest of the file.
    Object.assign(mockConnectionConfig, {
      mode: "remote" as const,
      remoteUrl: "http://test-api.example.com",
      apiKey: "test-key",
    });
  });

  it("uses the env override when the connection is local", () => {
    Object.assign(mockConnectionConfig, {
      mode: "local" as const,
      remoteUrl: "",
      apiKey: "",
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    expect(getApiUrlWithEnvOverride()).toBe(
      "http://host.docker.internal:8642",
    );
  });

  it("ignores malformed process runtime overrides", () => {
    Object.assign(mockConnectionConfig, {
      mode: "remote" as const,
      remoteUrl: "https://profile.example",
      apiKey: "profile-key",
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "https://override.example/path";

    expect(resolveRuntimeTarget("default")).toEqual({
      baseUrl: "https://profile.example",
      authHeaders: { Authorization: "Bearer profile-key" },
    });
  });

  it("uses the process override instead of a stale persisted remote gateway", () => {
    Object.assign(mockConnectionConfig, {
      mode: "remote" as const,
      remoteUrl: "http://explicit.example.com",
      apiKey: "k",
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    expect(getApiUrlWithEnvOverride()).toBe(
      "http://host.docker.internal:8642",
    );
  });

  it("treats the process runtime override as HTTP transport in local mode", () => {
    Object.assign(mockConnectionConfig, {
      mode: "local" as const,
      remoteUrl: "",
      apiKey: "",
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    expect(isRemoteMode()).toBe(true);
  });

  it("pairs the process runtime override with its process environment key", async () => {
    capturedRequests.length = 0;
    Object.assign(mockConnectionConfig, {
      mode: "remote" as const,
      remoteUrl: "http://host.docker.internal:8644",
      apiKey: "stale-profile-key",
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";
    process.env.HERMES_API_SERVER_KEY = "console-runtime-key";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );
    await flush();

    const chatRequest = capturedRequests.find((request) =>
      request.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    expect(chatRequest!.url).toContain("host.docker.internal:8642");
    expect(
      (chatRequest!.options.headers as Record<string, string>).Authorization,
    ).toBe("Bearer console-runtime-key");
  });

  it("uses the process key in local mode without a later profile overwrite", () => {
    Object.assign(mockConnectionConfig, {
      mode: "local" as const,
      remoteUrl: "",
      apiKey: "",
    });
    mockApiServerKey.value = "stale-local-key";
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";
    process.env.HERMES_API_SERVER_KEY = "console-runtime-key";

    expect(resolveRuntimeTarget("default")).toEqual({
      baseUrl: "http://host.docker.internal:8642",
      authHeaders: { Authorization: "Bearer console-runtime-key" },
    });
  });

  it("keeps the process key on the actual local-mode chat request", async () => {
    capturedRequests.length = 0;
    Object.assign(mockConnectionConfig, {
      mode: "local" as const,
      remoteUrl: "",
      apiKey: "",
    });
    mockApiServerKey.value = "stale-local-key";
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";
    process.env.HERMES_API_SERVER_KEY = "console-runtime-key";

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );
    await flush();

    const chatRequest = capturedRequests.find((request) =>
      request.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    expect(
      (chatRequest!.options.headers as Record<string, string>).Authorization,
    ).toBe("Bearer console-runtime-key");
  });

  it("does not carry a stale profile key to a different runtime override", async () => {
    capturedRequests.length = 0;
    Object.assign(mockConnectionConfig, {
      mode: "remote" as const,
      remoteUrl: "http://host.docker.internal:8644",
      apiKey: "stale-profile-key",
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";
    delete process.env.HERMES_API_SERVER_KEY;

    await sendMessage(
      "hello",
      {
        onChunk: () => {},
        onDone: () => {},
        onError: () => {},
      },
      "default",
      undefined,
    );
    await flush();

    const chatRequest = capturedRequests.find((request) =>
      request.url.includes("/v1/chat/completions"),
    );
    expect(chatRequest).toBeDefined();
    expect(chatRequest!.url).toContain("host.docker.internal:8642");
    expect(
      (chatRequest!.options.headers as Record<string, string>).Authorization,
    ).toBeUndefined();
  });

  it("does not carry a local profile key to a different runtime override", () => {
    Object.assign(mockConnectionConfig, {
      mode: "local" as const,
      remoteUrl: "",
      apiKey: "",
    });
    mockApiServerKey.value = "stale-local-key";
    process.env.CONSOLE_RUNTIME_BASE_URL = "https://runtime.example.com";
    delete process.env.HERMES_API_SERVER_KEY;

    expect(resolveRuntimeTarget("default")).toEqual({
      baseUrl: "https://runtime.example.com",
      authHeaders: {},
    });
  });

  it("does not carry local or environment keys to an external remote URL", () => {
    Object.assign(mockConnectionConfig, {
      mode: "remote" as const,
      remoteUrl: "https://runtime.example.com",
      apiKey: "",
    });
    mockApiServerKey.value = "local-profile-key";
    process.env.HERMES_API_SERVER_KEY = "process-local-key";
    delete process.env.CONSOLE_RUNTIME_BASE_URL;

    expect(resolveRuntimeTarget("default")).toEqual({
      baseUrl: "https://runtime.example.com",
      authHeaders: {},
    });
  });

  it("binds a cached SSH key to the exact SSH target", () => {
    Object.assign(mockConnectionConfig, {
      mode: "ssh" as const,
      remoteUrl: "",
      apiKey: "",
      ssh: {
        host: "ssh-a.example",
        port: 22,
        username: "operator",
        keyPath: "",
        remotePort: 8642,
        localPort: 18642,
      },
    });
    setSshRemoteApiKey("host-a-key");
    expect(getProfileAuthHeader()).toEqual({
      Authorization: "Bearer host-a-key",
    });

    mockConnectionConfig.ssh.host = "ssh-b.example";
    expect(getProfileAuthHeader()).toEqual({});
  });

  it("does not replace an explicit SSH route with the process override", () => {
    Object.assign(mockConnectionConfig, {
      mode: "ssh" as const,
      remoteUrl: "",
      apiKey: "",
      ssh: {
        host: "ssh.example",
        port: 22,
        username: "operator",
        keyPath: "",
        remotePort: 8642,
        localPort: 18642,
      },
    });
    process.env.CONSOLE_RUNTIME_BASE_URL = "http://host.docker.internal:8642";

    expect(() => resolveRuntimeTarget("default")).toThrow(
      "SSH tunnel is not active",
    );
  });

  it("falls back to the loopback default when neither is set", () => {
    Object.assign(mockConnectionConfig, {
      mode: "local" as const,
      remoteUrl: "",
      apiKey: "",
    });
    delete process.env.CONSOLE_RUNTIME_BASE_URL;

    expect(getApiUrlWithEnvOverride()).toContain("127.0.0.1:8642");
  });
});

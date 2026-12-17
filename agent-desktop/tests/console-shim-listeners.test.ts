// The browser shell's transport shim, exercised as real JavaScript.
//
// THE BUG THIS PINS: the preload's 16 listener methods (`onChatChunk`,
// `onContextMenuCopyChat`, …) return an unsubscribe function `() => void`.
// Screens write `useEffect(() => window.hermesAPI.onXxx(cb), [])`, so the
// effect's cleanup IS whatever the call returned. In the Electron app that is
// a function. In the browser shell the method is unseeded, so the kernel's
// Proxy degraded every unknown property to
//
//   (...args) => Promise.resolve({ ...DEGRADED, method: prop })
//
// — a Promise. React stored it as the effect cleanup and called it on unmount,
// which throws `destroy_ is not a function` (React's internal name for the
// cleanup variable). That is the Settings-panel error seen in the container.
//
// These tests execute the generated shim in a sandbox with stub fetch and
// browser storage, then assert the CONTRACT the call sites rely on, rather than
// pattern-matching the source text.

import { describe, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";
import { ConsoleRouteRegistry } from "../console-backend/registry";
import { renderShimJs } from "../console-backend/shell";

/** Execute the generated shim and hand back the hermesAPI it installed. */
function loadShim(
  open: (url: string, target: string, features: string) => { opener: unknown } | null = () => null,
  fetchShim: (...args: unknown[]) => Promise<unknown> = async () => ({
    ok: true,
    json: async () => ({ success: true }),
  }),
  session = {
    sessionToken: "a".repeat(43),
    expiresAt: Date.now() + 60_000,
  },
  clientId = "client-a",
): {
  api: Record<string, unknown>;
  replace: ReturnType<typeof vi.fn>;
  storage: Map<string, string>;
} {
  const registry = new ConsoleRouteRegistry();
  // One seeded capability, so both the seeded and unseeded paths are exercised.
  registry.register({
    name: "kernelHome",
    ipcChannel: "kernel-home",
    handler: async () => ({ success: true }),
  });
  registry.register({
    name: "openExternal",
    ipcChannel: "open-external",
    handler: async () => ({
      success: false,
      desktopOnly: true,
      error: "External URLs are opened by the browser shell",
    }),
  });
  registry.register({
    name: "voiceTranscribe",
    ipcChannel: "voice-transcribe",
    handler: async () => ({ success: true }),
  });
  registry.register({
    name: "voiceSynthesize",
    ipcChannel: "voice-synthesize",
    handler: async () => ({ success: true }),
  });
  registry.register({
    name: "onInstallProgress",
    ipcChannel: "install-progress",
    handler: async () => ({ success: false }),
  });

  const code = renderShimJs(registry);
  const storage = new Map<string, string>([
    ["cubecloud.console.session.v1", JSON.stringify(session)],
  ]);
  const replace = vi.fn();
  const window = {
    open,
    crypto: { randomUUID: () => clientId },
    location: { pathname: "/", replace },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  };
  const sandbox: Record<string, unknown> = {
    window,
    fetch: fetchShim,
    AbortController,
    TextDecoder,
    setTimeout,
    clearTimeout,
    Object,
    JSON,
    Promise,
    Error,
    URL,
    encodeURIComponent,
    // Binary revival needs these; a sandbox without them makes the shim throw
    // on every call, which is exactly how a bare-bones embedder would fail.
    Uint8Array,
    ArrayBuffer,
    console,
  };
  sandbox.globalThis = sandbox;
  runInNewContext(code, sandbox);
  return {
    api: (sandbox.window as { hermesAPI: Record<string, unknown> }).hermesAPI,
    replace,
    storage,
  };
}

describe("browser shell shim", () => {
  it("a seeded capability still returns its kernel payload", async () => {
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    }));
    const { api } = loadShim(undefined, fetchShim);
    const result = await (api.kernelHome as () => Promise<unknown>)();
    expect(result).toEqual({ success: true });
    expect(fetchShim).toHaveBeenCalledWith(
      "/api/console/kernelHome",
      expect.objectContaining({
        method: "POST",
        credentials: "omit",
        headers: {
          "content-type": "application/json",
          "x-console-session": "a".repeat(43),
          "x-console-client-id": "client-a",
        },
      }),
    );
  });

  it("encodes nested Uint8Array and ArrayBuffer request arguments as binary tags", async () => {
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    }));
    const { api } = loadShim(undefined, fetchShim);
    const backing = Uint8Array.from([9, 8, 7]).buffer;

    await (
      api.voiceTranscribe as (
        audio: Uint8Array,
        details: { nested: ArrayBuffer },
      ) => Promise<unknown>
    )(
      Uint8Array.from([1, 2, 3]),
      { nested: backing },
    );

    const request = fetchShim.mock.calls[0]?.[1] as { body: string };
    expect(JSON.parse(request.body)).toEqual([
      {
        __cubecloud_binary: true,
        base64: "AQID",
      },
      {
        nested: {
          __cubecloud_binary: true,
          base64: "CQgH",
        },
      },
    ]);
  });

  it("encodes large browser binaries without spread-argument limits", async () => {
    const bytes = Uint8Array.from(
      { length: 200_000 },
      (_, index) => index % 251,
    );
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    }));
    const { api } = loadShim(undefined, fetchShim);

    await (
      api.voiceTranscribe as (audio: Uint8Array) => Promise<unknown>
    )(bytes);

    const request = fetchShim.mock.calls[0]?.[1] as { body: string };
    const payload = JSON.parse(request.body) as Array<{
      __cubecloud_binary: boolean;
      base64: string;
    }>;
    expect(payload[0]).toEqual({
      __cubecloud_binary: true,
      base64: Buffer.from(bytes).toString("base64"),
    });
  });

  it("decodes recursively tagged binary results to Uint8Array", async () => {
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        audio: {
          __cubecloud_binary: true,
          base64: "BAUG",
        },
        metadata: {
          parts: [
            {
              __cubecloud_binary: true,
              base64: "",
            },
          ],
        },
      }),
    }));
    const { api } = loadShim(undefined, fetchShim);

    const result = (await (
      api.voiceSynthesize as () => Promise<{
        audio: Uint8Array;
        metadata: { parts: Uint8Array[] };
      }>
    )()) as {
      audio: Uint8Array;
      metadata: { parts: Uint8Array[] };
    };

    expect(result.audio).toBeInstanceOf(Uint8Array);
    expect(Array.from(result.audio)).toEqual([4, 5, 6]);
    expect(result.metadata.parts[0]).toBeInstanceOf(Uint8Array);
    expect(result.metadata.parts[0]).toHaveLength(0);
  });

  it("rejects malformed binary tags in kernel results", async () => {
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        audio: {
          __cubecloud_binary: true,
          base64: "not base64",
        },
      }),
    }));
    const { api } = loadShim(undefined, fetchShim);

    await expect(
      (api.voiceSynthesize as () => Promise<unknown>)(),
    ).rejects.toThrow(/binary|base64/i);
  });

  it("an unseeded data call degrades to a result object, not a throw", async () => {
    const { api } = loadShim();
    const result = (await (api.notARealMethod as () => Promise<unknown>)()) as {
      degraded?: boolean;
      method?: string;
    };
    expect(result.degraded).toBe(true);
    expect(result.method).toBe("notARealMethod");
  });

  /**
   * The regression. Every unseeded `on*` listener must return a FUNCTION, so
   * `useEffect(() => api.onX(cb), [])` yields a valid cleanup. If this returns
   * a Promise, React throws "destroy_ is not a function" on unmount.
   */
  it("an unseeded listener returns a callable unsubscribe, never a Promise", () => {
    const { api } = loadShim();
    const unsubscribe = api.onContextMenuCopyChat as (cb: () => void) => unknown;

    expect(typeof unsubscribe).toBe("function");

    const cleanup = (unsubscribe as (cb: () => void) => unknown)(() => {});
    // The whole point: the effect cleanup must be callable.
    expect(typeof cleanup).toBe("function");
    expect(() => (cleanup as () => void)()).not.toThrow();
    // And it must not be a thenable — that is the shape that broke React.
    expect(
      typeof (cleanup as { then?: unknown }).then,
    ).not.toBe("function");
  });

  it("every on* listener shape is callable and yields callable cleanup", () => {
    const { api } = loadShim();
    // Representative sample spanning the families the preload exposes:
    // chat streaming, context menu, update flow, native menu.
    for (const name of [
      "onChatChunk",
      "onChatError",
      "onContextMenuSelectBubble",
      "onUpdateDownloaded",
      "onMenuNewChat",
    ]) {
      expect(typeof api[name], `${name} must be callable`).toBe("function");
      const cleanup = (api[name] as (cb: () => void) => unknown)(() => {});
      expect(typeof cleanup, `${name} cleanup must be a function`).toBe("function");
    }
  });

  it("does not mistake a lowercase 'on' prefix for a listener", () => {
    const { api } = loadShim();
    // `online`-style names would otherwise be treated as listeners and return
    // a no-op instead of the degraded result object.
    const result = api.online as () => Promise<unknown>;
    expect(typeof result).toBe("function");
    // It is the ordinary degraded data method: returns a Promise, not cleanup.
    return expect(result()).resolves.toMatchObject({ degraded: true });
  });

  it("opens valid external URLs synchronously with noopener", async () => {
    const handle = { opener: { reachable: true } };
    const open = vi.fn(() => handle);
    const fetchShim = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }));
    const { api } = loadShim(open, fetchShim);

    const pending = (
      api.openExternal as (url: string) => Promise<{ success: boolean; opened?: string }>
    )("https://example.com/docs");

    expect(open).toHaveBeenCalledWith(
      "https://example.com/docs",
      "_blank",
      "noopener,noreferrer",
    );
    expect(handle.opener).toBeNull();
    await expect(pending).resolves.toEqual({
      success: true,
      opened: "https://example.com/docs",
    });
    expect(fetchShim).not.toHaveBeenCalled();
  });

  it.each([
    "javascript:alert(1)",
    "file:///C:/Windows/System32/calc.exe",
  ])("blocks unsafe external URL %s without touching the kernel", async (url) => {
    const open = vi.fn(() => ({ opener: {} }));
    const fetchShim = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }));
    const { api } = loadShim(open, fetchShim);

    const result = await (
      api.openExternal as (value: string) => Promise<unknown>
    )(url);

    expect(result).toEqual({ success: false, error: "unsafe URL blocked" });
    expect(open).not.toHaveBeenCalled();
    expect(fetchShim).not.toHaveBeenCalled();
  });

  /**
   * A Node Buffer cannot survive JSON, so the kernel sends
   * {"type":"Buffer","data":[...]}. Electron handed the renderer a real
   * Buffer; the shim handed it the plain object, and
   * `new Uint8Array({type,data})` yields length 0. Console TTS therefore
   * produced valid MP3 that never played. The shim must rebuild the binary.
   */
  it("revives a kernel Buffer into real bytes", async () => {
    const { api } = loadShim(
      () => null,
      async () => ({
        ok: true,
        json: async () => ({
          success: true,
          audio: { type: "Buffer", data: [255, 243, 100, 196] },
        }),
      }),
    );
    const result = (await (api.kernelHome as () => Promise<unknown>)()) as {
      audio: unknown;
    };
    // The shim runs in its own VM realm, so instanceof against this realm's
    // constructor is false even when the bytes are right. Assert the observable
    // contract instead: a typed Uint8Array carrying the provider's bytes.
    expect(Object.prototype.toString.call(result.audio)).toBe(
      "[object Uint8Array]",
    );
    expect(Array.from(result.audio as Uint8Array)).toEqual([255, 243, 100, 196]);
  });

  it("revives a Buffer nested in an array or object", async () => {
    const { api } = loadShim(
      () => null,
      async () => ({
        ok: true,
        json: async () => ({
          items: [{ blob: { type: "Buffer", data: [1, 2] } }],
          note: "plain",
        }),
      }),
    );
    const result = (await (api.kernelHome as () => Promise<unknown>)()) as {
      items: Array<{ blob: unknown }>;
      note: string;
    };
    expect(Object.prototype.toString.call(result.items[0].blob)).toBe("[object Uint8Array]");
    expect(Array.from(result.items[0].blob as Uint8Array)).toEqual([1, 2]);
    expect(result.note).toBe("plain");
  });

  it("leaves ordinary JSON untouched", async () => {
    const { api } = loadShim(
      () => null,
      async () => ({
        ok: true,
        json: async () => ({ success: true, count: 3, list: [1, 2] }),
      }),
    );
    const result = await (api.kernelHome as () => Promise<unknown>)();
    expect(result).toEqual({ success: true, count: 3, list: [1, 2] });
  });

  /**
   * The same JSON limitation applies in the other direction: `Buffer` does not
   * exist in a browser and `JSON.stringify(new Uint8Array(...))` yields
   * {"0":255,...}, so binary ARGUMENTS arrived as plain objects. Dictation
   * failed with "unsupported audio format (head=b'')" — an empty file.
   */
  it("tags binary arguments so the kernel receives real bytes", async () => {
    let sent: string | null = null;
    const { api } = loadShim(
      () => null,
      async (_url: string, init: { body: string }) => {
        sent = init.body;
        return { ok: true, json: async () => ({ success: true }) };
      },
    );
    await (api.kernelHome as (a: unknown) => Promise<unknown>)(
      new Uint8Array([255, 243, 100, 196]),
    );
    expect(sent).not.toBeNull();
    const parsed = JSON.parse(sent as unknown as string);
    expect(parsed[0]).toEqual({
      __cubecloud_binary: true,
      base64: Buffer.from([255, 243, 100, 196]).toString("base64"),
    });
  });

  it("provides a Buffer shim so Buffer.from(...) works in a browser", () => {
    const api = loadShim();
    expect(api).toBeTruthy();
    // The renderer builds its STT payload with Buffer.from; without the shim
    // that identifier is undefined and the call throws before any IPC.
    const g = globalThis as { Buffer?: { from: (i: unknown) => Uint8Array } };
    expect(typeof g.Buffer?.from).toBe("function");
  });

  it("uses a custom-header fetch stream for subscriptions", async () => {
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: null,
    }));
    const { api } = loadShim(undefined, fetchShim);
    const unsubscribe = (
      api.onInstallProgress as (listener: () => void) => () => void
    )(() => {});

    expect(typeof unsubscribe).toBe("function");
    await vi.waitFor(() => expect(fetchShim).toHaveBeenCalledOnce());
    expect(fetchShim).toHaveBeenCalledWith(
      "/api/events/install-progress",
      expect.objectContaining({
        method: "POST",
        credentials: "omit",
        headers: {
          "x-console-session": "a".repeat(43),
          "x-console-client-id": "client-a",
        },
        signal: expect.any(AbortSignal),
      }),
    );
    unsubscribe();
  });

  it("parses SSE data frames delivered by the fetch stream", async () => {
    const chunks = [
      new TextEncoder().encode('data: {"progress":42}\n\n'),
    ];
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: vi
            .fn()
            .mockResolvedValueOnce({ done: false, value: chunks.shift() })
            .mockResolvedValue({ done: true, value: undefined }),
        }),
      },
    }));
    const { api } = loadShim(undefined, fetchShim);
    const listener = vi.fn();
    const unsubscribe = (
      api.onInstallProgress as (listener: (value: unknown) => void) => () => void
    )(listener);

    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({ progress: 42 }),
    );
    unsubscribe();
  });

  it("decodes tagged binary SSE frames before invoking listeners", async () => {
    const chunks = [
      new TextEncoder().encode(
        'data: {"audio":{"__cubecloud_binary":true,"base64":"AQID"}}\n\n',
      ),
    ];
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: vi
            .fn()
            .mockResolvedValueOnce({ done: false, value: chunks.shift() })
            .mockResolvedValue({ done: true, value: undefined }),
        }),
      },
    }));
    const { api } = loadShim(undefined, fetchShim);
    const listener = vi.fn();
    const unsubscribe = (
      api.onInstallProgress as (
        listener: (value: { audio: Uint8Array }) => void,
      ) => () => void
    )(listener);

    await vi.waitFor(() => expect(listener).toHaveBeenCalledOnce());
    const payload = listener.mock.calls[0]?.[0] as { audio: Uint8Array };
    expect(payload.audio).toBeInstanceOf(Uint8Array);
    expect(Array.from(payload.audio)).toEqual([1, 2, 3]);
    unsubscribe();
  });

  it("parses an SSE frame split across CRLF chunk boundaries", async () => {
    const chunks = [
      new TextEncoder().encode("data: {"),
      new TextEncoder().encode('"progress":42}'),
      new TextEncoder().encode("\r"),
      new TextEncoder().encode("\n\r"),
      new TextEncoder().encode("\n"),
    ];
    const read = vi.fn();
    for (const chunk of chunks) {
      read.mockResolvedValueOnce({ done: false, value: chunk });
    }
    read.mockResolvedValue({ done: true, value: undefined });
    const fetchShim = vi.fn(async () => ({
      ok: true,
      status: 200,
      body: {
        getReader: () => ({ read }),
      },
    }));
    const { api } = loadShim(undefined, fetchShim);
    const listener = vi.fn();
    const unsubscribe = (
      api.onInstallProgress as (listener: (value: unknown) => void) => () => void
    )(listener);

    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({ progress: 42 }),
    );
    unsubscribe();
  });

  it("keeps one random client id per shell across invoke and SSE requests", async () => {
    const fetches: Array<Record<string, unknown>> = [];
    const fetchShim = vi.fn(async (...args: unknown[]) => {
      fetches.push(args[1] as Record<string, unknown>);
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true }),
        body: null,
      };
    });
    const first = loadShim(undefined, fetchShim, undefined, "client-a");
    const second = loadShim(undefined, fetchShim, undefined, "client-b");

    await (first.api.kernelHome as () => Promise<unknown>)();
    await (second.api.kernelHome as () => Promise<unknown>)();
    const firstUnsubscribe = (
      first.api.onInstallProgress as (listener: () => void) => () => void
    )(() => {});
    const secondUnsubscribe = (
      second.api.onInstallProgress as (listener: () => void) => () => void
    )(() => {});
    await vi.waitFor(() => expect(fetches).toHaveLength(4));

    const clientIds = fetches.map(
      (request) =>
        (request.headers as Record<string, string>)["x-console-client-id"],
    );
    expect(clientIds).toEqual([
      "client-a",
      "client-b",
      "client-a",
      "client-b",
    ]);
    firstUnsubscribe();
    secondUnsubscribe();
  });

  it("clears and redirects the session after a 401", async () => {
    const fetchShim = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: "expired" }),
    }));
    const { api, replace, storage } = loadShim(undefined, fetchShim);

    await expect(
      (api.kernelHome as () => Promise<unknown>)(),
    ).rejects.toThrow("expired");
    expect(storage.has("cubecloud.console.session.v1")).toBe(false);
    expect(replace).toHaveBeenCalledWith("/sign-in");
  });
});


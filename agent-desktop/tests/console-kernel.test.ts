// console-backend C0 tests — registry/router invariants + parity gate.
//
// Verifies (doctrine §5 / C0's verify step):
//   1. Every seeded capability maps to a real preload bridge method
//      (kernel ⊆ preload) — the mechanical form of "shells are
//      interchangeable; the contract is not".
//   2. New-wiring capabilities (sessions family) are exactly the set
//      the parity check flagged as missing from preload in V2.10.80.
//   3. The HTTP router serves every route + /health and never throws
//      on garbage bodies.

import type {} from "../src/preload/index.d.ts";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { readFileSync, statSync } from "fs";
import { renderShimJs } from "../console-backend/shell.ts";
import { join } from "path";
import {
  ConsoleRouteRegistry,
  createConsoleServer,
} from "../console-backend/registry";
import {
  emitKernelEvent,
  seedGenericBridge,
  type PushSinks,
} from "../console-backend/generic-bridge";
import type { CubecloudAgentProbeResult } from "../src/main/cubecloud-agent-probe";

// Import the seeds indirectly: re-derive them from server.ts source
// (same regex the parity script uses) so the test fails when a seed
// is added to the server but not to the preload bridge.
const serverSrc = readFileSync(
  join(__dirname, "..", "console-backend", "server.ts"),
  "utf8",
);
const preloadSrc = readFileSync(
  join(__dirname, "..", "src", "preload", "index.ts"),
  "utf8",
);

const seededCaps = [
  ...serverSrc.matchAll(/name: "([a-zA-Z]\w*)",\s*\n\s*ipcChannel:/g),
].map((m) => m[1] as string);
const preloadMethods = new Set(
  [...preloadSrc.matchAll(/^ {2}([a-zA-Z]\w*):/gm)].map((m) => m[1] as string),
);

/** The sessions modules had NO preload bridge in V2.10.80 and homer's
 *  kernelHome is C1-new: these are the deliberate new-wiring additions.
 *  C1 wire-up (FirstRunScan, 2026-10-07) moved listWorkspaceSessions +
 *  listWorkspaceAgents into preload; the remaining two stay here until
 *  a renderer consumer lands. (The discovery family DOES map to
 *  existing preload methods — see the main parity test.) */
const NEW_WIRING = new Set(["getWorkspaceSessionSnapshot", "kernelHome"]);

type MainWorkspaceManifestFields = Pick<
  CubecloudAgentProbeResult,
  | "healthRefusal"
  | "healthStatus"
  | "transportUnreachable"
  | "manifest"
  | "manifestRefused"
  | "manifestRefusal"
  | "manifestStatus"
  | "contractDrift"
>;

type PreloadWorkspaceManifestFields = Pick<
  Awaited<ReturnType<Window["hermesAPI"]["workspaceProbe"]>>,
  keyof MainWorkspaceManifestFields
>;

function withServer(
  registry: ConsoleRouteRegistry,
  fn: (base: string) => Promise<void>,
  options: Parameters<typeof createConsoleServer>[1] = {},
): Promise<void> {
  const server = createConsoleServer(registry, options);
  return new Promise<void>((resolve, reject) => {
    server.listen(0, "127.0.0.1", async () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      try {
        await fn(`http://127.0.0.1:${port}`);
        server.close(() => resolve());
      } catch (error) {
        server.close(() => reject(error));
      }
    });
    server.on("error", reject);
  });
}

type LiveEventStream = {
  waitFor(text: string): Promise<void>;
  close(): Promise<void>;
};

async function openLiveEventStream(url: string): Promise<LiveEventStream> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "x-console-client-id": "client-a" },
  });
  if (!response.body) throw new Error("SSE response has no body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let closed = false;

  const waitFor = async (text: string): Promise<void> => {
    if (body.includes(text)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const readUntil = async (): Promise<void> => {
      while (!body.includes(text)) {
        const next = await reader.read();
        if (next.done) throw new Error("SSE stream ended unexpectedly");
        body += decoder.decode(next.value, { stream: true });
      }
    };
    try {
      await Promise.race([
        readUntil(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`timed out waiting for SSE data: ${text}`)),
            1_000,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  await waitFor(": connected");

  return {
    waitFor,
    async close() {
      if (closed) return;
      closed = true;
      await reader.cancel().catch(() => undefined);
    },
  };
}

function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result as ArrayBuffer));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsArrayBuffer(blob);
  });
}

describe("console-backend kernel (C0)", () => {
  it("defaults the standalone Helix MCP broker bind and advertisement to 6786", () => {
    expect(serverSrc).toMatch(
      /process\.env\.FOUNDRY_MCP_PORT\?\.trim\(\)\s*\|\|\s*6786/,
    );
    expect(serverSrc).toMatch(
      /process\.env\.FOUNDRY_MCP_HOST_PORT\?\.trim\(\)\s*\|\|\s*foundryMcpPort/,
    );
    expect(serverSrc).toContain('"host.docker.internal"');
    expect(serverSrc).not.toContain("FOUNDRY_MCP_ADVERTISED_PORT");
  });

  it("preload workspaceProbe preserves the main manifest contract", () => {
    expectTypeOf<PreloadWorkspaceManifestFields>().toEqualTypeOf<MainWorkspaceManifestFields>();
  });

  it("parity: every seed capability exists in the preload bridge (or is deliberate new-wiring)", () => {
    expect(seededCaps.length).toBeGreaterThan(0);
    for (const cap of seededCaps) {
      expect(
        preloadMethods.has(cap) || NEW_WIRING.has(cap),
        `capability ${cap} must map to a preload method or be in NEW_WIRING`,
      ).toBe(true);
    }
  });

  it("parity: the NEW_WIRING set really is missing from preload (guards against stale exceptions)", () => {
    for (const cap of NEW_WIRING) {
      if (seededCaps.includes(cap) && cap !== "kernelHome") {
        expect(preloadMethods.has(cap)).toBe(false);
      }
    }
  });

  it("new-wiring capabilities are covered by seededCaps (no dangling exceptions)", () => {
    for (const cap of NEW_WIRING) {
      expect(seededCaps).toContain(cap);
    }
  });

  it("GET /health returns capability inventory", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "sampleCap",
      ipcChannel: "sample-channel",
      handler: async () => ({ success: true }),
    });
    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/health`);
      const body = (await res.json()) as {
        status: string;
        capabilities: number;
        routes: Array<{ name: string; ipcChannel: string }>;
      };
      expect(res.status).toBe(200);
      expect(body.status).toBe("ok");
      expect(body.capabilities).toBe(1);
      expect(body.routes[0]).toEqual({
        name: "sampleCap",
        ipcChannel: "sample-channel",
      });
    });
  });

  it("POST /api/console/<name> invokes the handler with parsed args and returns JSON", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "echoCap",
      ipcChannel: "echo-channel",
      handler: async (args) => ({ success: true, echoed: args }),
    });
    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/echoCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
        body: JSON.stringify(["a", 2, { b: true }]),
      });
      const body = (await res.json()) as {
        success: boolean;
        echoed: unknown[];
      };
      expect(body.success).toBe(true);
      expect(body.echoed).toEqual(["a", 2, { b: true }]);
    });
  });

  it("unknown capability → 404 with a reason, never a crash", async () => {
    const registry = new ConsoleRouteRegistry();
    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/nope`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(res.status).toBe(404);
      const body = (await res.json()) as { success: boolean; error: string };
      expect(body.success).toBe(false);
      expect(body.error).toMatch(/no capability/);
    });
  });

  it("garbage body → 400 with a reason, server stays alive for the next request", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "pingCap",
      ipcChannel: "ping-channel",
      handler: async () => ({ success: true }),
    });
    await withServer(registry, async (base) => {
      // 400, not 500: unparseable JSON is a malformed REQUEST, not a server
      // fault. It used to surface as a 500 from inside the handler's own
      // `JSON.parse`, which read like a defect in the capability.
      const bad = await fetch(`${base}/api/console/pingCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
        body: "{oops",
      });
      expect(bad.status).toBe(400);
      expect((await bad.json()).error).toMatch(/invalid JSON/i);
      const ok = await fetch(`${base}/api/console/pingCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(ok.status).toBe(200);
    });
  });

  it("empty-body POST → handler receives empty args array", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "noArgCap",
      ipcChannel: "no-arg-channel",
      handler: async (args) => ({ success: true, count: args.length }),
    });
    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/noArgCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      const body = (await res.json()) as { success: boolean; count: number };
      expect(body.success).toBe(true);
      expect(body.count).toBe(0);
    });
  });

  // Scalar-returning capabilities (getHermesVersion → string | null,
  // getConfig → string | null, verifyInstall → boolean) must transport
  // their value verbatim. A `null` is a legitimate answer ("no value"),
  // not an absent one: collapsing it into `{ success: true }` makes the
  // renderer store an object where a string was promised, so
  // `hermesVersion.match(...)` throws "v.match is not a function" and the
  // Settings panel goes blank.
  it("POST /api/console/<name> transports a null result as JSON null, not an envelope", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "nullCap",
      ipcChannel: "null-channel",
      handler: async () => null,
    });
    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/nullCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toBeNull();
    });
  });

  it("POST /api/console/<name> transports scalars verbatim", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "stringCap",
      ipcChannel: "string-channel",
      handler: async () => "Hermes Agent v0.7.0",
    });
    registry.register({
      name: "falseCap",
      ipcChannel: "false-channel",
      handler: async () => false,
    });
    await withServer(registry, async (base) => {
      const s = await fetch(`${base}/api/console/stringCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(await s.json()).toBe("Hermes Agent v0.7.0");
      const f = await fetch(`${base}/api/console/falseCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(await f.json()).toBe(false);
    });
  });

  it("a handler returning undefined yields a transport ack (no body-less response)", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "voidCap",
      ipcChannel: "void-channel",
      handler: async () => undefined,
    });
    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/voidCap`, {
        method: "POST",
        headers: { "x-console-client-id": "client-a" },
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true });
    });
  });

  it("recursively decodes tagged request binaries and tags Buffer results", async () => {
    const registry = new ConsoleRouteRegistry();
    let received: unknown[] | undefined;
    registry.register({
      name: "binaryCap",
      ipcChannel: "binary-cap",
      handler: async (args) => {
        received = args;
        return {
          audio: Buffer.from([0, 1, 2, 253, 254, 255]),
          nested: { echo: args[0] },
        };
      },
    });

    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/binaryCap`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-console-client-id": "client-a",
        },
        body: JSON.stringify([
          {
            __cubecloud_binary: true,
            base64: Buffer.from([0, 1, 2]).toString("base64"),
          },
          {
            nested: [
              {
                __cubecloud_binary: true,
                base64: Buffer.from("voice").toString("base64"),
              },
            ],
          },
        ]),
      });

      expect(res.status).toBe(200);
      expect(Buffer.isBuffer(received?.[0])).toBe(true);
      expect(Array.from(received?.[0] as Buffer)).toEqual([0, 1, 2]);
      expect(
        Buffer.isBuffer(
          (
            received?.[1] as {
              nested: unknown[];
            }
          ).nested[0],
        ),
      ).toBe(true);
      expect(await res.json()).toEqual({
        audio: {
          __cubecloud_binary: true,
          base64: Buffer.from([0, 1, 2, 253, 254, 255]).toString("base64"),
        },
        nested: {
          echo: {
            __cubecloud_binary: true,
            base64: Buffer.from([0, 1, 2]).toString("base64"),
          },
        },
      });
    });
  });

  it("handles base64 boundary sizes and large binary payloads", async () => {
    const registry = new ConsoleRouteRegistry();
    registry.register({
      name: "binaryBoundaryCap",
      ipcChannel: "binary-boundary-cap",
      handler: async (args) => ({
        lengths: (args as Buffer[]).map((value) => {
          expect(Buffer.isBuffer(value)).toBe(true);
          return value.length;
        }),
        lastByte: (args[4] as Buffer).at(-1),
      }),
    });
    const boundaryValues = [
      Buffer.alloc(0),
      Buffer.from([1]),
      Buffer.from([1, 2]),
      Buffer.from([1, 2, 3]),
      Buffer.from(Array.from({ length: 200_000 }, (_, index) => index % 251)),
    ];

    await withServer(registry, async (base) => {
      const res = await fetch(`${base}/api/console/binaryBoundaryCap`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-console-client-id": "client-a",
        },
        body: JSON.stringify(
          boundaryValues.map((value) => ({
            __cubecloud_binary: true,
            base64: value.toString("base64"),
          })),
        ),
      });

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        lengths: [0, 1, 2, 3, 200_000],
        lastByte: 199_999 % 251,
      });
    });
  });

  it.each(["%%%", "A", "Zh==", "Zg="])(
    "rejects malformed tagged base64 %j before invoking a capability",
    async (base64) => {
      const registry = new ConsoleRouteRegistry();
      const handler = vi.fn(async () => ({ success: true }));
      registry.register({
        name: "binaryRejectCap",
        ipcChannel: "binary-reject-cap",
        handler,
      });

      await withServer(registry, async (base) => {
        const res = await fetch(`${base}/api/console/binaryRejectCap`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-console-client-id": "client-a",
          },
          body: JSON.stringify([
            {
              __cubecloud_binary: true,
              base64,
            },
          ]),
        });
        expect(res.status).toBe(400);
        expect((await res.json()).error).toMatch(/binary|base64/i);
        expect(handler).not.toHaveBeenCalled();
      });
    },
  );

  it("tags binary payloads on SSE push events", () => {
    const writes = vi.fn();
    const pushSinks: PushSinks = new Map([
      [
        "voice-audio",
        new Set([
          {
            clientId: "client-a",
            response: {
              destroyed: false,
              writableEnded: false,
              write: writes,
            } as never,
          },
        ]),
      ],
    ]);

    emitKernelEvent(pushSinks, "voice-audio", {
      audio: Buffer.from([4, 5, 6]),
    });

    expect(writes).toHaveBeenCalledWith(
      'data: {"audio":{"__cubecloud_binary":true,"base64":"BAUG"}}\n\n',
    );
  });

  it("drives STT and TTS registry handlers with fake binary over HTTP", async () => {
    const registry = new ConsoleRouteRegistry();
    await seedGenericBridge(registry, new Map());
    const nativeFetch = globalThis.fetch;
    let recordedAudio: number[] | null = null;
    const fakeProviderFetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/audio/transcriptions")) {
          const file = (init?.body as FormData).get("file") as Blob;
          recordedAudio = Array.from(new Uint8Array(await readBlob(file)));
          return {
            ok: true,
            json: async () => ({ text: "fake transcript" }),
          };
        }
        if (url.includes("/audio/speech")) {
          return {
            ok: true,
            arrayBuffer: async () =>
              Uint8Array.from([9, 8, 7, 6]).buffer,
          };
        }
        return nativeFetch(input, init);
      },
    );
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    vi.stubEnv("VOICE_TOOLS_OPENAI_KEY", "test-openai-key");
    vi.stubGlobal("fetch", fakeProviderFetch);

    try {
      await withServer(registry, async (base) => {
        const transcription = await fetch(
          `${base}/api/console/voiceTranscribe`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-console-client-id": "client-a",
            },
            body: JSON.stringify([
              {
                __cubecloud_binary: true,
                base64: "AQID",
              },
            ]),
          },
        );
        expect(transcription.status).toBe(200);
        expect(await transcription.json()).toMatchObject({
          success: true,
          text: "fake transcript",
          provider: "groq",
        });
        expect(recordedAudio).toEqual([1, 2, 3]);

        const synthesis = await fetch(
          `${base}/api/console/voiceSynthesize`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-console-client-id": "client-a",
            },
            body: JSON.stringify(["fake speech"]),
          },
        );
        expect(synthesis.status).toBe(200);
        expect(await synthesis.json()).toEqual({
          success: true,
          audio: {
            __cubecloud_binary: true,
            base64: "CQgHBg==",
          },
          error: null,
        });
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("keeps a channel live when one of multiple SSE subscribers closes", async () => {
    const registry = new ConsoleRouteRegistry();
    const pushSinks: PushSinks = new Map();
    const channel = "chat-chunk";
    let first: LiveEventStream | undefined;
    let second: LiveEventStream | undefined;

    await withServer(
      registry,
      async (base) => {
        try {
          first = await openLiveEventStream(`${base}/api/events/${channel}`);
          second = await openLiveEventStream(`${base}/api/events/${channel}`);

          await first.close();
          await vi.waitFor(() => {
            const current = pushSinks.get(channel);
            expect(
              current === undefined ||
                (current instanceof Set && current.size === 1),
            ).toBe(true);
          });

          emitKernelEvent(
            pushSinks,
            channel,
            { chunk: "still live" },
            "client-a",
          );
          await second.waitFor('data: {"chunk":"still live"}');
          expect(pushSinks.get(channel)).toBeInstanceOf(Set);
          expect((pushSinks.get(channel) as Set<unknown>).size).toBe(1);

          await second.close();
          await vi.waitFor(() => expect(pushSinks.has(channel)).toBe(false));
        } finally {
          await first?.close();
          await second?.close();
        }
      },
      { pushSinks },
    );
  });
});
describe("browser-shell shim — subscription contract", () => {
  // Regression for "Settings panel is destroyed: destroy is not a function".
  // The shim generated a `<name>: (...args) => kernelInvoke(...)` stub for
  // EVERY method, so `onInstallProgress` returned a Promise instead of the
  // unsubscribe function Electron returns. The first `off()` then threw, and
  // React reports that as "destroy is not a function" for a useEffect
  // cleanup. Measured 2026-11-03.
  const fakeRegistry = {
    list: () => [
      { name: "getConfig", ipcChannel: "get-config" },
      { name: "onInstallProgress", ipcChannel: "install-progress" },
      { name: "onChatChunk", ipcChannel: "chat-chunk" },
    ],
  };

  it("generates on* methods as subscriptions, not invoke stubs", () => {
    const js = renderShimJs(fakeRegistry);
    expect(js).toMatch(/onInstallProgress: \(listener\) => kernelSubscribe\(/);
    expect(js).toMatch(/onChatChunk: \(listener\) => kernelSubscribe\(/);
    // They must NOT also be invoke stubs.
    expect(js).not.toMatch(/onInstallProgress: \(\.\.\.args\) => kernelInvoke/);
  });

  it("keeps request/response methods as invoke stubs", () => {
    const js = renderShimJs(fakeRegistry);
    expect(js).toMatch(
      /getConfig: \(\.\.\.args\) => kernelInvoke\("getConfig"/,
    );
  });

  it("returns a callable unsubscribe function from every subscription path", () => {
    const js = renderShimJs(fakeRegistry);
    // kernelSubscribe must return a function, and so must window.electron.on.
    expect(js).toMatch(
      /function kernelSubscribe[\s\S]*?return \(\) => controller\.abort\(\)/,
    );
    expect(js).toMatch(
      /on: \(channel, listener\) => kernelSubscribe\(channel, listener\)/,
    );
    // The object form is exactly what broke: `{ close: ... }` is not callable.
    expect(js).not.toMatch(/return \{ close:/);
    expect(js).not.toContain("EventSource");
  });
});

// ── Regression: the four defects measured 2026-11-03 by driving a real
// browser against the joined stack. Each one either crashed a view or killed
// the kernel, and each was invisible to `curl /health`.
describe("kernel contract regressions (measured live, not read)", () => {
  it("does not turn a null result into an object", () => {
    // getHermesVersion returns string | null. `result ?? {success:true}`
    // handed the renderer an object where its type said string-or-null, and
    // Settings did `v.match(...)` on it -> "v.match is not a function".
    const src = readFileSync(
      join(__dirname, "..", "console-backend", "registry.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/result \?\? \{ success: true \}/);
    expect(src).toMatch(/result === undefined \? \{ success: true \} : result/);
  });

  it("bridges sync-session-cache and refresh-hermes-version", () => {
    // Both are kind:"manual". Without a case they fell to the notBridged
    // stub, so Sessions did `synced.slice(...)` on an object and Settings did
    // `v.match(...)` on one. Two hard crashes, same root cause.
    const src = readFileSync(
      join(__dirname, "..", "console-backend", "generic-bridge.ts"),
      "utf8",
    );
    expect(src).toMatch(/case "refresh-hermes-version":/);
    expect(src).toMatch(/case "sync-session-cache":/);
  });

  it("never throws out of the API health probe", () => {
    // getApiUrl() throws when the config says ssh but no tunnel is live. The
    // poller awaited it inside setInterval(async), which is an unhandled
    // rejection -> process exit -> crash loop behind a green healthcheck.
    const src = readFileSync(
      join(__dirname, "..", "src", "main", "hermes.ts"),
      "utf8",
    );
    const ready = src.slice(src.indexOf("function isApiServerReady"));
    const body = ready.slice(0, ready.indexOf("const mod = url.startsWith"));
    expect(body).toMatch(/resolve\(false\)/);
    expect(body).toMatch(/try\s*\{/);
  });

  it("wraps every async timer body so a rejection cannot exit the process", () => {
    const src = readFileSync(
      join(__dirname, "..", "src", "main", "hermes.ts"),
      "utf8",
    );
    const asyncTimers =
      src.match(/set(?:Interval|Timeout)\(async \(\) => \{[\s\S]{0,600}/g) ||
      [];
    expect(asyncTimers.length).toBeGreaterThan(0);
    for (const t of asyncTimers) {
      expect(t).toMatch(/try\s*\{/);
    }
  });

  it("guards the process against stray rejections and throws", () => {
    const src = readFileSync(
      join(__dirname, "..", "console-backend", "server.ts"),
      "utf8",
    );
    expect(src).toMatch(/process\.on\("unhandledRejection"/);
    expect(src).toMatch(/process\.on\("uncaughtException"/);
  });

  it("requires a real SSH host before treating a connection as SSH", () => {
    // `conn.mode === "ssh" && conn.ssh` is truthy with host:"", so a
    // half-written config sent every code path to a nonexistent remote.
    const app = readFileSync(
      join(__dirname, "..", "src", "renderer", "src", "App.tsx"),
      "utf8",
    );
    expect(app).not.toMatch(/conn\.mode === "ssh" && conn\.ssh\)/);
    expect(app).toMatch(/conn\.mode === "ssh" && conn\.ssh\?\.host/);
  });
});

// Every `delegate` entry names a function the bridge will call by string. The
// dispatch table is GENERATED from src/main/index.ts, and the generator used to
// record index.ts's local import alias (`getPlan as getStoredPlan` -> it stored
// "getStoredPlan"). The bridge then called `plans.getStoredPlan`, which does not
// exist, so three capabilities answered "module ./plans has no export
// getStoredPlan" forever while still advertising as available. This test walks
// the generated table the same way the bridge does.
describe("dispatch table delegate targets", () => {
  const tablePath = join(
    __dirname,
    "..",
    "console-backend",
    "dispatch-table.json",
  );
  const srcMain = join(__dirname, "..", "src", "main");
  const table = JSON.parse(readFileSync(tablePath, "utf8")) as {
    entries: Array<{
      channel: string;
      kind: string;
      fn?: string;
      module?: string;
    }>;
  };

  const exportedNames = (file: string): Set<string> => {
    const src = readFileSync(file, "utf8");
    const names = new Set<string>();
    for (const re of [
      /\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
      /\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,
      /\bexport\s+(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g,
    ]) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) names.add(m[1]);
    }
    for (const re of [
      /\bexport\s*\{([^}]*)\}/g,
      /\bexport\s+const\s*\{([^}]*)\}/g,
    ]) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        for (const part of m[1].split(",")) {
          const seg = part.trim();
          if (!seg) continue;
          const as = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(seg);
          names.add(as ? as[1] : seg.split(/\s+/)[0]);
        }
      }
    }
    return names;
  };

  const resolveModule = (spec: string): string | null => {
    const base = join(srcMain, spec);
    for (const c of [`${base}.ts`, join(base, "index.ts"), `${base}.tsx`]) {
      try {
        statSync(c);
        return c;
      } catch {
        /* try next */
      }
    }
    return null;
  };

  it("resolves every delegate to a real module export", () => {
    const delegates = table.entries.filter(
      (e) => e.kind === "delegate" && e.fn && e.module,
    );
    expect(delegates.length).toBeGreaterThan(100);

    const cache = new Map<string, Set<string>>();
    const missing: string[] = [];
    for (const e of delegates) {
      const file = resolveModule(e.module!);
      if (!file) {
        missing.push(`${e.channel}: module ${e.module} not found`);
        continue;
      }
      if (!cache.has(file)) cache.set(file, exportedNames(file));
      if (!cache.get(file)!.has(e.fn!)) {
        missing.push(`${e.channel}: ${e.module} has no export ${e.fn}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("records the export name, not the importer's local alias", () => {
    // Regression guard for the generator bug itself.
    const byChannel = new Map(table.entries.map((e) => [e.channel, e]));
    expect(byChannel.get("plans-get")?.fn).toBe("getPlan");
    expect(byChannel.get("kanban-create-task")?.fn).toBe("createTask");
    expect(byChannel.get("kanban-dispatch-once")?.fn).toBe("dispatchOnce");
  });
});

// `open-external` must stay registered, but it cannot be executed kernel-side:
// browsers only grant popup activation during the renderer's synchronous click
// path. The kernel advertises the desktop-only result while the generated shim
// opens allowed URLs locally.
describe("open-external browser-local contract", () => {
  const bridgeSrc = readFileSync(
    join(__dirname, "..", "console-backend", "generic-bridge.ts"),
    "utf8",
  );
  const handlerStart = bridgeSrc.indexOf('case "open-external":');
  const handlerEnd = bridgeSrc.indexOf("// ── Filesystem family", handlerStart);
  const handlerSrc = bridgeSrc.slice(handlerStart, handlerEnd);

  it("keeps the channel as an explicit desktop-only kernel response", () => {
    expect(handlerStart).toBeGreaterThanOrEqual(0);
    expect(handlerSrc).toContain("success: false");
    expect(handlerSrc).toContain("desktopOnly: true");
    expect(handlerSrc).toContain(
      'error: "External URLs are opened by the browser shell"',
    );
    expect(handlerSrc).not.toContain("globalThis.open");
  });

  it("generates openExternal as a browser-local shim method", () => {
    const shim = renderShimJs({
      list: () => [{ name: "openExternal", ipcChannel: "open-external" }],
    });
    expect(shim).toMatch(/function kernelOpenExternal\(rawUrl\)/);
    expect(shim).toMatch(/openExternal: \(url\) => kernelOpenExternal\(url\)/);
    expect(shim).not.toMatch(/openExternal: \(\.\.\.args\) => kernelInvoke/);
    expect(shim).toContain(
      'window.open(url.href, "_blank", "noopener,noreferrer")',
    );
    expect(shim).toContain("if (opened) opened.opener = null");
  });
});

describe("workspace lifecycle browser boundary", () => {
  it("advertises lifecycle capabilities as desktop-only", async () => {
    const { seedGenericBridge } =
      await import("../console-backend/generic-bridge");
    const registry = new ConsoleRouteRegistry();
    await seedGenericBridge(registry, new Map());

    for (const name of [
      "workspaceSupervisorStart",
      "workspaceSupervisorStop",
      "workspaceLifecycleInspect",
      "workspaceLifecycleAdopt",
      "workspaceLifecycleStatus",
      "workspaceLifecycleStart",
      "workspaceLifecycleStop",
      "workspaceLifecycleRestart",
    ]) {
      const capability = registry.get(name);
      expect(
        capability,
        `${name} must be reachable in the kernel`,
      ).toBeDefined();
      await expect(capability!.handler([])).resolves.toEqual({
        ok: false,
        desktopOnly: true,
        error: "Managed lifecycle is available in the desktop/operator CLI",
      });
    }
  });

  it("keeps legacy supervisor start and stop browser-only blocked", () => {
    for (const name of [
      "workspaceSupervisorStart",
      "workspaceSupervisorStop",
    ]) {
      const start = serverSrc.indexOf(`name: "${name}"`);
      const end = serverSrc.indexOf("registry.register", start + 1);
      const registration = serverSrc.slice(start, end);

      expect(registration).toContain("desktopOnly: true");
      expect(registration).toContain("blocked: true");
      expect(registration).not.toContain("startWorkspaceSupervisor");
      expect(registration).not.toContain("stopWorkspaceSupervisor");
    }
  });
});

describe("workspace audit browser boundary", () => {
  it("bridges an allowlisted, pathless audit list result", async () => {
    const { seedGenericBridge } =
      await import("../console-backend/generic-bridge");
    const registry = new ConsoleRouteRegistry();
    await seedGenericBridge(registry, new Map());

    const capability = registry.get("workspaceAuditList");
    expect(
      capability,
      "workspaceAuditList must be reachable in the kernel",
    ).toBeDefined();
    const result = (await capability!.handler([
      "C:\\private\\workspace-actions.jsonl",
    ])) as {
      ok: boolean;
      rows: unknown[];
      error: string | null;
    };
    expect(Object.keys(result).sort()).toEqual(["error", "ok", "rows"]);
    expect(Array.isArray(result.rows)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("workspace-actions.jsonl");
  });
});

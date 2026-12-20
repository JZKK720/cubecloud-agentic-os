/**
 * Raven harness adapter tests (`src/main/harnesses/raven-harness.ts`).
 *
 * Raven's headless gateway is **WebSocket RPC on 18792**: `ws://…/rpc` with an
 * `X-Raven-Token` header from `~/.raven/serve.json`. There is no
 * `/v1/chat/completions` route. The adapter speaks the RPC directly:
 *
 *   system.hello {client_version, surface}
 *     → turn.subscribe {session_key} → {subscription_id, running}
 *     → turn.send {session_key, content, channel, chat_id} → {turn_id, accepted}
 *     ← "event" notifications {subscription_id, event:{type, payload}}
 *     → turn.cancel {session_key, turn_id}
 *
 * `RAVEN_SERVE_TOKEN` is set for the suite so the adapter reads a token; the
 * socket factory is injected so no real gateway or network I/O runs.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tmpdir } from "os";
import { join } from "path";
import type { HarnessTurnDelta } from "@cubecloud/platform-core";

vi.mock("../src/main/config", () => ({
  getConfigValue: () => null,
  setConfigValue: () => undefined,
  getConnectionConfig: () => ({ mode: "local" }),
  getPublicConnectionConfig: () => ({ mode: "local" }),
  readDesktopConfig: () => ({}),
  validateConfig: () => ({ valid: true, errors: [] }),
  getApiServerKey: () => "",
  getApiServerPort: () => 8642,
}));
vi.mock("../src/main/ssh-tunnel", () => ({
  isSshTunnelActive: () => false,
  getSshTunnelUrl: () => null,
}));

type Handlers = {
  onOpen(): void;
  onMessage(data: string): void;
  onError(): void;
  onClose(code: number): void;
};

/** Fake Raven socket: records requests and lets the test push notifications. */
function createFakeSocket() {
  const sent: Array<{ method: string; params: Record<string, unknown> }> = [];
  let handlers: Handlers | null = null;
  let closed = false;
  let pendingId = 0;
  const resultQueues = new Map<string, Array<Record<string, unknown>>>();

  const socket = {
    send(data: string) {
      const msg = JSON.parse(data) as {
        id: number;
        method: string;
        params: Record<string, unknown>;
      };
      sent.push({ method: msg.method, params: msg.params });
      const queued = resultQueues.get(msg.method);
      if (queued && queued.length > 0) {
        const result = queued.shift()!;
        queueMicrotask(() =>
          handlers?.onMessage(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result })),
        );
      } else if (msg.method === "turn.cancel") {
        queueMicrotask(() =>
          handlers?.onMessage(
            JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { cancelled: true } }),
          ),
        );
      } else {
        pendingId = msg.id;
      }
    },
    close() {
      closed = true;
    },
    setHandlers(h: Handlers) {
      handlers = h;
    },
  };

  return {
    socket,
    sent,
    get closed() {
      return closed;
    },
    open() {
      handlers?.onOpen();
    },
    emitEvent(event: Record<string, unknown>, subscriptionId = "sub-1") {
      handlers?.onMessage(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "event",
          params: { subscription_id: subscriptionId, event },
        }),
      );
    },
    respond(method: string, result: Record<string, unknown>) {
      handlers?.onMessage(
        JSON.stringify({
          jsonrpc: "2.0",
          id: pendingId,
          result,
        }),
      );
    },
    fail(method: string, code: number, message: string) {
      handlers?.onMessage(
        JSON.stringify({
          jsonrpc: "2.0",
          id: pendingId,
          error: { code, message },
        }),
      );
    },
    queueResult(method: string, result: Record<string, unknown>) {
      const q = resultQueues.get(method) ?? [];
      q.push(result);
      resultQueues.set(method, q);
    },
    failOnMethodError: (code: number, message: string) => {
      handlers?.onMessage(
        JSON.stringify({
          jsonrpc: "2.0",
          id: pendingId,
          error: { code, message },
        }),
      );
    },
    closeFromServer() {
      handlers?.onClose(1006);
    },
    failSocket() {
      handlers?.onError();
    },
  };
}

/** Drive the handshake: hello → subscribe → send, so `turn.send` is on the wire. */
async function driveHandshake(fake: ReturnType<typeof createFakeSocket>) {
  fake.queueResult("system.hello", {
    server_version: "0.1.0",
    session: { default_channel: "tui", default_session_key: "tui:default" },
  });
  fake.queueResult("turn.subscribe", {
    subscription_id: "sub-1",
    running: false,
  });
  fake.queueResult("turn.send", {
    turn_id: "turn-1",
    accepted: true,
    naming: false,
  });
  fake.open();
  await vi.waitFor(() =>
    expect(fake.sent.some((s) => s.method === "turn.send")).toBe(true),
  );
}

async function collect(
  iterable: AsyncIterable<HarnessTurnDelta>,
): Promise<HarnessTurnDelta[]> {
  const deltas: HarnessTurnDelta[] = [];
  for await (const d of iterable) deltas.push(d);
  return deltas;
}

describe("raven harness adapter (WebSocket RPC)", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.RAVEN_SERVE_TOKEN = "test-token";
  });

  afterEach(() => {
    delete process.env.RAVEN_SERVE_TOKEN;
    vi.restoreAllMocks();
  });

  it("constructs a full harness with an honest websocket profile", async () => {
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness();
    expect(harness.profile.providerId).toBe("raven");
    expect(harness.profile.displayName).toBe("Raven");
    expect(harness.profile.transport).toBe("websocket");
    expect(harness.profile.supportsStreaming).toBe(true);
    expect(harness.profile.supportsCompaction).toBe(false);
    expect(harness.profile.supportsTurnExecution).toBe(true);
  });

  it("runs the hello → subscribe → send handshake and streams text to done", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness({ connect: () => fake.socket });

    const run = collect(
      harness.turns.runTurn({
        sessionId: "desk-session-1",
        message: "hi",
        history: [],
      }),
    );
    await driveHandshake(fake);
    fake.emitEvent({ type: "message.start", payload: { turn_id: "turn-1" } });
    fake.emitEvent({ type: "token.delta", payload: { text: "Hel" } });
    fake.emitEvent({ type: "token.delta", payload: { text: "lo" } });
    fake.emitEvent({
      type: "message.complete",
      payload: {
        turn_id: "turn-1",
        usage: { prompt_tokens: 7, completion_tokens: 3 },
      },
    });
    const deltas = await run;

    expect(fake.sent.map((s) => s.method)).toEqual([
      "system.hello",
      "turn.subscribe",
      "turn.send",
    ]);
    expect(fake.sent[0]!.params.client_version).toMatch(
      /^\d+\.\d+\.\d+/,
    );
    expect(fake.sent[0]!.params.surface).toBe("shell");
    expect(fake.sent[1]!.params.session_key).toBe("desk-session-1");
    expect(fake.sent[2]!.params).toMatchObject({
      session_key: "desk-session-1",
      content: "hi",
      channel: "tui",
    });

    expect(
      deltas.filter((d) => d.type === "text").map((d) => (d as { content: string }).content),
    ).toEqual(["Hel", "lo"]);
    expect(deltas.find((d) => d.type === "usage")).toMatchObject({
      promptTokens: 7,
      completionTokens: 3,
    });
    expect(deltas.at(-1)).toEqual({ type: "done", sessionId: "desk-session-1" });
    expect(fake.closed).toBe(true);
  });

  it("maps reasoning, tool calls and tool results onto deltas", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness({ connect: () => fake.socket });
    const run = collect(
      harness.turns.runTurn({ sessionId: "s1", message: "go", history: [] }),
    );
    await driveHandshake(fake);
    fake.emitEvent({ type: "thinking.delta", payload: { text: "hmm" } });
    fake.emitEvent({
      type: "tool.start",
      payload: { tool_call_id: "c1", name: "read_file", arguments: { p: "a" } },
    });
    fake.emitEvent({
      type: "tool.complete",
      payload: { tool_call_id: "c1", result_preview: "contents" },
    });
    fake.emitEvent({ type: "message.complete", payload: { usage: {} } });
    const deltas = await run;

    expect(deltas.find((d) => d.type === "reasoning")).toMatchObject({
      content: "hmm",
    });
    expect(deltas.find((d) => d.type === "tool_call")).toMatchObject({
      callId: "c1",
      name: "read_file",
    });
    expect(deltas.find((d) => d.type === "tool_result")).toMatchObject({
      callId: "c1",
      content: "contents",
    });
  });

  it("surfaces Raven's no-provider error as an actionable error delta, then done", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness({ connect: () => fake.socket });
    const run = collect(
      harness.turns.runTurn({ sessionId: "s1", message: "hi", history: [] }),
    );
    await driveHandshake(fake);
    fake.emitEvent({
      type: "error",
      payload: { code: -32603, message: "internal_error", reason: "internal" },
    });
    const deltas = await run;

    const errorDelta = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(errorDelta?.code).toBe("raven-internal-error");
    expect(errorDelta?.message).toMatch(/raven onboard/);
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("maps the model_not_available code to a dedicated routing error", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness({ connect: () => fake.socket });
    const run = collect(
      harness.turns.runTurn({ sessionId: "s1", message: "hi", history: [] }),
    );
    await driveHandshake(fake);
    fake.emitEvent({
      type: "error",
      payload: { code: -32008, message: "model_not_available" },
    });
    const deltas = await run;
    const errorDelta = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(errorDelta?.code).toBe("raven-model-not-available");
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("is honest when the gateway token is missing (gateway not running)", async () => {
    delete process.env.RAVEN_SERVE_TOKEN;
    // Point RAVEN_HOME at a directory with no serve.json so a gateway running
    // on the test machine cannot satisfy the token lookup.
    process.env.RAVEN_HOME = join(tmpdir(), `raven-home-missing-${Date.now()}`);
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const connect = vi.fn();
    const harness = createRavenHarness({ connect });
    const deltas = await collect(
      harness.turns.runTurn({ sessionId: "s1", message: "hi", history: [] }),
    );
    delete process.env.RAVEN_HOME;
    expect(connect).not.toHaveBeenCalled();
    const errorDelta = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(errorDelta?.code).toBe("raven-token-missing");
    expect(errorDelta?.message).toMatch(/raven serve/);
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("a socket failure before any event still ends with an error + done", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness({ connect: () => fake.socket });
    const run = collect(
      harness.turns.runTurn({ sessionId: "s1", message: "hi", history: [] }),
    );
    await vi.waitFor(() => expect(fake.sent.length).toBe(0));
    fake.failSocket();
    const deltas = await run;
    expect((deltas.find((d) => d.type === "error") as { code?: string })?.code).toBe(
      "raven-gateway-unreachable",
    );
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("relays the requesting turn abort into turn.cancel and ends with done", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const controller = new AbortController();
    const harness = createRavenHarness({ connect: () => fake.socket });
    const run = collect(
      harness.turns.runTurn({
        sessionId: "s-abort",
        message: "hi",
        history: [],
        signal: controller.signal,
      }),
    );
    await driveHandshake(fake);
    controller.abort();
    const deltas = await run;

    expect(fake.sent.some((s) => s.method === "turn.cancel")).toBe(true);
    expect(deltas.at(-1)).toEqual({ type: "done", sessionId: "s-abort" });
  });

  it("oneShot streams a turn on an ephemeral session key", async () => {
    const fake = createFakeSocket();
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness({ connect: () => fake.socket });
    const answer = harness.models.oneShot("ping");
    await driveHandshake(fake);
    fake.emitEvent({ type: "token.delta", payload: { text: "answer text" } });
    fake.emitEvent({ type: "message.complete", payload: {} });
    await expect(answer).resolves.toBe("answer text");
    expect(
      String(fake.sent.find((s) => s.method === "turn.send")!.params.session_key),
    ).toMatch(/^desk-oneshot-/);
  });

  it("compactHistory is a no-op (profile supportsCompaction false)", async () => {
    const { createRavenHarness } = await import(
      "../src/main/harnesses/raven-harness"
    );
    const harness = createRavenHarness();
    const history = [{ role: "user", content: "a" }];
    const result = await harness.models.compactHistory(history, 1000);
    expect(result.compacted).toBe(false);
    expect(result.history).toBe(history);
  });

  it("registry wires the real adapter for raven", async () => {
    const { createHarnessRegistry } = await import(
      "../src/main/harnesses/registry"
    );
    const registry = createHarnessRegistry();
    const raven = registry.adapters.get("raven")!;
    expect(raven.profile.providerId).toBe("raven");
    expect(raven.profile.transport).toBe("websocket");
    expect(raven.profile.supportsTurnExecution).toBe(true);
  });

  it("ignores a remote Hermes URL when resolving the Raven gateway host", async () => {
    vi.resetModules();
    vi.doMock("../src/main/config", () => ({
      getConfigValue: () => null,
      getConnectionConfig: () => ({
        mode: "remote",
        remoteUrl: "http://host.docker.internal:6767",
        gatewayRuntimePreset: "hermes",
      }),
    }));
    const { resolveRavenBaseUrl } = await import(
      "../src/main/harnesses/raven-harness"
    );
    expect(resolveRavenBaseUrl()).toBe("http://127.0.0.1:18792");
  });

  it("follows the remote URL when the gateway preset is raven", async () => {
    vi.resetModules();
    vi.doMock("../src/main/config", () => ({
      getConfigValue: () => null,
      getConnectionConfig: () => ({
        mode: "remote",
        remoteUrl: "http://192.168.1.50:8642",
        gatewayRuntimePreset: "raven",
      }),
    }));
    const { resolveRavenBaseUrl } = await import(
      "../src/main/harnesses/raven-harness"
    );
    expect(resolveRavenBaseUrl()).toBe("http://192.168.1.50:18792");
  });
});

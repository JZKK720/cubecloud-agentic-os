import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConsoleRouteRegistry, createConsoleServer } from "../console-backend/registry";
import {
  emitKernelEvent,
  seedGenericBridge,
  type PushSinks,
} from "../console-backend/generic-bridge";

type ChatCallbacks = {
  onChunk: (chunk: string) => void;
  onReasoningChunk: (chunk: string) => void;
  onDone: (sessionId: string) => void;
  onError: (error: string) => void;
  onToolProgress: (tool: unknown) => void;
  onUsage: (usage: unknown) => void;
};

const chatMock = vi.hoisted(() => {
  const calls: Array<{
    callbacks: ChatCallbacks;
    abort: ReturnType<typeof vi.fn>;
    resolve: (value: { response: string; sessionId?: string }) => void;
  }> = [];
  return {
    calls,
    sendMessage: vi.fn(
      async (
        _message: unknown,
        callbacks: ChatCallbacks,
      ): Promise<{
        abort: () => void;
        promise: Promise<{ response: string; sessionId?: string }>;
      }> => {
        let resolve!: (value: {
          response: string;
          sessionId?: string;
        }) => void;
        const promise = new Promise<{ response: string; sessionId?: string }>(
          (done) => {
            resolve = done;
          },
        );
        const abort = vi.fn();
        calls.push({ callbacks, abort, resolve });
        return { abort, promise };
      },
    ),
  };
});

const CLIENT_A = "client-a";
const CLIENT_B = "client-b";

type LiveEventStream = {
  body(): string;
  waitFor(text: string): Promise<void>;
  close(): Promise<void>;
};

async function openLiveEventStream(
  base: string,
  channel: string,
  clientId: string,
): Promise<LiveEventStream> {
  const response = await fetch(`${base}/api/events/${channel}`, {
    method: "POST",
    headers: { "x-console-client-id": clientId },
  });
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("SSE response has no body");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let closed = false;
  const pump = (async () => {
    while (!closed) {
      const next = await reader.read();
      if (next.done) break;
      body += decoder.decode(next.value, { stream: true });
    }
  })();
  const waitFor = async (text: string): Promise<void> => {
    await vi.waitFor(() => expect(body).toContain(text), { timeout: 1_000 });
  };
  await waitFor(": connected");

  return {
    body: () => body,
    waitFor,
    async close() {
      if (closed) return;
      closed = true;
      await reader.cancel().catch(() => undefined);
      await pump.catch(() => undefined);
    },
  };
}

async function withKernel(
  setup: (registry: ConsoleRouteRegistry, pushSinks: PushSinks) => void,
  run: (base: string, pushSinks: PushSinks) => Promise<void>,
): Promise<void> {
  const registry = new ConsoleRouteRegistry();
  const pushSinks: PushSinks = new Map();
  setup(registry, pushSinks);
  const server = createConsoleServer(registry, { pushSinks });

  await new Promise<void>((resolve, reject) => {
    server.listen(0, "127.0.0.1", async () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      try {
        await run(`http://127.0.0.1:${port}`, pushSinks);
        server.close(() => resolve());
      } catch (error) {
        server.close(() => reject(error));
      }
    });
    server.on("error", reject);
  });
}

describe("console client integrity", () => {
  beforeEach(() => {
    chatMock.calls.length = 0;
    chatMock.sendMessage.mockClear();
  });

  it("validates x-console-client-id and passes it to capability handlers", async () => {
    await withKernel(
      (registry) => {
        registry.register({
          name: "clientContext",
          ipcChannel: "client-context",
          handler: async (_args, context) => context,
        });
      },
      async (base) => {
        const missing = await fetch(`${base}/api/console/clientContext`, {
          method: "POST",
          body: "[]",
        });
        expect(missing.status).toBe(400);

        const invalid = await fetch(`${base}/api/console/clientContext`, {
          method: "POST",
          headers: { "x-console-client-id": "bad client id" },
          body: "[]",
        });
        expect(invalid.status).toBe(400);

        const valid = await fetch(`${base}/api/console/clientContext`, {
          method: "POST",
          headers: { "x-console-client-id": CLIENT_A },
          body: "[]",
        });
        expect(valid.status).toBe(200);
        expect(await valid.json()).toEqual({ clientId: CLIENT_A });
      },
    );
  });

  it("routes chat events only to the invoking client and fans global events out", async () => {
    await withKernel(
      (registry, pushSinks) => {
        registry.register({
          name: "emitChatForCaller",
          ipcChannel: "emit-chat-for-caller",
          handler: async (_args, context) => {
            emitKernelEvent(
              pushSinks,
              "chat-chunk",
              `private ${context!.clientId}`,
              context!.clientId,
            );
            return { success: true };
          },
        });
        registry.register({
          name: "emitGlobal",
          ipcChannel: "emit-global",
          handler: async () => {
            emitKernelEvent(pushSinks, "install-progress", "global progress");
            return { success: true };
          },
        });
      },
      async (base, pushSinks) => {
        const chatA = await openLiveEventStream(
          base,
          "chat-chunk",
          CLIENT_A,
        );
        const chatB = await openLiveEventStream(
          base,
          "chat-chunk",
          CLIENT_B,
        );
        const progressA = await openLiveEventStream(
          base,
          "install-progress",
          CLIENT_A,
        );
        const progressB = await openLiveEventStream(
          base,
          "install-progress",
          CLIENT_B,
        );

        try {
          const chatInvoke = await fetch(
            `${base}/api/console/emitChatForCaller`,
            {
              method: "POST",
              headers: { "x-console-client-id": CLIENT_A },
              body: "[]",
            },
          );
          expect(chatInvoke.status).toBe(200);
          await chatA.waitFor(`data: "private ${CLIENT_A}"`);
          await new Promise((resolve) => setTimeout(resolve, 30));
          expect(chatB.body()).not.toContain(`private ${CLIENT_A}`);

          const chatBInvoke = await fetch(
            `${base}/api/console/emitChatForCaller`,
            {
              method: "POST",
              headers: { "x-console-client-id": CLIENT_B },
              body: "[]",
            },
          );
          expect(chatBInvoke.status).toBe(200);
          await chatB.waitFor(`data: "private ${CLIENT_B}"`);
          expect(chatA.body()).not.toContain(`private ${CLIENT_B}`);

          const globalInvoke = await fetch(`${base}/api/console/emitGlobal`, {
            method: "POST",
            headers: { "x-console-client-id": CLIENT_A },
            body: "[]",
          });
          expect(globalInvoke.status).toBe(200);
          await progressA.waitFor('data: "global progress"');
          await progressB.waitFor('data: "global progress"');
        } finally {
          await chatA.close();
          await progressA.close();
          try {
            await vi.waitFor(() => {
              expect(
                [...pushSinks.get("chat-chunk")!].map((sink) => sink.clientId),
              ).toEqual([CLIENT_B]);
              expect(
                [...pushSinks.get("install-progress")!].map(
                  (sink) => sink.clientId,
                ),
              ).toEqual([CLIENT_B]);
            });
          } finally {
            await chatB.close();
            await progressB.close();
            await vi.waitFor(() => {
              expect(pushSinks.has("chat-chunk")).toBe(false);
              expect(pushSinks.has("install-progress")).toBe(false);
            });
          }
        }
      },
    );
  });

  it("keys every generic chat event and abort handle to the invoking client", async () => {
    const registry = new ConsoleRouteRegistry();
    const pushSinks: PushSinks = new Map();
    const chatChannels = [
      "chat-chunk",
      "chat-reasoning-chunk",
      "chat-done",
      "chat-error",
      "chat-tool-progress",
      "chat-usage",
    ] as const;
    const writes = new Map<string, {
      a: ReturnType<typeof vi.fn>;
      b: ReturnType<typeof vi.fn>;
    }>();
    for (const channel of chatChannels) {
      const a = vi.fn();
      const b = vi.fn();
      writes.set(channel, { a, b });
      pushSinks.set(
        channel,
        new Set([
          {
            clientId: CLIENT_A,
            response: {
              destroyed: false,
              writableEnded: false,
              write: a,
            } as never,
          },
          {
            clientId: CLIENT_B,
            response: {
              destroyed: false,
              writableEnded: false,
              write: b,
            } as never,
          },
        ]),
      );
    }
    await seedGenericBridge(registry, pushSinks, {
      loadHermes: async () => ({
        sendMessage: chatMock.sendMessage,
        isRemoteMode: () => true,
        isGatewayRunning: () => true,
        startGateway: vi.fn(),
      }),
    });

    const send = registry.get("sendMessage")!;
    const abort = registry.get("abortChat")!;
    const turnA = send.handler(["from a"], { clientId: CLIENT_A });
    const turnB = send.handler(["from b"], { clientId: CLIENT_B });
    await vi.waitFor(() => expect(chatMock.calls).toHaveLength(2), {
      timeout: 1_000,
    });

    const callbacks = chatMock.calls[0]!.callbacks;
    callbacks.onChunk("chunk");
    callbacks.onReasoningChunk("reasoning");
    callbacks.onDone("session-a");
    callbacks.onError("error-a");
    callbacks.onToolProgress("tool-a");
    callbacks.onUsage({ totalTokens: 1 });
    for (const channel of chatChannels) {
      expect(writes.get(channel)!.a).toHaveBeenCalledOnce();
      expect(writes.get(channel)!.b).not.toHaveBeenCalled();
    }

    await abort.handler([], { clientId: CLIENT_A });
    expect(chatMock.calls[0]!.abort).toHaveBeenCalledOnce();
    expect(chatMock.calls[1]!.abort).not.toHaveBeenCalled();

    chatMock.calls[0]!.resolve({ response: "a", sessionId: "session-a" });
    chatMock.calls[1]!.resolve({ response: "b", sessionId: "session-b" });
    await expect(turnA).resolves.toEqual({
      response: "a",
      sessionId: "session-a",
    });
    await expect(turnB).resolves.toEqual({
      response: "b",
      sessionId: "session-b",
    });
  });
});

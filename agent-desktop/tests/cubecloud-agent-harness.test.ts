/**
 * AI Workspace (cubecloud-agent) harness adapter tests.
 *
 * The adapter drives a workspace session through its documented HTTP/SSE lane:
 *   POST /v1/sessions              → create when the desktop has no session
 *   GET  /v1/sessions/{id}/stream  → SSE (opened before the message)
 *   POST /v1/sessions/{id}/events  → {type:"message", data:{role,content}}
 * and maps the response/session events onto the shared HarnessTurnDelta.
 *
 * `fetch` is mocked; no real workspace server runs.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HarnessTurnDelta } from "@cubecloud/platform-core";

vi.mock("../src/main/managed-apps/workspace", () => ({
  loadWorkspaceAppConfig: () => ({
    baseUrl: "http://127.0.0.1:6767",
    apiKey: null,
    sessionId: null,
  }),
}));

const BASE = "http://127.0.0.1:6767";

type FetchCall = { url: string; init?: RequestInit };

function sseStream(frames: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
}

function sseFrame(type: string, data: Record<string, unknown>): string {
  return `event: ${type}\ndata: ${JSON.stringify({ type, data })}\n\n`;
}

function mockFetch(
  calls: FetchCall[],
  responses: Array<() => Response> | Record<string, () => Response>,
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (typeof responses === "function") return responses();
    if (url.includes("/stream")) return responses.stream!();
    if (url.includes("/events")) return responses.events!();
    if (url.endsWith("/v1/sessions")) return responses.create!();
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

async function collect(
  iterable: AsyncIterable<HarnessTurnDelta>,
): Promise<HarnessTurnDelta[]> {
  const out: HarnessTurnDelta[] = [];
  for await (const d of iterable) out.push(d);
  return out;
}

describe("cubecloud-agent harness adapter", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("constructs a full harness with an honest profile", async () => {
    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    const harness = createCubecloudAgentHarness();
    expect(harness.profile.providerId).toBe("cubecloud-agent");
    expect(harness.profile.transport).toBe("http");
    expect(harness.profile.supportsStreaming).toBe(true);
    expect(harness.profile.supportsTurnExecution).toBe(true);
    expect(harness.profile.supportsCompaction).toBe(false);
  });

  it("streams output_text deltas and ends with done on response.completed", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mockFetch(calls, {
      stream: () =>
        new Response(
          sseStream([
            sseFrame("session.status", { status: "running" }),
            sseFrame("response.output_text.delta", { delta: "Hel" }),
            sseFrame("response.output_text.delta", { delta: "lo" }),
            sseFrame("response.completed", {
              usage: { input_tokens: 7, output_tokens: 3 },
            }),
          ]),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
      events: () => new Response("{}", { status: 202 }),
      create: () => new Response(JSON.stringify({ id: "conv_1" }), { status: 200 }),
    });

    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    const harness = createCubecloudAgentHarness({ fetchImpl });

    const deltas = await collect(
      harness.turns.runTurn({ sessionId: "", message: "hi", history: [] }),
    );

    expect(deltas.filter((d) => d.type === "text")).toEqual([
      { type: "text", content: "Hel" },
      { type: "text", content: "lo" },
    ]);
    expect(deltas.find((d) => d.type === "usage")).toMatchObject({
      promptTokens: 7,
      completionTokens: 3,
    });
    expect(deltas.at(-1)?.type).toBe("done");

    // Ordering: create → stream → events, so no delta is missed.
    const order = calls.map((c) => {
      if (c.url.endsWith("/v1/sessions")) return "create";
      if (c.url.includes("/stream")) return "stream";
      if (c.url.includes("/events")) return "events";
      return c.url;
    });
    expect(order).toEqual(["create", "stream", "events"]);

    // The message body is the documented input_text shape.
    const post = calls.find((c) => c.url.includes("/events"))!;
    const body = JSON.parse(String(post.init?.body));
    expect(body.type).toBe("message");
    expect(body.data.role).toBe("user");
    expect(body.data.content).toEqual([{ type: "input_text", text: "hi" }]);
  });

  it("reuses an existing session id and skips create", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mockFetch(calls, {
      stream: () =>
        new Response(
          sseStream([sseFrame("response.output_text.delta", { delta: "ok" })]),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
      events: () => new Response("{}", { status: 202 }),
      create: () => new Response("{}", { status: 500 }),
    });
    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    await collect(
      createCubecloudAgentHarness({ fetchImpl }).turns.runTurn({
        sessionId: "conv_existing",
        message: "hi",
        history: [],
      }),
    );
    expect(calls.some((c) => c.url.endsWith("/v1/sessions"))).toBe(false);
    expect(calls.some((c) => c.url.includes("/v1/sessions/conv_existing/stream"))).toBe(
      true,
    );
  });

  it("maps reasoning and tool output items", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mockFetch(calls, {
      stream: () =>
        new Response(
          sseStream([
            sseFrame("response.reasoning_text.delta", { delta: "thinking" }),
            sseFrame("response.output_item.done", {
              item: { type: "function_call", call_id: "c1", name: "read_file", arguments: {} },
            }),
            sseFrame("response.output_item.done", {
              item: { type: "function_call_output", call_id: "c1", output: "contents" },
            }),
            sseFrame("response.completed", {}),
          ]),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
      events: () => new Response("{}", { status: 202 }),
      create: () => new Response(JSON.stringify({ id: "conv_1" }), { status: 200 }),
    });
    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    const deltas = await collect(
      createCubecloudAgentHarness({ fetchImpl }).turns.runTurn({
        sessionId: "conv_1",
        message: "go",
        history: [],
      }),
    );
    expect(deltas.find((d) => d.type === "reasoning")).toMatchObject({
      content: "thinking",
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

  it("maps response.failed onto a canonical error delta, then done", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mockFetch(calls, {
      stream: () =>
        new Response(
          sseStream([
            sseFrame("response.failed", {
              error: { message: "provider exploded", status: 401 },
            }),
          ]),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
      events: () => new Response("{}", { status: 202 }),
      create: () => new Response(JSON.stringify({ id: "conv_1" }), { status: 200 }),
    });
    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    const deltas = await collect(
      createCubecloudAgentHarness({ fetchImpl }).turns.runTurn({
        sessionId: "conv_1",
        message: "hi",
        history: [],
      }),
    );
    const error = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(error?.code).toBe("auth-required");
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("is honest when the workspace is not configured", async () => {
    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    const deltas = await collect(
      createCubecloudAgentHarness({
        resolveBaseUrl: () => "",
        fetchImpl: vi.fn() as unknown as typeof fetch,
      }).turns.runTurn({ sessionId: "s1", message: "hi", history: [] }),
    );
    const error = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(error?.code).toBe("runtime-unreachable");
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("surfaces a POST failure with the HTTP-mapped canonical code", async () => {
    const calls: FetchCall[] = [];
    const fetchImpl = mockFetch(calls, {
      stream: () =>
        new Response(sseStream([]), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        }),
      events: () => new Response("nope", { status: 503 }),
      create: () => new Response(JSON.stringify({ id: "conv_1" }), { status: 200 }),
    });
    const { createCubecloudAgentHarness } = await import(
      "../src/main/harnesses/cubecloud-agent-harness"
    );
    const deltas = await collect(
      createCubecloudAgentHarness({ fetchImpl }).turns.runTurn({
        sessionId: "conv_1",
        message: "hi",
        history: [],
      }),
    );
    const error = deltas.find((d) => d.type === "error") as
      | { code?: string }
      | undefined;
    expect(error?.code).toBe("runtime-unreachable");
  });

  it("registry exposes the cubecloud-agent lane", async () => {
    const { createHarnessRegistry } = await import(
      "../src/main/harnesses/registry"
    );
    const registry = createHarnessRegistry();
    const lane = registry.adapters.get("cubecloud-agent");
    expect(lane?.profile.providerId).toBe("cubecloud-agent");
    expect(lane?.profile.supportsTurnExecution).toBe(true);
  });
});

// raven-harness.ts — the real Raven harness adapter.
//
// Raven (EverMind, Apache-2.0, 0.2.x) serves a **WebSocket-RPC** gateway on
// 18792. It has no `/v1/chat/completions` route: its HTTP surface is `/health`,
// `/auth`, `/rpc` and the file/knowledge viewers. This adapter speaks that RPC
// directly (verified against raven 0.2.10):
//
//   ws://127.0.0.1:18792/rpc   header `X-Raven-Token: <token>`
//     → system.hello      {client_version, surface:"shell"}
//     → turn.subscribe    {session_key}      → {subscription_id, running}
//     → turn.send         {session_key, content, channel, chat_id}
//     ← notifications     "event" {subscription_id, event:{type, payload}}
//     → turn.cancel       {session_key, turn_id}
//
// The token is the one `raven serve` writes to `~/.raven/serve.json` (0600),
// or `RAVEN_SERVE_TOKEN`. It is read in memory and never logged or persisted.
//
// Design constraints (mirroring `hermes-harness.ts`):
//   - Thin adapter over the platform `Harness` contract.
//   - One WebSocket per turn: the gateway may restart (new pid/token/boot_id)
//     between turns and the handshake is cheap, so no stale socket is cached.
//   - The desktop's `sessionId` is the Raven session key; Raven keeps the
//     transcript server-side, so `history` is not replayed. A missing session
//     id is minted and returned on `done`.
//   - Never throws out of `runTurn` — every failure becomes an `error` delta
//     followed by `done`, so Chat shows a real message instead of a turn that
//     ends silently.
//   - `supportsCompaction: false` → compactHistory is an honest no-op.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { randomUUID } from "crypto";
import { existsSync, readFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import { getConnectionConfig, getConfigValue } from "../config";
import { getSshTunnelUrl, isSshTunnelActive } from "../ssh-tunnel";
import { RAVEN_DEFAULT_PORT } from "../../shared/runtime-defaults";
import type {
  Harness,
  HarnessAdapterProfile,
  HarnessTurnInput,
  HarnessTurnDelta,
  HarnessTurnController,
  HarnessModelUtilities,
  HarnessToolPresentation,
  CompactionResult,
} from "@cubecloud/platform-core";

const RAVEN_CHAT_TIMEOUT_MS = 120_000;
const RAVEN_ONESHOT_TIMEOUT_MS = 30_000;
const RAVEN_CLIENT_VERSION = "2.10.0";

/** Minimal socket surface the adapter needs; tests inject a fake. */
export interface RavenSocketHandlers {
  onOpen(): void;
  onMessage(data: string): void;
  onError(): void;
  onClose(code: number): void;
}

export interface RavenSocket {
  send(data: string): void;
  close(): void;
  setHandlers(handlers: RavenSocketHandlers): void;
}

export interface RavenHarnessOptions {
  /** Socket factory override (tests inject a fake). Defaults to global WebSocket. */
  connect?: (url: string, token: string) => RavenSocket;
  /** Override the `system.hello` client_version (must be semver). */
  clientVersion?: string;
}

function defaultConnect(url: string, token: string): RavenSocket {
  // Node's global WebSocket (undici) takes a `{ headers }` init object; the
  // DOM typing this project compiles against only knows `protocols`, so the
  // constructor is narrowed at this single boundary.
  const Ctor = WebSocket as unknown as new (
    url: string,
    init: { headers: Record<string, string> },
  ) => WebSocket;
  const ws = new Ctor(url, { headers: { "X-Raven-Token": token } });
  return {
    send: (data) => ws.send(data),
    close: () => ws.close(),
    setHandlers: (h) => {
      ws.onopen = () => h.onOpen();
      ws.onmessage = (ev) =>
        h.onMessage(typeof ev.data === "string" ? ev.data : String(ev.data));
      ws.onerror = () => h.onError();
      ws.onclose = (ev) => h.onClose(typeof ev.code === "number" ? ev.code : 0);
    },
  };
}

/** Resolve the Raven gateway base URL: operator override (config
 *  `runtime.provider_url`) → the connection's remote/ssh URL only when its
 *  gateway runtime preset is `raven` (a Hermes URL swapped to port 18792 is
 *  just a wrong host) → local default `127.0.0.1:18792`. Never throws. */
export function resolveRavenBaseUrl(): string {
  try {
    const override = getConfigValue("runtime.provider_url");
    if (override && /^(https?|wss?):\/\//i.test(override)) {
      return override.replace(/\/+$/, "").replace(/\/rpc$/i, "");
    }
  } catch {
    /* fall through to defaults */
  }
  try {
    const conn = getConnectionConfig();
    const ravenPreset = conn.gatewayRuntimePreset === "raven";
    if (ravenPreset && conn.mode === "remote" && conn.remoteUrl) {
      try {
        const url = new URL(conn.remoteUrl);
        url.port = String(RAVEN_DEFAULT_PORT);
        return url.toString().replace(/\/+$/, "");
      } catch {
        /* fall through */
      }
    }
    if (ravenPreset && conn.mode === "ssh" && isSshTunnelActive()) {
      const tunnelUrl = getSshTunnelUrl();
      if (tunnelUrl) {
        try {
          const url = new URL(tunnelUrl);
          url.port = String(RAVEN_DEFAULT_PORT);
          return url.toString().replace(/\/+$/, "");
        } catch {
          /* fall through */
        }
      }
    }
  } catch {
    /* fall through */
  }
  return `http://127.0.0.1:${RAVEN_DEFAULT_PORT}`;
}

/** Read the gateway token from the environment or `~/.raven/serve.json`.
 *  Returns null when the gateway is not running. Never logs the value. */
export function resolveRavenToken(): string | null {
  const envToken = process.env.RAVEN_SERVE_TOKEN?.trim();
  if (envToken) return envToken;
  const home = process.env.RAVEN_HOME?.trim() || join(homedir(), ".raven");
  try {
    const file = join(home, "serve.json");
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as {
      token?: unknown;
    };
    return typeof parsed.token === "string" && parsed.token
      ? parsed.token
      : null;
  } catch {
    return null;
  }
}

/** Turn the resolved base URL into the `/rpc` WebSocket URL. */
export function resolveRavenRpcUrl(
  baseUrl: string = resolveRavenBaseUrl(),
): string {
  const wsBase = baseUrl.replace(/^http/i, "ws").replace(/\/+$/, "");
  return `${wsBase}/rpc`;
}

/** Raven keys sessions by an opaque string; mint one when the desktop has none. */
function resolveSessionKey(sessionId: string | undefined): string {
  const trimmed = (sessionId ?? "").trim();
  return trimmed || `desk-${randomUUID()}`;
}

// ── async delta queue ──────────────────────────────────────

interface DeltaQueue {
  push(delta: HarnessTurnDelta): void;
  close(): void;
  drain(): AsyncIterable<HarnessTurnDelta>;
}

function createDeltaQueue(): DeltaQueue {
  const items: HarnessTurnDelta[] = [];
  let waiter: (() => void) | null = null;
  let closed = false;
  return {
    push(delta) {
      if (closed) return;
      items.push(delta);
      waiter?.();
      waiter = null;
    },
    close() {
      closed = true;
      waiter?.();
      waiter = null;
    },
    async *drain() {
      while (true) {
        while (items.length > 0) {
          yield items.shift()!;
        }
        if (closed) return;
        await new Promise<void>((resolve) => {
          waiter = resolve;
        });
      }
    },
  };
}

// ── Raven wire shapes ──────────────────────────────────────

interface RavenEvent {
  type?: string;
  payload?: Record<string, unknown>;
}

interface RavenRpcMessage {
  id?: number;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
  params?: {
    subscription_id?: string;
    event?: RavenEvent;
  };
}

/** Map a Raven `error` event to the user-facing message + routing code. */
function describeRavenError(payload: Record<string, unknown>): {
  message: string;
  code: string;
} {
  const rawCode = typeof payload.code === "number" ? payload.code : undefined;
  const rawMessage =
    typeof payload.message === "string" ? payload.message : "unknown error";
  const hint = typeof payload.hint === "string" ? payload.hint : "";
  const detail = typeof payload.detail === "string" ? payload.detail : "";

  if (rawCode === -32008 || rawMessage === "model_not_available") {
    return {
      code: "raven-model-not-available",
      message:
        "Raven has no model provider configured. Run `raven onboard` in a " +
        "terminal to choose one, then retry.",
    };
  }
  if (rawMessage === "internal_error" && !hint && !detail) {
    return {
      code: "raven-internal-error",
      message:
        "Raven reported internal_error — most often no model provider is " +
        "configured yet. Run `raven onboard`, or check `~/.raven/logs`.",
    };
  }
  const extras = [hint, detail].filter((s) => s.length > 0).join(" — ");
  return {
    code: "raven-turn-error",
    message: extras
      ? `Raven: ${rawMessage} (${extras})`
      : `Raven: ${rawMessage}`,
  };
}

/** Extract Raven's token usage from a `message.complete` payload. */
function readUsage(
  payload: Record<string, unknown>,
): { promptTokens: number; completionTokens: number } | null {
  const usage = payload.usage;
  if (!usage || typeof usage !== "object") return null;
  const u = usage as Record<string, unknown>;
  const promptTokens = typeof u.prompt_tokens === "number" ? u.prompt_tokens : 0;
  const completionTokens =
    typeof u.completion_tokens === "number" ? u.completion_tokens : 0;
  if (promptTokens === 0 && completionTokens === 0) return null;
  return { promptTokens, completionTokens };
}

/** Drive one Raven turn and return the delta stream. */
async function* runRavenTurn(
  input: HarnessTurnInput,
  options: RavenHarnessOptions,
  timeoutMs: number,
  ephemeralSession = false,
): AsyncIterable<HarnessTurnDelta> {
  if (input.signal?.aborted) {
    yield { type: "done", sessionId: input.sessionId };
    return;
  }

  const token = resolveRavenToken();
  if (!token) {
    yield {
      type: "error",
      code: "raven-token-missing",
      message:
        "Raven is not running: no gateway token found (~/.raven/serve.json). " +
        "Start it with `raven serve --port 18792`.",
    };
    yield { type: "done" };
    return;
  }

  const sessionKey = ephemeralSession
    ? `desk-oneshot-${randomUUID()}`
    : resolveSessionKey(input.sessionId);
  const connect = options.connect ?? defaultConnect;
  const queue = createDeltaQueue();

  let socket: RavenSocket | null = null;
  let settled = false;
  let subscriptionId: string | null = null;
  let turnId: string | null = null;
  let nextId = 0;
  const pendingMethods = new Map<number, string>();
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  const cleanup = (): void => {
    for (const t of timers) clearTimeout(t);
    timers.length = 0;
    try {
      socket?.close();
    } catch {
      /* already closed */
    }
  };

  const finish = (sessionId: string | undefined): void => {
    if (settled) return;
    settled = true;
    queue.push({ type: "done", sessionId });
    queue.close();
    cleanup();
  };

  const sendRequest = (
    method: string,
    params: Record<string, unknown>,
  ): void => {
    const id = ++nextId;
    pendingMethods.set(id, method);
    socket?.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  };

  const fail = (code: string, message: string): void => {
    queue.push({ type: "error", code, message });
    finish(undefined);
  };

  const cancelTurn = (): void => {
    try {
      socket?.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: ++nextId,
          method: "turn.cancel",
          params: {
            session_key: sessionKey,
            ...(turnId ? { turn_id: turnId } : {}),
          },
        }),
      );
    } catch {
      /* socket already gone */
    }
  };

  const handleEvent = (event: RavenEvent): void => {
    const payload = event.payload ?? {};
    // A subagent's direct chat carries `target`; this subscription belongs to
    // the main agent, so ignore frames addressed elsewhere.
    if (payload.target !== undefined) return;

    switch (event.type) {
      case "token.delta": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text) queue.push({ type: "text", content: text });
        break;
      }
      case "thinking.delta": {
        const text = typeof payload.text === "string" ? payload.text : "";
        if (text) queue.push({ type: "reasoning", content: text });
        break;
      }
      case "tool.start": {
        queue.push({
          type: "tool_call",
          callId: String(payload.tool_call_id ?? ""),
          name: String(payload.name ?? "tool"),
          args: JSON.stringify(payload.arguments ?? {}),
        });
        break;
      }
      case "tool.complete": {
        queue.push({
          type: "tool_result",
          callId: String(payload.tool_call_id ?? ""),
          content:
            typeof payload.result_preview === "string"
              ? payload.result_preview
              : "",
        });
        break;
      }
      case "message.complete": {
        const usage = readUsage(payload);
        if (usage) queue.push({ type: "usage", ...usage });
        finish(sessionKey);
        break;
      }
      case "error": {
        if (payload.reason === "cancelled_by_client") {
          // Our own abort — not a failure the operator needs to see.
          finish(sessionKey);
          break;
        }
        const described = describeRavenError(payload);
        fail(described.code, described.message);
        break;
      }
      default:
        // message.start, notice, episode.start, media, session.titled … are
        // outside the harness delta contract.
        break;
    }
  };

  const handleResponse = (msg: RavenRpcMessage): void => {
    const method =
      msg.id !== undefined ? pendingMethods.get(msg.id) : undefined;
    if (msg.id !== undefined) pendingMethods.delete(msg.id);

    if (msg.error) {
      const errMessage = msg.error.message ?? "rpc error";
      if (method === "turn.send" && msg.error.code === -32003) {
        fail(
          "raven-busy",
          "Raven already has an active turn on this session — wait for it to finish or stop it first.",
        );
        return;
      }
      if (method === "system.hello") {
        fail("raven-handshake-failed", `Raven handshake failed: ${errMessage}`);
        return;
      }
      fail("raven-rpc-error", `Raven ${method ?? "rpc"} failed: ${errMessage}`);
      return;
    }

    switch (method) {
      case "system.hello": {
        sendRequest("turn.subscribe", { session_key: sessionKey });
        break;
      }
      case "turn.subscribe": {
        subscriptionId =
          typeof msg.result?.subscription_id === "string"
            ? msg.result.subscription_id
            : null;
        sendRequest("turn.send", {
          session_key: sessionKey,
          content: input.message,
          channel: "tui",
          chat_id: sessionKey,
        });
        break;
      }
      case "turn.send": {
        turnId =
          typeof msg.result?.turn_id === "string" ? msg.result.turn_id : null;
        break;
      }
      default:
        break;
    }
  };

  const handleMessage = (data: string): void => {
    let msg: RavenRpcMessage;
    try {
      msg = JSON.parse(data) as RavenRpcMessage;
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      handleResponse(msg);
      return;
    }
    if (msg.method === "event" && msg.params?.event) {
      if (
        subscriptionId &&
        msg.params.subscription_id &&
        msg.params.subscription_id !== subscriptionId
      ) {
        return;
      }
      handleEvent(msg.params.event);
    }
  };

  try {
    socket = connect(resolveRavenRpcUrl(), token);
  } catch {
    yield {
      type: "error",
      code: "raven-gateway-unreachable",
      message:
        "Could not open Raven's RPC socket. Is `raven serve --port 18792` running?",
    };
    yield { type: "done" };
    return;
  }

  socket.setHandlers({
    onOpen: () => {
      sendRequest("system.hello", {
        client_version: options.clientVersion ?? RAVEN_CLIENT_VERSION,
        surface: "shell",
      });
    },
    onMessage: handleMessage,
    onError: () => {
      fail(
        "raven-gateway-unreachable",
        "Could not reach Raven's RPC gateway on /rpc. Start it with `raven serve --port 18792`.",
      );
    },
    onClose: () => {
      if (!settled) {
        fail(
          "raven-gateway-closed",
          "Raven's RPC socket closed before the turn finished. Check that the gateway is running and the token in ~/.raven/serve.json is current.",
        );
      }
    },
  });

  timers.push(
    setTimeout(() => {
      if (settled) return;
      cancelTurn();
      fail(
        "raven-timeout",
        `Raven turn timed out after ${Math.round(timeoutMs / 1000)}s.`,
      );
    }, timeoutMs),
  );

  const relayAbort = (): void => {
    if (settled) return;
    cancelTurn();
    finish(sessionKey);
  };
  input.signal?.addEventListener("abort", relayAbort, { once: true });

  try {
    yield* queue.drain();
  } finally {
    input.signal?.removeEventListener("abort", relayAbort);
    cleanup();
  }
}

/** Create the Raven harness adapter. */
export function createRavenHarness(options: RavenHarnessOptions = {}): Harness {
  const profile: HarnessAdapterProfile = {
    transport: "websocket",
    supportsStreaming: true,
    supportsToolCalls: true,
    supportsCompaction: false,
    supportsSessionReset: true,
    supportsTurnExecution: true,
    providerId: "raven",
    displayName: "Raven",
  };

  const turns: HarnessTurnController = {
    async *runTurn(input: HarnessTurnInput): AsyncIterable<HarnessTurnDelta> {
      yield* runRavenTurn(input, options, RAVEN_CHAT_TIMEOUT_MS);
    },

    async resetSession(_sessionId: string): Promise<void> {
      // Raven owns session state server-side; each turn opens its own socket
      // and subscription, so there is nothing desktop-side to reset.
    },

    async close(): Promise<void> {
      // Each turn closes its own socket.
    },
  };

  const models: HarnessModelUtilities = {
    shouldRespond: (_history: unknown[]) => true,

    async compactHistory(
      history: unknown[],
      _budget: number,
    ): Promise<CompactionResult> {
      // Profile-truthful: supportsCompaction false → honest no-op.
      return { compacted: false, history };
    },

    async oneShot(prompt: string, _model?: string): Promise<string> {
      let text = "";
      let failure: string | null = null;
      for await (const delta of runRavenTurn(
        { sessionId: "", message: prompt },
        options,
        RAVEN_ONESHOT_TIMEOUT_MS,
        true,
      )) {
        if (delta.type === "text") text += delta.content;
        if (delta.type === "error") failure = delta.message;
      }
      if (failure) throw new Error(failure);
      return text;
    },
  };

  const tools: HarnessToolPresentation = {
    mapToolName: (name: string) => name,
    unmapToolName: (name: string) => name,
  };

  return { profile, turns, models, tools };
}

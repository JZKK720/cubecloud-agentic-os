// acp-client.ts — a first-class Agent Client Protocol (ACP) client.
//
// ACP is the vendor-neutral stdio protocol for "a driver launches an agent
// process and drives it" (Zed's agent-client-protocol, protocolVersion 1).
// This is the desktop's own client, so pairing an agent (Raven, Hermes,
// cubecloud-agent's generic `acp:<slug>`, …) does not depend on a third-party
// CLI being installed as the middleman.
//
// Wire shape (verified against raven 0.2.10's `raven acp` server):
//   → {"jsonrpc":"2.0","id":1,"method":"initialize","params":{protocolVersion:1,clientCapabilities:{}}}
//   → {"jsonrpc":"2.0","id":2,"method":"session/new","params":{cwd,mcpServers:[]}}
//   → {"jsonrpc":"2.0","id":3,"method":"session/prompt","params":{sessionId,prompt:[{type:"text",text}]}}
//   ← {"jsonrpc":"2.0","method":"session/update","params":{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}}
//   ← {"jsonrpc":"2.0","id":3,"result":{stopReason:"end_turn"}}
//   → {"jsonrpc":"2.0","method":"session/cancel","params":{sessionId}}
//
// `session/update` discriminators we map:
//   agent_message_chunk    → text
//   agent_thought_chunk    → reasoning
//   tool_call              → tool_call
//   tool_call_update       → tool_result
//   usage_update           → usage
//
// The client is transport-agnostic: callers supply the child-process factory
// (or the default `node:child_process` spawn), which is what makes it testable
// without an agent binary.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import type { HarnessTurnDelta } from "@cubecloud/platform-core";
import { harnessDone, harnessError, type HarnessErrorCode } from "./harnesses/semantics";

export const ACP_PROTOCOL_VERSION = 1;

/** A live ACP agent process. Tests inject a fake. */
export interface AcpProcess {
  write(line: string): void;
  onLine(handler: (line: string) => void): void;
  onExit(handler: (code: number | null) => void): void;
  kill(): void;
}

export interface AcpSpawnOptions {
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
}

export type AcpSpawn = (options: AcpSpawnOptions) => AcpProcess;

/** Default spawner: a real child process, newline-delimited JSON-RPC on stdio. */
export const spawnAcpProcess: AcpSpawn = (options) => {
  const child: ChildProcessWithoutNullStreams = spawn(
    options.command,
    options.args ?? [],
    {
      cwd: options.cwd,
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  let buffer = "";
  const lineHandlers: Array<(line: string) => void> = [];
  const exitHandlers: Array<(code: number | null) => void> = [];

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let idx: number;
    while ((idx = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (line.length > 0) for (const h of lineHandlers) h(line);
    }
  });
  child.on("exit", (code) => {
    for (const h of exitHandlers) h(code);
  });

  return {
    write: (line) => {
      try {
        child.stdin.write(line + "\n");
      } catch {
        /* stdin closed */
      }
    },
    onLine: (handler) => lineHandlers.push(handler),
    onExit: (handler) => exitHandlers.push(handler),
    kill: () => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    },
  };
};

/** One `session/update` payload → deltas. Pure. */
export function mapAcpSessionUpdate(
  update: Record<string, unknown>,
): HarnessTurnDelta[] {
  const kind = typeof update.sessionUpdate === "string" ? update.sessionUpdate : "";
  const out: HarnessTurnDelta[] = [];

  switch (kind) {
    case "agent_message_chunk": {
      const content = update.content as Record<string, unknown> | undefined;
      const text = content && typeof content.text === "string" ? content.text : "";
      if (text) out.push({ type: "text", content: text });
      break;
    }
    case "agent_thought_chunk": {
      const content = update.content as Record<string, unknown> | undefined;
      const text = content && typeof content.text === "string" ? content.text : "";
      if (text) out.push({ type: "reasoning", content: text });
      break;
    }
    case "tool_call": {
      const meta = (update._meta ?? {}) as Record<string, unknown>;
      const name =
        (typeof meta["raven.toolName"] === "string" && meta["raven.toolName"]) ||
        (typeof update.kind === "string" && update.kind) ||
        "tool";
      out.push({
        type: "tool_call",
        callId: String(update.toolCallId ?? ""),
        name,
        args: JSON.stringify(update.rawInput ?? {}),
      });
      break;
    }
    case "tool_call_update": {
      const content = Array.isArray(update.content)
        ? update.content
            .map((c) =>
              c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string"
                ? (c as { text: string }).text
                : "",
            )
            .join("")
        : "";
      out.push({
        type: "tool_result",
        callId: String(update.toolCallId ?? ""),
        content,
      });
      break;
    }
    case "usage_update": {
      const used = typeof update.used === "number" ? update.used : 0;
      if (used > 0) {
        // ACP reports the session's cumulative window usage, not a per-turn
        // split. Report it as completion tokens so Chat shows a number without
        // inventing a prompt/completion ratio.
        out.push({ type: "usage", promptTokens: 0, completionTokens: used });
      }
      break;
    }
    default:
      break;
  }
  return out;
}

/** Map an ACP JSON-RPC error onto a canonical harness error code. */
export function codeFromAcpError(error: {
  code?: number;
  message?: string;
}): HarnessErrorCode {
  const message = (error.message ?? "").toLowerCase();
  if (error.code === -32001 || message.includes("auth")) return "auth-required";
  if (error.code === -32602) return "protocol-error";
  if (message.includes("already") && message.includes("running")) return "runtime-busy";
  if (message.includes("timed out") || message.includes("timeout")) return "timeout";
  return "turn-failed";
}

export interface AcpTurnOptions {
  /** Spawn an ACP agent (defaults to a real child process). */
  spawn?: AcpSpawn;
  /** Launch command + args. */
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** Idle deadline for a prompt turn. */
  timeoutMs?: number;
  /** Optional session id to reuse via session/load instead of session/new. */
  reuseSessionId?: string;
}

export interface AcpSession {
  sessionId: string;
  close(): void;
}

/** Options for a long-lived connection (one process reused across turns). */
export interface AcpConnectionOptions {
  /** Spawn an ACP agent (defaults to a real child process). */
  spawn?: AcpSpawn;
  command: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** Dispose the connection after this long without a turn. Default 10 min. */
  idleTimeoutMs?: number;
}

/**
 * A persistent ACP agent connection: one process, one session, many turns.
 *
 * Unlike `runAcpTurn` (spawn → prompt → kill), this keeps the process and its
 * `sessionId` alive across turns so the agent's own session state survives —
 * which is what ACP's session model is for. It re-handshakes lazily if the
 * process dies, and can be disposed by `resetSession`/`close` or after idling.
 */
export interface AcpConnection {
  turn(
    message: string,
    signal?: AbortSignal,
    timeoutMs?: number,
  ): AsyncIterable<HarnessTurnDelta>;
  dispose(): void;
  readonly sessionId: string | null;
  readonly alive: boolean;
}

const DEFAULT_TURN_TIMEOUT_MS = 300_000;
const DEFAULT_INIT_TIMEOUT_MS = 30_000;
const DEFAULT_IDLE_TIMEOUT_MS = 10 * 60_000;

interface RpcResponse {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string };
}

/**
 * Drive one ACP turn end to end and return the delta stream.
 *
 * The whole lifecycle (spawn → initialize → session/new → session/prompt) is
 * inside this generator so the caller only holds an AbortSignal. Every failure
 * becomes a canonical error delta followed by `done` — never a throw.
 */
export async function* runAcpTurn(
  message: string,
  options: AcpTurnOptions,
  signal?: AbortSignal,
): AsyncIterable<HarnessTurnDelta> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
  if (signal?.aborted) {
    yield harnessDone();
    return;
  }

  const spawnFn = options.spawn ?? spawnAcpProcess;
  let proc: AcpProcess;
  try {
    proc = spawnFn({
      command: options.command,
      args: options.args,
      cwd: options.cwd,
      env: options.env,
    });
  } catch (err) {
    yield harnessError(
      "runtime-unreachable",
      `Could not start ACP agent '${options.command}': ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    yield harnessDone();
    return;
  }

  const pending = new Map<
    number,
    (msg: RpcResponse) => void
  >();
  const deltas: HarnessTurnDelta[] = [];
  let wake: (() => void) | null = null;
  let exited = false;
  let exitCode: number | null = null;
  const notify = (): void => {
    const fn = wake;
    wake = null;
    fn?.();
  };
  let nextId = 0;

  proc.onLine((line) => {
    let msg: RpcResponse;
    try {
      msg = JSON.parse(line) as RpcResponse;
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      const resolver = pending.get(msg.id);
      if (resolver) {
        pending.delete(msg.id);
        resolver(msg);
      }
      return;
    }
    if (msg.method === "session/update") {
      const update = msg.params?.update;
      if (update && typeof update === "object") {
        for (const d of mapAcpSessionUpdate(update as Record<string, unknown>)) {
          deltas.push(d);
        }
        notify();
      }
    }
  });
  proc.onExit((code) => {
    exited = true;
    exitCode = code;
    notify();
  });

  const request = (
    method: string,
    params: Record<string, unknown>,
    timeout: number,
  ): Promise<RpcResponse> =>
    new Promise<RpcResponse>((resolve) => {
      const id = ++nextId;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        pending.delete(id);
        resolve({ error: { code: -32000, message: `${method} timed out` } });
      }, timeout);
      pending.set(id, (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(msg);
      });
      proc.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      );
    });

  let aborted = false;
  const onAbort = (): void => {
    aborted = true;
    try {
      proc.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/cancel",
          params: { sessionId: sessionId ?? "" },
        }),
      );
    } catch {
      /* ignore */
    }
    notify();
  };

  let sessionId: string | null = options.reuseSessionId ?? null;
  try {
    signal?.addEventListener("abort", onAbort, { once: true });

    // 1. Handshake.
    const init = await request(
      "initialize",
      {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: {},
      },
      DEFAULT_INIT_TIMEOUT_MS,
    );
    if (init.error) {
      yield harnessError(
        codeFromAcpError(init.error),
        `ACP initialize failed: ${init.error.message ?? "unknown error"}`,
      );
      yield harnessDone();
      return;
    }

    // 2. Session (new unless reusing one).
    if (!sessionId) {
      const created = await request(
        "session/new",
        { cwd: options.cwd ?? process.cwd(), mcpServers: [] },
        DEFAULT_INIT_TIMEOUT_MS,
      );
      if (created.error || typeof created.result?.sessionId !== "string") {
        yield harnessError(
          created.error ? codeFromAcpError(created.error) : "protocol-error",
          `ACP session/new failed: ${
            created.error?.message ?? "no sessionId in result"
          }`,
        );
        yield harnessDone();
        return;
      }
      sessionId = created.result.sessionId;
    }

    // 3. Prompt the turn. Updates stream in via session/update while this
    // promise is pending, so drain the queue as they arrive.
    const promptPromise = request(
      "session/prompt",
      {
        sessionId,
        prompt: [{ type: "text", text: message }],
      },
      timeoutMs,
    );
    let promptSettled = false;
    void promptPromise.then(() => {
      promptSettled = true;
      notify();
    });

    while (true) {
      while (deltas.length > 0) yield deltas.shift()!;
      if (aborted) {
        yield harnessDone();
        return;
      }
      if (promptSettled) break;
      if (exited) {
        yield harnessError(
          "runtime-unreachable",
          `ACP agent exited (code ${exitCode ?? "unknown"}) before the turn finished.`,
        );
        yield harnessDone();
        return;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }

    const final = await promptPromise;
    while (deltas.length > 0) yield deltas.shift()!;
    if (final.error) {
      yield harnessError(
        codeFromAcpError(final.error),
        `ACP session/prompt failed: ${final.error.message ?? "unknown error"}`,
      );
      yield harnessDone();
      return;
    }
    const stopReason =
      typeof final.result?.stopReason === "string"
        ? final.result.stopReason
        : "end_turn";
    if (stopReason === "cancelled") {
      yield harnessDone();
      return;
    }
    if (stopReason === "refusal" || stopReason === "max_tokens") {
      yield harnessError(
        "turn-failed",
        `ACP turn ended with stop reason '${stopReason}'.`,
      );
      yield harnessDone();
      return;
    }
    yield harnessDone();
  } catch (err) {
    yield harnessError(
      "runtime-unreachable",
      err instanceof Error ? err.message : String(err),
    );
    yield harnessDone();
  } finally {
    signal?.removeEventListener("abort", onAbort);
    proc.kill();
  }
}

/** Create a persistent ACP connection (one process reused across turns). */
export function createAcpConnection(
  options: AcpConnectionOptions,
): AcpConnection {
  const spawnFn = options.spawn ?? spawnAcpProcess;
  const idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

  let proc: AcpProcess | null = null;
  let alive = false;
  let initialized = false;
  let sessionId: string | null = null;
  let exited = false;
  let exitCode: number | null = null;
  let nextId = 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const pending = new Map<number, (msg: RpcResponse) => void>();
  let deltaQueue: HarnessTurnDelta[] = [];
  let wake: (() => void) | null = null;
  const notify = (): void => {
    const fn = wake;
    wake = null;
    fn?.();
  };

  const clearIdle = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };
  const armIdle = (): void => {
    clearIdle();
    if (idleTimeoutMs > 0) {
      idleTimer = setTimeout(() => dispose(), idleTimeoutMs);
      idleTimer.unref?.();
    }
  };

  const request = (
    method: string,
    params: Record<string, unknown>,
    timeout: number,
  ): Promise<RpcResponse> =>
    new Promise<RpcResponse>((resolve) => {
      if (!proc || exited) {
        resolve({ error: { code: -32000, message: "ACP process is not running" } });
        return;
      }
      const id = ++nextId;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        pending.delete(id);
        resolve({ error: { code: -32000, message: `${method} timed out` } });
      }, timeout);
      pending.set(id, (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(msg);
      });
      proc.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });

  const handleLine = (line: string): void => {
    let msg: RpcResponse;
    try {
      msg = JSON.parse(line) as RpcResponse;
    } catch {
      return;
    }
    if (msg.id !== undefined && msg.method === undefined) {
      const resolver = pending.get(msg.id);
      if (resolver) {
        pending.delete(msg.id);
        resolver(msg);
      }
      return;
    }
    if (msg.method === "session/update") {
      const update = msg.params?.update;
      if (update && typeof update === "object") {
        for (const d of mapAcpSessionUpdate(update as Record<string, unknown>)) {
          deltaQueue.push(d);
        }
        notify();
      }
    }
  };

  function dispose(): void {
    clearIdle();
    alive = false;
    initialized = false;
    sessionId = null;
    if (proc) {
      try {
        proc.kill();
      } catch {
        /* already gone */
      }
    }
    proc = null;
  }

  async function ensureReady(
    timeout: number,
  ): Promise<{ ok: true } | { ok: false; code: HarnessErrorCode; message: string }> {
    if (proc && alive && initialized && !exited) return { ok: true };
    dispose();
    exited = false;
    exitCode = null;
    deltaQueue = [];
    try {
      proc = spawnFn({
        command: options.command,
        args: options.args,
        cwd: options.cwd,
        env: options.env,
      });
    } catch (err) {
      return {
        ok: false,
        code: "runtime-unreachable",
        message: `Could not start ACP agent '${options.command}': ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }
    alive = true;
    proc.onLine(handleLine);
    proc.onExit((code) => {
      exited = true;
      exitCode = code;
      alive = false;
      notify();
    });

    const init = await request(
      "initialize",
      { protocolVersion: ACP_PROTOCOL_VERSION, clientCapabilities: {} },
      timeout,
    );
    if (init.error) {
      dispose();
      return {
        ok: false,
        code: codeFromAcpError(init.error),
        message: `ACP initialize failed: ${init.error.message ?? "unknown error"}`,
      };
    }
    const created = await request(
      "session/new",
      { cwd: options.cwd ?? process.cwd(), mcpServers: [] },
      timeout,
    );
    if (created.error || typeof created.result?.sessionId !== "string") {
      dispose();
      return {
        ok: false,
        code: created.error ? codeFromAcpError(created.error) : "protocol-error",
        message: `ACP session/new failed: ${
          created.error?.message ?? "no sessionId in result"
        }`,
      };
    }
    sessionId = created.result.sessionId;
    initialized = true;
    return { ok: true };
  }

  const connection: AcpConnection = {
    get sessionId() {
      return sessionId;
    },
    get alive() {
      return alive && !exited;
    },
    dispose,

    async *turn(
      message: string,
      signal?: AbortSignal,
      timeoutMs = DEFAULT_TURN_TIMEOUT_MS,
    ): AsyncIterable<HarnessTurnDelta> {
      if (signal?.aborted) {
        yield harnessDone();
        return;
      }
      clearIdle();
      const ready = await ensureReady(DEFAULT_INIT_TIMEOUT_MS);
      if (!ready.ok) {
        yield harnessError(ready.code, ready.message);
        yield harnessDone();
        armIdle();
        return;
      }

      let aborted = false;
      const onAbort = (): void => {
        aborted = true;
        try {
          proc?.write(
            JSON.stringify({
              jsonrpc: "2.0",
              method: "session/cancel",
              params: { sessionId: sessionId ?? "" },
            }),
          );
        } catch {
          /* ignore */
        }
        notify();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const promptPromise = request(
        "session/prompt",
        { sessionId, prompt: [{ type: "text", text: message }] },
        timeoutMs,
      );
      let settled = false;
      void promptPromise.then(() => {
        settled = true;
        notify();
      });

      try {
        while (true) {
          while (deltaQueue.length > 0) yield deltaQueue.shift()!;
          if (aborted) {
            yield harnessDone();
            return;
          }
          if (settled) break;
          if (exited) {
            yield harnessError(
              "runtime-unreachable",
              `ACP agent exited (code ${exitCode ?? "unknown"}) before the turn finished.`,
            );
            yield harnessDone();
            dispose();
            return;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        const final = await promptPromise;
        while (deltaQueue.length > 0) yield deltaQueue.shift()!;
        if (final.error) {
          yield harnessError(
            codeFromAcpError(final.error),
            `ACP session/prompt failed: ${final.error.message ?? "unknown error"}`,
          );
          yield harnessDone();
          return;
        }
        const stopReason =
          typeof final.result?.stopReason === "string"
            ? final.result.stopReason
            : "end_turn";
        if (stopReason === "refusal" || stopReason === "max_tokens") {
          yield harnessError(
            "turn-failed",
            `ACP turn ended with stop reason '${stopReason}'.`,
          );
          yield harnessDone();
          return;
        }
        yield harnessDone();
      } finally {
        signal?.removeEventListener("abort", onAbort);
        armIdle();
      }
    },
  };

  return connection;
}

// ag-ui-run.ts — bridge a harness turn to the console kernel's AG-UI endpoint.
//
// WHY THIS EXISTS: `packages/platform-core/src/ag-ui.ts` encodes
// `HarnessTurnDelta` into AG-UI events, and `console-backend/registry.ts`
// serves `POST /api/ag-ui/run`, but nothing joined them. The codec was
// unit-tested and unreachable — a protocol claim you could not exercise from
// outside the app. This module is the join.
//
// SHAPE: one run = one harness turn. The caller supplies a way to stream a
// turn (the harness router), and this turns the delta stream into
// conformant AG-UI events on the response. Encoding stays in platform-core;
// transport stays in the registry; this file owns only the wiring and the
// error contract.
//
// Electron-free on purpose: the console kernel imports it, and the kernel's
// transitive closure must never reach `electron`
// (`tests/console-kernel-electron-free.test.ts`).

import { createAgUiEncoder } from "@cubecloud/platform-core";
import type { HarnessTurnDelta } from "@cubecloud/platform-core";
import type { AgUiRunHandler } from "./registry";

/** The run's message plus the prior thread, for harnesses that take history. */
export interface AgUiTurnRequest {
  threadId: string;
  runId: string;
  message: string;
  history: Array<{ role: string; content: string }>;
  signal: AbortSignal;
}

/** What a run needs from the harness layer. */
export interface AgUiTurnSource {
  /**
   * Run one turn for `message` and yield deltas in order. The console kernel
   * reaches the harness router through this interface rather than importing
   * it, so the kernel stays free of runtime-specific modules.
   */
  runTurn(input: AgUiTurnRequest): AsyncIterable<HarnessTurnDelta>;
}

export interface CreateAgUiRunHandlerOptions {
  source: AgUiTurnSource;
  /** Protocol version stamped on RUN_STARTED. Defaults to the codec's 1.0. */
  protocolVersion?: string;
  /** Overall wall-clock limit for a turn. Primarily injectable by tests. */
  timeoutMs?: number;
}

const DEFAULT_RUN_TIMEOUT_MS = 180_000;

class AgUiRunInterruption extends Error {
  readonly code: "turn-timeout" | "turn-cancelled";

  constructor(
    message: string,
    code: "turn-timeout" | "turn-cancelled",
  ) {
    super(message);
    this.name = "AgUiRunInterruption";
    this.code = code;
  }
}

async function nextIteratorValue(
  iterator: AsyncIterator<HarnessTurnDelta>,
  signal: AbortSignal,
  remainingMs: number,
  timeoutMs: number,
): Promise<IteratorResult<HarnessTurnDelta>> {
  if (signal.aborted) {
    throw new AgUiRunInterruption(
      "AG-UI client disconnected before the turn completed",
      "turn-cancelled",
    );
  }

  const next = Promise.resolve().then(() => iterator.next());
  let timer: ReturnType<typeof setTimeout> | null = null;
  let onAbort: (() => void) | null = null;
  const interrupted = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new AgUiRunInterruption(
            `turn exceeded ${Math.round(timeoutMs / 1000)}s`,
            "turn-timeout",
          ),
        ),
      Math.max(0, remainingMs),
    );
    onAbort = () =>
      reject(
        new AgUiRunInterruption(
          "AG-UI client disconnected before the turn completed",
          "turn-cancelled",
        ),
      );
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([next, interrupted]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

/** Pull the text of the last user message out of an AG-UI `messages` array.
 *
 *  AG-UI messages are `{id, role, content}` where `content` is either a
 *  string or an array of parts. A run with no user message is a protocol
 *  error, not an empty turn, so the caller is told rather than sent nothing.
 */
export function lastUserMessage(messages: unknown[]): string | null {  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (typeof m !== "object" || m === null) continue;
    const rec = m as { role?: unknown; content?: unknown };
    if (rec.role !== "user") continue;
    if (typeof rec.content === "string") {
      return rec.content.trim() ? rec.content : null;
    }
    if (Array.isArray(rec.content)) {
      const text = rec.content
        .map((part) =>
          typeof part === "object" && part !== null
            ? (part as { text?: unknown }).text
            : undefined,
        )
        .filter((t): t is string => typeof t === "string")
        .join("");
      return text.trim() ? text : null;
    }
  }
  return null;
}

/** History for the harness: the AG-UI thread minus its trailing user message.
 *
 *  AG-UI clients resend the whole thread each run, and the last entry is the
 *  message being sent now — `lastUserMessage` already extracts it, so keeping
 *  it here would deliver the prompt twice.
 */
export function historyFromMessages(
  messages: unknown[],
): Array<{ role: string; content: string }> {
  const out: Array<{ role: string; content: string }> = [];
  for (const m of messages) {
    if (typeof m !== "object" || m === null) continue;
    const rec = m as { role?: unknown; content?: unknown };
    if (rec.role !== "user" && rec.role !== "assistant" && rec.role !== "system") {
      continue;
    }
    if (typeof rec.content === "string") {
      out.push({ role: rec.role, content: rec.content });
      continue;
    }
    if (Array.isArray(rec.content)) {
      const text = rec.content
        .map((p) =>
          typeof p === "object" && p !== null
            ? (p as { text?: unknown }).text
            : undefined,
        )
        .filter((t): t is string => typeof t === "string")
        .join("");
      if (text) out.push({ role: rec.role, content: text });
    }
  }
  if (out.length > 0 && out[out.length - 1].role === "user") out.pop();
  return out;
}

/** Build the handler the console server calls for `POST /api/ag-ui/run`. */
export function createAgUiRunHandler(
  options: CreateAgUiRunHandlerOptions,
): AgUiRunHandler {
  return async (input) => {
    const { source } = options;
    const { threadId, runId, emit, signal } = input;
    const runController = new AbortController();
    const relayAbort = (): void => runController.abort();
    if (signal.aborted) {
      runController.abort();
    } else {
      signal.addEventListener("abort", relayAbort, { once: true });
    }
    const message = lastUserMessage(input.messages);
    if (!message) {
      signal.removeEventListener("abort", relayAbort);
      runController.abort();
      emit({
        type: "RUN_ERROR",
        message: "no user message in the run input",
      });
      return;
    }

    const encoder = createAgUiEncoder({
      threadId,
      runId,
      ...(options.protocolVersion
        ? { protocolVersion: options.protocolVersion }
        : {}),
    });

    let terminated = false;
    let iterator: AsyncIterator<HarnessTurnDelta> | null = null;
    let iteratorDone = false;
    const timeoutMs = options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
    const deadline = Date.now() + timeoutMs;
    const emitEncoded = (delta: HarnessTurnDelta): void => {
      if (terminated) return;
      for (const event of encoder.push(delta)) {
        if (event.type === "RUN_ERROR" || event.type === "RUN_FINISHED") {
          terminated = true;
        }
        emit(event);
      }
    };

    try {
      const turn = source.runTurn({
        threadId,
        runId,
        message,
        history: historyFromMessages(input.messages),
        signal: runController.signal,
      });
      iterator = turn[Symbol.asyncIterator]();

      while (!terminated) {
        const step = await nextIteratorValue(
          iterator,
          runController.signal,
          deadline - Date.now(),
          timeoutMs,
        );
        if (step.done) {
          iteratorDone = true;
          break;
        }
        emitEncoded(step.value);
      }

      if (!terminated) {
        if (runController.signal.aborted) {
          throw new AgUiRunInterruption(
            "AG-UI client disconnected before the turn completed",
            "turn-cancelled",
          );
        }
        for (const event of encoder.finish()) {
          if (event.type === "RUN_ERROR" || event.type === "RUN_FINISHED") {
            terminated = true;
          }
          emit(event);
        }
      }
    } catch (error) {
      runController.abort();
      if (!terminated) {
        const interrupted =
          error instanceof AgUiRunInterruption
            ? error
            : runController.signal.aborted
              ? new AgUiRunInterruption(
                  "AG-UI client disconnected before the turn completed",
                  "turn-cancelled",
                )
              : null;
        emitEncoded({
          type: "error",
          message:
            interrupted?.message ??
            (error instanceof Error ? error.message : String(error)),
          code: interrupted?.code ?? "turn-error",
        });
      }
    } finally {
      signal.removeEventListener("abort", relayAbort);
      if (iterator && !iteratorDone) {
        runController.abort();
        try {
          const closed = iterator.return?.();
          if (closed) await Promise.resolve(closed);
        } catch {
          // Iterator cleanup is best effort after the transport has ended.
        }
      }
    }
  };
}

/**
 * The handler a real kernel boot uses.
 *
 * The kernel reaches a turn two ways, in this order:
 *
 *  1. **Directly**, when the caller passes a `source`. The kernel already
 *     imports `src/main/hermes.ts` for connection diagnostics, and that pulls
 *     the whole harness registry into its import closure (309 modules, and the
 *     closure is Electron-free — `tests/console-kernel-electron-free.test.ts`
 *     enforces it). So the kernel *can* drive a turn without a capability
 *     indirection; earlier versions of this file assumed otherwise and made
 *     the endpoint permanently answer NO_TURN_SOURCE.
 *
 *  2. **Via an `agUiTurn` capability**, for a deployment that registers a turn
 *     provider without loading the harness registry (a slimmed container, a
 *     test harness, a remote driver).
 *
 * Neither is a stub: if a source exists, a run streams. `NO_TURN_SOURCE` now
 * means what it says — no source was configured at all.
 */
export function createKernelAgUiRunHandler(
  registry: {
    get(name: string): { handler: (args: unknown[]) => Promise<unknown> } | undefined;
  },
  options: Omit<CreateAgUiRunHandlerOptions, "source"> & {
    source?: AgUiTurnSource;
  } = {},
): AgUiRunHandler {
  return createAgUiRunHandler({
    ...options,
    source: options.source ?? capabilitySource(registry),
  });
}

/** Reach a turn through the registered `agUiTurn` capability. */
function capabilitySource(registry: {
  get(name: string): { handler: (args: unknown[]) => Promise<unknown> } | undefined;
}): AgUiTurnSource {
  return {
    async *runTurn({ threadId, runId, message }) {
      const cap = registry.get("agUiTurn");
      if (!cap) {
        yield {
          type: "error",
          message:
            "no harness is attached to the kernel: register an 'agUiTurn' capability to serve AG-UI runs",
          code: "NO_TURN_SOURCE",
        } satisfies HarnessTurnDelta;
        return;
      }
      const result = await cap.handler([{ threadId, runId, message }]);
      // A capability returns a plain delta array: handlers are JSON-shaped by
      // the kernel's "never throws" convention, so streaming across the
      // boundary is not available. A harness adapter that wants true streaming
      // passes `source` directly instead.
      if (!Array.isArray(result)) {
        yield {
          type: "error",
          message: "the 'agUiTurn' capability returned no delta array",
          code: "BAD_TURN_SOURCE",
        } satisfies HarnessTurnDelta;
        return;
      }
      for (const delta of result) {
        yield delta as HarnessTurnDelta;
      }
    },
  };
}

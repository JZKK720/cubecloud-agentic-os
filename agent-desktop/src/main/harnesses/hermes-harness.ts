// hermes-harness.ts — the Hermes runtime adapter.
//
// Bridges the existing `hermes.ts#sendMessage()` callback API onto the
// `Harness` contract's `AsyncIterable<HarnessTurnDelta>`. The adapter is a
// thin translation: Hermes remains the gateway owner, this only re-shapes its
// callbacks into the semantic deltas every runtime speaks (see `semantics.ts`).
//
// Contract notes:
//   - `runTurn` never throws. A failure becomes an `error` delta with a
//     canonical code, followed by the terminal `done`.
//   - The terminal `done` is always emitted exactly once, even when the
//     provider never called `onDone`.
//   - Approval telemetry (`onToolApprovalObserved`) is NOT a harness delta —
//     it is post-hoc observation with no variant in the delta union. It is
//     never injected into the delta stream (doing so used to break the stream
//     mapper's exhaustiveness guard).
//   - `oneShot` runs a real non-streaming turn by draining a single `runTurn`.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { sendMessage, type ChatCallbacks } from "../hermes";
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
import {
  codeFromMessage,
  harnessDone,
  harnessError,
  safeDelta,
} from "./semantics";

const ADAPTER = "hermes";

/** Create a Hermes harness adapter. */
export function createHermesHarness(): Harness {
  const profile: HarnessAdapterProfile = {
    transport: "http",
    supportsStreaming: true,
    supportsToolCalls: true,
    supportsCompaction: false,
    supportsSessionReset: true,
    supportsTurnExecution: true,
    providerId: "hermes",
    displayName: "Hermes Agent",
  };

  const turns: HarnessTurnController = {
    async *runTurn(input: HarnessTurnInput): AsyncIterable<HarnessTurnDelta> {
      if (input.signal?.aborted) {
        yield harnessDone(input.sessionId);
        return;
      }

      const queue: HarnessTurnDelta[] = [];
      let resolveNext: (() => void) | null = null;
      let settled = false;
      let abortRequested = false;
      let handle: Awaited<ReturnType<typeof sendMessage>> | null = null;
      let handleAborted = false;

      const flush = (): void => {
        if (resolveNext) {
          const fn = resolveNext;
          resolveNext = null;
          fn();
        }
      };
      const push = (delta: HarnessTurnDelta): void => {
        queue.push(safeDelta(delta, ADAPTER));
        flush();
      };
      const abortHandle = (): void => {
        if (handle && !handleAborted) {
          handleAborted = true;
          handle.abort();
        }
      };
      const onAbort = (): void => {
        abortRequested = true;
        abortHandle();
        flush();
      };
      input.signal?.addEventListener("abort", onAbort, { once: true });

      const callbacks: ChatCallbacks = {
        onChunk: (text: string) => push({ type: "text", content: text }),
        onReasoningChunk: (text: string) =>
          push({ type: "reasoning", content: text }),
        onDone: (sessionId?: string) => {
          push(harnessDone(sessionId ?? input.sessionId));
          settled = true;
          flush();
        },
        onError: (err: string) => {
          push(harnessError(codeFromMessage(err), err));
          push(harnessDone(undefined));
          settled = true;
          flush();
        },
        onUsage: (usage) => {
          push({
            type: "usage",
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
          });
        },
        onToolProgress: (tool: string) => {
          // Hermes reports tool progress after the tool has run — the delta
          // contract has no progress variant, so this stays a no-op rather
          // than inventing one.
          void tool;
        },
        // Post-hoc telemetry, not a delta. Deliberately not forwarded into the
        // delta stream: there is no variant for it, and the stream mapper's
        // exhaustiveness guard would throw.
        onToolApprovalObserved: undefined,
      };

      const handlePromise = (async (): Promise<void> => {
        try {
          handle = await sendMessage(
            input.message,
            callbacks,
            undefined, // profile — use default
            input.sessionId, // resumeSessionId
            input.history,
          );
          if (abortRequested) abortHandle();
        } catch (err) {
          callbacks.onError(err instanceof Error ? err.message : String(err));
        }
      })();

      try {
        while (!settled) {
          if (queue.length > 0) {
            yield queue.shift()!;
            continue;
          }
          if (abortRequested) break;
          await new Promise<void>((resolve) => {
            resolveNext = resolve;
          });
        }
        // Drain whatever arrived with the terminal event.
        while (queue.length > 0) {
          yield queue.shift()!;
        }
        // An abort mid-stream still owes the caller one terminal `done`.
        if (abortRequested) {
          yield harnessDone(input.sessionId);
        }
      } finally {
        input.signal?.removeEventListener("abort", onAbort);
        if (!settled) abortHandle();
        void handlePromise;
      }
    },

    async resetSession(_sessionId: string): Promise<void> {
      // Hermes embeds its session id in the request — the next runTurn with a
      // new sessionId starts a fresh session.
    },

    async close(): Promise<void> {
      // The gateway process lifecycle is managed elsewhere.
    },
  };

  const models: HarnessModelUtilities = {
    shouldRespond: (_history: unknown[]) => true,

    async compactHistory(
      history: unknown[],
      _budget: number,
    ): Promise<CompactionResult> {
      // Profile-truthful: supportsCompaction is false.
      return { compacted: false, history };
    },

    async oneShot(prompt: string, model?: string): Promise<string> {
      let text = "";
      let failure: string | null = null;
      for await (const raw of turns.runTurn({
        sessionId: "",
        message: prompt,
        ...(model ? { model } : {}),
      })) {
        const delta = safeDelta(raw, ADAPTER);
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

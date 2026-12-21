// cubecloud-agent-harness.ts — the AI Workspace (cubecloud-agent) adapter.
//
// cubecloud-agent is a separate server; the desktop is normally a read-only
// viewer of it (the Workspace owns mutations — see
// `cubecloud-agent-sessions.ts` and its CI read-only ban). This adapter is the
// one place the desktop is allowed to drive a Workspace session, because a chat
// turn IS a session turn and there is no other way to serve it:
//
//   1. resolve the workspace origin (loopback or the trusted origin check),
//   2. `POST /v1/sessions` (existing agent) → { id }        — only when the
//      desktop has no session id for this conversation yet,
//   3. `GET /v1/sessions/{id}/stream`                       — SSE, opened first
//      so no `response.*` event is missed,
//   4. `POST /v1/sessions/{id}/events` {type:"message", …}  — the user turn.
//
// Event mapping (verified against cubecloud_agent/server/API.md):
//   response.output_text.delta        → text
//   response.reasoning_text.delta     → reasoning
//   response.reasoning_summary_text.delta → reasoning
//   response.output_item.done         → tool_call / tool_result
//   response.completed                → done (+ usage when present)
//   response.failed / response.error  → error (canonical code) + done
//   session.status: failed            → error (canonical code) + done
//   session.status: idle (turn seen)  → done
//   response.elicitation_request      → error (auth-required hint) + done
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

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
  codeFromHttpStatus,
  harnessDone,
  harnessError,
  resolveDoneSessionId,
  safeDelta,
  type HarnessErrorCode,
} from "./semantics";
import { normalizeWorkspaceOrigin, normalizeTrustedWorkspaceOrigin } from "../cubecloud-agent-probe";
import { loadWorkspaceAppConfig } from "../managed-apps/workspace";

export const CUBECLOUD_AGENT_HARNESS_PROVIDER_ID = "cubecloud-agent";
const ADAPTER = "cubecloud-agent";
const TURN_IDLE_TIMEOUT_MS = 180_000;

/** The subset of the workspace config this adapter needs (injectable for tests). */
export interface WorkspaceHarnessOptions {
  /** Called per turn to resolve the origin; defaults to the desktop config. */
  resolveBaseUrl?: () => string;
  /** Optional auth header record for the workspace (called with the origin). */
  resolveAuthorization?: (
    baseUrl: string,
  ) => Promise<Record<string, string> | null> | Record<string, string> | null;
  /** fetch override for tests. */
  fetchImpl?: typeof fetch;
  /** Turn idle deadline. */
  idleTimeoutMs?: number;
}

export interface WorkspaceTurnEvents {
  text: string;
  reasoning: string;
  toolCallIds: string[];
  toolResultIds: string[];
  promptTokens: number;
  completionTokens: number;
  done: boolean;
  errorCode: HarnessErrorCode | null;
  errorMessage: string | null;
}

/** Pure event mapper: one SSE `type`/`data` pair → zero or more deltas. */
export function mapWorkspaceEvent(
  type: string,
  data: Record<string, unknown>,
): HarnessTurnDelta[] {
  const out: HarnessTurnDelta[] = [];
  const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" ? (value as Record<string, unknown>) : {};

  switch (type) {
    case "response.output_text.delta": {
      const text = data.delta ?? data.text;
      if (typeof text === "string" && text.length > 0) {
        out.push({ type: "text", content: text });
      }
      break;
    }
    case "response.reasoning_text.delta":
    case "response.reasoning_summary_text.delta": {
      const text = data.delta ?? data.text;
      if (typeof text === "string" && text.length > 0) {
        out.push({ type: "reasoning", content: text });
      }
      break;
    }
    case "response.output_item.done": {
      const item = record(data.item);
      const kind = typeof item.type === "string" ? item.type : "";
      const callId =
        (typeof item.call_id === "string" && item.call_id) ||
        (typeof item.id === "string" && item.id) ||
        "";
      if (kind === "function_call") {
        out.push({
          type: "tool_call",
          callId,
          name: typeof item.name === "string" ? item.name : "tool",
          args: JSON.stringify(item.arguments ?? {}),
        });
      } else if (kind === "function_call_output") {
        out.push({
          type: "tool_result",
          callId,
          content:
            typeof item.output === "string"
              ? item.output
              : JSON.stringify(item.output ?? ""),
        });
      }
      break;
    }
    case "response.completed": {
      const usage = record(data.usage);
      const promptTokens =
        typeof usage.input_tokens === "number" ? usage.input_tokens : 0;
      const completionTokens =
        typeof usage.output_tokens === "number" ? usage.output_tokens : 0;
      if (promptTokens > 0 || completionTokens > 0) {
        out.push({ type: "usage", promptTokens, completionTokens });
      }
      out.push(harnessDone());
      break;
    }
    case "response.failed": {
      const error = record(data.error) ?? {};
      const message =
        (typeof error.message === "string" && error.message) ||
        (typeof data.message === "string" && data.message) ||
        "workspace session turn failed";
      const code = codeFromHttpStatus(
        typeof error.status === "number" ? error.status : undefined,
      );
      out.push(harnessError(code, message));
      out.push(harnessDone());
      break;
    }
    case "response.error": {
      const message =
        (typeof data.message === "string" && data.message) ||
        (typeof record(data.error).message === "string" &&
          (record(data.error).message as string)) ||
        "workspace stream error";
      out.push(harnessError(codeFromHttpStatus(undefined), message));
      out.push(harnessDone());
      break;
    }
    case "response.elicitation_request": {
      out.push(
        harnessError(
          "auth-required",
          "The workspace is asking for an approval/elicitation before it can continue.",
        ),
      );
      out.push(harnessDone());
      break;
    }
    case "session.status": {
      const status = typeof data.status === "string" ? data.status : "";
      if (status === "failed") {
        out.push(
          harnessError("turn-failed", "The workspace session entered the failed state."),
        );
        out.push(harnessDone());
      } else if (status === "idle") {
        out.push(harnessDone());
      }
      break;
    }
    default:
      break;
  }
  return out;
}

/** Resolve the workspace origin for a turn, or null when not configured. */
function defaultResolveBaseUrl(): string | null {
  try {
    const cfg = loadWorkspaceAppConfig();
    const trusted = normalizeTrustedWorkspaceOrigin(cfg.baseUrl);
    if (trusted) return trusted;
    return normalizeWorkspaceOrigin(cfg.baseUrl);
  } catch {
    return null;
  }
}

async function defaultResolveAuthorization(
  baseUrl: string,
): Promise<Record<string, string> | null> {
  try {
    // The same per-user credential the console already attaches; the workspace
    // client caches and refreshes it.
    const { authorizationHeader } = await import("../workspace-client");
    return await authorizationHeader(baseUrl);
  } catch {
    /* no credentials available; let the server answer */
  }
  return null;
}

/** Drive one workspace session turn over SSE. */
async function* runWorkspaceTurn(
  input: HarnessTurnInput,
  options: WorkspaceHarnessOptions,
): AsyncIterable<HarnessTurnDelta> {
  if (input.signal?.aborted) {
    yield harnessDone(resolveDoneSessionId(undefined, input.sessionId));
    return;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const resolveBaseUrl = options.resolveBaseUrl ?? defaultResolveBaseUrl;
  const resolveAuthorization =
    options.resolveAuthorization ?? defaultResolveAuthorization;
  const idleTimeoutMs = options.idleTimeoutMs ?? TURN_IDLE_TIMEOUT_MS;

  const baseUrl = resolveBaseUrl();
  if (!baseUrl) {
    yield harnessError(
      "runtime-unreachable",
      "The AI Workspace is not configured. Set its base URL in Settings → Workspace.",
    );
    yield harnessDone();
    return;
  }

  const headers: Record<string, string> = {};
  try {
    const auth = await resolveAuthorization(baseUrl);
    if (auth) Object.assign(headers, auth);
  } catch {
    /* no credentials available; let the server answer */
  }

  const controller = new AbortController();
  let aborted = false;
  const onAbort = (): void => {
    aborted = true;
    controller.abort();
  };
  input.signal?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), idleTimeoutMs);

  try {
    // 1. Create a workspace session when the desktop has none yet.
    let sessionId = (input.sessionId ?? "").trim();
    if (!sessionId) {
      const created = await fetchImpl(`${baseUrl}/v1/sessions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ initial_items: [], title: input.message.slice(0, 80) }),
        signal: controller.signal,
      });
      if (!created.ok) {
        yield harnessError(
          codeFromHttpStatus(created.status),
          `Workspace session create failed (HTTP ${created.status}).`,
        );
        yield harnessDone();
        return;
      }
      const body = (await created.json().catch(() => ({}))) as Record<string, unknown>;
      const id =
        (typeof body.id === "string" && body.id) ||
        (typeof body.session_id === "string" && body.session_id) ||
        "";
      if (!id) {
        yield harnessError(
          "protocol-error",
          "Workspace session create returned no session id.",
        );
        yield harnessDone();
        return;
      }
      sessionId = id;
    }

    // 2. Open the SSE stream before posting so no delta is missed.
    const streamRes = await fetchImpl(
      `${baseUrl}/v1/sessions/${encodeURIComponent(sessionId)}/stream`,
      { headers: { accept: "text/event-stream", ...headers }, signal: controller.signal },
    );
    if (!streamRes.ok || !streamRes.body) {
      yield harnessError(
        codeFromHttpStatus(streamRes.status),
        `Workspace event stream unavailable (HTTP ${streamRes.status}).`,
      );
      yield harnessDone();
      return;
    }

    // 3. Post the user message.
    const postRes = await fetchImpl(
      `${baseUrl}/v1/sessions/${encodeURIComponent(sessionId)}/events`,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({
          type: "message",
          data: {
            role: "user",
            content: [{ type: "input_text", text: input.message }],
          },
        }),
        signal: controller.signal,
      },
    );
    if (!postRes.ok) {
      const code = codeFromHttpStatus(postRes.status);
      if (code === "auth-required") {
        yield harnessError(
          "runtime-unreachable",
          `The workspace session is not usable yet (HTTP ${postRes.status}).`,
        );
      } else {
        yield harnessError(code, `Workspace message failed (HTTP ${postRes.status}).`);
      }
      yield harnessDone();
      return;
    }

    // 4. Read the SSE stream until the turn ends.
    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;

    try {
      while (!finished) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\r?\n\r?\n/);
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const typeLine = frame
            .split(/\r?\n/)
            .find((l) => l.startsWith("event:"));
          const dataLines = frame
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trim());
          if (dataLines.length === 0) continue;
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
          } catch {
            continue;
          }
          const type =
            (typeof parsed.type === "string" && parsed.type) ||
            (typeLine ? typeLine.slice(6).trim() : "");
          const data =
            parsed.data && typeof parsed.data === "object"
              ? (parsed.data as Record<string, unknown>)
              : parsed;
          for (const delta of mapWorkspaceEvent(type, data)) {
            const safe = safeDelta(delta, ADAPTER);
            yield safe;
            if (safe.type === "done") finished = true;
          }
          if (finished) break;
        }
      }
    } catch (err) {
      if (!aborted) {
        yield harnessError(
          "runtime-unreachable",
          err instanceof Error ? err.message : String(err),
        );
        yield harnessDone();
      }
    } finally {
      reader.releaseLock?.();
    }

    if (aborted) {
      yield harnessDone(resolveDoneSessionId(undefined, sessionId));
    }
  } catch (err) {
    if (!aborted) {
      yield harnessError(
        "runtime-unreachable",
        err instanceof Error ? err.message : String(err),
      );
      yield harnessDone();
    }
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onAbort);
  }
}

/** Create the cubecloud-agent (AI Workspace) harness adapter. */
export function createCubecloudAgentHarness(
  options: WorkspaceHarnessOptions = {},
): Harness {
  const profile: HarnessAdapterProfile = {
    transport: "http",
    supportsStreaming: true,
    supportsToolCalls: true,
    supportsCompaction: false,
    supportsSessionReset: true,
    supportsTurnExecution: true,
    providerId: CUBECLOUD_AGENT_HARNESS_PROVIDER_ID,
    displayName: "AI Workspace (cubecloud-agent)",
  };

  const turns: HarnessTurnController = {
    async *runTurn(input: HarnessTurnInput): AsyncIterable<HarnessTurnDelta> {
      yield* runWorkspaceTurn(input, options);
    },

    async resetSession(_sessionId: string): Promise<void> {
      // The workspace session is server-owned; a reset starts a new one on the
      // next empty-session turn.
    },

    async close(): Promise<void> {
      // Per-turn streams are closed in the runTurn finally block.
    },
  };

  const models: HarnessModelUtilities = {
    shouldRespond: (_history: unknown[]) => true,

    async compactHistory(
      history: unknown[],
      _budget: number,
    ): Promise<CompactionResult> {
      return { compacted: false, history };
    },

    async oneShot(prompt: string, model?: string): Promise<string> {
      let text = "";
      let failure: string | null = null;
      for await (const delta of runWorkspaceTurn(
        { sessionId: "", message: prompt, ...(model ? { model } : {}) },
        options,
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

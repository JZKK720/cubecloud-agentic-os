// semantics.ts — the shared semantic layer every harness adapter speaks.
//
// Each runtime (Hermes, Raven, DeepSeek Harness, …) has its own wire protocol
// and its own vocabulary for failure. Without one shared vocabulary the same
// situation surfaces three different ways in Chat, and a contract violation in
// one adapter (an unknown delta variant, a missing terminal `done`) can throw
// somewhere far from the mistake.
//
// This module holds the parts that must not diverge:
//   - the canonical failure codes (a small closed set, provider-neutral),
//   - the mapping from each adapter's raw error to a canonical code,
//   - the delta constructors so no adapter hand-writes a malformed variant,
//   - the single rule for a session key,
//   - a guard that keeps an unknown/malformed delta from crashing the stream.
//
// Wire-protocol specifics stay in each adapter; semantics live here.
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import type { HarnessTurnDelta } from "@cubecloud/platform-core";

/** Provider-neutral failure codes. Every adapter maps onto one of these. */
export type HarnessErrorCode =
  /** No provider/model is configured on the runtime, or the configured one cannot be used. */
  | "provider-unavailable"
  /** The runtime is not reachable (gateway down, socket refused, stdio spawn failed). */
  | "runtime-unreachable"
  /** Authentication/authorization was refused (bad token, missing credentials). */
  | "auth-required"
  /** The runtime rejected the turn because it already has one in flight. */
  | "runtime-busy"
  /** The runtime or the adapter gave up waiting for the turn to finish. */
  | "timeout"
  /** The runtime answered, but with a protocol error (bad params, unknown method). */
  | "protocol-error"
  /** Anything else the runtime reported as a failed turn. */
  | "turn-failed"
  /** A local adapter invariant broke — a bug in our own code, not the runtime. */
  | "adapter-error";

/** Canonical codes that are a user action, not a retry. */
const ACTIONABLE: ReadonlySet<HarnessErrorCode> = new Set([
  "provider-unavailable",
  "auth-required",
  "runtime-unreachable",
]);

export function isActionableHarnessError(code: HarnessErrorCode): boolean {
  return ACTIONABLE.has(code);
}

/** Error delta constructor — one shape, one code, optional provider detail. */
export function harnessError(
  code: HarnessErrorCode,
  message: string,
): HarnessTurnDelta {
  return { type: "error", code, message };
}

/** Terminal delta. Every turn ends with exactly one of these. */
export function harnessDone(sessionId?: string): HarnessTurnDelta {
  return { type: "done", ...(sessionId !== undefined ? { sessionId } : {}) };
}

/**
 * The session id a `done` delta should carry.
 *
 * One rule for every adapter:
 *   - a successful turn reports the provider's own id, else the desktop's key
 *     (so a resumed session keeps its key on the way out);
 *   - a failed turn reports nothing — there is no session to resume.
 */
export function resolveDoneSessionId(
  reported: string | undefined,
  requested: string | undefined,
  succeeded = true,
): string | undefined {
  if (!succeeded) return undefined;
  if (reported) return reported;
  const requestedTrimmed = (requested ?? "").trim();
  return requestedTrimmed || undefined;
}

/**
 * The one rule for a session key: trim; mint `desk-<uuid>` when empty.
 *
 * Hermes embeds its session id in the request, Raven keys a session by any
 * opaque string, dsh opens the session on first prompt. All three can accept
 * the desktop's id verbatim; only the "no id yet" case needs a value.
 */
export function resolveSessionKey(sessionId: string | undefined): string {
  const trimmed = (sessionId ?? "").trim();
  return trimmed || `desk-${randomId()}`;
}

function randomId(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Map a raw HTTP status + message onto a canonical code. */
export function codeFromHttpStatus(status: number | undefined): HarnessErrorCode {
  if (status === 401 || status === 403) return "auth-required";
  if (status === 408 || status === 504) return "timeout";
  if (status === 409 || status === 423 || status === 429) return "runtime-busy";
  if (status === 400 || status === 404 || status === 405 || status === 422) {
    return "protocol-error";
  }
  if (status === undefined || status === 0 || status >= 500) {
    return "runtime-unreachable";
  }
  return "turn-failed";
}

/** Map a raw error text onto a canonical code (last-resort heuristic). */
export function codeFromMessage(message: string): HarnessErrorCode {
  const m = message.toLowerCase();
  if (/econnrefused|enotfound|econnreset|socket hang up|fetch failed|network/.test(m)) {
    return "runtime-unreachable";
  }
  if (
    /unauthori[sz]ed|forbidden|invalid token|missing token|api[_-]?key|sign[_ -]?in|login required|not logged in|account.*required|credential/.test(
      m,
    )
  ) {
    return "auth-required";
  }
  if (/timed? ?out|deadline exceeded/.test(m)) return "timeout";
  if (/busy|in progress|already has an active/.test(m)) return "runtime-busy";
  if (/not configured|no provider|model_not_available|no model/.test(m)) {
    return "provider-unavailable";
  }
  return "turn-failed";
}

/**
 * Guard a delta before it reaches the stream mapper.
 *
 * The mapper (`harness-chat.ts`) has an exhaustiveness switch: an unknown
 * variant throws. That is the right behaviour for a contract change, but it
 * should never be reachable from a runtime's data. An adapter that produces a
 * delta outside the union is converted into a loud `adapter-error` delta
 * instead of crashing the turn.
 */
export function safeDelta(
  delta: HarnessTurnDelta,
  adapter: string,
): HarnessTurnDelta {
  const kind = (delta as { type?: unknown } | null)?.type;
  switch (kind) {
    case "text":
    case "reasoning":
    case "tool_call":
    case "tool_result":
    case "usage":
    case "error":
    case "done":
      return delta;
    default:
      return harnessError(
        "adapter-error",
        `${adapter} produced a delta outside the harness contract (type=${String(kind)}).`,
      );
  }
}

/** The canonical code for a delta already known to be an error. */
export function errorCodeOf(
  delta: HarnessTurnDelta,
): HarnessErrorCode | undefined {
  if (delta.type !== "error") return undefined;
  return delta.code as HarnessErrorCode | undefined;
}

const KNOWN_CODES: ReadonlySet<string> = new Set<HarnessErrorCode>([
  "provider-unavailable",
  "runtime-unreachable",
  "auth-required",
  "runtime-busy",
  "timeout",
  "protocol-error",
  "turn-failed",
  "adapter-error",
]);

/** True when a code is one of the canonical set (not a provider-specific string). */
export function isCanonicalErrorCode(code: unknown): code is HarnessErrorCode {
  return typeof code === "string" && KNOWN_CODES.has(code);
}

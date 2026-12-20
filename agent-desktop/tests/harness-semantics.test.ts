/**
 * Shared harness semantics (`src/main/harnesses/semantics.ts`).
 *
 * The adapters (Hermes, Raven, DeepSeek Harness) each speak a different wire
 * protocol. These tests pin the parts that must not diverge between them:
 * canonical failure codes, the session-key rule, the terminal `done` rule, and
 * the guard that keeps a non-contract delta from crashing the stream mapper.
 */

import { describe, expect, it } from "vitest";
import {
  codeFromHttpStatus,
  codeFromMessage,
  errorCodeOf,
  harnessDone,
  harnessError,
  isActionableHarnessError,
  isCanonicalErrorCode,
  resolveDoneSessionId,
  resolveSessionKey,
  safeDelta,
} from "../src/main/harnesses/semantics";

describe("harness semantics — canonical failure codes", () => {
  it("maps HTTP status onto a canonical code", () => {
    expect(codeFromHttpStatus(401)).toBe("auth-required");
    expect(codeFromHttpStatus(403)).toBe("auth-required");
    expect(codeFromHttpStatus(408)).toBe("timeout");
    expect(codeFromHttpStatus(409)).toBe("runtime-busy");
    expect(codeFromHttpStatus(400)).toBe("protocol-error");
    expect(codeFromHttpStatus(404)).toBe("protocol-error");
    expect(codeFromHttpStatus(503)).toBe("runtime-unreachable");
    expect(codeFromHttpStatus(undefined)).toBe("runtime-unreachable");
  });

  it("maps provider error text onto a canonical code", () => {
    expect(codeFromMessage("fetch failed")).toBe("runtime-unreachable");
    expect(codeFromMessage("ECONNREFUSED 127.0.0.1:18792")).toBe(
      "runtime-unreachable",
    );
    expect(codeFromMessage("ACCOUNT_SIGN_IN_REQUIRED")).toBe("auth-required");
    expect(codeFromMessage("invalid token")).toBe("auth-required");
    expect(codeFromMessage("model_not_available")).toBe("provider-unavailable");
    expect(codeFromMessage("no provider is configured")).toBe(
      "provider-unavailable",
    );
    expect(codeFromMessage("turn timed out")).toBe("timeout");
    expect(codeFromMessage("session already has an active turn")).toBe(
      "runtime-busy",
    );
    expect(codeFromMessage("something odd")).toBe("turn-failed");
  });

  it("only the actionable codes are flagged as user action", () => {
    expect(isActionableHarnessError("provider-unavailable")).toBe(true);
    expect(isActionableHarnessError("auth-required")).toBe(true);
    expect(isActionableHarnessError("runtime-unreachable")).toBe(true);
    expect(isActionableHarnessError("timeout")).toBe(false);
    expect(isActionableHarnessError("turn-failed")).toBe(false);
  });

  it("recognises only the canonical code set", () => {
    expect(isCanonicalErrorCode("auth-required")).toBe(true);
    expect(isCanonicalErrorCode("turn-failed")).toBe(true);
    expect(isCanonicalErrorCode("raven-token-missing")).toBe(false);
    expect(isCanonicalErrorCode(undefined)).toBe(false);
  });
});

describe("harness semantics — delta constructors and guard", () => {
  it("builds one error shape and one terminal shape", () => {
    expect(harnessError("timeout", "took too long")).toEqual({
      type: "error",
      code: "timeout",
      message: "took too long",
    });
    expect(harnessDone("s1")).toEqual({ type: "done", sessionId: "s1" });
    expect(harnessDone()).toEqual({ type: "done" });
    expect(errorCodeOf(harnessError("auth-required", "x"))).toBe(
      "auth-required",
    );
    expect(errorCodeOf({ type: "text", content: "x" })).toBeUndefined();
  });

  it("converts a non-contract delta into a loud adapter-error instead of crashing", () => {
    // The exact shape hermes-harness.ts used to emit. The stream mapper's
    // exhaustiveness switch throws on it; the guard must catch it first.
    const rogue = {
      type: "approval_observed",
      toolName: "shell",
      command: "rm -rf /",
    } as unknown as Parameters<typeof safeDelta>[0];
    const guarded = safeDelta(rogue, "hermes");
    expect(guarded.type).toBe("error");
    expect(errorCodeOf(guarded)).toBe("adapter-error");
    expect((guarded as { message: string }).message).toContain("hermes");
  });

  it("passes a contract delta through untouched", () => {
    const delta = { type: "text", content: "hi" } as const;
    expect(safeDelta(delta, "hermes")).toBe(delta);
  });
});

describe("harness semantics — session key and terminal done", () => {
  it("keeps a provided session key and mints one when empty", () => {
    expect(resolveSessionKey("desk-session-1")).toBe("desk-session-1");
    expect(resolveSessionKey("  padded  ")).toBe("padded");
    expect(resolveSessionKey(undefined)).toMatch(/^desk-/);
    expect(resolveSessionKey("")).toMatch(/^desk-/);
  });

  it("a successful done reports the provider id, else the desktop key", () => {
    expect(resolveDoneSessionId("provider-id", "desk-1")).toBe("provider-id");
    expect(resolveDoneSessionId(undefined, "desk-1")).toBe("desk-1");
    expect(resolveDoneSessionId(undefined, "")).toBeUndefined();
  });

  it("a failed done reports no session id", () => {
    expect(resolveDoneSessionId("provider-id", "desk-1", false)).toBeUndefined();
    expect(resolveDoneSessionId(undefined, "desk-1", false)).toBeUndefined();
  });
});

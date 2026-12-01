// A3 (P9) — durable run store.
//
// The run queue's logic was correct but in-memory, so "durable resume" never
// actually held: a restart lost every pending run. These tests pin the two
// properties that matter — survival across a restart, and that a run
// interrupted mid-flight becomes claimable again rather than stranded.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect } from "vitest";
import {
  createDurableRunStore,
  parseRunStoreSnapshot,
  type PersistenceAdapter,
} from "../src/main/run-store-file";

/** A PersistenceAdapter backed by a string in memory. */
function memoryAdapter(initial: string | null = null): PersistenceAdapter & {
  text: string | null;
} {
  const state: PersistenceAdapter & { text: string | null } = {
    text: initial,
    read: () => state.text,
    write: (text: string) => {
      state.text = text;
    },
  };
  return state;
}

describe("durable run store (A3)", () => {
  it("survives a restart with the same run ids", () => {
    const adapter = memoryAdapter();
    const first = createDurableRunStore(adapter);
    const run = first.enqueue({
      sessionId: "s1",
      message: "do research",
      maxAttempts: 3,
    });

    // New process, same adapter.
    const second = createDurableRunStore(adapter);
    const restored = second.list();
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(run.id);
    expect(restored[0].message).toBe("do research");
    expect(restored[0].status).toBe("pending");
  });

  it("returns an interrupted (running) run to pending so it can be re-claimed", () => {
    const adapter = memoryAdapter();
    const first = createDurableRunStore(adapter);
    first.enqueue({ sessionId: "s1", message: "m", maxAttempts: 3 });
    const claimed = first.claim("worker-1", 60_000);
    expect(claimed?.status).toBe("running");

    const second = createDurableRunStore(adapter);
    const [run] = second.list();
    expect(run.status).toBe("pending");
    expect(run.leaseToken).toBeUndefined();
    expect(run.lastError).toMatch(/interrupted by restart/i);
    // Still claimable after the restart.
    expect(second.claim("worker-2", 60_000)).not.toBeNull();
  });

  it("persists completion and failure states", () => {
    const adapter = memoryAdapter();
    const store = createDurableRunStore(adapter);
    const a = store.enqueue({ sessionId: "s1", message: "a", maxAttempts: 1 });
    const b = store.enqueue({ sessionId: "s2", message: "b", maxAttempts: 1 });
    store.complete(a.id, { response: "done" });
    store.fail(b.id, "boom", true);

    const reloaded = createDurableRunStore(adapter).list();
    expect(reloaded.find((r) => r.id === a.id)?.status).toBe("done");
    expect(reloaded.find((r) => r.id === b.id)?.status).toBe("failed");
  });

  it("keeps the attempt count across a restart so retry limits still apply", () => {
    const adapter = memoryAdapter();
    const first = createDurableRunStore(adapter);
    first.enqueue({ sessionId: "s1", message: "m", maxAttempts: 2 });
    first.claim("w1", 1000);

    const second = createDurableRunStore(adapter);
    const run = second.list()[0];
    expect(run.attempts).toBe(1);
  });

  it("never throws on a corrupt snapshot and starts empty", () => {
    const adapter = memoryAdapter("{ this is not json");
    const store = createDurableRunStore(adapter);
    expect(store.list()).toEqual([]);
  });

  it("drops rows missing required fields", () => {
    const adapter = memoryAdapter(
      JSON.stringify({
        version: 1,
        savedAt: 0,
        runs: [
          { id: "ok", sessionId: "s", message: "m", status: "pending" },
          { id: "bad-no-session", message: "m", status: "pending" },
        ],
      }),
    );
    expect(createDurableRunStore(adapter).list().map((r) => r.id)).toEqual([
      "ok",
    ]);
  });

  it("parseRunStoreSnapshot reports why it failed without throwing", () => {
    expect(parseRunStoreSnapshot(null)).toEqual({ runs: [], error: null });
    expect(parseRunStoreSnapshot("not json").error).toBeTruthy();
    expect(parseRunStoreSnapshot('{"version":1}').error).toMatch(/runs array/i);
  });

  it("does not crash when the write fails (best-effort persistence)", () => {
    const store = createDurableRunStore({
      read: () => null,
      write: () => {
        throw new Error("disk full");
      },
    });
    expect(() =>
      store.enqueue({ sessionId: "s1", message: "m", maxAttempts: 1 }),
    ).not.toThrow();
    expect(store.list()).toHaveLength(1);
  });
});

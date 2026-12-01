// run-store-file.ts — A3: durable persistence for the P9 run store.
//
// `createRunStore()` (platform-core/run-queue.ts) is in-memory only, so a
// pending run was lost on restart and "durable resume" was never delivered.
//
// This wrapper persists the store through an injected read/write pair: the
// queue logic stays pure and testable, and the desktop decides where the file
// lives. No new dependency and no schema migration — a snapshot is just the
// store's own `list()` output as JSON, restored via `RunStore.restore()`.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import {
  createRunStore,
  type Run,
  type RunInput,
  type RunStore,
} from "@cubecloud/platform-core";

/** On-disk shape. Bump `version` if `Run` ever changes incompatibly. */
export interface RunStoreSnapshot {
  version: 1;
  runs: Run[];
  savedAt: number;
}

export interface PersistenceAdapter {
  /** Last persisted snapshot text, or null when nothing was written yet. */
  read(): string | null;
  /** Persist a snapshot. Should be atomic (write-temp-then-rename). */
  write(text: string): void;
}

export interface DurableRunStore extends RunStore {
  /** Persist immediately. Mutations already save; this forces a flush. */
  save(): void;
}

/**
 * Parse a snapshot, tolerating anything malformed.
 *
 * A corrupt or half-written file must never block startup — that would turn a
 * persistence bug into a boot failure. Returns `[]` plus the reason instead of
 * throwing.
 */
export function parseRunStoreSnapshot(
  text: string | null,
): { runs: Run[]; error: string | null } {
  if (!text || !text.trim()) return { runs: [], error: null };
  try {
    const parsed = JSON.parse(text) as Partial<RunStoreSnapshot>;
    if (!parsed || !Array.isArray(parsed.runs)) {
      return { runs: [], error: "snapshot has no runs array" };
    }
    const runs = parsed.runs.filter(
      (r): r is Run =>
        !!r &&
        typeof r.id === "string" &&
        typeof r.sessionId === "string" &&
        typeof r.message === "string" &&
        typeof r.status === "string",
    );
    return { runs, error: null };
  } catch (err) {
    return { runs: [], error: String(err) };
  }
}

/**
 * Create a run store that survives a restart.
 *
 * Restored runs keep their original ids (so callers holding one are not
 * orphaned); runs that were `running` when the process died come back as
 * `pending` with the lease cleared, so they are claimed again.
 */
export function createDurableRunStore(
  adapter: PersistenceAdapter,
): DurableRunStore {
  const store = createRunStore();

  const { runs } = parseRunStoreSnapshot(adapter.read());
  if (runs.length > 0) store.restore(runs);

  function save(): void {
    const snapshot: RunStoreSnapshot = {
      version: 1,
      runs: store.list(),
      savedAt: Date.now(),
    };
    try {
      adapter.write(JSON.stringify(snapshot));
    } catch {
      // Best-effort: a full disk must not break a chat turn.
    }
  }

  return {
    enqueue(input: RunInput): Run {
      const run = store.enqueue(input);
      save();
      return run;
    },
    claim(workerId: string, leaseTtlMs: number): Run | null {
      const run = store.claim(workerId, leaseTtlMs);
      if (run) save();
      return run;
    },
    complete(runId: string, result: { response: string }): void {
      store.complete(runId, result);
      save();
    },
    fail(runId: string, error: string, nonRetryable?: boolean): void {
      store.fail(runId, error, nonRetryable);
      save();
    },
    heartbeat(runId: string, leaseTtlMs: number): void {
      store.heartbeat(runId, leaseTtlMs);
      save();
    },
    reapExpired(): void {
      store.reapExpired();
      save();
    },
    get: (runId: string) => store.get(runId),
    list: () => store.list(),
    claimable: () => store.claimable(),
    restore(runs: Run[]): void {
      store.restore(runs);
      save();
    },
    clear(): void {
      store.clear();
      save();
    },
    save,
  };
}

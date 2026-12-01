// A2 (P4) — MemoryService hydrated from the real MEMORY.md.
//
// `MemoryService` existed with 0 callers. This adapter makes it read the same
// flat file the rest of the app writes, so dedup / eviction / revision history
// become available without migrating the on-disk format.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { join } from "path";
import { mkdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";

const TEST_DIR = join(tmpdir(), `hermes-test-memoryservice-${Date.now()}`);

// `memory.ts` resolves profileHome via utils → homer, where HERMES_HOME is
// captured at module load. Point it at the temp dir for the whole file.
vi.mock("../src/main/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/main/utils")>();
  return { ...actual, profileHome: (): string => TEST_DIR };
});

async function importMemoryWithHome(): Promise<typeof import("../src/main/memory")> {
  vi.resetModules();
  return await import("../src/main/memory");
}

const ENTRY_DELIMITER = "\n§\n";

beforeEach(() => {
  mkdirSync(join(TEST_DIR, "memories"), { recursive: true });
});

afterEach(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
  vi.resetModules();
});

describe("readMemoryService (P4 adapter)", () => {
  it("hydrates from the flat MEMORY.md entries", async () => {
    writeFileSync(
      join(TEST_DIR, "memories", "MEMORY.md"),
      ["user prefers dark mode", "project uses pnpm"].join(ENTRY_DELIMITER),
    );
    const { readMemoryService } = await importMemoryWithHome();
    const service = readMemoryService();
    expect(service.read().map((e) => e.content)).toEqual([
      "user prefers dark mode",
      "project uses pnpm",
    ]);
  });

  it("returns an empty service when the file is missing", async () => {
    const { readMemoryService } = await importMemoryWithHome();
    expect(readMemoryService().read()).toEqual([]);
  });

  it("gives each entry a stable id for an unchanged list", async () => {
    writeFileSync(
      join(TEST_DIR, "memories", "MEMORY.md"),
      ["alpha", "beta"].join(ENTRY_DELIMITER),
    );
    const { readMemoryService } = await importMemoryWithHome();
    const first = readMemoryService().read().map((e) => e.id);
    const second = readMemoryService().read().map((e) => e.id);
    expect(first).toEqual(second);
    expect(new Set(first).size).toBe(2);
  });

  it("supports query() over the hydrated entries", async () => {
    writeFileSync(
      join(TEST_DIR, "memories", "MEMORY.md"),
      ["user prefers dark mode", "project uses pnpm"].join(ENTRY_DELIMITER),
    );
    const { readMemoryService } = await importMemoryWithHome();
    expect(readMemoryService().query("dark")).toHaveLength(1);
    expect(readMemoryService().query("nothing-matches")).toHaveLength(0);
  });

  it("ignores blank / whitespace-only entries like the flat parser does", async () => {
    writeFileSync(
      join(TEST_DIR, "memories", "MEMORY.md"),
      ["real fact", "   ", ""].join(ENTRY_DELIMITER),
    );
    const { readMemoryService } = await importMemoryWithHome();
    expect(readMemoryService().read()).toHaveLength(1);
  });
});

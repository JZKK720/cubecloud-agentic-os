// V2.10.88 — everos-flush IPC wiring.
//
// Purpose: pin the gap that made the EverOS memory surface write-only.
//
// Measured on a live server (1.8.0, Ollama backend): `everos-add-memory`
// only accumulates messages into a session buffer. A short conversation
// leaves boundary detection with nothing to cut (`boundaries=0` for 1-4
// message sessions), so nothing is extracted and `everos-search` returns
// no hits. `flushMemoriesV2` forces the cut; the renderer had no channel
// to call it, so a user could store memories and never retrieve them.
//
// Verified at the source-text level, matching this repo's existing
// preload-surface tests: the bridge exists in both the implementation and
// the type declaration, and it targets the right channel.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const preload = readFileSync(join(ROOT, "src/preload/index.ts"), "utf8");
const preloadTypes = readFileSync(join(ROOT, "src/preload/index.d.ts"), "utf8");
const mainIndex = readFileSync(join(ROOT, "src/main/index.ts"), "utf8");

describe("everos-flush is wired end to end", () => {
  it("has a main-process handler", () => {
    expect(mainIndex).toMatch(/ipcMain\.handle\(\s*"everos-flush"/);
  });

  it("guards against an empty session id instead of issuing a no-op flush", () => {
    expect(mainIndex).toContain("sessionId is required");
  });

  it("exposes a preload bridge targeting the everos-flush channel", () => {
    expect(preload).toMatch(/everosFlush:\s*\(/);
    expect(preload).toMatch(/ipcRenderer\.invoke\("everos-flush"/);
  });

  it("declares the bridge in the HermesAPI type surface", () => {
    expect(preloadTypes).toMatch(/everosFlush:\s*\(/);
  });

  it("calls flushMemoriesV2, not the accumulate-only add path", () => {
    expect(mainIndex).toContain("flushMemoriesV2");
  });
});

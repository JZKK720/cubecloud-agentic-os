// Guard: the CDP smoke suite must not reference preload methods that don't exist.
//
// Root cause this guards against: `scripts/verify-everything.js` keeps its own
// hand-written list of method names to probe. Five of them
// (kanbanListBoards / kanbanCurrentBoard / kanbanListTasks / kanbanGetTask /
// knowledgeToolManifest) referred to preload methods that had been deleted when
// the Kanban board UI was removed. The suite reported them as
// "missing: hermesAPI.X is not a function" on every run, so the gate was red for
// its own rot — and a genuinely missing method would have been
// indistinguishable from that noise.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..");
const preloadSrc = readFileSync(join(ROOT, "src/preload/index.ts"), "utf-8");
const smokeSrc = readFileSync(join(ROOT, "scripts/verify-everything.js"), "utf-8");

/** Method names exposed on window.hermesAPI, per the preload bridge. */
function preloadMethods(): Set<string> {
  const names = new Set<string>();
  const re = /^\s{2}(\w+)\s*:\s*\(/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(preloadSrc)) !== null) names.add(m[1]);
  return names;
}

/** `["methodName", () => [...]]` entries from the smoke's CHANNELS array. */
function smokeChannels(): string[] {
  const names: string[] = [];
  const re = /^\s*\["(\w+)",\s*\(\)\s*=>/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(smokeSrc)) !== null) names.push(m[1]);
  return names;
}

describe("CDP smoke channel list", () => {
  it("only probes methods that exist on window.hermesAPI", () => {
    const available = preloadMethods();
    expect(available.size).toBeGreaterThan(200);

    const probed = smokeChannels();
    expect(probed.length).toBeGreaterThan(50);

    const missing = probed.filter((name) => !available.has(name));
    expect(
      missing,
      "scripts/verify-everything.js probes methods the preload no longer exposes — " +
        "remove them from its CHANNELS array (or re-add the preload method)",
    ).toEqual([]);
  });
});

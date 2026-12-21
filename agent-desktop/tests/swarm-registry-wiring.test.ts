/**
 * Swarm dispatch wiring regression.
 *
 * `getSwarmManager()` in `src/main/index.ts` used to build a stub router that
 * yielded `subagent result: <message>` without ever calling a runtime, so every
 * Swarm subagent reported a fabricated summary. It must dispatch through the
 * shared harness registry instead. Source-level assertion (same pattern as the
 * other index-wiring guards) because importing `index.ts` boots Electron.
 */

import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..");
const indexSrc = readFileSync(join(ROOT, "src/main/index.ts"), "utf-8");

describe("Swarm dispatches through the real harness registry", () => {
  it("no stub router remains in getSwarmManager", () => {
    expect(indexSrc).not.toMatch(/subagent result:/);
    expect(indexSrc).not.toMatch(/const stubRouter\s*=/);
  });

  it("createSwarmManager receives the shared harness registry router", () => {
    expect(indexSrc).toMatch(
      /createSwarmManager\(\s*getHarnessRegistry\(\)\.router\s*\)/,
    );
  });

  it("getHarnessRegistry is exported from hermes.ts so index can use it", () => {
    const hermesSrc = readFileSync(join(ROOT, "src/main/hermes.ts"), "utf-8");
    expect(hermesSrc).toMatch(/export function getHarnessRegistry\(/);
  });
});

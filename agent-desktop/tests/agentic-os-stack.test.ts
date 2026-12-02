import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);
const stack = requireCjs(
  join(__dirname, "..", "..", "scripts", "agentic-os-stack.cjs"),
) as {
  parseCli: (args: string[]) => { action: string; mode: string | null };
  CANONICAL_CONSOLE_VOLUME: string;
  CANONICAL_FOUNDRY_VOLUMES: string[];
  LEGACY_FULL_APP_VOLUMES: string[];
  planVolumes: (volumeNames: string[]) =>
    | { ok: true; create: string[] }
    | {
        ok: false;
        error: string;
        present?: string[];
        missing?: string[];
      };
  planSwitch: (
    runningProjects: string[],
    requestedMode: string,
  ) =>
    | {
        ok: true;
        previousMode: "core" | "full" | null;
        stopProjects: string[];
      }
    | { ok: false; error: string };
};

it("exposes the supported operator commands", () => {
  expect(stack.parseCli(["up", "core"])).toEqual({
    action: "up",
    mode: "core",
  });
  expect(stack.parseCli(["up", "full"])).toEqual({
    action: "up",
    mode: "full",
  });
  expect(stack.parseCli(["status"])).toEqual({
    action: "status",
    mode: null,
  });
});

describe("planVolumes", () => {
  const canonicalConsole = "cc_console-data";
  const canonicalFoundry = [
    "cubecloud-foundry_secrets",
    "cubecloud-foundry_work",
    "cubecloud-foundry_storage",
    "cubecloud-foundry_mysql",
    "cubecloud-foundry_helix",
  ];

  it("creates an absent canonical Foundry family", () => {
    expect(stack.planVolumes([canonicalConsole])).toEqual({
      ok: true,
      create: canonicalFoundry,
    });
  });

  it("accepts the complete canonical family", () => {
    expect(
      stack.planVolumes([canonicalConsole, ...canonicalFoundry]),
    ).toEqual({
      ok: true,
      create: [],
    });
  });

  it("refuses a partial canonical Foundry family", () => {
    const present = canonicalFoundry.slice(0, 2);
    expect(stack.planVolumes([canonicalConsole, ...present])).toEqual({
      ok: false,
      error: "partial canonical Foundry volume family",
      present,
      missing: canonicalFoundry.slice(2),
    });
  });

  it("creates the console volume independently", () => {
    expect(stack.planVolumes(canonicalFoundry)).toEqual({
      ok: true,
      create: [canonicalConsole],
    });
  });

  it.each(stack.LEGACY_FULL_APP_VOLUMES)(
    "refuses legacy application volume %s",
    (volume) => {
      expect(stack.planVolumes([canonicalConsole, volume]).ok).toBe(false);
    },
  );

  it("ignores the legacy Loki volume", () => {
    expect(
      stack.planVolumes([
        canonicalConsole,
        ...canonicalFoundry,
        "cubecloud-stack_loki-data",
      ]),
    ).toEqual({
      ok: true,
      create: [],
    });
  });

  it("exports the exact volume names", () => {
    expect(stack.CANONICAL_CONSOLE_VOLUME).toBe(canonicalConsole);
    expect(stack.CANONICAL_FOUNDRY_VOLUMES).toEqual(canonicalFoundry);
    expect(stack.LEGACY_FULL_APP_VOLUMES).toEqual([
      "cubecloud-stack_console-data",
      "cubecloud-stack_secrets",
      "cubecloud-stack_work",
      "cubecloud-stack_storage",
      "cubecloud-stack_mysql",
      "cubecloud-stack_helix",
    ]);
  });
});

describe("planSwitch", () => {
  it("refuses simultaneous core and full projects", () => {
    expect(stack.planSwitch(["cc", "cubecloud-stack"], "core")).toEqual({
      ok: false,
      error: "core and full modes are both running",
    });
  });

  it("uses one active mode as the previous mode", () => {
    expect(stack.planSwitch(["cc"], "full")).toEqual({
      ok: true,
      previousMode: "core",
      stopProjects: ["cc", "cubecloud-foundry"],
    });
    expect(stack.planSwitch(["cubecloud-stack"], "core")).toEqual({
      ok: true,
      previousMode: "full",
      stopProjects: ["cubecloud-stack", "cubecloud-foundry"],
    });
  });

  it.each([
    [["cc"], "core"],
    [["cubecloud-stack"], "full"],
  ] as const)("keeps the active %s project for %s", (running, requestedMode) => {
    expect(stack.planSwitch([...running], requestedMode)).toEqual({
      ok: true,
      previousMode: requestedMode,
      stopProjects: ["cubecloud-foundry"],
    });
  });

  it("always stops standalone Foundry during switching", () => {
    expect(stack.planSwitch([], "core")).toEqual({
      ok: true,
      previousMode: null,
      stopProjects: ["cubecloud-foundry"],
    });
  });
});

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
  REPO_ROOT: string;
  MODES: {
    core: { project: string; files: string[] };
    full: { project: string; files: string[] };
    standaloneFoundry: { project: string; files: string[] };
  };
  composeArgs: (
    project: "core" | "full" | "standaloneFoundry",
    action: "up" | "down" | "ps" | "exec",
    extra?: string[],
  ) => string[];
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

describe("composeArgs", () => {
  it("builds exact core argv", () => {
    expect(stack.composeArgs("core", "down")).toEqual([
      "compose",
      "-p",
      "cc",
      "-f",
      join(stack.REPO_ROOT, "compose.console.yaml"),
      "-f",
      join(stack.REPO_ROOT, "compose.observability.yaml"),
      "down",
    ]);
  });

  it("builds exact full argv", () => {
    expect(stack.composeArgs("full", "ps")).toEqual([
      "compose",
      "-p",
      "cubecloud-stack",
      "-f",
      join(stack.REPO_ROOT, "compose.stack.yaml"),
      "-f",
      join(stack.REPO_ROOT, "compose.observability.yaml"),
      "ps",
    ]);
  });

  it("builds exact standalone Foundry argv", () => {
    expect(stack.composeArgs("standaloneFoundry", "up", ["--detach"])).toEqual([
      "compose",
      "-p",
      "cubecloud-foundry",
      "-f",
      join(
        stack.REPO_ROOT,
        "agent-desktop",
        "resources",
        "foundry",
        "compose.yaml",
      ),
      "up",
      "--detach",
    ]);
  });

  it("exports the fixed mode descriptors", () => {
    expect(stack.MODES).toEqual({
      core: {
        project: "cc",
        files: [
          join(stack.REPO_ROOT, "compose.console.yaml"),
          join(stack.REPO_ROOT, "compose.observability.yaml"),
        ],
      },
      full: {
        project: "cubecloud-stack",
        files: [
          join(stack.REPO_ROOT, "compose.stack.yaml"),
          join(stack.REPO_ROOT, "compose.observability.yaml"),
        ],
      },
      standaloneFoundry: {
        project: "cubecloud-foundry",
        files: [
          join(
            stack.REPO_ROOT,
            "agent-desktop",
            "resources",
            "foundry",
            "compose.yaml",
          ),
        ],
      },
    });
  });

  it.each(["core", "full", "standaloneFoundry"] as const)(
    "keeps %s command descriptors volume-safe",
    (project) => {
      for (const action of ["up", "down", "ps", "exec"] as const) {
        const argv = stack.composeArgs(project, action);
        expect(argv).not.toContain("-v");
        expect(argv).not.toContain("--volumes");
        expect(argv.every((part) => typeof part === "string")).toBe(true);
      }
    },
  );

  it("rejects unknown projects and actions", () => {
    expect(() =>
      stack.composeArgs("unknown" as "core", "up"),
    ).toThrowError("unknown Compose project");
    expect(() =>
      stack.composeArgs("core", "restart" as "up"),
    ).toThrowError("unsupported Compose action");
  });

  it.each(["-v", "--volumes", "--volumes=true"])(
    "refuses the destructive volume argument %s",
    (argument) => {
      expect(() =>
        stack.composeArgs("full", "down", [argument]),
      ).toThrowError("Compose volume deletion is not supported");
    },
  );

  it("requires extra argv to be supplied as an array", () => {
    expect(() =>
      stack.composeArgs("core", "up", "--detach" as unknown as string[]),
    ).toThrowError("Compose extra arguments must be a string array");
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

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
  createOperator: (dependencies: {
    run: (
      argv: string[],
      options?: { capture?: boolean },
    ) => { status: number; stdout?: string; stderr?: string };
  }) => {
    up: (mode: "core" | "full") => Promise<void>;
    down: (mode?: "core" | "full" | "all" | null) => Promise<void>;
  };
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
  expect(stack.parseCli(["down", "all"])).toEqual({
    action: "down",
    mode: "all",
  });
  expect(stack.parseCli(["down"])).toEqual({
    action: "down",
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

describe("planSwitch conflicts", () => {
  it("refuses simultaneous core and full projects", () => {
    expect(stack.planSwitch(["cc", "cubecloud-stack"], "core")).toEqual({
      ok: false,
      error: "core and full modes are both running",
    });
  });
});

function createFakeOperator({
  projects = [],
  volumes = [],
  failedStarts = [],
}: {
  projects?: string[];
  volumes?: string[];
  failedStarts?: string[];
} = {}) {
  const calls: string[][] = [];
  const failures = new Set(failedStarts);
  const operator = stack.createOperator({
    run(argv) {
      calls.push([...argv]);
      if (
        argv[0] === "compose" &&
        argv[1] === "ls" &&
        argv[2] === "--format" &&
        argv[3] === "json"
      ) {
        return {
          status: 0,
          stdout: JSON.stringify(
            projects.map((Name) => ({ Name, Status: "running(1)" })),
          ),
        };
      }
      if (
        argv[0] === "volume" &&
        argv[1] === "ls" &&
        argv[2] === "--format"
      ) {
        return { status: 0, stdout: `${volumes.join("\n")}\n` };
      }
      if (argv.includes("up") && failures.delete(argv[2])) {
        return {
          status: 1,
          stderr: `failed to start ${argv[2]}`,
        };
      }
      return { status: 0 };
    },
  });
  return { calls, operator };
}

function composeProjectCalls(calls: string[][], action: string) {
  return calls.filter(
    (argv) =>
      argv[0] === "compose" &&
      argv[1] === "-p" &&
      argv.includes(action),
  );
}

describe("operator Docker I/O", () => {
  const canonicalVolumes = [
    stack.CANONICAL_CONSOLE_VOLUME,
    ...stack.CANONICAL_FOUNDRY_VOLUMES,
  ];

  it.each([
    {
      existing: [] as string[],
      create: canonicalVolumes,
    },
    {
      existing: [stack.CANONICAL_CONSOLE_VOLUME],
      create: stack.CANONICAL_FOUNDRY_VOLUMES,
    },
  ])("creates only planner-required full-mode volumes", async ({
    existing,
    create,
  }) => {
    const { calls, operator } = createFakeOperator({ volumes: existing });

    await operator.up("full");

    expect(calls.filter((argv) => argv[0] === "volume")).toEqual([
      ["volume", "ls", "--format", "{{.Name}}"],
      ...create.map((volume) => ["volume", "create", volume]),
    ]);
  });

  it("does not create Foundry volumes for core mode", async () => {
    const { calls, operator } = createFakeOperator();

    await operator.up("core");

    expect(calls.filter((argv) => argv[0] === "volume").length).toBe(0);
  });

  it("stops core and standalone Foundry before starting full", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: canonicalVolumes,
    });

    await operator.up("full");

    const downs = composeProjectCalls(calls, "down");
    const fullUp = calls.find(
      (argv) =>
        argv[1] === "-p" &&
        argv[2] === "cubecloud-stack" &&
        argv.includes("up"),
    );
    expect(downs.map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
    expect(fullUp).toEqual(stack.composeArgs("full", "up", ["-d", "--wait"]));
    expect(calls.indexOf(downs[0])).toBeLessThan(calls.indexOf(fullUp!));
    expect(calls.indexOf(downs[1])).toBeLessThan(calls.indexOf(fullUp!));
  });

  it.each([
    {
      label: "core",
      projects: ["cc"],
      requestedMode: "full",
      stopped: ["cc"],
    },
    {
      label: "full",
      projects: ["cubecloud-stack"],
      requestedMode: "core",
      stopped: ["cubecloud-stack"],
    },
    {
      label: "standalone Foundry",
      projects: ["cubecloud-foundry"],
      requestedMode: "core",
      stopped: ["cubecloud-foundry"],
    },
    {
      label: "no",
      projects: [] as string[],
      requestedMode: "core",
      stopped: [] as string[],
    },
  ] as const)(
    "only stops the active $label project before up",
    async ({ projects, requestedMode, stopped }) => {
      const { calls, operator } = createFakeOperator({
        projects: [...projects],
        volumes: canonicalVolumes,
      });

      await operator.up(requestedMode);

      expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual(
        stopped,
      );
    },
  );

  it("refuses a target-mode conflict before changing Docker state", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-stack"],
      volumes: canonicalVolumes,
    });

    await expect(operator.up("full")).rejects.toThrow(
      "core and full modes are both running",
    );

    expect(composeProjectCalls(calls, "down")).toEqual([]);
    expect(composeProjectCalls(calls, "up")).toEqual([]);
  });

  it("rolls back once to the previously active project set", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: canonicalVolumes,
      failedStarts: ["cubecloud-stack"],
    });

    await expect(operator.up("full")).rejects.toThrow(
      "failed to start cubecloud-stack",
    );

    expect(composeProjectCalls(calls, "up").map((argv) => argv[2])).toEqual([
      "cubecloud-stack",
      "cc",
      "cubecloud-foundry",
    ]);
    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
      "cubecloud-stack",
    ]);
  });

  it("down all skips inactive projects", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
    });

    await operator.down("all");

    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
  });

  it.each([
    ["core", "cubecloud-stack"],
    ["full", "cc"],
  ] as const)(
    "targeted down skips an inactive %s project",
    async (requestedMode, activeProject) => {
      const { calls, operator } = createFakeOperator({
        projects: [activeProject],
      });

      await operator.down(requestedMode);

      expect(composeProjectCalls(calls, "down")).toEqual([]);
    },
  );

  it("never removes volumes from active down commands", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-stack", "cubecloud-foundry"],
    });

    await operator.down("all");

    const downCalls = composeProjectCalls(calls, "down");
    expect(downCalls).toHaveLength(3);
    for (const argv of downCalls) {
      expect(argv).not.toContain("-v");
      expect(argv).not.toContain("--volumes");
    }
  });
});

describe("planSwitch transitions", () => {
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

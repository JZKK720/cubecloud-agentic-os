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
  WINDOWS_DOCKER_PATH: string;
  DOCKER_COMMAND_TIMEOUT_MS: number;
  COMPOSE_WAIT_TIMEOUT_SECONDS: number;
  COMPOSE_PROCESS_TIMEOUT_MS: number;
  FOUNDRY_PROBE_SCRIPT: string;
  FULL_POD_SERVICES: string[];
  MODES: {
    core: { project: string; files: string[] };
    full: { project: string; files: string[] };
    standaloneFoundry: { project: string; files: string[] };
  };
  composeArgs: (
    project: "core" | "full" | "standaloneFoundry",
    action: "up" | "down" | "stop" | "start" | "ps" | "exec" | "port",
    extra?: string[],
  ) => string[];
  parseComposeRecords: (
    stdout: string,
    kind?: "service" | "project",
  ) => Array<Record<string, unknown>>;
  parseComposeProjects: (
    stdout: string,
    runningOnly?: boolean,
  ) => string[];
  parseComposeProjectInventory: (stdout: string) => string[];
  dockerRun: (
    argv: string[],
    options?: {
      capture?: boolean;
      timeoutMs?: number;
      env?: Record<string, string>;
      platform?: NodeJS.Platform;
      spawn?: (
        command: string,
        argv: string[],
        options: Record<string, unknown>,
      ) => {
        status: number | null;
        error?: NodeJS.ErrnoException;
        stdout?: string;
        stderr?: string;
      };
    },
  ) => {
    status: number | null;
    error?: Error;
    stdout?: string;
    stderr?: string;
  };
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
  planStartMode: (
    mode: "core" | "full" | "standaloneFoundry",
    options?: { noBuild?: boolean },
  ) => string[][];
  assertFullPodNetworkInspection: (
    inspections: Record<string, Record<string, unknown>>,
  ) => void;
  createOperator: (dependencies: {
    run: (
      argv: string[],
      options?: {
        capture?: boolean;
        timeoutMs?: number;
        env?: Record<string, string>;
      },
    ) => { status: number; stdout?: string; stderr?: string };
    env?: Record<string, string>;
    sleep?: (milliseconds: number) => Promise<void>;
    fetch?: (
      url: string,
      options?: {
        signal?: AbortSignal;
        redirect?: RequestRedirect;
        headers?: Record<string, string>;
      },
    ) => Promise<{ status: number }>;
    write?: (text: string) => void;
    readinessTimeoutMs?: number;
  }) => {
    waitForHttp: (
      url: string,
      timeoutMs: number,
      headers?: Record<string, string>,
    ) => Promise<void>;
    waitForServices: (
      mode: "core" | "full" | "standaloneFoundry",
      composeFiles: string[],
      timeoutMs?: number,
    ) => Promise<void>;
    assertFoundryInsideConsole: () => Promise<void>;
    assertFoundrySiteReady: (
      mode: "full" | "standaloneFoundry",
    ) => Promise<void>;
    assertStandaloneFoundryReady: () => Promise<void>;
    assertProjectReady: (project: string) => Promise<void>;
    assertProjectsReady: (projects: string[]) => Promise<void>;
    assertReady: (mode: "core" | "full") => Promise<void>;
    activeProjects: () => string[];
    projectInventory: () => string[];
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
      for (const action of [
        "up",
        "down",
        "stop",
        "start",
        "ps",
        "exec",
      ] as const) {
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

  it.each(["stop", "start"] as const)(
    "builds a fixed %s action without arguments",
    (action) => {
      const argv = stack.composeArgs("standaloneFoundry", action);
      expect(argv).toEqual([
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
        action,
      ]);
    },
  );

  it.each(["stop", "start"] as const)(
    "refuses extra arguments for fixed %s actions",
    (action) => {
      expect(() =>
        stack.composeArgs("core", action, ["console-backend"]),
      ).toThrowError(`Compose ${action} requires fixed project arguments`);
    },
  );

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

describe("full pod recreation", () => {
  it("keeps the exact service list together for one forced recreation", () => {
    expect(stack.FULL_POD_SERVICES).toEqual([
      "pod",
      "foundry",
      "ontology-agent",
      "storage",
      "mysql",
      "helix",
      "console-backend",
    ]);
  });

  it("plans the base up before the atomic pod and consumer recreation", () => {
    expect(
      stack.planStartMode("full", { noBuild: true }),
    ).toEqual([
      stack.composeArgs("full", "up", [
        "-d",
        "--wait",
        "--wait-timeout",
        String(stack.COMPOSE_WAIT_TIMEOUT_SECONDS),
        "--no-build",
      ]),
      stack.composeArgs("full", "up", [
        "-d",
        "--no-deps",
        "--force-recreate",
        "--no-build",
        ...stack.FULL_POD_SERVICES,
      ]),
    ]);
  });

  it("accepts empty consumer sandboxes with exact pod network modes", () => {
    const podId =
      "37d00000000000000000000000000000000000000000000000000000000000000";
    const inspections = Object.fromEntries(
      stack.FULL_POD_SERVICES.map((service) => [
        service,
        {
          Id: service === "pod" ? podId : `${service}-container-id`,
          HostConfig: {
            NetworkMode:
              service === "pod"
                ? "default"
                : `container:${podId}`,
          },
          NetworkSettings: {
            SandboxID:
              service === "pod" ? "pod-sandbox" : "",
            SandboxKey:
              service === "pod" ? "pod-sandbox-key" : "",
          },
        },
      ]),
    );

    expect(() =>
      stack.assertFullPodNetworkInspection(inspections),
    ).not.toThrow();
  });

  it("rejects a consumer mode that only abbreviates the current pod ID", () => {
    const podId =
      "37d00000000000000000000000000000000000000000000000000000000000000";
    const inspections = Object.fromEntries(
      stack.FULL_POD_SERVICES.map((service) => [
        service,
        {
          Id: service === "pod" ? podId : `${service}-container-id`,
          HostConfig: {
            NetworkMode:
              service === "storage"
                ? `container:${podId.slice(0, 12)}`
                : service === "pod"
                  ? "default"
                  : `container:${podId}`,
          },
          NetworkSettings: {
            SandboxID: "ignored-sandbox",
          },
        },
      ]),
    );

    expect(() =>
      stack.assertFullPodNetworkInspection(inspections),
    ).toThrow("storage");
    expect(() =>
      stack.assertFullPodNetworkInspection(inspections),
    ).toThrow("NetworkMode");
  });

  it("rejects a missing current pod inspection", () => {
    const inspections = Object.fromEntries(
      stack.FULL_POD_SERVICES.slice(1).map((service) => [
        service,
        {
          Id: `${service}-container-id`,
          HostConfig: {
            NetworkMode: "container:pod-container-id",
          },
        },
      ]),
    );

    expect(() =>
      stack.assertFullPodNetworkInspection(inspections),
    ).toThrow("pod container ID missing");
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
  env = {},
  projectOutput,
  volumes = [],
  failedStarts = [],
  failedCommands = [],
  serviceRecords,
  serviceRecordsByProject = {},
  serviceRecordsSequencesByProject = {},
  serviceOutput,
  consolePortOutput = "127.0.0.1:6770\n",
  foundryPortOutput = "127.0.0.1:3000\n",
  portOutputs = {},
  fullPodInspections = {},
  httpStatuses = {},
  probeResult = {
    status: 0,
    stdout: '{"ownerCount":1,"workspaceCount":2}\n',
  },
}: {
  projects?: string[];
  env?: Record<string, string>;
  projectOutput?: string;
  volumes?: string[];
  failedStarts?: string[];
  failedCommands?: string[];
  serviceRecords?: Array<Record<string, unknown>>;
  serviceRecordsByProject?: Record<
    string,
    Array<Record<string, unknown>>
  >;
  serviceRecordsSequencesByProject?: Record<
    string,
    Array<Array<Record<string, unknown>>>
  >;
  serviceOutput?: string;
  consolePortOutput?: string;
  foundryPortOutput?: string;
  portOutputs?: Record<string, string>;
  fullPodInspections?: Record<string, Record<string, unknown>>;
  httpStatuses?: Record<string, number>;
  probeResult?: { status: number; stdout?: string; stderr?: string };
} = {}) {
  const calls: string[][] = [];
  const runOptions: Array<{
    capture?: boolean;
    timeoutMs?: number;
    env?: Record<string, string>;
  }> = [];
  const fetchCalls: string[] = [];
  const fetchOptions: Array<{
    signal?: AbortSignal;
    redirect?: RequestRedirect;
    headers?: Record<string, string>;
  }> = [];
  const sleepCalls: number[] = [];
  const writes: string[] = [];
  const events: string[] = [];
  const serviceRecordSequenceIndexes = new Map<string, number>();
  const failures = new Set([
    ...failedStarts.map((project) => `${project}:up`),
    ...failedCommands,
  ]);
  const operator = stack.createOperator({
    env,
    run(argv, options) {
      calls.push([...argv]);
      runOptions.push({ ...options });
      const composeAction = [
        "up",
        "down",
        "stop",
        "start",
        "ps",
        "exec",
        "port",
      ].find((candidate) => argv.includes(candidate));
      if (argv[0] === "compose" && argv[1] === "-p" && composeAction) {
        events.push(`${argv[2]}:${composeAction}`);
      }
      if (
        argv[0] === "compose" &&
        argv[1] === "ls" &&
        argv[2] === "--all" &&
        argv[3] === "--format" &&
        argv[4] === "json"
      ) {
        return {
          status: 0,
          stdout:
            projectOutput ??
            JSON.stringify(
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
      if (argv[0] === "compose" && argv.includes("ps")) {
        const project = argv[2];
        const isFullPodInspection =
          project === "cubecloud-stack" &&
          stack.FULL_POD_SERVICES.every((service) =>
            argv.includes(service),
          );
        if (isFullPodInspection) {
          return {
            status: 0,
            stdout: JSON.stringify(
              stack.FULL_POD_SERVICES.map((Service) => ({
                Service,
                ID: `${Service}-container-id`,
                State: "running",
              })),
            ),
          };
        }
        const sequence = serviceRecordsSequencesByProject[project];
        const sequenceIndex =
          serviceRecordSequenceIndexes.get(project) ?? 0;
        if (sequence !== undefined) {
          serviceRecordSequenceIndexes.set(project, sequenceIndex + 1);
        }
        const defaultRecords =
          project === "cc"
            ? CORE_SERVICE_RECORDS
            : project === "cubecloud-foundry"
              ? STANDALONE_FOUNDRY_SERVICE_RECORDS
              : FULL_SERVICE_RECORDS;
        const sequencedRecords =
          sequence === undefined
            ? undefined
            : sequence[
                Math.min(sequenceIndex, Math.max(0, sequence.length - 1))
              ];
        return {
          status: 0,
          stdout:
            serviceOutput ??
            JSON.stringify(
              serviceRecords ??
                sequencedRecords ??
                serviceRecordsByProject[project] ??
                defaultRecords,
            ),
        };
      }
      if (argv[0] === "compose" && argv.includes("port")) {
        const portIndex = argv.indexOf("port");
        const service = argv[portIndex + 1];
        const containerPort = argv[portIndex + 2];
        const key = `${argv[2]}:${service}:${containerPort}`;
        return {
          status: 0,
          stdout:
            portOutputs[key] ??
            (containerPort === "6770"
              ? consolePortOutput
              : foundryPortOutput),
        };
      }
      if (argv[0] === "compose" && argv.includes("exec")) {
        return probeResult;
      }
      if (argv[0] === "inspect") {
        const records = argv
          .slice(3)
          .map((containerId) => {
            const service = containerId.replace(
              /-container-id$/,
              "",
            );
            return (
              fullPodInspections[service] ?? {
                Id: containerId,
                HostConfig: {
                  NetworkMode:
                    service === "pod"
                      ? "default"
                      : "container:pod-container-id",
                },
                NetworkSettings: {
                  SandboxID: "",
                  SandboxKey: "",
                },
              }
            );
          });
        return {
          status: 0,
          stdout: JSON.stringify(records),
        };
      }
      const action = ["up", "down", "stop", "start"].find((candidate) =>
        argv.includes(candidate),
      );
      if (
        action !== undefined &&
        failures.delete(`${argv[2]}:${action}`)
      ) {
        const verb = action === "up" ? "start" : action;
        return {
          status: 1,
          stderr: `failed to ${verb} ${argv[2]}`,
        };
      }
      return { status: 0 };
    },
    async sleep(milliseconds) {
      sleepCalls.push(milliseconds);
    },
    async fetch(url, options) {
      fetchCalls.push(url);
      fetchOptions.push(options ?? {});
      events.push(`fetch:${url}`);
      return { status: httpStatuses[url] ?? 200 };
    },
    write(text) {
      writes.push(text);
    },
    readinessTimeoutMs: 1,
  });
  return {
    calls,
    runOptions,
    fetchCalls,
    fetchOptions,
    sleepCalls,
    writes,
    events,
    operator,
  };
}

const CORE_SERVICE_RECORDS: Array<Record<string, unknown>> = [
  { Service: "console-backend", State: "running" },
  { Service: "loki", State: "running" },
  { Service: "vector", State: "running" },
];

const STANDALONE_FOUNDRY_SERVICE_RECORDS: Array<Record<string, unknown>> = [
  { Service: "init-secrets", State: "exited", ExitCode: 0 },
  { Service: "site", State: "running" },
  { Service: "pod", State: "running" },
  { Service: "foundry", State: "running" },
  { Service: "ontology-agent", State: "running" },
  { Service: "storage", State: "running" },
  { Service: "mysql", State: "running" },
  { Service: "helix", State: "running" },
];

const FULL_SERVICE_RECORDS: Array<Record<string, unknown>> = [
  { Service: "init-secrets", State: "exited", ExitCode: 0 },
  { Service: "site", State: "running" },
  { Service: "pod", State: "running" },
  { Service: "foundry", State: "running" },
  { Service: "ontology-agent", State: "running" },
  { Service: "storage", State: "running" },
  { Service: "mysql", State: "running" },
  { Service: "helix", State: "running" },
  { Service: "console-backend", State: "running" },
  { Service: "loki", State: "running" },
  { Service: "vector", State: "running" },
];

describe("Compose record parsing", () => {
  it.each([
    {
      label: "JSON array",
      stdout: JSON.stringify(FULL_SERVICE_RECORDS.slice(0, 2)),
      expected: FULL_SERVICE_RECORDS.slice(0, 2),
    },
    {
      label: "single JSON object",
      stdout: JSON.stringify(FULL_SERVICE_RECORDS[0]),
      expected: FULL_SERVICE_RECORDS.slice(0, 1),
    },
  ])("parses a Docker Compose ps $label", ({ stdout, expected }) => {
    expect(stack.parseComposeRecords(stdout, "service")).toEqual(expected);
  });

  it("parses multiple real Docker Compose ps records as NDJSON", () => {
    const stdout = `${FULL_SERVICE_RECORDS.map((record) =>
      JSON.stringify(record),
    ).join("\n")}\n`;

    expect(stack.parseComposeRecords(stdout, "service")).toEqual(
      FULL_SERVICE_RECORDS,
    );
  });

  it("separates running managed projects from the stopped inventory", () => {
    const stdout = JSON.stringify([
      { Name: "cc", Status: "exited(3)" },
      { Name: "cubecloud-stack", Status: "running(1), exited(2)" },
      { Name: "cubecloud-foundry", Status: "running(8)" },
      { Name: "unmanaged", Status: "running(1)" },
      { Name: "cc", Status: "running(3)" },
      { Name: "cubecloud-stack" },
    ]);

    expect(stack.parseComposeProjects(stdout)).toEqual([
      "cubecloud-stack",
      "cubecloud-foundry",
      "cc",
    ]);
    expect(stack.parseComposeProjectInventory(stdout)).toEqual([
      "cc",
      "cubecloud-stack",
      "cubecloud-foundry",
    ]);
  });
});

function composeProjectCalls(calls: string[][], action: string) {
  return calls.filter(
    (argv) =>
      argv[0] === "compose" &&
      argv[1] === "-p" &&
      argv.includes(action),
  );
}

describe("full readiness", () => {
  const readinessUrls = [
    {
      name: "console",
      url: "http://127.0.0.1:6770/health",
    },
    {
      name: "Loki",
      url: "http://127.0.0.1:3100/ready",
    },
    {
      name: "Vector",
      url: "http://127.0.0.1:9598/health",
    },
    {
      name: "Foundry site",
      url: "http://127.0.0.1:3000/ask",
    },
  ];

  it.each(readinessUrls)(
    "requires an exact HTTP 200 from $name",
    async ({ url }) => {
      const { fetchCalls, operator } = createFakeOperator({
        httpStatuses: { [url]: 204 },
      });

      await expect(operator.waitForHttp(url, 1)).rejects.toThrow(
        "HTTP 200",
      );
      expect(fetchCalls).not.toHaveLength(0);
      expect(fetchCalls.every((calledUrl) => calledUrl === url)).toBe(true);
    },
  );

  it("forwards HTTP headers with manual redirects and a timeout signal", async () => {
    const headers = { Host: "localhost:3000" };
    const { fetchOptions, operator } = createFakeOperator();

    await operator.waitForHttp(
      "http://127.0.0.1:3000/ask",
      1,
      headers,
    );

    expect(fetchOptions).toHaveLength(1);
    expect(fetchOptions[0]?.headers).toEqual(headers);
    expect(fetchOptions[0]?.redirect).toBe("manual");
    expect(fetchOptions[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(
    FULL_SERVICE_RECORDS.map((record) => record.Service as string),
  )("requires the exact %s service", async (missingService) => {
    const { operator } = createFakeOperator({
      serviceRecords: FULL_SERVICE_RECORDS.filter(
        (record) => record.Service !== missingService,
      ),
    });

    await expect(
      operator.waitForServices("full", stack.MODES.full.files, 1),
    ).rejects.toThrow(missingService);
  });

  it("rejects an incorrectly named expected service", async () => {
    const { operator } = createFakeOperator({
      serviceRecords: FULL_SERVICE_RECORDS.map((record) =>
        record.Service === "console-backend"
          ? { ...record, Service: "console_backend" }
          : record,
      ),
    });

    await expect(
      operator.waitForServices("full", stack.MODES.full.files, 1),
    ).rejects.toThrow("console_backend");
  });

  it("rejects duplicate expected service records", async () => {
    const duplicate = FULL_SERVICE_RECORDS.find(
      (record) => record.Service === "pod",
    )!;
    const { operator } = createFakeOperator({
      serviceRecords: [...FULL_SERVICE_RECORDS, { ...duplicate }],
    });

    await expect(
      operator.waitForServices("full", stack.MODES.full.files, 1),
    ).rejects.toThrow("duplicate service: pod");
  });

  it("rejects unexpected service records", async () => {
    const { operator } = createFakeOperator({
      serviceRecords: [
        ...FULL_SERVICE_RECORDS,
        { Service: "orphan", State: "running" },
      ],
    });

    await expect(
      operator.waitForServices("full", stack.MODES.full.files, 1),
    ).rejects.toThrow("unexpected service: orphan");
  });

  it("requires init-secrets to exit successfully", async () => {
    for (const initResult of [
      { State: "running" },
      { State: "exited", ExitCode: 1 },
    ]) {
      const { operator } = createFakeOperator({
        serviceRecords: FULL_SERVICE_RECORDS.map((record) =>
          record.Service === "init-secrets"
            ? { ...record, ...initResult }
            : record,
        ),
      });

      await expect(
        operator.waitForServices("full", stack.MODES.full.files, 1),
      ).rejects.toThrow("init-secrets");
    }
  });

  it.each(["starting", "unhealthy"] as const)(
    "rejects a running service with %s health",
    async (Health) => {
      const { operator } = createFakeOperator({
        serviceRecords: FULL_SERVICE_RECORDS.map((record) =>
          record.Service === "console-backend"
            ? { ...record, Health }
            : record,
        ),
      });

      await expect(
        operator.waitForServices("full", stack.MODES.full.files, 1),
      ).rejects.toThrow(`console-backend`);
    },
  );

  it("accepts running healthless services and explicitly healthy services", async () => {
    const { operator } = createFakeOperator({
      serviceRecords: FULL_SERVICE_RECORDS.map((record) =>
        record.Service === "console-backend"
          ? { ...record, Health: "healthy" }
          : record,
      ),
    });

    await expect(
      operator.waitForServices("full", stack.MODES.full.files, 1),
    ).resolves.toBeUndefined();
  });

  it("executes the fixed in-console Foundry probe argv", async () => {
    const { calls, runOptions, operator } = createFakeOperator();

    await operator.assertFoundryInsideConsole();

    const execCall = calls.find(
      (argv) => argv[0] === "compose" && argv.includes("exec"),
    );
    expect(execCall).toEqual(
      stack.composeArgs("full", "exec", [
        "-T",
        "console-backend",
        "node",
        "-e",
        stack.FOUNDRY_PROBE_SCRIPT,
      ]),
    );
    const execIndex = calls.indexOf(execCall!);
    expect(runOptions[execIndex].capture).toBe(true);
    expect(runOptions[execIndex].timeoutMs).toBeGreaterThan(0);
    expect(runOptions[execIndex]).not.toHaveProperty("shell");
    expect(stack.FOUNDRY_PROBE_SCRIPT).toContain("FOUNDRY_TOKEN_FILE");
    expect(stack.FOUNDRY_PROBE_SCRIPT).toContain("FOUNDRY_API_PORT");
    expect(stack.FOUNDRY_PROBE_SCRIPT).toContain("/v1/whoami");
    expect(stack.FOUNDRY_PROBE_SCRIPT).toContain("ownerCount");
    expect(stack.FOUNDRY_PROBE_SCRIPT).toContain("workspaceCount");
  });

  it("emits only the validated Foundry readiness line", async () => {
    const { writes, operator } = createFakeOperator({
      probeResult: {
        status: 0,
        stdout: '{"ownerCount":1,"workspaceCount":7}\n',
        stderr: "secret-token-value",
      },
    });

    await expect(
      operator.assertFoundryInsideConsole(),
    ).resolves.toBeUndefined();

    expect(writes).toEqual([
      '{"action":"foundry-ready","ownerCount":1,"workspaceCount":7}\n',
    ]);
  });

  it.each([
    {
      status: 1,
      stderr: "probe failed with secret-token-value",
    },
    {
      status: 0,
      stdout:
        '{"ownerCount":1,"workspaceCount":2,"token":"secret-token-value"}\n',
    },
  ])(
    "never exposes probe output containing secrets",
    async (probeResult) => {
      const { calls, writes, operator } = createFakeOperator({ probeResult });

      let failure: unknown;
      try {
        await operator.assertFoundryInsideConsole();
      } catch (error) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toBe("Error: Foundry in-console probe failed");
      expect(writes).toEqual([]);
      const execCall = calls.find(
        (argv) => argv[0] === "compose" && argv.includes("exec"),
      );
      expect(execCall?.join(" ")).not.toContain("secret-token-value");
    },
  );

  it("bounds HTTP retries and then fails", async () => {
    const { fetchCalls, sleepCalls, operator } = createFakeOperator({
      httpStatuses: {
        "http://127.0.0.1:6770/health": 503,
      },
    });

    await expect(
      operator.waitForHttp("http://127.0.0.1:6770/health", 251),
    ).rejects.toThrow("HTTP 200");
    expect(fetchCalls).toHaveLength(2);
    expect(sleepCalls).toHaveLength(1);
  });

  it("bounds a HTTP request that never resolves", async () => {
    const operator = stack.createOperator({
      run() {
        throw new Error("Docker must not run for an HTTP probe");
      },
      sleep: async () => {},
      fetch: async () => await new Promise<{ status: number }>(() => {}),
      readinessTimeoutMs: 1,
    });

    await expect(
      operator.waitForHttp("http://127.0.0.1:6770/health", 5),
    ).rejects.toThrow("HTTP request timed out");
  });

  it("bounds service retries and then fails", async () => {
    const { calls, sleepCalls, operator } = createFakeOperator({
      serviceRecords: FULL_SERVICE_RECORDS.filter(
        (record) => record.Service !== "vector",
      ),
    });

    await expect(
      operator.waitForServices("full", stack.MODES.full.files, 251),
    ).rejects.toThrow("vector");
    expect(
      calls.filter(
        (argv) => argv[0] === "compose" && argv.includes("ps"),
      ),
    ).toHaveLength(2);
    expect(sleepCalls).toHaveLength(1);
  });

  it.each([
    { mode: "core" as const, service: "console-backend" },
    { mode: "full" as const, service: "pod" },
  ])(
    "uses the $mode console port published by $service",
    async ({ mode, service }) => {
      const { calls, fetchCalls, operator } = createFakeOperator({
        consolePortOutput: "127.0.0.1:16770\n",
      });

      await expect(operator.assertReady(mode)).resolves.toBeUndefined();

      expect(
        calls.find(
          (argv) => argv[0] === "compose" && argv.includes("port"),
        ),
      ).toEqual(
        stack.composeArgs(mode, "port", [service, "6770"]),
      );
      expect(fetchCalls).toEqual([
        "http://127.0.0.1:16770/health",
        "http://127.0.0.1:3100/ready",
        "http://127.0.0.1:9598/health",
        ...(mode === "full" ? ["http://127.0.0.1:3000/ask"] : []),
      ]);
    },
  );

  it("accepts a complete successful full-mode round trip", async () => {
    const { calls, fetchCalls, operator } = createFakeOperator();

    await expect(operator.assertReady("full")).resolves.toBeUndefined();

    expect(fetchCalls).toEqual(readinessUrls.map(({ url }) => url));
    expect(
      calls.filter(
        (argv) => argv[0] === "compose" && argv.includes("ps"),
      ),
    ).toHaveLength(1);
    expect(
      calls.filter(
        (argv) => argv[0] === "compose" && argv.includes("exec"),
      ),
    ).toHaveLength(1);
  });

  it.each([
    {
      mode: "full" as const,
      project: "cubecloud-stack",
      port: "13907",
    },
    {
      mode: "standaloneFoundry" as const,
      project: "cubecloud-foundry",
      port: "13007",
    },
  ])(
    "checks the $mode Foundry site over IPv4 with its localhost Host header",
    async ({ mode, project, port }) => {
      const { calls, fetchCalls, fetchOptions, operator } = createFakeOperator({
        portOutputs: {
          [`${project}:site:3000`]: `127.0.0.1:${port}\n`,
        },
      });

      await expect(
        operator.assertFoundrySiteReady(mode),
      ).resolves.toBeUndefined();

      expect(calls.find((argv) => argv.includes("port"))).toEqual(
        stack.composeArgs(mode, "port", ["site", "3000"]),
      );
      expect(fetchCalls).toEqual([`http://127.0.0.1:${port}/ask`]);
      expect(fetchOptions).toHaveLength(1);
      expect(fetchOptions[0]?.headers).toEqual({
        Host: `localhost:${port}`,
      });
      expect(fetchOptions[0]?.redirect).toBe("manual");
      expect(fetchOptions[0]?.signal).toBeInstanceOf(AbortSignal);
    },
  );

  it("rejects a Foundry root 307 while accepting /ask 200", async () => {
    const rootUrl = "http://127.0.0.1:3000";
    const askUrl = `${rootUrl}/ask`;
    const { fetchCalls, operator } = createFakeOperator({
      httpStatuses: {
        [rootUrl]: 307,
        [askUrl]: 200,
      },
    });

    await expect(operator.waitForHttp(rootUrl, 1)).rejects.toThrow(
      "HTTP 307",
    );
    await expect(
      operator.assertFoundrySiteReady("full"),
    ).resolves.toBeUndefined();
    expect(fetchCalls).toEqual([rootUrl, askUrl]);
  });

  it.each(["full", "standaloneFoundry"] as const)(
    "rejects a non-200 %s Foundry site response",
    async (mode) => {
      const { operator } = createFakeOperator({
        httpStatuses: {
          "http://127.0.0.1:3000/ask": 204,
        },
      });

      await expect(
        operator.assertFoundrySiteReady(mode),
      ).rejects.toThrow("HTTP 200");
    },
  );

  it("checks the standalone Foundry site as part of its readiness gate", async () => {
    const { fetchCalls, operator } = createFakeOperator();

    await expect(
      operator.assertStandaloneFoundryReady(),
    ).resolves.toBeUndefined();

    expect(fetchCalls).toEqual(["http://127.0.0.1:3000/ask"]);
  });

  it("makes same-mode up readiness-only for the running target", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc"],
    });

    await expect(operator.up("core")).resolves.toBeUndefined();

    expect(composeProjectCalls(calls, "up")).toEqual([]);
    expect(composeProjectCalls(calls, "stop")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
    expect(
      composeProjectCalls(calls, "ps").some(
        (argv) => argv[2] === "cc",
      ),
    ).toBe(true);
    expect(calls.filter((argv) => argv[0] === "volume")).toEqual([]);
  });

  it("keeps active full mode readiness-only by default", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cubecloud-stack"],
    });

    await expect(operator.up("full")).resolves.toBeUndefined();

    expect(composeProjectCalls(calls, "up")).toEqual([]);
    expect(composeProjectCalls(calls, "stop")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
  });

  it("does not reconcile active full for public CONSOLE_PULL=build", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cubecloud-stack"],
      env: { CONSOLE_PULL: "build" },
    });

    await expect(operator.up("full")).resolves.toBeUndefined();

    expect(composeProjectCalls(calls, "up")).toEqual([]);
    expect(composeProjectCalls(calls, "stop")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
  });

  it("does not add --no-build when starting with public CONSOLE_PULL=build", async () => {
    const { calls, runOptions, operator } = createFakeOperator({
      env: { CONSOLE_PULL: "build" },
    });

    await expect(operator.up("full")).resolves.toBeUndefined();

    const upCalls = composeProjectCalls(calls, "up");
    expect(upCalls).toEqual(stack.planStartMode("full"));
    expect(upCalls[0]).not.toContain("--no-build");
    expect(upCalls[1]).not.toContain("--no-build");
    for (const upCall of upCalls) {
      expect(runOptions[calls.indexOf(upCall)].env).toEqual({
        CONSOLE_PULL: "build",
      });
    }
  });

  it("reconciles an active full mode for a local deploy marker", async () => {
    const { calls, runOptions, operator } = createFakeOperator({
      projects: ["cubecloud-stack"],
      env: {
        CONSOLE_PULL: "build",
        CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
      },
    });

    await expect(operator.up("full")).resolves.toBeUndefined();

    const upCalls = composeProjectCalls(calls, "up");
    expect(upCalls).toEqual(
      stack.planStartMode("full", { noBuild: true }),
    );
    expect(composeProjectCalls(calls, "stop")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
    const upIndex = calls.indexOf(upCalls[0]!);
    expect(
      composeProjectCalls(calls, "ps").some(
        (argv) => calls.indexOf(argv) < upIndex,
      ),
    ).toBe(true);
    for (const upCall of upCalls) {
      expect(runOptions[calls.indexOf(upCall)].env).toEqual({
        CONSOLE_PULL: "build",
        CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
      });
    }
  });

  it("keeps the active full target when reconciliation readiness fails", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cubecloud-stack"],
      env: {
        CONSOLE_PULL: "build",
        CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
      },
      serviceRecordsSequencesByProject: {
        "cubecloud-stack": [
          FULL_SERVICE_RECORDS,
          FULL_SERVICE_RECORDS.filter(
            (record) => record.Service !== "loki",
          ),
        ],
      },
    });

    await expect(operator.up("full")).rejects.toThrow("loki");

    expect(composeProjectCalls(calls, "up")).toEqual(
      stack.planStartMode("full", { noBuild: true }),
    );
    expect(
      composeProjectCalls(calls, "down").filter(
        (argv) => argv[2] === "cubecloud-stack",
      ),
    ).toEqual([]);
  });

  it("cleans standalone Foundry around active-full reconciliation", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cubecloud-stack", "cubecloud-foundry"],
      env: {
        CONSOLE_PULL: "build",
        CUBECLOUD_STACK_LOCAL_DEPLOY: "1",
      },
    });

    await expect(operator.up("full")).resolves.toBeUndefined();

    expect(composeProjectCalls(calls, "stop")).toEqual([
      stack.composeArgs("standaloneFoundry", "stop"),
    ]);
    expect(composeProjectCalls(calls, "down")).toEqual([
      stack.composeArgs("standaloneFoundry", "down"),
    ]);
    expect(
      composeProjectCalls(calls, "up").some(
        (argv) => argv[2] === "cubecloud-stack",
      ),
    ).toBe(true);
  });

  it("refuses and removes a new full stack with a wrong pod network mode", async () => {
    const { calls, operator } = createFakeOperator({
      fullPodInspections: {
        storage: {
          Id: "storage-container-id",
          HostConfig: {
            NetworkMode: "container:stale-pod-container-id",
          },
          NetworkSettings: {
            SandboxID: "",
            SandboxKey: "",
          },
        },
      },
    });

    await expect(operator.up("full")).rejects.toThrow("storage");

    expect(composeProjectCalls(calls, "up")).toEqual(
      stack.planStartMode("full"),
    );
    expect(
      composeProjectCalls(calls, "down").map((argv) => argv[2]),
    ).toEqual(["cubecloud-stack"]);
    expect(calls.some((argv) => argv[0] === "inspect")).toBe(true);
  });

  it("retains endpoint readiness after recreating a full pod with empty consumer sandboxes", async () => {
    const { calls, events, fetchCalls, operator } = createFakeOperator({
      fullPodInspections: Object.fromEntries(
        stack.FULL_POD_SERVICES.map((service) => [
          service,
          {
            Id: `${service}-container-id`,
            HostConfig: {
              NetworkMode:
                service === "pod"
                  ? "default"
                  : "container:pod-container-id",
            },
            NetworkSettings: {
              SandboxID:
                service === "pod" ? "pod-sandbox-id" : "",
              SandboxKey:
                service === "pod" ? "pod-sandbox-key" : "",
            },
          },
        ]),
      ),
    });

    await expect(operator.up("full")).resolves.toBeUndefined();

    expect(composeProjectCalls(calls, "up")).toEqual(
      stack.planStartMode("full"),
    );
    expect(calls.some((argv) => argv[0] === "inspect")).toBe(true);
    expect(fetchCalls).toEqual([
      "http://127.0.0.1:6770/health",
      "http://127.0.0.1:3100/ready",
      "http://127.0.0.1:9598/health",
      "http://127.0.0.1:3000/ask",
    ]);
    expect(
      calls.some(
        (argv) => argv[0] === "compose" && argv.includes("exec"),
      ),
    ).toBe(true);
    const recreateIndex = events.lastIndexOf("cubecloud-stack:up");
    expect(recreateIndex).toBeGreaterThan(-1);
    expect(events.indexOf("fetch:http://127.0.0.1:6770/health"))
      .toBeGreaterThan(recreateIndex);
  });

  it("removes standalone Foundry without mutating an already-running target", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
    });

    await expect(operator.up("core")).resolves.toBeUndefined();

    expect(composeProjectCalls(calls, "stop").map((argv) => argv[2])).toEqual([
      "cubecloud-foundry",
    ]);
    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cubecloud-foundry",
    ]);
    expect(
      calls.some(
        (argv) =>
          argv[2] === "cc" &&
          (argv.includes("up") ||
            argv.includes("stop") ||
            argv.includes("down")),
      ),
    ).toBe(false);
  });

  it("restores standalone Foundry when a same-mode target recheck fails", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      serviceRecordsSequencesByProject: {
        cc: [
          CORE_SERVICE_RECORDS,
          CORE_SERVICE_RECORDS.filter(
            (record) => record.Service !== "vector",
          ),
        ],
      },
    });

    await expect(operator.up("core")).rejects.toThrow("vector");

    expect(composeProjectCalls(calls, "stop")).toEqual([
      stack.composeArgs("standaloneFoundry", "stop"),
    ]);
    expect(composeProjectCalls(calls, "start")).toEqual([
      stack.composeArgs("standaloneFoundry", "start"),
    ]);
    expect(composeProjectCalls(calls, "up")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
    const foundryStart = composeProjectCalls(calls, "start")[0]!;
    expect(
      composeProjectCalls(calls, "ps").some(
        (argv) =>
          argv[2] === "cubecloud-foundry" &&
          calls.indexOf(argv) > calls.indexOf(foundryStart),
      ),
    ).toBe(true);
  });

  it("restores standalone Foundry when same-mode cleanup fails", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      failedCommands: ["cubecloud-foundry:down"],
    });

    await expect(operator.up("core")).rejects.toThrow(
      "node scripts/agentic-os-stack.cjs down all",
    );

    const foundryDown = composeProjectCalls(calls, "down")[0]!;
    const foundryStart = composeProjectCalls(calls, "start")[0]!;
    expect(foundryDown).toEqual(
      stack.composeArgs("standaloneFoundry", "down"),
    );
    expect(foundryStart).toEqual(
      stack.composeArgs("standaloneFoundry", "start"),
    );
    expect(calls.indexOf(foundryStart)).toBeGreaterThan(
      calls.indexOf(foundryDown),
    );
    expect(
      composeProjectCalls(calls, "ps").some(
        (argv) =>
          argv[2] === "cubecloud-foundry" &&
          calls.indexOf(argv) > calls.indexOf(foundryStart),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (argv) =>
          argv[2] === "cc" &&
          (argv.includes("up") ||
            argv.includes("stop") ||
            argv.includes("down")),
      ),
    ).toBe(false);
  });

  it("readiness-checks every running project before a switch mutates Docker", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: [
        stack.CANONICAL_CONSOLE_VOLUME,
        ...stack.CANONICAL_FOUNDRY_VOLUMES,
      ],
      failedStarts: ["cubecloud-stack"],
    });

    await expect(operator.up("full")).rejects.toThrow(
      "failed to start cubecloud-stack",
    );

    const firstStopIndex = calls.findIndex((argv) =>
      argv.includes("stop"),
    );
    expect(firstStopIndex).toBeGreaterThan(-1);
    for (const project of ["cc", "cubecloud-foundry"]) {
      expect(
        composeProjectCalls(calls, "ps").some(
          (argv) =>
            argv[2] === project &&
            calls.indexOf(argv) < firstStopIndex,
        ),
      ).toBe(true);
    }
  });

  it("checks all running projects before reporting a readiness refusal", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      serviceRecordsByProject: {
        cc: CORE_SERVICE_RECORDS.filter(
          (record) => record.Service !== "vector",
        ),
        "cubecloud-foundry":
          STANDALONE_FOUNDRY_SERVICE_RECORDS.filter(
            (record) => record.Service !== "site",
          ),
      },
    });

    await expect(operator.up("full")).rejects.toThrow(
      /cc:.*vector.*cubecloud-foundry:.*site/,
    );
    expect(
      composeProjectCalls(calls, "ps").map((argv) => argv[2]),
    ).toEqual(["cc", "cubecloud-foundry"]);
    expect(composeProjectCalls(calls, "stop")).toEqual([]);
    expect(composeProjectCalls(calls, "start")).toEqual([]);
    expect(composeProjectCalls(calls, "up")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
  });

  it.each([
    {
      label: "missing",
      records: CORE_SERVICE_RECORDS.filter(
        (record) => record.Service !== "vector",
      ),
      message: "vector",
    },
    {
      label: "partially stopped",
      records: CORE_SERVICE_RECORDS.map((record) =>
        record.Service === "console-backend"
          ? { ...record, State: "exited", ExitCode: 1 }
          : record,
      ),
      message: "console-backend",
    },
    {
      label: "unhealthy",
      records: CORE_SERVICE_RECORDS.map((record) =>
        record.Service === "console-backend"
          ? { ...record, Health: "unhealthy" }
          : record,
      ),
      message: "console-backend",
    },
  ])(
    "refuses a $label prior project before mutating the switch",
    async ({ records, message }) => {
      const { calls, operator } = createFakeOperator({
        projects: ["cc"],
        serviceRecordsByProject: { cc: records },
      });

      await expect(operator.up("full")).rejects.toThrow(message);

      expect(composeProjectCalls(calls, "stop")).toEqual([]);
      expect(composeProjectCalls(calls, "start")).toEqual([]);
      expect(composeProjectCalls(calls, "up")).toEqual([]);
      expect(composeProjectCalls(calls, "down")).toEqual([]);
      expect(calls.filter((argv) => argv[0] === "volume")).toEqual([]);
    },
  );

  it("rolls back every project whose stop was attempted", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: [
        stack.CANONICAL_CONSOLE_VOLUME,
        ...stack.CANONICAL_FOUNDRY_VOLUMES,
      ],
      failedCommands: ["cubecloud-foundry:stop"],
    });

    await expect(operator.up("full")).rejects.toThrow(
      "failed to stop cubecloud-foundry",
    );

    expect(composeProjectCalls(calls, "up")).toEqual([]);
    expect(composeProjectCalls(calls, "down")).toEqual([]);
    expect(composeProjectCalls(calls, "start")).toEqual([
      stack.composeArgs("core", "start"),
      stack.composeArgs("standaloneFoundry", "start"),
    ]);
    for (const startedProject of composeProjectCalls(calls, "start")) {
      expect(
        composeProjectCalls(calls, "ps").some(
          (argv) =>
            argv[2] === startedProject[2] &&
            calls.indexOf(argv) > calls.indexOf(startedProject),
        ),
      ).toBe(true);
    }
  });

  it("restores the exact stopped core and Foundry containers on target failure", async () => {
    const { calls, fetchCalls, runOptions, operator } =
      createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: [
        stack.CANONICAL_CONSOLE_VOLUME,
        ...stack.CANONICAL_FOUNDRY_VOLUMES,
      ],
      serviceRecordsByProject: {
        "cubecloud-stack": FULL_SERVICE_RECORDS.filter(
          (record) => record.Service !== "loki",
        ),
      },
    });

    await expect(operator.up("full")).rejects.toThrow("loki");

    expect(composeProjectCalls(calls, "stop").map((argv) => argv[2])).toEqual(
      ["cc", "cubecloud-foundry"],
    );
    expect(composeProjectCalls(calls, "up")).toEqual(
      stack.planStartMode("full"),
    );
    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cubecloud-stack",
    ]);
    expect(composeProjectCalls(calls, "start").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);

    const targetDown = composeProjectCalls(calls, "down")[0]!;
    for (const startedProject of composeProjectCalls(calls, "start")) {
      expect(calls.indexOf(startedProject)).toBeGreaterThan(
        calls.indexOf(targetDown),
      );
      expect(runOptions[calls.indexOf(startedProject)]).not.toHaveProperty(
        "env",
      );
    }
    expect(composeProjectCalls(calls, "start")).toEqual([
      stack.composeArgs("core", "start"),
      stack.composeArgs("standaloneFoundry", "start"),
    ]);
    const coreStart = composeProjectCalls(calls, "start").find(
      (argv) => argv[2] === "cc",
    )!;
    const foundryStart = composeProjectCalls(calls, "start").find(
      (argv) => argv[2] === "cubecloud-foundry",
    )!;
    expect(
      composeProjectCalls(calls, "ps")
        .filter((argv) => argv[2] === "cc")
        .some(
          (argv) =>
            calls.indexOf(argv) >
            calls.indexOf(coreStart),
        ),
    ).toBe(true);
    expect(
        composeProjectCalls(calls, "ps")
          .filter((argv) => argv[2] === "cubecloud-foundry")
          .some(
            (argv) =>
              calls.indexOf(argv) >
              calls.indexOf(foundryStart),
          ),
    ).toBe(true);
    expect(fetchCalls).toEqual([
      "http://127.0.0.1:6770/health",
      "http://127.0.0.1:3100/ready",
      "http://127.0.0.1:9598/health",
      "http://127.0.0.1:3000/ask",
        "http://127.0.0.1:6770/health",
        "http://127.0.0.1:3100/ready",
        "http://127.0.0.1:9598/health",
        "http://127.0.0.1:3000/ask",
    ]);
  });

  it("preflights standalone Foundry before stopping and after restoring it", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cubecloud-foundry"],
      failedStarts: ["cc"],
    });

    await expect(operator.up("core")).rejects.toThrow(
      "failed to start cc",
    );

    const stopIndex = calls.findIndex(
      (argv) =>
        argv[2] === "cubecloud-foundry" && argv.includes("stop"),
    );
    const portCalls = calls.filter(
      (argv) =>
        argv[2] === "cubecloud-foundry" && argv.includes("port"),
    );
    const startIndex = calls.findIndex(
      (argv) =>
        argv[2] === "cubecloud-foundry" &&
        argv.includes("start"),
    );
    expect(portCalls).toHaveLength(2);
    expect(calls.indexOf(portCalls[0])).toBeLessThan(stopIndex);
    expect(calls.indexOf(portCalls[1])).toBeGreaterThan(startIndex);
  });

  it("reruns full readiness after restoring the exact full containers", async () => {
    const consolePort = "17770";
    const foundryPort = "13900";
    const { calls, fetchCalls, operator } =
      createFakeOperator({
        projects: ["cubecloud-stack"],
        serviceRecordsByProject: {
          cc: CORE_SERVICE_RECORDS.filter(
            (record) => record.Service !== "vector",
          ),
        },
        portOutputs: {
          "cubecloud-stack:pod:6770":
            `127.0.0.1:${consolePort}\n`,
          "cubecloud-stack:site:3000":
            `127.0.0.1:${foundryPort}\n`,
        },
      });

    await expect(operator.up("core")).rejects.toThrow("vector");

    const fullStart = calls.find(
      (argv) =>
        argv[2] === "cubecloud-stack" && argv.includes("start"),
    )!;
    expect(
      calls.filter((argv) => argv[2] === "cubecloud-stack" && argv.includes("up")),
    ).toHaveLength(0);
    expect(fullStart).toEqual(stack.composeArgs("full", "start"));
    expect(
      calls.some(
        (argv, index) =>
          index > calls.indexOf(fullStart) &&
          argv[2] === "cubecloud-stack" &&
          argv.includes("ps"),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (argv, index) =>
          index > calls.indexOf(fullStart) &&
          argv[2] === "cubecloud-stack" &&
          argv.includes("exec"),
      ),
    ).toBe(true);
    expect(fetchCalls).toEqual([
      `http://127.0.0.1:${consolePort}/health`,
      "http://127.0.0.1:3100/ready",
      "http://127.0.0.1:9598/health",
      `http://127.0.0.1:${foundryPort}/ask`,
      `http://127.0.0.1:${consolePort}/health`,
      "http://127.0.0.1:3100/ready",
      "http://127.0.0.1:9598/health",
      `http://127.0.0.1:${foundryPort}/ask`,
    ]);
  });
});

describe("operator Docker I/O", () => {
  const canonicalVolumes = [
    stack.CANONICAL_CONSOLE_VOLUME,
    ...stack.CANONICAL_FOUNDRY_VOLUMES,
  ];

  it("keeps Compose wait bounded with a 15-minute process budget", () => {
    expect(stack.COMPOSE_WAIT_TIMEOUT_SECONDS).toBe(300);
    expect(stack.COMPOSE_PROCESS_TIMEOUT_MS).toBe(15 * 60_000);
  });

  it("discovers active projects with the all-project Compose inventory", () => {
    const { calls, operator } = createFakeOperator({
      projectOutput: JSON.stringify([
        { Name: "cc", Status: "running(3)" },
        { Name: "cubecloud-stack", Status: "exited(11)" },
      ]),
    });

    expect(operator.activeProjects()).toEqual(["cc"]);
    expect(calls[0]).toEqual([
      "compose",
      "ls",
      "--all",
      "--format",
      "json",
    ]);
  });

  it("passes a fixed process timeout to the injectable Docker runner", () => {
    const invocations: Array<{
      command: string;
      argv: string[];
      options: Record<string, unknown>;
    }> = [];

    const result = stack.dockerRun(["compose", "version"], {
      capture: true,
      timeoutMs: 12_345,
      spawn(command, argv, options) {
        invocations.push({ command, argv: [...argv], options });
        return { status: 0 };
      },
    });

    expect(result).toEqual({ status: 0 });
    expect(invocations).toEqual([
      {
        command: "docker",
        argv: ["compose", "version"],
        options: {
          stdio: ["ignore", "pipe", "pipe"],
          cwd: stack.REPO_ROOT,
          timeout: 12_345,
          killSignal: "SIGKILL",
        },
      },
    ]);
  });

  it("uses the 120-second default Docker command timeout", () => {
    let options: Record<string, unknown> | undefined;

    stack.dockerRun(["compose", "version"], {
      capture: true,
      spawn(_command, _argv, invocationOptions) {
        options = invocationOptions;
        return { status: 0 };
      },
    });

    expect(stack.DOCKER_COMMAND_TIMEOUT_MS).toBe(120_000);
    expect(options?.timeout).toBe(stack.DOCKER_COMMAND_TIMEOUT_MS);
  });

  it("retries the installed Windows Docker path after PATH ENOENT", () => {
    const commands: string[] = [];
    const timeouts: unknown[] = [];
    const missing = Object.assign(new Error("docker not found"), {
      code: "ENOENT",
    });

    const result = stack.dockerRun(["compose", "version"], {
      platform: "win32",
      spawn(command, _argv, options) {
        commands.push(command);
        timeouts.push(options.timeout);
        if (command === "docker") {
          return { status: null, error: missing };
        }
        return { status: 0, stdout: "Docker Compose" };
      },
    });

    expect(result.status).toBe(0);
    expect(commands).toEqual([
      "docker",
      stack.WINDOWS_DOCKER_PATH,
    ]);
    expect(timeouts).toEqual([
      stack.DOCKER_COMMAND_TIMEOUT_MS,
      stack.DOCKER_COMMAND_TIMEOUT_MS,
    ]);
  });

  it("does not retry a non-missing Windows Docker failure", () => {
    const commands: string[] = [];

    const result = stack.dockerRun(["compose", "version"], {
      platform: "win32",
      spawn(command) {
        commands.push(command);
        return { status: 1, stderr: "daemon unavailable" };
      },
    });

    expect(result.status).toBe(1);
    expect(commands).toEqual(["docker"]);
  });

  it("passes fixed env overrides to spawnSync", () => {
    let spawnOptions: Record<string, unknown> | undefined;

    stack.dockerRun(["compose", "version"], {
      env: { FOUNDRY_PORT: "14007" },
      spawn(_command, _argv, options) {
        spawnOptions = options;
        return { status: 0 };
      },
    });

    expect(
      (spawnOptions?.env as Record<string, string>).FOUNDRY_PORT,
    ).toBe("14007");
  });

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

  it("stops prior projects before up and removes them only after readiness", async () => {
    const { calls, events, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: canonicalVolumes,
    });

    await operator.up("full");

    const stops = composeProjectCalls(calls, "stop");
    const downs = composeProjectCalls(calls, "down");
    const fullUp = calls.find(
      (argv) =>
        argv[1] === "-p" &&
        argv[2] === "cubecloud-stack" &&
        argv.includes("up"),
    );
    expect(stops.map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
    expect(downs.map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
    expect(fullUp).toEqual(
      stack.composeArgs("full", "up", [
        "-d",
        "--wait",
        "--wait-timeout",
        String(stack.COMPOSE_WAIT_TIMEOUT_SECONDS),
      ]),
    );
    expect(fullUp).not.toContain("--no-build");
    expect(calls.indexOf(stops[0])).toBeLessThan(calls.indexOf(fullUp!));
    expect(calls.indexOf(stops[1])).toBeLessThan(calls.indexOf(fullUp!));
    const targetSiteProbe = calls.findIndex(
      (argv) =>
        argv[2] === "cubecloud-stack" &&
        argv.includes("port") &&
        argv.at(-2) === "site",
    );
    expect(targetSiteProbe).toBeGreaterThan(calls.indexOf(fullUp!));
    expect(calls.indexOf(downs[0])).toBeGreaterThan(targetSiteProbe);
    expect(calls.indexOf(downs[1])).toBeGreaterThan(targetSiteProbe);
    const foundrySiteReady = events.indexOf(
      "fetch:http://127.0.0.1:3000/ask",
    );
    expect(foundrySiteReady).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("cc:down")).toBeGreaterThan(foundrySiteReady);
    expect(events.indexOf("cubecloud-foundry:down")).toBeGreaterThan(
      foundrySiteReady,
    );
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

      expect(composeProjectCalls(calls, "stop").map((argv) => argv[2])).toEqual(
        stopped,
      );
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
    expect(composeProjectCalls(calls, "stop")).toEqual([]);
    expect(composeProjectCalls(calls, "up")).toEqual([]);
  });

  it("applies the transaction once to the previously active project set", async () => {
    const { calls, runOptions, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: canonicalVolumes,
      failedStarts: ["cubecloud-stack"],
    });

    await expect(operator.up("full")).rejects.toThrow(
      "failed to start cubecloud-stack",
    );

    expect(composeProjectCalls(calls, "stop").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
    expect(composeProjectCalls(calls, "up")).toEqual([
      stack.planStartMode("full")[0],
    ]);
    for (const upCall of composeProjectCalls(calls, "up")) {
      expect(upCall.slice(-4)).toEqual([
        "-d",
        "--wait",
        "--wait-timeout",
        String(stack.COMPOSE_WAIT_TIMEOUT_SECONDS),
      ]);
      expect(runOptions[calls.indexOf(upCall)].timeoutMs).toBe(
        stack.COMPOSE_PROCESS_TIMEOUT_MS,
      );
    }
    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cubecloud-stack",
    ]);
    expect(composeProjectCalls(calls, "start")).toEqual([
      stack.composeArgs("core", "start"),
      stack.composeArgs("standaloneFoundry", "start"),
    ]);
  });

  it("leaves the ready target running when prior cleanup fails", async () => {
    const { calls, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: canonicalVolumes,
      failedCommands: ["cc:down", "cubecloud-foundry:down"],
    });

    let failure: unknown;
    try {
      await operator.up("full");
    } catch (error) {
      failure = error;
    }

    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
    expect(String(failure)).toContain(
      "cubecloud-stack is ready, but cleanup of prior Compose projects failed",
    );
    expect(String(failure)).toContain("cc: Docker Compose removal for cc");
    expect(String(failure)).toContain(
      "cubecloud-foundry: Docker Compose removal for cubecloud-foundry",
    );
    expect(String(failure)).toContain(
      "node scripts/agentic-os-stack.cjs down all",
    );
    expect(composeProjectCalls(calls, "start")).toEqual([]);
    expect(composeProjectCalls(calls, "stop").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-foundry",
    ]);
    expect(composeProjectCalls(calls, "up")).toEqual(
      stack.planStartMode("full"),
    );
  });

  it("puts a bounded timeout on every injectable Docker invocation", async () => {
    const { calls, runOptions, operator } = createFakeOperator({
      projects: ["cc", "cubecloud-foundry"],
      volumes: canonicalVolumes,
    });

    await operator.up("full");

    expect(runOptions).toHaveLength(calls.length);
    expect(
      runOptions.every(
        ({ timeoutMs }) =>
          Number.isFinite(timeoutMs) && (timeoutMs ?? 0) > 0,
      ),
    ).toBe(true);
    for (const [index, argv] of calls.entries()) {
      const timeoutMs = runOptions[index].timeoutMs;
      if (argv[0] === "compose" && argv.includes("up")) {
        expect(timeoutMs).toBe(stack.COMPOSE_PROCESS_TIMEOUT_MS);
      } else if (
        argv[0] === "compose" &&
        (argv.includes("ps") ||
          argv.includes("port") ||
          argv.includes("exec"))
      ) {
        expect(timeoutMs).toBeLessThanOrEqual(10_000);
      } else if (argv[0] === "inspect") {
        expect(timeoutMs).toBeLessThanOrEqual(10_000);
      } else {
        expect(timeoutMs).toBe(stack.DOCKER_COMMAND_TIMEOUT_MS);
      }
    }
  });

  it("down all uses the all-project inventory and skips absent projects", async () => {
    const { calls, operator } = createFakeOperator({
      projectOutput: JSON.stringify([
        { Name: "cc", Status: "exited(3)" },
        {
          Name: "cubecloud-stack",
          Status: "running(1), exited(10)",
        },
        { Name: "unmanaged", Status: "running(1)" },
      ]),
    });

    await operator.down("all");

    expect(composeProjectCalls(calls, "down").map((argv) => argv[2])).toEqual([
      "cc",
      "cubecloud-stack",
    ]);
    expect(
      calls.find(
        (argv) =>
          argv[0] === "compose" &&
          argv[1] === "ls",
      ),
    ).toEqual(["compose", "ls", "--all", "--format", "json"]);
  });

  it("targeted down tears down a stopped inventoried project", async () => {
    const { calls, operator } = createFakeOperator({
      projectOutput: JSON.stringify([
        { Name: "cc", Status: "exited(3)" },
      ]),
    });

    await operator.down("core");

    expect(composeProjectCalls(calls, "down")).toEqual([
      stack.composeArgs("core", "down"),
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

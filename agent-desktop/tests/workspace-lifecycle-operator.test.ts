import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const lifecycle = requireCjs(
  join(__dirname, "..", "..", "scripts", "workspace-lifecycle.cjs"),
) as {
  parse: (args: string[]) => Record<string, unknown>;
  parseCli: (args: string[]) => Record<string, unknown>;
  plan: (
    input: string[] | Record<string, unknown>,
    adoption?: Record<string, unknown>,
  ) => string[];
  run: (
    input: string[] | Record<string, unknown>,
    dependencies?: {
      docker: (argv: string[]) => Promise<{
        status?: number;
        stdout?: string;
        stderr?: string;
      }>;
      fileSystem?: {
        isFile: (path: string) => boolean;
        readText: (path: string) => string;
        writeText: (path: string, text: string) => void;
      };
      now?: () => string;
    },
  ) => Promise<Record<string, unknown>>;
  DESKTOP_LIFECYCLE_MESSAGE: string;
};

const PROJECT = "cubecloud-agent-full";
const DEPLOYMENT = "cubecloud-agent-full";
const COMPOSE_FILES = [
  join(process.cwd(), "compose", "docker-compose.quickstart.yaml"),
  join(process.cwd(), "compose", "docker-compose.override.yml"),
  join(process.cwd(), "compose", "docker-compose.asr.yml"),
];
const ADOPTION_FILE = join(process.cwd(), "state", "workspace-adoption.json");
const IMAGES = [
  `ghcr.io/cubecloud/cubecloud-agent@sha256:${"a".repeat(64)}`,
  `ghcr.io/cubecloud/hermes@sha256:${"b".repeat(64)}`,
];
const SERVICES = ["cubecloud-agent", "hermes"];

function adoption(): Record<string, unknown> {
  return {
    schemaVersion: 2,
    deploymentId: DEPLOYMENT,
    composeProject: PROJECT,
    composeFiles: COMPOSE_FILES,
    composeProfiles: [],
    serviceImages: Object.fromEntries(
      SERVICES.map((service, index) => [service, IMAGES[index]]),
    ),
    expectedServices: SERVICES,
    expectedImages: IMAGES,
    adoptedAt: "2026-12-13T03:00:00.000Z",
  };
}

function composeConfig(project = PROJECT): string {
  return JSON.stringify({
    name: project,
    services: {
      "cubecloud-agent": { image: IMAGES[0] },
      hermes: { image: IMAGES[1] },
    },
  });
}

function swappedComposeConfig(): string {
  return JSON.stringify({
    name: PROJECT,
    services: {
      "cubecloud-agent": { image: IMAGES[1] },
      hermes: { image: IMAGES[0] },
    },
  });
}

function composeStatus(): string {
  return JSON.stringify(
    SERVICES.map((service, index) => ({
      Project: PROJECT,
      Service: service,
      Image: IMAGES[index],
      State: "running",
    })),
  );
}

function startArgs(): string[] {
  return [
    "start",
    "--adoption-file",
    ADOPTION_FILE,
    "--project",
    PROJECT,
    "--deployment-id",
    DEPLOYMENT,
  ];
}

function parseStart(): Record<string, unknown> {
  return lifecycle.parse(startArgs());
}

describe("workspace lifecycle operator CLI", () => {
  it("accepts repeated --compose and --composes files in merge order", () => {
    const parsed = lifecycle.parse([
      "inspect",
      "--project",
      PROJECT,
      "--compose",
      COMPOSE_FILES[0],
      "--compose",
      COMPOSE_FILES[1],
      "--composes",
      COMPOSE_FILES[2],
    ]);

    expect(parsed).toMatchObject({ composeFiles: COMPOSE_FILES });
    expect(lifecycle.plan(parsed)).toEqual([
      "compose",
      "-p",
      PROJECT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "config",
      "--format",
      "json",
    ]);
  });

  it("parses only the six supported actions", () => {
    expect(parseStart()).toMatchObject({
      action: "start",
      adoptionFile: ADOPTION_FILE,
      project: PROJECT,
      deploymentId: DEPLOYMENT,
    });
    expect(() => lifecycle.parse(["down"])).toThrow("unsupported action");
    expect(() => lifecycle.parse(["status", "-v"])).toThrow("unknown argument");
  });

  it("rejects shell metacharacters and unknown argv", () => {
    expect(() =>
      lifecycle.parse(["status", "--adoption-file", `${ADOPTION_FILE};whoami`]),
    ).toThrow("unsafe");
    expect(() =>
      lifecycle.parse([
        "status",
        "--adoption-file",
        ADOPTION_FILE,
        "--shell",
        "true",
      ]),
    ).toThrow("unknown argument");
  });

  it("requires explicit confirmation for adoption and rejects it elsewhere", () => {
    const adoptionArgs = [
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--image",
      IMAGES[0],
    ];
    expect(() => lifecycle.parse(adoptionArgs)).toThrow(
      "adopt requires --confirm or --yes",
    );
    expect(lifecycle.parse([...adoptionArgs, "--confirm"]).confirmed).toBe(
      true,
    );
    expect(lifecycle.parse([...adoptionArgs, "--yes"]).confirmed).toBe(true);

    for (const args of [
      [
        "inspect",
        "--project",
        PROJECT,
        "--compose",
        COMPOSE_FILES[0],
        "--confirm",
      ],
      [...startArgs(), "--yes"],
    ]) {
      expect(() => lifecycle.parse(args)).toThrow("unexpected argument");
    }
  });

  it("mentions the adoption confirmation requirement in usage", async () => {
    const result = await lifecycle.run(["--help"]);
    expect(result.help).toContain("--confirm or --yes");
  });

  it("plans Docker as fixed argv arrays without down or volume deletion", () => {
    const planned = lifecycle.plan(parseStart(), adoption());
    expect(planned).toEqual([
      "compose",
      "-p",
      PROJECT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "start",
    ]);
    expect(planned.join(" ")).not.toMatch(/\bdown\b|(?:^|\s)-v(?:\s|$)/);
  });

  it("parses, persists, and replays repeated Compose profiles", () => {
    const parsed = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      "--compose",
      COMPOSE_FILES[0],
      "--profile",
      "voice",
      "--profiles",
      "smart-routing,voice-asr",
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--image",
      IMAGES[0],
      "--confirm",
    ]);
    const stored = {
      ...adoption(),
      composeProfiles: ["voice", "smart-routing", "voice-asr"],
    };

    expect(parsed).toMatchObject({
      composeProfiles: ["voice", "smart-routing", "voice-asr"],
    });
    expect(lifecycle.plan(parseStart(), stored)).toEqual([
      "compose",
      "-p",
      PROJECT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "--profile",
      "voice",
      "--profile",
      "smart-routing",
      "--profile",
      "voice-asr",
      "start",
    ]);
  });

  it("adopts only after exact service and digest-pinned image validation", async () => {
    const docker = vi.fn(async (argv: string[]) => {
      return {
        status: 0,
        stdout: argv.includes("ps") ? composeStatus() : composeConfig(),
      };
    });
    const writes = vi.fn();
    const input = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--service",
      SERVICES[1],
      "--image",
      IMAGES[0],
      "--image",
      IMAGES[1],
      "--confirm",
    ]);

    const result = await lifecycle.run(input, {
      docker,
      fileSystem: {
        isFile: () => true,
        readText: () => "",
        writeText: writes,
      },
      now: () => adoption().adoptedAt as string,
    });

    expect(result).toMatchObject({
      ok: true,
      action: "adopt",
      deploymentId: DEPLOYMENT,
      composeProject: PROJECT,
      serviceImages: adoption().serviceImages,
    });
    expect(docker).toHaveBeenCalledTimes(3);
    expect(docker).toHaveBeenNthCalledWith(1, [
      "compose",
      "-p",
      PROJECT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "config",
      "--format",
      "json",
    ]);
    expect(docker).toHaveBeenNthCalledWith(2, [
      "compose",
      "-p",
      PROJECT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "config",
      "--profiles",
    ]);
    expect(docker).toHaveBeenNthCalledWith(3, [
      "compose",
      "-p",
      PROJECT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "ps",
      "--all",
      "--format",
      "json",
    ]);
    expect(writes).toHaveBeenCalledOnce();
    expect(writes.mock.calls[0][0]).toBe(ADOPTION_FILE);
    expect(JSON.parse(writes.mock.calls[0][1])).toEqual(adoption());
  });

  it("auto-discovers active Compose profiles when none are passed", async () => {
    const voiceImage = `ghcr.io/cubecloud/voice@sha256:${"c".repeat(64)}`;
    const docker = vi.fn(async (argv: string[]) => {
      if (argv.at(-2) === "config" && argv.at(-1) === "--profiles") {
        return { status: 0, stdout: "voice\nunused\n" };
      }
      if (argv.includes("config")) {
        const profileIndex = argv.indexOf("--profile");
        const profile = profileIndex >= 0 ? argv[profileIndex + 1] : null;
        const hasVoice = profile === "voice";
        return {
          status: 0,
          stdout: JSON.stringify({
            name: PROJECT,
            services: {
              "cubecloud-agent": { image: IMAGES[0] },
              hermes: { image: IMAGES[1] },
              ...(hasVoice ? { voice: { image: voiceImage } } : {}),
            },
          }),
        };
      }
      if (argv.includes("ps")) {
        return {
          status: 0,
          stdout: JSON.stringify([
            ...JSON.parse(composeStatus()),
            {
              Project: PROJECT,
              Service: "voice",
              Image: voiceImage,
              State: "running",
            },
          ]),
        };
      }
      throw new Error(`unexpected Docker argv: ${JSON.stringify(argv)}`);
    });

    const input = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--service",
      SERVICES[1],
      "--service",
      "voice",
      "--image",
      IMAGES[0],
      "--image",
      IMAGES[1],
      "--image",
      voiceImage,
      "--confirm",
    ]);
    const writes = vi.fn();
    const result = await lifecycle.run(input, {
      docker,
      fileSystem: {
        isFile: () => true,
        readText: () => "",
        writeText: writes,
      },
    });

    expect(result).toMatchObject({
      ok: true,
      action: "adopt",
      composeProfiles: ["voice"],
    });
  });

  it("adopts when a completed one-shot service has no container record", async () => {
    const oneShot = "qwen3-asr-download";
    const oneShotImage = IMAGES[0];
    const docker = vi.fn(async (argv: string[]) => ({
      status: 0,
      stdout: argv.includes("ps")
        ? composeStatus()
        : JSON.stringify({
            name: PROJECT,
            services: {
              "cubecloud-agent": {
                image: IMAGES[0],
                depends_on: {
                  [oneShot]: {
                    condition: "service_completed_successfully",
                    required: false,
                  },
                },
              },
              hermes: { image: IMAGES[1] },
              [oneShot]: { image: oneShotImage, restart: "no" },
            },
          }),
    }));
    const writes = vi.fn();
    const input = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--service",
      SERVICES[1],
      "--service",
      oneShot,
      "--image",
      IMAGES[0],
      "--image",
      IMAGES[1],
      "--image",
      oneShotImage,
      "--confirm",
    ]);

    const result = await lifecycle.run(input, {
      docker,
      fileSystem: {
        isFile: () => true,
        readText: () => "",
        writeText: writes,
      },
      now: () => adoption().adoptedAt as string,
    });

    expect(result).toMatchObject({ ok: true, action: "adopt" });
    expect(writes).toHaveBeenCalledOnce();
  });

  it("still rejects a missing required service that is not one-shot", async () => {
    const docker = vi.fn(async (argv: string[]) => ({
      status: 0,
      stdout: argv.includes("ps")
        ? JSON.stringify([
            {
              Project: PROJECT,
              Service: SERVICES[0],
              Image: IMAGES[0],
              State: "running",
            },
          ])
        : composeConfig(),
    }));
    const writes = vi.fn();
    const input = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--service",
      SERVICES[1],
      "--image",
      IMAGES[0],
      "--image",
      IMAGES[1],
      "--confirm",
    ]);

    await expect(
      lifecycle.run(input, {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () => "",
          writeText: writes,
        },
      }),
    ).rejects.toThrow(/expected services mismatch/i);
    expect(writes).not.toHaveBeenCalled();
  });

  it("persists nonempty profiles after adoption container verification", async () => {
    const voiceService = "voice";
    const voiceImage = `ghcr.io/cubecloud/voice@sha256:${"c".repeat(64)}`;
    const writes = vi.fn();
    const docker = vi.fn(async (argv: string[]) => ({
      status: 0,
      stdout: argv.includes("ps")
        ? JSON.stringify([
            ...JSON.parse(composeStatus()),
            {
              Project: PROJECT,
              Service: voiceService,
              Image: voiceImage,
              State: "running",
            },
          ])
        : JSON.stringify({
            name: PROJECT,
            services: {
              "cubecloud-agent": { image: IMAGES[0] },
              hermes: { image: IMAGES[1] },
              voice: { image: voiceImage },
            },
          }),
    }));
    const input = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--profile",
      "voice",
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--service",
      SERVICES[1],
      "--service",
      voiceService,
      "--image",
      IMAGES[0],
      "--image",
      IMAGES[1],
      "--image",
      voiceImage,
      "--confirm",
    ]);

    const result = await lifecycle.run(input, {
      docker,
      fileSystem: {
        isFile: () => true,
        readText: () => "",
        writeText: writes,
      },
    });

    expect(result).toMatchObject({ ok: true, composeProfiles: ["voice"] });
    expect(JSON.parse(writes.mock.calls[0][1])).toMatchObject({
      composeProfiles: ["voice"],
    });
    expect(docker.mock.calls.every(([argv]) => argv.includes("--profile"))).toBe(
      true,
    );
  });

  it("rejects swapped service image assignments during adoption", async () => {
    const docker = vi.fn().mockResolvedValue({
      status: 0,
      stdout: swappedComposeConfig(),
    });
    const writes = vi.fn();
    const input = lifecycle.parse([
      "adopt",
      "--project",
      PROJECT,
      "--deployment-id",
      DEPLOYMENT,
      ...COMPOSE_FILES.flatMap((composeFile) => ["--compose", composeFile]),
      "--adoption-file",
      ADOPTION_FILE,
      "--service",
      SERVICES[0],
      "--service",
      SERVICES[1],
      "--image",
      IMAGES[0],
      "--image",
      IMAGES[1],
      "--confirm",
    ]);

    await expect(
      lifecycle.run(input, {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () => "",
          writeText: writes,
        },
      }),
    ).rejects.toThrow("service image mapping mismatch");
    expect(writes).not.toHaveBeenCalled();
  });

  it("does not invoke Docker when adoption is absent", async () => {
    const docker = vi.fn();
    await expect(
      lifecycle.run(parseStart(), {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () => {
            throw new Error("missing adoption");
          },
          writeText: vi.fn(),
        },
      }),
    ).rejects.toThrow("read workspace adoption");
    expect(docker).not.toHaveBeenCalled();
  });

  it("revalidates Compose state before start and never uses a shell", async () => {
    const calls: string[][] = [];
    const docker = vi.fn(async (argv: string[]) => {
      calls.push(argv);
      if (argv.includes("config")) {
        return { status: 0, stdout: composeConfig() };
      }
      if (argv.includes("ps")) {
        return {
          status: 0,
          stdout: JSON.stringify([
            {
              Project: PROJECT,
              Service: SERVICES[0],
              Image: IMAGES[0],
              State: "exited",
            },
            {
              Project: PROJECT,
              Service: SERVICES[1],
              Image: IMAGES[1],
              State: "running",
            },
          ]),
        };
      }
      return { status: 0, stdout: "" };
    });

    const result = await lifecycle.run(parseStart(), {
      docker,
      fileSystem: {
        isFile: () => true,
        readText: () => JSON.stringify(adoption()),
        writeText: vi.fn(),
      },
    });

    expect(result).toMatchObject({ ok: true, action: "start" });
    expect(calls).toEqual([
      [
        "compose",
        "-p",
        PROJECT,
        ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
        "config",
        "--format",
        "json",
      ],
      [
        "compose",
        "-p",
        PROJECT,
        ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
        "ps",
        "--all",
        "--format",
        "json",
      ],
      [
        "compose",
        "-p",
        PROJECT,
        ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
        "start",
      ],
    ]);
  });

  it("fails closed on project or image drift", async () => {
    const docker = vi.fn().mockResolvedValue({
      status: 0,
      stdout: composeConfig("other-project"),
    });
    await expect(
      lifecycle.run(parseStart(), {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () => JSON.stringify(adoption()),
          writeText: vi.fn(),
        },
      }),
    ).rejects.toThrow("deployment/project mismatch");
    expect(docker).toHaveBeenCalledTimes(1);
  });

  it("rejects swapped assignments during every Compose config inspection", async () => {
    const docker = vi.fn().mockResolvedValue({
      status: 0,
      stdout: swappedComposeConfig(),
    });
    await expect(
      lifecycle.run(parseStart(), {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () => JSON.stringify(adoption()),
          writeText: vi.fn(),
        },
      }),
    ).rejects.toThrow("service image mapping mismatch");
    expect(docker).toHaveBeenCalledTimes(1);
  });

  it.each(["start", "stop", "restart"])(
    "rejects container image drift before %s",
    async (action) => {
      const docker = vi
        .fn()
        .mockResolvedValueOnce({ status: 0, stdout: composeConfig() })
        .mockResolvedValueOnce({
          status: 0,
          stdout: JSON.stringify([
            {
              Project: PROJECT,
              Service: SERVICES[0],
              Image: IMAGES[1],
              State: "running",
            },
            {
              Project: PROJECT,
              Service: SERVICES[1],
              Image: IMAGES[1],
            },
          ]),
        });
      const args = startArgs();
      args[0] = action;
      await expect(
        lifecycle.run(lifecycle.parse(args), {
          docker,
          fileSystem: {
            isFile: () => true,
            readText: () => JSON.stringify(adoption()),
            writeText: vi.fn(),
          },
        }),
      ).rejects.toThrow(/container image mismatch/i);
      expect(docker).toHaveBeenCalledTimes(2);
    },
  );

  it("rejects legacy v1 adoption and tells the operator to re-adopt", async () => {
    const docker = vi.fn();
    await expect(
      lifecycle.run(parseStart(), {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () => JSON.stringify({ ...adoption(), schemaVersion: 1 }),
          writeText: vi.fn(),
        },
      }),
    ).rejects.toThrow(/re-adopt/i);
    expect(docker).not.toHaveBeenCalled();
  });

  it("rejects a v2 adoption that still stores only composeFile", async () => {
    const docker = vi.fn();
    const { composeFiles, ...legacy } = adoption();
    await expect(
      lifecycle.run(parseStart(), {
        docker,
        fileSystem: {
          isFile: () => true,
          readText: () =>
            JSON.stringify({
              ...legacy,
              composeFile: (composeFiles as string[])[0],
            }),
          writeText: vi.fn(),
        },
      }),
    ).rejects.toThrow(/single-file|re-adopt/i);
    expect(docker).not.toHaveBeenCalled();
  });

  it.each(["expectedServices", "expectedImages"] as const)(
    "rejects %s that are not derived from the service map",
    async (field) => {
      const docker = vi.fn();
      const stored = adoption();
      await expect(
        lifecycle.run(parseStart(), {
          docker,
          fileSystem: {
            isFile: () => true,
            readText: () =>
              JSON.stringify({
                ...stored,
                [field]: [...(stored[field] as string[])].reverse(),
              }),
            writeText: vi.fn(),
          },
        }),
      ).rejects.toThrow("invalid workspace adoption");
      expect(docker).not.toHaveBeenCalled();
    },
  );

  it("exports the browser degradation message used outside Electron", () => {
    expect(lifecycle.DESKTOP_LIFECYCLE_MESSAGE).toBe(
      "Managed lifecycle is available in the desktop/operator CLI",
    );
  });
});

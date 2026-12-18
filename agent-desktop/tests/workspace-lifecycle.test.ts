import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";
import {
  adoptWorkspaceLifecycle,
  createWorkspaceAdoption,
  inspectWorkspaceComposeFiles,
  inspectWorkspaceLifecycle,
  inspectWorkspaceAdoption,
  isWorkspaceLifecycleOfflineRecoveryEligible,
  planWorkspaceComposeAction,
  publicWorkspaceLifecycleState,
  readWorkspaceLifecycleAuthority,
  readWorkspaceAdoption,
  recoverWorkspaceLifecycleFromAuthority,
  resolveWorkspaceLifecycle,
  runLegacyWorkspaceSupervisorAction,
  startWorkspaceLifecycle,
  stopWorkspaceLifecycle,
  workspaceLifecycleAuthorityPath,
  workspaceAdoptionPath,
  writeWorkspaceAdoption,
  type WorkspaceAdoption,
  type WorkspaceLifecycleAuthority,
} from "../src/main/workspace-lifecycle";
import {
  createLocalSpawnWorkspaceLifecycle,
  createWorkspaceApp,
} from "../src/main/managed-apps/workspace";
import { readWorkspaceAudit } from "../src/main/workspace-audit";

const EXTERNAL_ATTACH_MANIFEST: WorkspaceControlManifest = {
  schema_version: 1,
  server: {
    name: "cubecloud-agent",
    version: "0.18.17",
    build_commit: "abcdef",
    deployment_id: "cubecloud-agent-full",
  },
  auth: {
    enabled: false,
    mode: "single-user",
    delegation: "none",
    delegated_scopes: [],
  },
  workspace: {
    id: "workspace-1",
    label: "Cubecloud workspace",
  },
  runtime: {
    provider: "hermes",
    base_url: "http://127.0.0.1:8642",
  },
  lifecycle: {
    owner: "docker-compose",
    mode: "external-attach",
    compose_project: "cubecloud-agent-full",
    adoptable: true,
  },
  contract: {
    openapi_version: "3.2.0",
    openapi_hash: "sha256:test",
    operation_count: 1,
  },
  capabilities: [],
};

const ADOPTION: WorkspaceAdoption = {
  schemaVersion: 2,
  deploymentId: "cubecloud-agent-full",
  composeProject: "cubecloud-agent-full",
  composeFiles: [
    String.raw`D:\compose\docker-compose.quickstart.yaml`,
    String.raw`D:\compose\docker-compose.override.yml`,
    String.raw`D:\compose\docker-compose.asr.yml`,
  ],
  composeProfiles: [],
  serviceImages: {
    "cubecloud-agent": `ghcr.io/cubecloud/cubecloud-agent@sha256:${"a".repeat(64)}`,
    hermes: `ghcr.io/cubecloud/hermes@sha256:${"b".repeat(64)}`,
  },
  expectedServices: ["cubecloud-agent", "hermes"],
  expectedImages: [
    `ghcr.io/cubecloud/cubecloud-agent@sha256:${"a".repeat(64)}`,
    `ghcr.io/cubecloud/hermes@sha256:${"b".repeat(64)}`,
  ],
  adoptedAt: "2026-12-13T03:00:00.000Z",
};

const AUTHORITY: WorkspaceLifecycleAuthority = {
  schemaVersion: 2,
  targetOrigin: "http://127.0.0.1:6767",
  workspaceId: EXTERNAL_ATTACH_MANIFEST.workspace.id,
  deploymentId: EXTERNAL_ATTACH_MANIFEST.server.deployment_id,
  lifecycleOwner: "docker-compose",
  lifecycleMode: "external-attach",
  composeProject: EXTERNAL_ATTACH_MANIFEST.lifecycle.compose_project,
  serviceImages: ADOPTION.serviceImages,
  verifiedAt: "2026-12-13T03:05:00.000Z",
  mode: "managed-compose",
};

const COMPOSE_INSPECTION = {
  project: ADOPTION.composeProject,
  serviceImages: ADOPTION.serviceImages,
  services: ADOPTION.expectedServices,
  images: ADOPTION.expectedImages,
  optionalServices: [],
};

const TEST_HOME = join(process.cwd(), ".workspace-lifecycle-state-test");
const TARGET_ORIGIN = AUTHORITY.targetOrigin;

const LOCAL_CLI_MANIFEST: WorkspaceControlManifest = {
  ...EXTERNAL_ATTACH_MANIFEST,
  lifecycle: {
    owner: "local-cli",
    mode: "local-cli",
    compose_project: "",
    adoptable: false,
  },
};

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});

describe("offline lifecycle recovery eligibility", () => {
  it("allows only a transport-unreachable, unrefused probe to recover", () => {
    expect(
      isWorkspaceLifecycleOfflineRecoveryEligible({
        reachable: false,
        transportUnreachable: true,
        manifest: null,
        manifestRefused: false,
        contractDrift: "unsupported",
      }),
    ).toBe(true);
  });

  it.each([
    [
      "authentication refusal",
      {
        reachable: true,
        transportUnreachable: false,
        manifest: null,
        manifestRefused: true,
        contractDrift: "unsupported" as const,
      },
    ],
    [
      "unsupported live contract",
      {
        reachable: true,
        transportUnreachable: false,
        manifest: null,
        manifestRefused: false,
        contractDrift: "unsupported" as const,
      },
    ],
    [
      "live contract hash drift",
      {
        reachable: true,
        transportUnreachable: false,
        manifest: EXTERNAL_ATTACH_MANIFEST,
        manifestRefused: false,
        contractDrift: "hash-mismatch" as const,
      },
    ],
  ])("does not recover on %s", (_label, probe) => {
    expect(isWorkspaceLifecycleOfflineRecoveryEligible(probe)).toBe(false);
  });
});

describe("resolveWorkspaceLifecycle", () => {
  it("offers inspect only for an external-attach workspace without adoption", () => {
    expect(resolveWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, null)).toEqual({
      mode: "external-attach",
      actions: ["inspect"],
    });
  });

  it("switches a matching adopted workspace to managed Compose controls", () => {
    expect(
      resolveWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, ADOPTION),
    ).toEqual({
      mode: "managed-compose",
      actions: ["inspect", "start", "stop", "restart"],
    });
  });

  it("rejects legacy v1 adoption and tells the operator to re-adopt", () => {
    expect(() =>
      resolveWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
        ...ADOPTION,
        schemaVersion: 1,
      } as unknown as WorkspaceAdoption),
    ).toThrow(/re-adopt/i);
  });

  it("rejects legacy v2 single-file adoption without composeFiles", () => {
    const legacy = { ...ADOPTION } as Partial<WorkspaceAdoption> & {
      composeFile?: string;
    };
    delete legacy.composeFiles;
    expect(() =>
      resolveWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
        ...legacy,
        schemaVersion: 2,
        composeFile: ADOPTION.composeFiles[0],
      } as unknown as WorkspaceAdoption),
    ).toThrow(/re-adopt/i);
  });

  it("rejects a v2 adoption with neither composeFile nor composeFiles", () => {
    const legacy = { ...ADOPTION } as Partial<WorkspaceAdoption>;
    delete legacy.composeFiles;
    expect(() =>
      resolveWorkspaceLifecycle(
        EXTERNAL_ATTACH_MANIFEST,
        legacy as WorkspaceAdoption,
      ),
    ).toThrow("invalid workspace adoption");
  });

  it.each([
    ["deployment", { deploymentId: "another-deployment" }],
    ["project", { composeProject: "another-project" }],
  ])("rejects an adopted %s mismatch", (_field, patch) => {
    expect(() =>
      resolveWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
        ...ADOPTION,
        ...patch,
      }),
    ).toThrow("deployment/project mismatch");
  });

  it("retains local CLI lifecycle controls", () => {
    expect(resolveWorkspaceLifecycle(LOCAL_CLI_MANIFEST, null)).toEqual({
      mode: "local-cli",
      actions: ["inspect", "start", "stop"],
    });
  });

  it("ignores a stale Compose adoption for local CLI state", () => {
    expect(publicWorkspaceLifecycleState(LOCAL_CLI_MANIFEST, ADOPTION)).toEqual(
      {
        mode: "local-cli",
        actions: ["inspect", "start", "stop"],
        adopted: false,
      },
    );
  });

  it.each([
    ["schema version", { schemaVersion: 3 }],
    ["deployment id", { deploymentId: " " }],
    ["compose project", { composeProject: "" }],
    ["compose paths", { composeFiles: [" "] }],
    ["service map", { serviceImages: [] }],
    [
      "derived display services",
      { expectedServices: [...ADOPTION.expectedServices].reverse() },
    ],
    [
      "derived display images",
      { expectedImages: [...ADOPTION.expectedImages].reverse() },
    ],
    ["service list", { expectedServices: "cubecloud-agent" }],
    ["empty service list", { expectedServices: [] }],
    ["image list", { expectedImages: [42] }],
    ["empty image list", { expectedImages: [] }],
    ["adoption timestamp", { adoptedAt: "" }],
  ])("rejects an invalid adoption %s", (_field, patch) => {
    const adoption = { ...ADOPTION, ...patch } as unknown as WorkspaceAdoption;

    expect(() =>
      resolveWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, adoption),
    ).toThrow("invalid workspace adoption");
  });
});

describe("Workspace Compose planning", () => {
  it("plans the live three-file Compose merge in selection order", () => {
    const composeFiles = [
      String.raw`D:\compose\docker-compose.quickstart.yaml`,
      String.raw`D:\compose\docker-compose.override.yml`,
      String.raw`D:\compose\docker-compose.asr.yml`,
    ];
    const adoption = {
      ...ADOPTION,
      composeFiles,
    } as unknown as WorkspaceAdoption;

    expect(planWorkspaceComposeAction("start", adoption)).toEqual([
      "compose",
      "-p",
      ADOPTION.composeProject,
      ...composeFiles.flatMap((composeFile) => ["-f", composeFile]),
      "start",
    ]);
  });

  it("replays the adopted Compose profiles for every lifecycle action", () => {
    const adoption = {
      ...ADOPTION,
      composeProfiles: ["voice", "smart-routing"],
    };

    expect(planWorkspaceComposeAction("restart", adoption)).toEqual([
      "compose",
      "-p",
      ADOPTION.composeProject,
      ...ADOPTION.composeFiles.flatMap((composeFile) => [
        "-f",
        composeFile,
      ]),
      "--profile",
      "voice",
      "--profile",
      "smart-routing",
      "restart",
    ]);
  });

  it.each(["start", "stop", "restart"] as const)(
    "builds fixed argv for %s without volume deletion",
    (action) => {
      expect(planWorkspaceComposeAction(action, ADOPTION)).toEqual([
        "compose",
        "-p",
        ADOPTION.composeProject,
        ...ADOPTION.composeFiles.flatMap((composeFile) => [
          "-f",
          composeFile,
        ]),
        action,
      ]);
    },
  );

  it("plans inspection as structured Compose config output", () => {
    expect(planWorkspaceComposeAction("inspect", ADOPTION)).toEqual([
      "compose",
      "-p",
      ADOPTION.composeProject,
      ...ADOPTION.composeFiles.flatMap((composeFile) => ["-f", composeFile]),
      "config",
      "--format",
      "json",
    ]);
  });

  it("never plans down or volume deletion", () => {
    expect(() => planWorkspaceComposeAction("down" as never, ADOPTION)).toThrow(
      "unsupported workspace lifecycle action",
    );
  });
});

describe("Workspace adoption", () => {
  it("discovers the profiles behind currently created Compose services", async () => {
    const voiceImage = `ghcr.io/cubecloud/voice@sha256:${"c".repeat(64)}`;
    const routingImage = `ghcr.io/cubecloud/routing@sha256:${"d".repeat(64)}`;
    const docker = vi.fn(async (argv: string[]) => {
      if (argv.at(-4) === "ps") {
        return JSON.stringify([
          { Service: "cubecloud-agent" },
          { Service: "hermes" },
          { Service: "voice" },
          { Service: "smart-routing" },
        ]);
      }
      if (argv.at(-2) === "config" && argv.at(-1) === "--profiles") {
        return "voice\nsmart-routing\nunused\n";
      }
      if (argv.at(-2) === "--format" && argv.at(-1) === "json") {
        const profileFlags = argv.filter(
          (argument, index) => argument === "--profile" && argv[index + 1],
        ).length;
        if (profileFlags === 2) {
          return JSON.stringify({
            name: ADOPTION.composeProject,
            services: {
              ...Object.fromEntries(
                Object.entries(ADOPTION.serviceImages).map(([service, image]) => [
                  service,
                  { image },
                ]),
              ),
              voice: { image: voiceImage },
              "smart-routing": { image: routingImage },
            },
          });
        }
        const profileIndex = argv.indexOf("--profile");
        const profile = profileIndex >= 0 ? argv[profileIndex + 1] : null;
        if (profile === "voice") {
          return JSON.stringify({
            name: ADOPTION.composeProject,
            services: {
              ...Object.fromEntries(
                Object.entries(ADOPTION.serviceImages).map(([service, image]) => [
                  service,
                  { image },
                ]),
              ),
              voice: { image: voiceImage },
            },
          });
        }
        if (profile === "smart-routing") {
          return JSON.stringify({
            name: ADOPTION.composeProject,
            services: {
              ...Object.fromEntries(
                Object.entries(ADOPTION.serviceImages).map(([service, image]) => [
                  service,
                  { image },
                ]),
              ),
              "smart-routing": { image: routingImage },
            },
          });
        }
        return JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            Object.entries(ADOPTION.serviceImages).map(([service, image]) => [
              service,
              { image },
            ]),
          ),
        });
      }
      throw new Error(`unexpected Docker argv: ${JSON.stringify(argv)}`);
    });

    const candidate = await inspectWorkspaceComposeFiles(
      EXTERNAL_ATTACH_MANIFEST,
      ADOPTION.composeFiles,
      { docker, composeFileExists: () => true },
    );

    expect(candidate.composeProfiles).toEqual(["smart-routing", "voice"]);
    expect(candidate.expectedServices).toEqual([
      "cubecloud-agent",
      "hermes",
      "smart-routing",
      "voice",
    ]);
  });

  it("creates an exact deployment/project adoption from inspected Compose state", () => {
    expect(
      createWorkspaceAdoption(
        EXTERNAL_ATTACH_MANIFEST,
        {
          composeFiles: ADOPTION.composeFiles,
          serviceImages: ADOPTION.serviceImages,
          expectedServices: ADOPTION.expectedServices,
          expectedImages: ADOPTION.expectedImages,
        },
        COMPOSE_INSPECTION,
        () => ADOPTION.adoptedAt,
      ),
    ).toEqual(ADOPTION);
  });

  it("persists the inspected active Compose profiles", () => {
    const candidate = {
      composeFiles: ADOPTION.composeFiles,
      composeProfiles: ["voice", "smart-routing"],
      serviceImages: ADOPTION.serviceImages,
      expectedServices: ADOPTION.expectedServices,
      expectedImages: ADOPTION.expectedImages,
    };

    expect(
      createWorkspaceAdoption(
        EXTERNAL_ATTACH_MANIFEST,
        candidate,
        COMPOSE_INSPECTION,
        () => ADOPTION.adoptedAt,
      ),
    ).toMatchObject({
      composeProfiles: ["voice", "smart-routing"],
    });
  });

  it("re-inspects profile-backed services with the candidate profiles", async () => {
    const voiceImage = `ghcr.io/cubecloud/voice@sha256:${"c".repeat(64)}`;
    const candidate = {
      composeFiles: ADOPTION.composeFiles,
      composeProfiles: ["voice"],
      serviceImages: {
        ...ADOPTION.serviceImages,
        voice: voiceImage,
      },
      expectedServices: ["cubecloud-agent", "hermes", "voice"],
      expectedImages: [...ADOPTION.expectedImages, voiceImage].sort(),
    };
    const docker = vi.fn(async (argv: string[]) => {
      expect(argv).toContain("--profile");
      expect(argv).toContain("voice");
      if (argv.includes("ps")) {
        return JSON.stringify(
          candidate.expectedServices.map((service) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image: candidate.serviceImages[service],
            State: "running",
          })),
        );
      }
      return JSON.stringify({
        name: ADOPTION.composeProject,
        services: {
          ...Object.fromEntries(
            Object.entries(candidate.serviceImages).map(([service, image]) => [
              service,
              { image },
            ]),
          ),
        },
      });
    });

    await expect(
      adoptWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, candidate, {
        docker,
        composeFileExists: () => true,
        homeDir: TEST_HOME,
      }),
    ).resolves.toMatchObject({ ok: true, action: "adopt" });
  });

  it("does not persist adoption when running containers drift from config", async () => {
    const docker = vi.fn(async (argv: string[]) => {
      if (argv.includes("config")) {
        return JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            Object.entries(ADOPTION.serviceImages).map(([service, image]) => [
              service,
              { image },
            ]),
          ),
        });
      }
      if (argv.includes("ps")) {
        return JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image:
              index === 0
                ? `ghcr.io/cubecloud/drifted@sha256:${"f".repeat(64)}`
                : ADOPTION.expectedImages[index],
            State: "running",
          })),
        );
      }
      throw new Error(`unexpected Docker argv: ${JSON.stringify(argv)}`);
    });

    const result = await adoptWorkspaceLifecycle(
      EXTERNAL_ATTACH_MANIFEST,
      {
        composeFiles: ADOPTION.composeFiles,
        composeProfiles: ADOPTION.composeProfiles,
        serviceImages: ADOPTION.serviceImages,
        expectedServices: ADOPTION.expectedServices,
        expectedImages: ADOPTION.expectedImages,
      },
      { docker, composeFileExists: () => true, homeDir: TEST_HOME },
    );

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/container image mismatch/i),
    });
    expect(readWorkspaceAdoption(TEST_HOME)).toBeNull();
  });

  it("adopts when a completed one-shot service has no container record", async () => {
    const oneShot = "qwen3-asr-download";
    const oneShotImage = ADOPTION.expectedImages[0];
    const docker = vi.fn(async (argv: string[]) => {
      if (argv.includes("config")) {
        return JSON.stringify({
          name: ADOPTION.composeProject,
          services: {
            "cubecloud-agent": {
              image: ADOPTION.serviceImages["cubecloud-agent"],
              depends_on: {
                [oneShot]: {
                  condition: "service_completed_successfully",
                  required: false,
                },
              },
            },
            hermes: { image: ADOPTION.serviceImages.hermes },
            [oneShot]: { image: oneShotImage, restart: "no" },
          },
        });
      }
      if (argv.includes("ps")) {
        return JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image: ADOPTION.expectedImages[index],
            State: "running",
          })),
        );
      }
      throw new Error(`unexpected Docker argv: ${JSON.stringify(argv)}`);
    });

    const result = await adoptWorkspaceLifecycle(
      EXTERNAL_ATTACH_MANIFEST,
      {
        composeFiles: ADOPTION.composeFiles,
        composeProfiles: ADOPTION.composeProfiles,
        serviceImages: {
          ...ADOPTION.serviceImages,
          [oneShot]: oneShotImage,
        },
        expectedServices: [...ADOPTION.expectedServices, oneShot].sort(),
        expectedImages: [...ADOPTION.expectedImages, oneShotImage].sort(),
      },
      { docker, composeFileExists: () => true, homeDir: TEST_HOME },
    );

    expect(result).toMatchObject({ ok: true, action: "adopt" });
  });

  it("still rejects a missing required service that is not one-shot", async () => {
    const docker = vi.fn(async (argv: string[]) => {
      if (argv.includes("config")) {
        return JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            Object.entries(ADOPTION.serviceImages).map(([service, image]) => [
              service,
              { image },
            ]),
          ),
        });
      }
      if (argv.includes("ps")) {
        return JSON.stringify([
          {
            Project: ADOPTION.composeProject,
            Service: ADOPTION.expectedServices[0],
            Image: ADOPTION.expectedImages[0],
            State: "running",
          },
        ]);
      }
      throw new Error(`unexpected Docker argv: ${JSON.stringify(argv)}`);
    });

    const result = await adoptWorkspaceLifecycle(
      EXTERNAL_ATTACH_MANIFEST,
      {
        composeFiles: ADOPTION.composeFiles,
        serviceImages: ADOPTION.serviceImages,
        expectedServices: ADOPTION.expectedServices,
        expectedImages: ADOPTION.expectedImages,
      },
      { docker, composeFileExists: () => true, homeDir: TEST_HOME },
    );

    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/expected services mismatch/i),
    });
  });

  it("rejects a live project mismatch before adoption", () => {
    expect(() =>
      createWorkspaceAdoption(
        EXTERNAL_ATTACH_MANIFEST,
        {
          composeFiles: ADOPTION.composeFiles,
          serviceImages: ADOPTION.serviceImages,
          expectedServices: ADOPTION.expectedServices,
          expectedImages: ADOPTION.expectedImages,
        },
        { ...COMPOSE_INSPECTION, project: "another-project" },
      ),
    ).toThrow("deployment/project mismatch");
  });

  it("rejects expected service drift", () => {
    const serviceImages = {
      "cubecloud-agent": ADOPTION.serviceImages["cubecloud-agent"],
    };
    expect(() =>
      createWorkspaceAdoption(
        EXTERNAL_ATTACH_MANIFEST,
        {
          composeFiles: ADOPTION.composeFiles,
          serviceImages,
          expectedServices: ["cubecloud-agent"],
          expectedImages: [serviceImages["cubecloud-agent"]],
        },
        COMPOSE_INSPECTION,
      ),
    ).toThrow("expected services mismatch");
  });

  it("rejects swapped digest-pinned image assignments", () => {
    const candidate = {
      composeFiles: ADOPTION.composeFiles,
      expectedServices: ADOPTION.expectedServices,
      expectedImages: ADOPTION.expectedImages,
      serviceImages: Object.fromEntries(
        ADOPTION.expectedServices.map((service, index) => [
          service,
          ADOPTION.expectedImages[index],
        ]),
      ),
    };
    const inspection = {
      ...COMPOSE_INSPECTION,
      serviceImages: Object.fromEntries(
        ADOPTION.expectedServices.map((service, index) => [
          service,
          ADOPTION.expectedImages[ADOPTION.expectedImages.length - index - 1],
        ]),
      ),
    };

    expect(() =>
      createWorkspaceAdoption(EXTERNAL_ATTACH_MANIFEST, candidate, inspection),
    ).toThrow("service image mapping mismatch");
  });

  it("rejects swapped assignments during a persisted-adoption inspection", async () => {
    const docker = vi.fn().mockResolvedValue(
      JSON.stringify({
        name: ADOPTION.composeProject,
        services: {
          "cubecloud-agent": {
            image: ADOPTION.serviceImages.hermes,
          },
          hermes: {
            image: ADOPTION.serviceImages["cubecloud-agent"],
          },
        },
      }),
    );

    await expect(
      inspectWorkspaceAdoption(EXTERNAL_ATTACH_MANIFEST, ADOPTION, {
        docker,
        composeFileExists: () => true,
      }),
    ).rejects.toThrow("service image mapping mismatch");
    expect(docker).toHaveBeenCalledTimes(1);
  });

  it("rejects mutable image references", () => {
    const mutableImage = "ghcr.io/cubecloud/cubecloud-agent:latest";
    const serviceImages = {
      ...ADOPTION.serviceImages,
      "cubecloud-agent": mutableImage,
    };
    const adoption = {
      composeFiles: ADOPTION.composeFiles,
      serviceImages,
      expectedServices: ADOPTION.expectedServices,
      expectedImages: [mutableImage, ADOPTION.expectedImages[1]],
    };
    expect(() =>
      createWorkspaceAdoption(EXTERNAL_ATTACH_MANIFEST, adoption, {
        ...COMPOSE_INSPECTION,
        serviceImages,
        images: adoption.expectedImages,
      }),
    ).toThrow("digest-pinned");
  });

  it("rejects an unsafe compose path before Docker inspection", async () => {
    const docker = vi.fn();
    const result = await adoptWorkspaceLifecycle(
      EXTERNAL_ATTACH_MANIFEST,
      {
        composeFiles: [`${ADOPTION.composeFiles[0]};whoami`],
        serviceImages: ADOPTION.serviceImages,
        expectedServices: ADOPTION.expectedServices,
        expectedImages: ADOPTION.expectedImages,
      },
      { docker, composeFileExists: () => true, homeDir: TEST_HOME },
    );
    expect(result).toMatchObject({
      ok: false,
      error: "invalid workspace adoption candidate",
    });
    expect(docker).not.toHaveBeenCalled();
  });

  it("persists adoption only under HERMES_HOME/desktop", () => {
    writeWorkspaceAdoption(ADOPTION, TEST_HOME);
    expect(workspaceAdoptionPath(TEST_HOME)).toBe(
      join(TEST_HOME, "desktop", "workspace-adoption.json"),
    );
    expect(readWorkspaceAdoption(TEST_HOME)).toEqual(ADOPTION);
  });

  it("persists a sanitized authority record after a verified live use", async () => {
    const docker = vi.fn().mockResolvedValue(
      JSON.stringify({
        name: ADOPTION.composeProject,
        services: Object.fromEntries(
          ADOPTION.expectedServices.map((service, index) => [
            service,
            { image: ADOPTION.expectedImages[index] },
          ]),
        ),
      }),
    );
    const result = await inspectWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
      authorityNow: () => AUTHORITY.verifiedAt,
      manifestSource: "live",
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toMatchObject({ ok: true, action: "inspect" });
    expect(workspaceLifecycleAuthorityPath(TEST_HOME)).toBe(
      join(TEST_HOME, "desktop", "workspace-lifecycle-authority.json"),
    );
    expect(readWorkspaceLifecycleAuthority(TEST_HOME)).toEqual(AUTHORITY);
    expect(
      JSON.parse(
        readFileSync(workspaceLifecycleAuthorityPath(TEST_HOME), "utf8"),
      ),
    ).toEqual(AUTHORITY);
    if (process.platform !== "win32") {
      expect(
        statSync(workspaceLifecycleAuthorityPath(TEST_HOME)).mode & 0o777,
      ).toBe(0o600);
    }
  });

  it("does not persist authority after an unsuccessful lifecycle use", async () => {
    const result = await startWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: null,
      docker: vi.fn(),
      homeDir: TEST_HOME,
      authorityNow: () => AUTHORITY.verifiedAt,
      manifestSource: "live",
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result.ok).toBe(false);
    expect(readWorkspaceLifecycleAuthority(TEST_HOME)).toBeNull();
  });

  it("does not persist authority without a verified live-manifest marker", async () => {
    const docker = vi.fn().mockResolvedValue(
      JSON.stringify({
        name: ADOPTION.composeProject,
        services: Object.fromEntries(
          ADOPTION.expectedServices.map((service, index) => [
            service,
            { image: ADOPTION.expectedImages[index] },
          ]),
        ),
      }),
    );

    const result = await inspectWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toMatchObject({ ok: true, action: "inspect" });
    expect(readWorkspaceLifecycleAuthority(TEST_HOME)).toBeNull();
  });

  it.each([
    ["origin", { targetOrigin: "http://127.0.0.1:7676" }, TARGET_ORIGIN],
    ["workspace", { workspaceId: "workspace-2" }, TARGET_ORIGIN],
    ["deployment", { deploymentId: "another-deployment" }, TARGET_ORIGIN],
    ["project", { composeProject: "another-project" }, TARGET_ORIGIN],
  ])(
    "blocks lifecycle use when persisted authority has a %s mismatch",
    async (_field, patch, targetOrigin) => {
      const docker = vi.fn();
      const result = await inspectWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
        adoption: ADOPTION,
        authority: {
          ...AUTHORITY,
          ...patch,
        } as WorkspaceLifecycleAuthority,
        docker,
        composeFileExists: () => true,
        targetOrigin,
      });

      expect(result).toMatchObject({
        ok: false,
        error: expect.stringMatching(/mismatch/i),
      });
      expect(docker).not.toHaveBeenCalled();
    },
  );

  it("redacts compose files from renderer-facing state", () => {
    const state = publicWorkspaceLifecycleState(
      EXTERNAL_ATTACH_MANIFEST,
      ADOPTION,
    );
    expect(state).toMatchObject({
      mode: "managed-compose",
      adopted: true,
      deploymentId: ADOPTION.deploymentId,
      composeProject: ADOPTION.composeProject,
      serviceImages: ADOPTION.serviceImages,
    });
    expect(state).not.toHaveProperty("composeFile");
    expect(state).not.toHaveProperty("composeFiles");
  });

  it("does not invoke Docker when the desktop has no ownership record", async () => {
    const docker = vi.fn();
    const result = await startWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: null,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
    });
    expect(result).toEqual({
      ok: false,
      error: "workspace lifecycle has not been adopted",
      desktopOnly: false,
    });
    expect(docker).not.toHaveBeenCalled();
  });

  it("refuses control when another lifecycle owner is declared", async () => {
    const docker = vi.fn();
    const manifest: WorkspaceControlManifest = {
      ...EXTERNAL_ATTACH_MANIFEST,
      lifecycle: {
        ...EXTERNAL_ATTACH_MANIFEST.lifecycle,
        owner: "platform-operator",
      },
    };
    const result = await startWorkspaceLifecycle(manifest, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
    });
    expect(result).toEqual({
      ok: false,
      desktopOnly: false,
      error: "workspace lifecycle is owned by platform-operator",
    });
    expect(docker).not.toHaveBeenCalled();
  });

  it("rejects observed drift before a Docker action", async () => {
    const docker = vi.fn().mockResolvedValue(
      JSON.stringify({
        name: ADOPTION.composeProject,
        services: {
          "cubecloud-agent": {
            image: ADOPTION.expectedImages[0],
          },
          drifted: {
            image: ADOPTION.expectedImages[1],
          },
        },
      }),
    );

    await expect(
      inspectWorkspaceAdoption(EXTERNAL_ATTACH_MANIFEST, ADOPTION, {
        docker,
        composeFileExists: () => true,
      }),
    ).rejects.toThrow("expected services mismatch");
    expect(docker).toHaveBeenCalledTimes(1);
  });

  it("redacts compose paths from lifecycle errors", async () => {
    const docker = vi
      .fn()
      .mockRejectedValue(
        new Error(`Docker failed for ${ADOPTION.composeFiles[1]}`),
      );
    const result = await startWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("[compose file]");
    for (const composeFile of ADOPTION.composeFiles) {
      expect(result.error).not.toContain(composeFile);
    }
  });

  it("rejects container image drift before a Compose action", async () => {
    const docker = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            ADOPTION.expectedServices.map((service, index) => [
              service,
              { image: ADOPTION.expectedImages[index] },
            ]),
          ),
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image:
              index === 0
                ? ADOPTION.expectedImages[1]
                : ADOPTION.expectedImages[index],
            State: index === 0 ? "running" : "exited",
          })),
        ),
      );

    const result = await startWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
    });
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/container image mismatch/i),
    });
    expect(docker).toHaveBeenCalledTimes(2);
    expect(await readWorkspaceAudit(1, { homeDir: TEST_HOME })).toEqual([
      expect.objectContaining({
        action: "lifecycle.start",
        deploymentId: ADOPTION.deploymentId,
        result: "failure",
      }),
    ]);
  });

  it("keeps a completed Docker action successful when the audit write fails", async () => {
    const blockedHome = join(TEST_HOME, "blocked-home");
    rmSync(TEST_HOME, { recursive: true, force: true });
    writeFileSync(TEST_HOME, "not a directory", "utf8");
    const docker = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            ADOPTION.expectedServices.map((service, index) => [
              service,
              { image: ADOPTION.expectedImages[index] },
            ]),
          ),
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image: ADOPTION.expectedImages[index],
          })),
        ),
      )
      .mockResolvedValueOnce("");

    const result = await startWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: blockedHome,
    });

    expect(result.ok).toBe(true);
    expect(result.action).toBe("start");
    expect(result.auditError).toMatch(/workspace audit write failed/i);
  });

  it("keeps a failed Docker action failed when its audit write also fails", async () => {
    const blockedHome = join(TEST_HOME, "blocked-home");
    rmSync(TEST_HOME, { recursive: true, force: true });
    writeFileSync(TEST_HOME, "not a directory", "utf8");
    const docker = vi
      .fn()
      .mockRejectedValue(new Error("Docker failed after inspection"));

    const result = await startWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      homeDir: blockedHome,
    });

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/docker failed after inspection/i);
    expect(result.auditError).toMatch(/workspace audit write failed/i);
  });

  it("recovers Start offline from matching authority and exact adoption", async () => {
    writeWorkspaceAdoption(ADOPTION, TEST_HOME);
    const stopDocker = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            ADOPTION.expectedServices.map((service, index) => [
              service,
              { image: ADOPTION.expectedImages[index] },
            ]),
          ),
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image: ADOPTION.expectedImages[index],
            State: "running",
          })),
        ),
      )
      .mockResolvedValueOnce("");
    await expect(
      stopWorkspaceLifecycle(EXTERNAL_ATTACH_MANIFEST, {
        adoption: ADOPTION,
        docker: stopDocker,
        composeFileExists: () => true,
        homeDir: TEST_HOME,
        authorityNow: () => AUTHORITY.verifiedAt,
        manifestSource: "live",
        targetOrigin: TARGET_ORIGIN,
      }),
    ).resolves.toMatchObject({ ok: true, action: "stop" });
    expect(readWorkspaceLifecycleAuthority(TEST_HOME)).toEqual(AUTHORITY);

    const docker = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            ADOPTION.expectedServices.map((service, index) => [
              service,
              { image: ADOPTION.expectedImages[index] },
            ]),
          ),
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image: ADOPTION.expectedImages[index],
            State: "exited",
          })),
        ),
      )
      .mockResolvedValueOnce("");

    const result = await recoverWorkspaceLifecycleFromAuthority("start", {
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toMatchObject({
      ok: true,
      action: "start",
      state: {
        mode: "managed-compose",
        actions: ["inspect", "start"],
        adopted: true,
      },
    });
    expect(docker).toHaveBeenCalledTimes(3);
    expect(docker).toHaveBeenLastCalledWith([
      "compose",
      "-p",
      ADOPTION.composeProject,
      ...ADOPTION.composeFiles.flatMap((composeFile) => ["-f", composeFile]),
      "start",
    ]);
  });

  it("fails closed when persisted authority belongs to another target origin", async () => {
    const docker = vi.fn();
    const result = await recoverWorkspaceLifecycleFromAuthority("start", {
      authority: {
        ...AUTHORITY,
        targetOrigin: "http://127.0.0.1:6767",
        workspaceId: "workspace-1",
      } as WorkspaceLifecycleAuthority,
      adoption: ADOPTION,
      targetOrigin: "http://127.0.0.1:7676",
      docker,
      composeFileExists: () => true,
    });

    expect(result).toMatchObject({
      ok: false,
      blocked: true,
      action: "start",
      error: expect.stringMatching(/target origin/i),
    });
    expect(docker).not.toHaveBeenCalled();
  });

  it.each([
    ["missing", null, ADOPTION],
    [
      "mismatched",
      { ...AUTHORITY, deploymentId: "another-deployment" },
      ADOPTION,
    ],
    [
      "service image mismatched",
      {
        ...AUTHORITY,
        serviceImages: {
          ...ADOPTION.serviceImages,
          "cubecloud-agent": `ghcr.io/cubecloud/cubecloud-agent@sha256:${"c".repeat(64)}`,
        },
      },
      ADOPTION,
    ],
    ["legacy", { ...AUTHORITY, schemaVersion: 1 }, ADOPTION],
    ["external attach without adoption", AUTHORITY, null],
  ])(
    "does not run offline Start with %s authority",
    async (_label, authority, adoption) => {
      const docker = vi.fn();
      const localCli = { start: vi.fn(), stop: vi.fn() };

      const result = await recoverWorkspaceLifecycleFromAuthority("start", {
        authority: authority as WorkspaceLifecycleAuthority | null,
        adoption: adoption as WorkspaceAdoption | null,
        docker,
        localCli,
        composeFileExists: () => true,
        homeDir: TEST_HOME,
        targetOrigin: TARGET_ORIGIN,
      });

      expect(result).toMatchObject({
        ok: false,
        blocked: true,
        action: "start",
      });
      expect(docker).not.toHaveBeenCalled();
      expect(localCli.start).not.toHaveBeenCalled();
      expect(localCli.stop).not.toHaveBeenCalled();
    },
  );

  it("returns only persisted inspect and Start actions for offline inspection", async () => {
    const result = await recoverWorkspaceLifecycleFromAuthority("inspect", {
      authority: AUTHORITY,
      adoption: ADOPTION,
      homeDir: TEST_HOME,
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toEqual({
      ok: true,
      error: null,
      action: "inspect",
      state: {
        mode: "managed-compose",
        actions: ["inspect", "start"],
        adopted: true,
        deploymentId: ADOPTION.deploymentId,
        composeProject: ADOPTION.composeProject,
        serviceImages: ADOPTION.serviceImages,
        expectedServices: ADOPTION.expectedServices,
        expectedImages: ADOPTION.expectedImages,
        adoptedAt: ADOPTION.adoptedAt,
      },
    });
  });

  it("returns a truthful Start action for offline managed status", async () => {
    const docker = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          name: ADOPTION.composeProject,
          services: Object.fromEntries(
            ADOPTION.expectedServices.map((service, index) => [
              service,
              { image: ADOPTION.expectedImages[index] },
            ]),
          ),
        }),
      )
      .mockResolvedValueOnce(
        JSON.stringify(
          ADOPTION.expectedServices.map((service, index) => ({
            Project: ADOPTION.composeProject,
            Service: service,
            Image: ADOPTION.expectedImages[index],
            State: "exited",
          })),
        ),
      );

    const result = await recoverWorkspaceLifecycleFromAuthority("status", {
      authority: AUTHORITY,
      adoption: ADOPTION,
      docker,
      composeFileExists: () => true,
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toMatchObject({
      ok: true,
      action: "status",
      state: {
        mode: "managed-compose",
        actions: ["inspect", "start"],
        adopted: true,
      },
    });
    expect(docker).toHaveBeenCalledTimes(2);
  });

  it("rejects a legacy v1 adoption before offline Start", async () => {
    const docker = vi.fn();
    const result = await recoverWorkspaceLifecycleFromAuthority("start", {
      authority: AUTHORITY,
      adoption: {
        ...ADOPTION,
        schemaVersion: 1,
      } as unknown as WorkspaceAdoption,
      docker,
      composeFileExists: () => true,
      homeDir: TEST_HOME,
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toMatchObject({
      ok: false,
      blocked: true,
      action: "start",
      error: expect.stringMatching(/re-adopt/i),
    });
    expect(docker).not.toHaveBeenCalled();
  });
});

describe("Managed workspace lifecycle", () => {
  it.each(["start", "stop"] as const)(
    "runs the injected local CLI supervisor for %s without Compose adoption",
    async (action) => {
      const localCli = {
        start: vi.fn().mockResolvedValue({
          ok: true,
          running: true,
          error: null,
        }),
        stop: vi.fn().mockResolvedValue({
          ok: true,
          running: false,
          state: "stopped",
          error: null,
        }),
      };
      const docker = vi.fn();

      const result =
        action === "start"
          ? await startWorkspaceLifecycle(LOCAL_CLI_MANIFEST, {
              localCli,
              docker,
              homeDir: TEST_HOME,
            })
          : await stopWorkspaceLifecycle(LOCAL_CLI_MANIFEST, {
              localCli,
              docker,
              homeDir: TEST_HOME,
            });

      expect(result).toMatchObject({
        ok: true,
        action,
        state: {
          mode: "local-cli",
          adopted: false,
          actions: ["inspect", "start", "stop"],
        },
      });
      expect(localCli[action]).toHaveBeenCalledOnce();
      expect(docker).not.toHaveBeenCalled();
      expect(await readWorkspaceAudit(1, { homeDir: TEST_HOME })).toEqual([
        expect.objectContaining({
          action: `lifecycle.${action}`,
          result: "success",
        }),
      ]);
    },
  );

  it.each(["start", "stop"] as const)(
    "blocks the legacy supervisor %s path for a non-local manifest",
    async (action) => {
      const localCli = {
        start: vi.fn(),
        stop: vi.fn(),
      };
      const docker = vi.fn();

      const result = await runLegacyWorkspaceSupervisorAction(
        action,
        EXTERNAL_ATTACH_MANIFEST,
        {
          adoption: ADOPTION,
          localCli,
          docker,
          homeDir: TEST_HOME,
        },
      );

      expect(result).toMatchObject({
        ok: false,
        blocked: true,
        action,
      });
      expect(localCli.start).not.toHaveBeenCalled();
      expect(localCli.stop).not.toHaveBeenCalled();
      expect(docker).not.toHaveBeenCalled();
      expect(await readWorkspaceAudit(1, { homeDir: TEST_HOME })).toEqual([
        expect.objectContaining({
          action: `lifecycle.${action}`,
          result: "failure",
          blocked: true,
        }),
      ]);
    },
  );

  it("records an unavailable manifest as a blocked legacy action", async () => {
    const result = await runLegacyWorkspaceSupervisorAction("start", null, {
      homeDir: TEST_HOME,
    });

    expect(result).toMatchObject({
      ok: false,
      blocked: true,
      action: "start",
    });
    expect(await readWorkspaceAudit(1, { homeDir: TEST_HOME })).toEqual([
      expect.objectContaining({
        action: "lifecycle.start",
        result: "failure",
        blocked: true,
        target: "deployment:unknown",
      }),
    ]);
  });

  it("recovers only Start through the fixed local CLI supervisor", async () => {
    const localCli = {
      start: vi.fn().mockResolvedValue({
        ok: true,
        running: true,
        state: "running",
      }),
      stop: vi.fn(),
    };
    const result = await recoverWorkspaceLifecycleFromAuthority("start", {
      authority: {
        ...AUTHORITY,
        lifecycleOwner: "local-cli",
        lifecycleMode: "local-cli",
        composeProject: "",
        serviceImages: null,
        mode: "local-cli",
      },
      adoption: null,
      localCli,
      homeDir: TEST_HOME,
      targetOrigin: TARGET_ORIGIN,
    });

    expect(result).toMatchObject({
      ok: true,
      action: "start",
      state: {
        mode: "local-cli",
        actions: ["inspect", "start"],
        adopted: false,
      },
    });
    expect(localCli.start).toHaveBeenCalledOnce();
    expect(localCli.stop).not.toHaveBeenCalled();
  });

  it.each(["inspect", "status"] as const)(
    "returns a truthful Start action for offline local CLI %s",
    async (action) => {
      const result = await recoverWorkspaceLifecycleFromAuthority(action, {
        authority: {
          ...AUTHORITY,
          lifecycleOwner: "local-cli",
          lifecycleMode: "local-cli",
          composeProject: "",
          serviceImages: null,
          mode: "local-cli",
        },
        adoption: null,
        localCli: {
          start: vi.fn(),
          stop: vi.fn(),
        },
        targetOrigin: TARGET_ORIGIN,
      });

      expect(result).toMatchObject({
        ok: true,
        action,
        state: {
          mode: "local-cli",
          actions: ["inspect", "start"],
          adopted: false,
        },
      });
    },
  );

  it("keeps the fabric-attach adapter lifecycle-free", () => {
    const app = createWorkspaceApp();
    expect(app.mode).toBe("fabric-attach");
    expect(app.lifecycle()).toBeNull();
    expect(createLocalSpawnWorkspaceLifecycle()).toBeDefined();
  });
});

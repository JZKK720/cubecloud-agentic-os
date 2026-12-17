import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { WorkspaceControlManifest } from "../src/shared/workspace-control";
import {
  adoptWorkspaceLifecycleWithPrompt,
  inspectWorkspaceComposeFiles,
  readWorkspaceAdoption,
} from "../src/main/workspace-lifecycle";

const ROOT = join(__dirname, "..");
const TEST_HOME = join(process.cwd(), ".workspace-lifecycle-dialog-test");
const COMPOSE_FILES = [
  join(TEST_HOME, "docker-compose.quickstart.yaml"),
  join(TEST_HOME, "docker-compose.override.yml"),
  join(TEST_HOME, "docker-compose.asr.yml"),
];
const SERVICES = ["cubecloud-agent", "hermes"];
const IMAGES = [
  `ghcr.io/cubecloud/cubecloud-agent@sha256:${"a".repeat(64)}`,
  `ghcr.io/cubecloud/hermes@sha256:${"b".repeat(64)}`,
];
const SERVICE_IMAGES = Object.fromEntries(
  SERVICES.map((service, index) => [service, IMAGES[index]]),
);

const MANIFEST: WorkspaceControlManifest = {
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
    label: "Operations workspace",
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

function composeConfig(): string {
  return JSON.stringify({
    name: MANIFEST.lifecycle.compose_project,
    services: {
      "cubecloud-agent": { image: IMAGES[0] },
      hermes: { image: IMAGES[1] },
    },
  });
}

function composeDocker(argv: string[]): Promise<string> {
  if (argv.at(-1) === "--profiles") return Promise.resolve("");
  if (argv.includes("ps")) {
    return Promise.resolve(
      JSON.stringify(
        SERVICES.map((service, index) => ({
          Project: MANIFEST.lifecycle.compose_project,
          Service: service,
          Image: IMAGES[index],
          State: "running",
        })),
      ),
    );
  }
  return Promise.resolve(composeConfig());
}

afterEach(() => {
  rmSync(TEST_HOME, { recursive: true, force: true });
});

describe("workspace lifecycle native adoption", () => {
  it("derives a digest-pinned candidate from the ordered Compose files", async () => {
    const docker = vi.fn(composeDocker);
    await expect(
      inspectWorkspaceComposeFiles(MANIFEST, COMPOSE_FILES, {
        docker,
        composeFileExists: () => true,
      }),
    ).resolves.toEqual({
      composeFiles: COMPOSE_FILES,
      composeProfiles: [],
      serviceImages: SERVICE_IMAGES,
      expectedServices: SERVICES,
      expectedImages: IMAGES,
    });
    expect(docker).toHaveBeenCalledWith([
      "compose",
      "-p",
      MANIFEST.lifecycle.compose_project,
      ...COMPOSE_FILES.flatMap((composeFile) => ["-f", composeFile]),
      "config",
      "--format",
      "json",
    ]);
  });

  it("treats both native dialog cancellation paths as non-errors", async () => {
    const docker = vi.fn();
    const pickerCancelled = await adoptWorkspaceLifecycleWithPrompt(
      MANIFEST,
      {
        chooseComposeFiles: vi.fn().mockResolvedValue(null),
        confirmAdoption: vi.fn(),
      },
      { docker, composeFileExists: () => true, homeDir: TEST_HOME },
    );
    expect(pickerCancelled).toMatchObject({
      ok: false,
      cancelled: true,
      error: null,
    });
    expect(docker).not.toHaveBeenCalled();

    const confirm = vi.fn().mockResolvedValue(false);
    const confirmationCancelled = await adoptWorkspaceLifecycleWithPrompt(
      MANIFEST,
      {
        chooseComposeFiles: vi.fn().mockResolvedValue(COMPOSE_FILES),
        confirmAdoption: confirm,
      },
      {
        docker: vi.fn(composeDocker),
        composeFileExists: () => true,
        homeDir: TEST_HOME,
      },
    );
    expect(confirmationCancelled).toMatchObject({
      ok: false,
      cancelled: true,
      error: null,
    });
    expect(confirm).toHaveBeenCalledOnce();
    expect(readWorkspaceAdoption(TEST_HOME)).toBeNull();
  });

  it("confirms a redacted summary before persisting adoption", async () => {
    const order: string[] = [];
    const docker = vi.fn(async (argv: string[]) => {
      order.push("docker");
      return composeDocker(argv);
    });
    const confirmAdoption = vi.fn(async (summary: Record<string, unknown>) => {
      order.push("confirm");
      expect(summary).toEqual(
        expect.objectContaining({
          deploymentId: MANIFEST.server.deployment_id,
          composeProject: MANIFEST.lifecycle.compose_project,
          serviceImages: SERVICE_IMAGES,
          services: SERVICES,
          images: IMAGES,
        }),
      );
      expect(summary).not.toHaveProperty("composeFile");
      expect(summary).not.toHaveProperty("composeFiles");
      expect(summary).not.toHaveProperty("path");
      return true;
    });

    const result = await adoptWorkspaceLifecycleWithPrompt(
      MANIFEST,
      {
        chooseComposeFiles: vi.fn(async () => {
          order.push("choose");
          return COMPOSE_FILES;
        }),
        confirmAdoption,
      },
      {
        docker,
        composeFileExists: () => true,
        homeDir: TEST_HOME,
      },
    );

    expect(result).toMatchObject({ ok: true, action: "adopt" });
    expect(order).toEqual([
      "choose",
      "docker",
      "docker",
      "confirm",
      "docker",
      "docker",
    ]);
    expect(readWorkspaceAdoption(TEST_HOME)).toMatchObject({
      schemaVersion: 2,
      deploymentId: MANIFEST.server.deployment_id,
      composeProject: MANIFEST.lifecycle.compose_project,
      composeFiles: COMPOSE_FILES,
      composeProfiles: [],
      serviceImages: SERVICE_IMAGES,
      expectedServices: SERVICES,
      expectedImages: IMAGES,
    });
  });

  it("uses Electron native dialogs without accepting a renderer compose path", () => {
    const main = readFileSync(join(ROOT, "src", "main", "index.ts"), "utf8");
    const preload = readFileSync(
      join(ROOT, "src", "preload", "index.ts"),
      "utf8",
    );
    const start = main.indexOf('"workspace-lifecycle-adopt"');
    const end = main.indexOf('"workspace-lifecycle-status"', start);
    const handler = main.slice(start, end);

    expect(handler).toContain("dialog.showOpenDialog");
    expect(handler).toContain("dialog.showMessageBox");
    expect(handler).toContain("adoptWorkspaceLifecycleWithPrompt");
    expect(handler).toContain('"multiSelections"');
    expect(handler).toContain("summary.serviceImages[service]");
    expect(handler).not.toContain("candidate: WorkspaceAdoptionCandidate");

    expect(preload).toMatch(
      /workspaceLifecycleAdopt:\s*\([\s\S]*?rawUrl\?: string \| null,[\s\S]*?\)[\s\S]*?ipcRenderer\.invoke\(\s*"workspace-lifecycle-adopt",\s*rawUrl\s*\)/,
    );
    expect(preload).not.toMatch(
      /workspaceLifecycleAdopt:[\s\S]{0,300}candidate/,
    );
  });

  it("manifest-gates legacy supervisor IPC without command or port args", () => {
    const main = readFileSync(join(ROOT, "src", "main", "index.ts"), "utf8");
    const preload = readFileSync(
      join(ROOT, "src", "preload", "index.ts"),
      "utf8",
    );
    const start = main.indexOf('"workspace-supervisor-start"');
    const end = main.indexOf('"workspace-supervisor-log-tail"', start);
    const handlers = main.slice(start, end);

    expect(handlers).toContain("withWorkspaceLifecycleManifest");
    expect(handlers).toContain('runLegacyWorkspaceSupervisorAction("start"');
    expect(handlers).toContain('runLegacyWorkspaceSupervisorAction("stop"');
    expect(handlers).not.toContain("startWorkspaceSupervisor");
    expect(handlers).not.toContain("stopWorkspaceSupervisor");

    expect(preload).toMatch(
      /workspaceSupervisorStart:\s*\([\s\S]*?rawUrl\?: string \| null,[\s\S]*?\)[\s\S]*?ipcRenderer\.invoke\(\s*"workspace-supervisor-start",\s*rawUrl\s*\)/,
    );
    expect(preload).toMatch(
      /workspaceSupervisorStop:\s*\([\s\S]*?rawUrl\?: string \| null,[\s\S]*?\)[\s\S]*?ipcRenderer\.invoke\(\s*"workspace-supervisor-stop",\s*rawUrl\s*\)/,
    );
    expect(preload).not.toMatch(
      /workspaceSupervisorStart:[\s\S]{0,240}(port|command|args)/,
    );
  });

  it("recovers only inspect/status/start IPC from persisted authority", () => {
    const main = readFileSync(join(ROOT, "src", "main", "index.ts"), "utf8");

    for (const action of ["inspect", "status", "start"] as const) {
      const start = main.indexOf(`"workspace-lifecycle-${action}"`);
      const nextHandler = main.indexOf("ipcMain.handle(", start + 1);
      const handler = main.slice(start, nextHandler);
      expect(handler).toContain("recoverWorkspaceLifecycleFromAuthority");
      expect(handler).toContain(`"${action}"`);
    }

    for (const action of ["adopt", "stop", "restart"] as const) {
      const start = main.indexOf(`"workspace-lifecycle-${action}"`);
      const nextHandler =
        action === "restart"
          ? main.indexOf("// Workspace read-only", start + 1)
          : main.indexOf("ipcMain.handle(", start + 1);
      const handler = main.slice(start, nextHandler);
      expect(handler).not.toContain("recoverWorkspaceLifecycleFromAuthority");
    }
  });

  it("leaves authority persistence to successfully completed IPC actions", () => {
    const main = readFileSync(join(ROOT, "src", "main", "index.ts"), "utf8");
    const start = main.indexOf("async function withWorkspaceLifecycleManifest");
    const end = main.indexOf("const rendererFileReadRoots", start);
    const helper = main.slice(start, end);
    const compatibilityCheck = helper.indexOf("if (!compatible)");
    const actionCall = helper.indexOf("action(liveManifest, base)");

    expect(compatibilityCheck).toBeGreaterThanOrEqual(0);
    expect(helper).not.toContain("persistWorkspaceLifecycleAuthority");
    expect(helper).toContain(
      "isWorkspaceLifecycleOfflineRecoveryEligible(probe)",
    );
    expect(actionCall).toBeGreaterThan(compatibilityCheck);
  });

  it("marks only live, verified IPC lifecycle calls as authority sources", () => {
    const main = readFileSync(join(ROOT, "src", "main", "index.ts"), "utf8");
    for (const action of [
      "inspect",
      "adopt",
      "status",
      "start",
      "stop",
      "restart",
    ]) {
      const start = main.indexOf(`"workspace-lifecycle-${action}"`);
      const end =
        action === "restart"
          ? main.indexOf("// Workspace read-only", start + 1)
          : main.indexOf("ipcMain.handle(", start + 1);
      expect(main.slice(start, end)).toContain('manifestSource: "live"');
    }
  });
});

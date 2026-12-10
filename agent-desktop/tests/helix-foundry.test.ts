// Helix Foundry adapter — Phase 1 (read-only) contract tests.
//
// What these tests are for: the adapter's whole job is to be *honest* about
// a stack it does not own. Every case below is a state the operator will
// actually hit, and the assertion in each is that we say the true thing
// rather than throwing, guessing, or reporting a foreign app as ours.
//
// The load-bearing case is "does not mistake a foreign app on :3000 for
// Foundry". Measured 2026-11-02: open-webui held 0.0.0.0:3000 and answered
// HTTP 200 for both `Host: localhost:3000` and `Host: 127.0.0.1:3000`, so
// any HTTP/Host probe would have reported a false positive.
//
// `child_process` is mocked: this is a unit test of the decision logic, and
// the real path spawns Docker (slow, and absent in CI).
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { beforeEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const configBlocks = vi.hoisted(() => ({
  readAppBlock: vi.fn(),
  writeAppBlock: vi.fn(),
}));

vi.mock("../src/main/managed-apps/config-blocks", () => configBlocks);

import {
  inspectFoundry,
  resolveFoundryReadConnection,
  startFoundry,
  stopFoundry,
  readSiteToken,
  foundryGet,
  foundryWhoami,
  foundryListOntologies,
  foundryConnectorKinds,
  FOUNDRY_COMPOSE_PROJECT,
  FOUNDRY_API_PORT,
  FOUNDRY_SITE_IMAGE,
  type DockerRunner,
  type FoundryDiscovery,
} from "../src/main/helix-foundry";
import { createHelixFoundryApp } from "../src/main/managed-apps/helix-foundry";

const STANDALONE_PROJECT = "cubecloud-foundry";
const JOINED_PROJECT = "cubecloud-stack";

/** One `docker ps --format {{json .}}` row. */
function psRow(
  service: string,
  image: string,
  state = "running",
  project = STANDALONE_PROJECT,
  ports = "",
) {
  return JSON.stringify({
    ID: `id-${service}`,
    Names: `${project}-${service}-1`,
    Image: image,
    State: state,
    Status: state === "running" ? "Up 2 minutes (healthy)" : "Exited (0) 5 minutes ago",
    Ports: ports,
    Labels: `com.docker.compose.project=${project},com.docker.compose.service=${service}`,
  });
}

/** A runner that answers `docker ps` with the given rows, or rejects. */
function fakeDocker(stdout: string, error?: unknown): DockerRunner {
  return async () => {
    if (error) throw error;
    return stdout;
  };
}

function fakeDockerProjects(rowsByProject: Record<string, string>): DockerRunner {
  return async (args) => {
    const prefix = "label=com.docker.compose.project=";
    const filter = args.find((arg) => arg.startsWith(prefix));
    return filter ? rowsByProject[filter.slice(prefix.length)] ?? "" : "";
  };
}

function runningDiscovery(
  overrides: Partial<FoundryDiscovery> = {},
): FoundryDiscovery {
  return {
    deployment: "standalone",
    siteUrl: "http://localhost:3000",
    apiUrl: "http://127.0.0.1:18081",
    canStart: false,
    canStop: true,
    canOpen: true,
    knownProjects: [STANDALONE_PROJECT],
    state: "running",
    project: STANDALONE_PROJECT,
    containers: [
      {
        service: "site",
        image: FOUNDRY_SITE_IMAGE,
        state: "running",
        status: "Up 2 minutes (healthy)",
      },
    ],
    imagePinned: true,
    detail: "Running",
    error: null,
    scannedAt: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

const dockerMissing = () =>
  Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" });

beforeEach(() => {
  configBlocks.readAppBlock.mockReset();
  configBlocks.readAppBlock.mockReturnValue(null);
  configBlocks.writeAppBlock.mockReset();
});

describe("inspectFoundry — Docker is the source of truth", () => {
  it("reports no-docker, and does not throw, when docker is not installed", async () => {
    const runner = fakeDocker("", Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" }));
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("no-docker");
    expect(found.error).toBe("docker-missing");
    expect(found.containers).toEqual([]);
  });

  it("reports no-docker when the daemon is unreachable", async () => {
    const runner = fakeDocker("", Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("no-docker");
    expect(found.error).toBe("docker-unreachable");
  });

  it("reports stopped when the project has no containers", async () => {
    const runner = fakeDocker("");
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("stopped");
    expect(found.canStart).toBe(true);
    expect(found.error).toBeNull();
  });

  it("selects a running standalone project", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow("site", FOUNDRY_SITE_IMAGE),
    });
    const found = await inspectFoundry(runner);
    expect(found.deployment).toBe("standalone");
  });

  it("recovers loopback site and API URLs from published ports", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: [
        psRow(
          "site",
          FOUNDRY_SITE_IMAGE,
          "running",
          STANDALONE_PROJECT,
          "0.0.0.0:3901->3000/tcp, 127.0.0.1:3900->3000/tcp",
        ),
        psRow(
          "pod",
          "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a",
          "running",
          STANDALONE_PROJECT,
          "127.0.0.1:18082->8081/tcp",
        ),
      ].join("\n"),
    });

    const found = await inspectFoundry(runner);

    expect(found.siteUrl).toBe("http://localhost:3900");
    expect(found.apiUrl).toBe("http://127.0.0.1:18082");
    expect(found.canOpen).toBe(true);
    expect(configBlocks.writeAppBlock).not.toHaveBeenCalled();
  });

  it("does not invent an API URL when Docker did not publish the matching port", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: [
        psRow("site", FOUNDRY_SITE_IMAGE),
        psRow(
          "pod",
          "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a",
          "running",
          STANDALONE_PROJECT,
          "0.0.0.0:18081->8081/tcp",
        ),
      ].join("\n"),
    });

    const found = await inspectFoundry(runner);

    expect(found.state).toBe("running");
    expect(found.apiUrl).toBeNull();
  });

  it("uses only a loopback site binding and otherwise falls back to the saved port", async () => {
    configBlocks.readAppBlock.mockReturnValue({ sitePort: 3902 });
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "running",
        STANDALONE_PROJECT,
        "0.0.0.0:3900->3000/tcp",
      ),
    });

    const found = await inspectFoundry(runner);

    expect(found.siteUrl).toBe("http://localhost:3902");
    expect(configBlocks.writeAppBlock).not.toHaveBeenCalled();
  });

  it("selects a running joined project", async () => {
    const runner = fakeDockerProjects({
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "running",
        JOINED_PROJECT,
      ),
    });
    const found = await inspectFoundry(runner);
    expect(found.project).toBe(JOINED_PROJECT);
    expect(found.deployment).toBe("joined");
    expect(found.apiUrl).toBeNull();
  });

  it("selects a running standalone project despite stopped joined residue", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow("site", FOUNDRY_SITE_IMAGE),
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "exited",
        JOINED_PROJECT,
      ),
    });
    const found = await inspectFoundry(runner);

    expect(found.deployment).toBe("standalone");
    expect(found.project).toBe(STANDALONE_PROJECT);
    expect(found.knownProjects).toEqual([
      STANDALONE_PROJECT,
      JOINED_PROJECT,
    ]);
  });

  it("selects a running joined project despite stopped standalone residue", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow("site", FOUNDRY_SITE_IMAGE, "exited"),
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "running",
        JOINED_PROJECT,
      ),
    });
    const found = await inspectFoundry(runner);

    expect(found.deployment).toBe("joined");
    expect(found.project).toBe(JOINED_PROJECT);
    expect(found.knownProjects).toEqual([
      STANDALONE_PROJECT,
      JOINED_PROJECT,
    ]);
  });

  it("reports two running projects as a conflict with lifecycle disabled", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow("site", FOUNDRY_SITE_IMAGE),
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "running",
        JOINED_PROJECT,
      ),
    });
    const found = await inspectFoundry(runner);

    expect(found.deployment).toBe("conflict");
    expect(found.canStart).toBe(false);
    expect(found.canStop).toBe(false);
    expect(found.canOpen).toBe(false);
    expect(found.knownProjects).toEqual([
      STANDALONE_PROJECT,
      JOINED_PROJECT,
    ]);
  });

  it("does not turn stopped project residue into a conflict", async () => {
    const runner = fakeDockerProjects({
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "exited",
        JOINED_PROJECT,
      ),
    });
    const found = await inspectFoundry(runner);

    expect(found.deployment).toBe("none");
    expect(found.state).toBe("stopped");
    expect(found.knownProjects).toEqual([JOINED_PROJECT]);
    expect(found.canStart).toBe(false);
  });

  it("keeps Start available for standalone when both projects are stopped", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "exited",
      ),
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "exited",
        JOINED_PROJECT,
      ),
    });
    const found = await inspectFoundry(runner);

    expect(found.state).toBe("stopped");
    expect(found.project).toBe(STANDALONE_PROJECT);
    expect(found.knownProjects).toEqual([
      STANDALONE_PROJECT,
      JOINED_PROJECT,
    ]);
    expect(found.canStart).toBe(true);
  });

  it("falls back to joined readiness when Docker is unavailable", async () => {
    const savedSiteUrl = process.env.FOUNDRY_SITE_URL;
    process.env.FOUNDRY_SITE_URL = "http://127.0.0.1:3900";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 200 })),
    );
    try {
      const found = await inspectFoundry(fakeDocker("", dockerMissing()));

      expect(found.deployment).toBe("joined");
      expect(found.project).toBe(JOINED_PROJECT);
      expect(found.state).toBe("running");
      expect(found.siteUrl).toBe("http://localhost:3900");
      expect(found.canStart).toBe(false);
      expect(found.canStop).toBe(false);
      expect(found.canOpen).toBe(true);
      expect(found.apiUrl).toBe(`http://127.0.0.1:${FOUNDRY_API_PORT}`);
    } finally {
      vi.unstubAllGlobals();
      if (savedSiteUrl === undefined) delete process.env.FOUNDRY_SITE_URL;
      else process.env.FOUNDRY_SITE_URL = savedSiteUrl;
    }
  });

  it("ignores containers belonging to other compose projects", async () => {
    // This is the exact false-positive guard: a foreign stack on the same
    // port must never be adopted as ours.
    const runner = fakeDocker(
      [
        JSON.stringify({
          Image: "ghcr.io/open-webui/open-webui:main",
          State: "running",
          Labels: "com.docker.compose.project=some-other-project,com.docker.compose.service=web",
        }),
      ].join("\n"),
    );
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("stopped");
    expect(found.containers).toEqual([]);
  });

  it("reports running and pinned when the site runs the pinned image", async () => {
    const runner = fakeDocker(
      [
        psRow("site", FOUNDRY_SITE_IMAGE),
        psRow("foundry", "ghcr.io/helixdb/foundry:0.1.9@sha256:9d916ccc8bc1bfb4ec5cc8db4d8052c9374592e124b9161db400baec569e5e3f"),
        psRow("mysql", "mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b"),
        psRow("init-secrets", "ghcr.io/helixdb/foundry:0.1.9@sha256:9d916ccc8bc1bfb4ec5cc8db4d8052c9374592e124b9161db400baec569e5e3f", "exited"),
      ].join("\n"),
    );
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("running");
    expect(found.imagePinned).toBe(true);
    expect(found.error).toBeNull();
    expect(found.containers.map((c) => c.service)).toEqual([
      "foundry",
      "init-secrets",
      "mysql",
      "site",
    ]);
    expect(found.detail).toContain("site image pinned");
  });

  it("flags a running site on an unpinned image instead of trusting it", async () => {
    const runner = fakeDocker([psRow("site", "ghcr.io/helixdb/foundry-site:0.1.10")].join("\n"));
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("running");
    expect(found.imagePinned).toBe(false);
    expect(found.error).toBe("image-not-pinned");
    expect(found.detail).toContain("not the pinned one");
  });

  it("recognises the full `name:tag@sha256:` form that --no-trunc reports", async () => {
    // This is the shape `docker ps -a --no-trunc --format {{json .}}` actually
    // returns, measured 2026-11-02. An earlier version of this adapter compared
    // the tag-only `docker ps` form against the pinned constant and therefore
    // reported every real, correctly-pinned stack as unpinned.
    const runner = fakeDocker(psRow("site", FOUNDRY_SITE_IMAGE));
    const found = await inspectFoundry(runner);
    expect(found.imagePinned).toBe(true);
    expect(found.error).toBeNull();
  });

  it("recognises the bare `sha256:` digest form", async () => {
    const digest = FOUNDRY_SITE_IMAGE.split("@")[1]!;
    const runner = fakeDocker(psRow("site", digest));
    const found = await inspectFoundry(runner);
    expect(found.imagePinned).toBe(true);
  });

  it("treats a tag-only reference as unpinned, because it is unresolved", async () => {
    const { extractDigest } = await import("../src/main/helix-foundry");
    expect(extractDigest("ghcr.io/helixdb/foundry-site:0.1.10")).toBeNull();
    expect(extractDigest(FOUNDRY_SITE_IMAGE)).toBe(
      "a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea",
    );
  });

  it("survives malformed docker output without inventing containers", async () => {
    const runner = fakeDocker(
      [
        "not json at all",
        '{"Image":"partial',
        psRow("site", FOUNDRY_SITE_IMAGE),
      ].join("\n"),
    );
    const found = await inspectFoundry(runner);
    expect(found.containers).toHaveLength(1);
    expect(found.containers?.[0]?.service).toBe("site");
  });
});

describe("createHelixFoundryApp — contract conformance", () => {
  it("declares only what it can honour (rule 1: capability-honest)", async () => {
    const runner = fakeDocker(psRow("site", FOUNDRY_SITE_IMAGE));
    const app = createHelixFoundryApp(runner);
    expect(app.id).toBe("helix-foundry");
    expect(app.mode).toBe("fabric-attach");
    const health = await app.health();
    // Phase 1 shipped inventory only; Phase 2 added lifecycle. Both are real.
    expect(health.capabilities).toEqual(["inventory"]);
  });

  it("still refuses config and governance — nothing writes operator settings", () => {
    const runner = fakeDocker("");
    const app = createHelixFoundryApp(runner);
    expect(app.lifecycle()).toBeNull();
    expect(app.configSchema()).toBeNull();
    expect(app.governance()).toBeNull();
  });

  it("maps a pinned running stack to found", async () => {
    const runner = fakeDocker(psRow("site", FOUNDRY_SITE_IMAGE));
    const app = createHelixFoundryApp(runner);
    const discovery = await app.discover();
    expect(discovery.state).toBe("found");
  });

  it("maps a running-but-unpinned stack to auth-required, not found", async () => {
    const runner = fakeDocker(psRow("site", "ghcr.io/helixdb/foundry-site:0.1.10"));
    const app = createHelixFoundryApp(runner);
    const discovery = await app.discover();
    expect(discovery.state).toBe("auth-required");
  });

  it("does not claim a dual-running conflict is found or healthy", async () => {
    const runner = fakeDockerProjects({
      [STANDALONE_PROJECT]: psRow("site", FOUNDRY_SITE_IMAGE),
      [JOINED_PROJECT]: psRow(
        "site",
        FOUNDRY_SITE_IMAGE,
        "running",
        JOINED_PROJECT,
      ),
    });
    const app = createHelixFoundryApp(runner);

    const [discovery, health, inventory] = await Promise.all([
      app.discover(),
      app.health(),
      app.inventory(),
    ]);

    expect(discovery.state).toBe("auth-required");
    expect(health.ok).toBe(false);
    expect(inventory.ok).toBe(false);
    expect(inventory.error).toBe("deployment-conflict");
    expect(app.lifecycle()).toBeNull();
  });

  it("maps an absent stack to not-found", async () => {
    const runner = fakeDocker("");
    const app = createHelixFoundryApp(runner);
    const discovery = await app.discover();
    expect(discovery.state).toBe("not-found");
  });

  it("never throws out of a public method, even when docker explodes", async () => {
    const runner = fakeDocker("", new Error("unexpected catastrophic failure"));
    const app = createHelixFoundryApp(runner);
    await expect(app.discover()).resolves.toBeTruthy();
    await expect(app.health()).resolves.toBeTruthy();
    await expect(app.inventory()).resolves.toBeTruthy();
  });

  it("reports inventory.ok false with a reason when the stack is absent", async () => {
    const runner = fakeDocker("");
    const app = createHelixFoundryApp(runner);
    const inventory = await app.inventory();
    expect(inventory.ok).toBe(false);
    expect(inventory.error).toBeTruthy();
  });
});

describe("pinned identity constants", () => {
  it("names the compose project the compose file declares", () => {
    expect(FOUNDRY_COMPOSE_PROJECT).toBe("cubecloud-foundry");
  });

  it("pins the site image by digest, not by tag alone", () => {
    expect(FOUNDRY_SITE_IMAGE).toContain("@sha256:");
  });
});

describe("joined Foundry release settings", () => {
  it("keeps the joined Foundry release local-first", () => {
    const compose = readFileSync(
      join(__dirname, "..", "..", "compose.stack.yaml"),
      "utf8",
    );

    expect(compose).toContain("FOUNDRY_TELEMETRY: ${FOUNDRY_TELEMETRY:-off}");
    expect(compose).toContain('HELIX_TELEMETRY_LEVEL: "off"');
    expect(compose).toContain('HELIX_GRPC_ADDR: "127.0.0.1:8089"');
    expect(compose).not.toContain("GH_TOKEN: ${GH_TOKEN:-}");
    expect(compose).not.toContain("GITHUB_TOKEN: ${GITHUB_TOKEN:-}");
  });
});

describe("compose lifecycle — operator-driven, never destructive", () => {
  // Rule 4 forbids a `fabric-attach` adapter from exposing a lifecycle, so the
  // compose verbs are exercised directly. They are what a future local-spawn
  // variant would call.
  const COMPOSE = "C:/fake/resources/foundry/compose.yaml";

  it("issues `up -d --wait`, passes the port, and never a destructive verb", async () => {
    const calls: Array<{ args: string[]; env?: Record<string, string> }> = [];
    const runner: DockerRunner = async (args, env) => {
      calls.push({ args, env });
      return "";
    };
    const outcome = await startFoundry({ runner, port: 3001, composeFile: COMPOSE });
    expect(outcome.ok).toBe(true);

    const flat = calls.map((c) => c.args.join(" ")).join("\n");
    expect(flat).toContain("compose");
    expect(flat).toContain(" up ");
    expect(flat).toContain("--wait");
    expect(flat).toContain("--pull missing");
    expect(flat).toContain(COMPOSE);
    // `down` — and especially `down -v` — deletes the secrets volume and with
    // it every stored connector credential. It must never be issued.
    expect(flat).not.toMatch(/\bdown\b/);
    expect(flat).not.toContain(" -v");
    // Probing a port without telling compose starts the site on the default
    // while the UI reports the probed one.
    expect(calls[0]!.env?.FOUNDRY_PORT).toBe("3001");
    expect(configBlocks.writeAppBlock).toHaveBeenCalledWith("helixFoundry", {
      sitePort: 3001,
    });
  });

  it("starts from the packaged app.asar.unpacked compose path without an override", async () => {
    const resourcesRoot = mkdtempSync(
      join(os.tmpdir(), "cubecloud-foundry-resources-"),
    );
    const composeFile = join(
      resourcesRoot,
      "app.asar.unpacked",
      "resources",
      "foundry",
      "compose.yaml",
    );
    mkdirSync(join(resourcesRoot, "app.asar.unpacked", "resources", "foundry"), {
      recursive: true,
    });
    writeFileSync(composeFile, "name: cubecloud-foundry\n");

    const savedCwd = process.cwd();
    const savedEnv = process.env.CUBECLOUD_FOUNDRY_COMPOSE;
    const savedResources = process.resourcesPath;
    const calls: string[][] = [];
    const runner: DockerRunner = async (args) => {
      calls.push(args);
      return "";
    };
    process.chdir(resourcesRoot);
    delete process.env.CUBECLOUD_FOUNDRY_COMPOSE;
    Object.defineProperty(process, "resourcesPath", {
      value: resourcesRoot,
      configurable: true,
    });

    try {
      const outcome = await startFoundry({ runner, port: 3001 });

      expect(outcome.ok).toBe(true);
      const args = calls[0]!;
      expect(args[args.indexOf("-f") + 1]).toBe(composeFile);
    } finally {
      process.chdir(savedCwd);
      if (savedEnv === undefined) delete process.env.CUBECLOUD_FOUNDRY_COMPOSE;
      else process.env.CUBECLOUD_FOUNDRY_COMPOSE = savedEnv;
      Object.defineProperty(process, "resourcesPath", {
        value: savedResources,
        configurable: true,
      });
      rmSync(resourcesRoot, { recursive: true, force: true });
    }
  });

  it("stops with `compose stop`, which keeps volumes and credentials", async () => {
    const calls: string[][] = [];
    const runner: DockerRunner = async (args) => {
      calls.push(args);
      return "";
    };
    const outcome = await stopFoundry(runner, COMPOSE);
    expect(outcome.ok).toBe(true);
    const flat = calls[0]!.join(" ");
    expect(flat).toContain(" stop");
    expect(flat).not.toMatch(/\bdown\b/);
  });

  it("reports a pull failure as image-pull-failed rather than a generic error", async () => {
    const runner: DockerRunner = async () => {
      throw new Error("manifest unknown: failed to resolve reference");
    };
    const outcome = await startFoundry({ runner, port: 3001, composeFile: COMPOSE });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("image-pull-failed");
  });

  it("surfaces an honest error class when compose itself fails", async () => {
    const runner: DockerRunner = async () => {
      throw new Error("no such service: site");
    };
    const outcome = await startFoundry({ runner, port: 3001, composeFile: COMPOSE });
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBe("compose-up-failed");
  });

  it("gives compose a budget large enough for a cold pull", async () => {
    // A warm start measured ~36-46 s and a cold pull takes minutes. The
    // 8 s fast-query timeout killed `up --wait` and reported a timeout as a
    // failed start — measured 2026-11-02.
    const seen: Array<number | undefined> = [];
    const runner: DockerRunner = async (_args, _env, timeoutMs) => {
      seen.push(timeoutMs);
      return "";
    };
    await startFoundry({ runner, port: 3001, composeFile: "C:/fake/compose.yaml" });
    expect(seen[0]).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it("refuses honestly when no compose file can be found", async () => {
    const runner: DockerRunner = async () => "";
    // Discovery (no explicit override) is what has to fail. Point cwd at a
    // directory with no `resources/foundry/compose.yaml`, and clear the env
    // override, so this exercises the real "nothing to run" path rather than
    // an explicitly-supplied path that is honoured as-is.
    const savedCwd = process.cwd();
    const savedEnv = process.env.CUBECLOUD_FOUNDRY_COMPOSE;
    const savedResources = process.resourcesPath;
    process.chdir(os.tmpdir());
    delete process.env.CUBECLOUD_FOUNDRY_COMPOSE;
    // `process.resourcesPath` only exists under Electron.
    Object.defineProperty(process, "resourcesPath", {
      value: undefined,
      configurable: true,
    });
    try {
      const outcome = await startFoundry({ runner, port: 3001 });
      expect(outcome.ok).toBe(false);
      expect(outcome.error).toBe("compose-file-missing");
    } finally {
      process.chdir(savedCwd);
      if (savedEnv === undefined) delete process.env.CUBECLOUD_FOUNDRY_COMPOSE;
      else process.env.CUBECLOUD_FOUNDRY_COMPOSE = savedEnv;
      Object.defineProperty(process, "resourcesPath", {
        value: savedResources,
        configurable: true,
      });
    }
  });
});

describe("regressions found by running the real stack (2026-11-02)", () => {
  it("reports a stopped project as stopped even though `ps -a` still lists rows", async () => {
    // `docker ps -a` includes stopped containers, so row presence must not
    // imply the stack is up. A stopped stack reported "running" before this.
    const runner = fakeDocker(
      psRow("site", FOUNDRY_SITE_IMAGE, "exited") + "\n" + psRow("mysql", "mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b", "exited"),
    );
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("stopped");
    expect(found.containers).toHaveLength(2);
    expect(found.imagePinned).toBe(true);
    expect(found.canStart).toBe(true);
  });

  it("maps a stopped project to not-found through the adapter", async () => {
    const runner = fakeDocker(psRow("site", FOUNDRY_SITE_IMAGE, "exited"));
    const discovery = await createHelixFoundryApp(runner).discover();
    expect(discovery.state).toBe("not-found");
  });
});

describe("port selection", () => {
  it("finds a free loopback port within the probed range", async () => {
    const { findFreePort } = await import("../src/main/helix-foundry");
    const port = await findFreePort(34500, 5);
    expect(port).not.toBeNull();
    expect(port!).toBeGreaterThanOrEqual(34500);
    expect(port!).toBeLessThan(34505);
  });

  it("returns null rather than spinning when every port in range is taken", async () => {
    const { findFreePort } = await import("../src/main/helix-foundry");
    const { createServer } = await import("net");
    const held = createServer();
    await new Promise<void>((r) => held.listen(34600, "127.0.0.1", r));
    try {
      expect(await findFreePort(34600, 1)).toBeNull();
    } finally {
      await new Promise<void>((r) => held.close(() => r()));
    }
  });
});

describe("data access — the REST read path", () => {
  const TOKEN = "x".repeat(64);

  const fakeFetch = (status: number, body: unknown) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

  it("resolves the discovered port and reads the token for that exact project", async () => {
    const runner = vi.fn<DockerRunner>(async (args) => {
      expect(args).toEqual([
        "exec",
        "cubecloud-stack-site-1",
        "cat",
        "/secrets/site-token",
      ]);
      return `${TOKEN}\n`;
    });
    const connection = await resolveFoundryReadConnection({
      runner,
      discovery: runningDiscovery({
        deployment: "joined",
        project: JOINED_PROJECT,
        apiUrl: "http://127.0.0.1:18082",
      }),
    });

    expect(connection).toMatchObject({
      ok: true,
      token: TOKEN,
      port: 18082,
    });
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it("uses the custom published port for every managed inventory read", async () => {
    const runner = vi.fn<DockerRunner>(async (args) => {
      if (args[0] === "ps") {
        const filter = args.find((arg) =>
          arg.startsWith("label=com.docker.compose.project="),
        );
        const project = filter?.slice(
          "label=com.docker.compose.project=".length,
        );
        if (project !== STANDALONE_PROJECT) return "";
        return [
          psRow("site", FOUNDRY_SITE_IMAGE),
          psRow(
            "pod",
            "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a",
            "running",
            STANDALONE_PROJECT,
            "127.0.0.1:18082->8081/tcp",
          ),
        ].join("\n");
      }
      expect(args).toContain("cubecloud-foundry-site-1");
      return `${TOKEN}\n`;
    });
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        seen.push(url);
        if (url.endsWith("/v1/whoami")) {
          return new Response(
            JSON.stringify({
              user: { email: "owner@localhost" },
              workspaces: [{ workspaceId: "ws-1", role: "OWNER" }],
            }),
            { status: 200 },
          );
        }
        if (url.includes("/foundry/ontologies")) {
          return new Response(
            JSON.stringify({ ontologies: [], nextPageToken: "" }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ kinds: [] }), { status: 200 });
      }),
    );

    try {
      const inventory = await createHelixFoundryApp(runner).inventory();

      expect(inventory.ok).toBe(true);
      expect(seen).toHaveLength(3);
      expect(seen.every((url) => url.startsWith("http://127.0.0.1:18082/"))).toBe(
        true,
      );
      expect(seen.some((url) => url.includes(":18081/"))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses a missing API URL before reading a token or API", async () => {
    const runner = vi.fn<DockerRunner>(async () => `${TOKEN}\n`);
    const fetchImpl = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchImpl);

    try {
      const connection = await resolveFoundryReadConnection({
        runner,
        discovery: runningDiscovery({ apiUrl: null }),
      });

      expect(connection).toMatchObject({ ok: false, error: "no-api-url" });
      expect(runner).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["conflict", runningDiscovery({ deployment: "conflict" })],
    [
      "unpinned",
      runningDiscovery({
        imagePinned: false,
        error: "image-not-pinned",
      }),
    ],
    ["stopped", runningDiscovery({ state: "stopped" })],
  ])("fails closed for %s discovery", async (_name, discovery) => {
    const runner = vi.fn<DockerRunner>(async () => `${TOKEN}\n`);

    const connection = await resolveFoundryReadConnection({
      runner,
      discovery,
    });

    expect(connection.ok).toBe(false);
    expect(runner).not.toHaveBeenCalled();
  });

  it.each([
    "https://127.0.0.1:18082",
    "http://127.0.0.2:18082",
    "http://example.com:18082",
    "http://127.0.0.1:18082/unexpected-path",
    "http://user@127.0.0.1:18082",
  ])("rejects an untrusted discovered API URL: %s", async (apiUrl) => {
    const runner = vi.fn<DockerRunner>(async () => `${TOKEN}\n`);

    const connection = await resolveFoundryReadConnection({
      runner,
      discovery: runningDiscovery({ apiUrl }),
    });

    expect(connection).toMatchObject({
      ok: false,
      error: "invalid-api-url",
    });
    expect(runner).not.toHaveBeenCalled();
  });

  it("refuses a token shorter than the 32-byte minimum", async () => {
    const runner: DockerRunner = async () => "short\n";
    expect(await readSiteToken(runner, STANDALONE_PROJECT)).toBeNull();
  });

  it("reads the standalone token from the standalone site container", async () => {
    const runner: DockerRunner = async (args) => {
      // It must read the site container's own mount, not a new volume.
      expect(args).toContain("cubecloud-foundry-site-1");
      expect(args).toContain("/secrets/site-token");
      return `${TOKEN}\n`;
    };
    expect(await readSiteToken(runner, STANDALONE_PROJECT)).toBe(TOKEN);
  });

  it("reads the joined token from the joined site container", async () => {
    const runner: DockerRunner = async (args) => {
      expect(args).toContain("cubecloud-stack-site-1");
      expect(args).toContain("/secrets/site-token");
      return `${TOKEN}\n`;
    };
    expect(await readSiteToken(runner, JOINED_PROJECT)).toBe(TOKEN);
  });

  it("discovers the active project before reading its token", async () => {
    const runner: DockerRunner = async (args) => {
      if (args[0] === "ps") {
        const prefix = "label=com.docker.compose.project=";
        const filter = args.find((arg) => arg.startsWith(prefix));
        const project = filter?.slice(prefix.length);
        return project === JOINED_PROJECT
          ? psRow("site", FOUNDRY_SITE_IMAGE, "running", JOINED_PROJECT)
          : "";
      }
      expect(args).toContain("cubecloud-stack-site-1");
      return `${TOKEN}\n`;
    };

    expect(await readSiteToken(runner)).toBe(TOKEN);
  });

  it("gives FOUNDRY_TOKEN_FILE precedence without calling Docker", async () => {
    const tokenFile = join(__dirname, "helix-foundry.test.ts");
    const saved = process.env.FOUNDRY_TOKEN_FILE;
    process.env.FOUNDRY_TOKEN_FILE = tokenFile;
    const runner = vi.fn<DockerRunner>();
    try {
      expect(await readSiteToken(runner, JOINED_PROJECT)).toBe(
        readFileSync(tokenFile, "utf-8").trim(),
      );
      expect(runner).not.toHaveBeenCalled();
    } finally {
      if (saved === undefined) delete process.env.FOUNDRY_TOKEN_FILE;
      else process.env.FOUNDRY_TOKEN_FILE = saved;
    }
  });

  it("does not use a joined token file for the standalone project", async () => {
    const tokenFile = join(__dirname, "helix-foundry.test.ts");
    const saved = process.env.FOUNDRY_TOKEN_FILE;
    process.env.FOUNDRY_TOKEN_FILE = tokenFile;
    const runner = vi.fn<DockerRunner>(async (args) => {
      expect(args).toContain("cubecloud-foundry-site-1");
      return `${TOKEN}\n`;
    });
    try {
      expect(await readSiteToken(runner, STANDALONE_PROJECT)).toBe(TOKEN);
      expect(runner).toHaveBeenCalledTimes(1);
    } finally {
      if (saved === undefined) delete process.env.FOUNDRY_TOKEN_FILE;
      else process.env.FOUNDRY_TOKEN_FILE = saved;
    }
  });

  it("never throws when the container cannot be read", async () => {
    const runner: DockerRunner = async () => {
      throw new Error("no such container");
    };
    expect(await readSiteToken(runner, STANDALONE_PROJECT)).toBeNull();
  });

  it("maps a 401 to `unauthenticated`, not a generic failure", async () => {
    const res = await foundryGet<unknown>("/v1/whoami", {
      token: TOKEN,
      fetchImpl: fakeFetch(401, {}),
    });
    expect(res).toEqual({ ok: false, error: "unauthenticated" });
  });

  it("maps a transport failure to `unreachable`", async () => {
    const res = await foundryGet<unknown>("/v1/whoami", {
      token: TOKEN,
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    expect(res).toEqual({ ok: false, error: "unreachable" });
  });

  it("parses whoami into the owner and their workspaces", async () => {
    const res = await foundryWhoami(TOKEN, {
      fetchImpl: fakeFetch(200, {
        user: { email: "owner@localhost" },
        workspaces: [{ workspaceId: "ws-1", role: "WORKSPACE_ROLE_OWNER" }],
      }),
    });
    expect(res).toEqual({
      ok: true,
      owner: "owner@localhost",
      workspaces: [{ workspaceId: "ws-1", role: "WORKSPACE_ROLE_OWNER" }],
    });
  });

  it("treats an empty ontology list as a valid answer, not an error", async () => {
    const res = await foundryListOntologies(TOKEN, "ws-1", {
      fetchImpl: fakeFetch(200, { ontologies: [], nextPageToken: "" }),
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.ontologies).toEqual([]);
  });

  it("encodes the workspace id into the path", async () => {
    let seen = "";
    const impl = (async (url: string) => {
      seen = String(url);
      return new Response(JSON.stringify({ kinds: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await foundryConnectorKinds(TOKEN, "ws/../evil", { fetchImpl: impl });
    expect(seen).toContain(encodeURIComponent("ws/../evil"));
    expect(seen).not.toContain("ws/../evil/");
  });
});

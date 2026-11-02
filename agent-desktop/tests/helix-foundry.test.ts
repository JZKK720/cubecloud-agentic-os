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

import { describe, expect, it } from "vitest";
import {
  inspectFoundry,
  FOUNDRY_COMPOSE_PROJECT,
  FOUNDRY_SITE_IMAGE,
  type DockerRunner,
} from "../src/main/helix-foundry";
import { createHelixFoundryApp } from "../src/main/managed-apps/helix-foundry";

/** One `docker ps --format {{json .}}` row. */
function psRow(service: string, image: string, state = "running") {
  return JSON.stringify({
    ID: `id-${service}`,
    Names: `${FOUNDRY_COMPOSE_PROJECT}-${service}-1`,
    Image: image,
    State: state,
    Status: state === "running" ? "Up 2 minutes (healthy)" : "Exited (0) 5 minutes ago",
    Labels: `com.docker.compose.project=${FOUNDRY_COMPOSE_PROJECT},com.docker.compose.service=${service}`,
  });
}

/** A runner that answers `docker ps` with the given rows, or rejects. */
function fakeDocker(stdout: string, error?: unknown): DockerRunner {
  return async () => {
    if (error) throw error;
    return stdout;
  };
}

const dockerMissing = () =>
  Object.assign(new Error("spawn docker ENOENT"), { code: "ENOENT" });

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
    expect(found.error).toBeNull();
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
        psRow("foundry", "ghcr.io/helixdb/foundry:0.1.1@sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3"),
        psRow("mysql", "mysql:8.0"),
        psRow("init-secrets", "ghcr.io/helixdb/foundry:0.1.1@sha256:c0c4c7e0d2e075ff57030806c161faf2e6f215d96e3e80a507283a560e5f47c3", "exited"),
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
    const runner = fakeDocker([psRow("site", "ghcr.io/helixdb/foundry-site:0.1.2")].join("\n"));
    const found = await inspectFoundry(runner);
    expect(found.state).toBe("running");
    expect(found.imagePinned).toBe(false);
    expect(found.error).toBe("image-not-pinned");
    expect(found.detail).toContain("not the pinned one");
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
  it("declares only the inventory capability (rule 1: capability-honest)", async () => {
    const runner = fakeDocker(psRow("site", FOUNDRY_SITE_IMAGE));
    const app = createHelixFoundryApp(runner);
    expect(app.id).toBe("helix-foundry");
    expect(app.mode).toBe("fabric-attach");
    const health = await app.health();
    expect(health.capabilities).toEqual(["inventory"]);
  });

  it("returns lifecycle/config/governance as null — Phase 1 writes nothing", () => {
    const app = createHelixFoundryApp(fakeDocker(""));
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
    const runner = fakeDocker(psRow("site", "ghcr.io/helixdb/foundry-site:0.1.2"));
    const app = createHelixFoundryApp(runner);
    const discovery = await app.discover();
    expect(discovery.state).toBe("auth-required");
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

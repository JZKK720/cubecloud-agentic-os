import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = join(__dirname, "..", "..");

const read = (relativePath: string): string =>
  readFileSync(join(repoRoot, relativePath), "utf8");

const consoleTagAndDigest =
  "sha-335a3c4@sha256:cc2491d5b9603e60c500d1584d54682b6a46e9c222617453ef0ab8996db7907c";

const exactPins = {
  console:
    "ghcr.io/jzkk720/cubecloud-console-backend:sha-335a3c4@sha256:cc2491d5b9603e60c500d1584d54682b6a46e9c222617453ef0ab8996db7907c",
  site:
    "ghcr.io/helixdb/foundry-site:0.1.10@sha256:a8867f5963d608fcfb54fdba9cf9ffe1437fe2923d08863d0dd8bf069aca3dea",
  foundry:
    "ghcr.io/helixdb/foundry:0.1.9@sha256:9d916ccc8bc1bfb4ec5cc8db4d8052c9374592e124b9161db400baec569e5e3f",
  agent:
    "ghcr.io/helixdb/ontology-agent:0.1.6@sha256:0265de731813903324ef805bb0c3d12c09d90b640af08cbef6025e094577191b",
  helix:
    "ghcr.io/helixdb/helixdb:v0.0.22@sha256:6fb507d4ae9ebd8bdcae0280a1ffb72fbd4a8614675b2a157bc8ec0bf538bfd0",
  storage:
    "chrislusf/seaweedfs:4.47@sha256:ce9e796f1fe6f06968f4c04bdaf8f678dad9c8acdfef3d244133d71bfa6bf882",
  mysql:
    "mysql:8.0.46@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b",
  pause:
    "registry.k8s.io/pause:3.10@sha256:ee6521f290b2168b6e0935a181d4cff9be1ac3f505666ef0e3c98fae8199917a",
  loki:
    "grafana/loki:3.2.0@sha256:882e30c20683a48a8b7ca123e6c19988980b4bd13d2ff221dfcbef0fdc631694",
  vector:
    "timberio/vector:0.43.1-alpine@sha256:3677b6007e24e88a6b2a42f51c25fda27b6579e7c3b704fb63c770e5be06cd1a",
  kiosk:
    "ghcr.io/jzkk720/cubecloud-console-kiosk:sha-0be2ce6@sha256:2806c2a851317aafcc511773d80116a288875a1d295df8bdffc02a58b553988e",
} as const;

describe("runtime image lock", () => {
  it("pins the console release in core and full modes", () => {
    const core = read("compose.console.yaml");
    const full = read("compose.stack.yaml");

    expect(core).toContain(`CONSOLE_IMAGE_TAG:-${consoleTagAndDigest}`);
    expect(full).toContain(`CONSOLE_IMAGE_TAG:-${consoleTagAndDigest}`);
    expect(core).not.toContain("CONSOLE_IMAGE_TAG:-edge");
    expect(full).not.toContain("CONSOLE_IMAGE_TAG:-edge");
  });

  it("pins the complete Foundry release in both Compose lanes", () => {
    for (const file of [
      "compose.stack.yaml",
      "agent-desktop/resources/foundry/compose.yaml",
    ]) {
      const text = read(file);
      for (const pin of [
        exactPins.site,
        exactPins.foundry,
        exactPins.agent,
        exactPins.helix,
        exactPins.storage,
        exactPins.mysql,
        exactPins.pause,
      ]) {
        expect(text, `${file} must contain ${pin}`).toContain(pin);
      }
    }
  });

  it("pins the observability overlay", () => {
    const text = read("compose.observability.yaml");
    expect(text).toContain(exactPins.loki);
    expect(text).toContain(exactPins.vector);
  });

  it("pins the edgeless kiosk image", () => {
    const text = read("compose.kiosk.yaml");
    const tagAndDigest = exactPins.kiosk.replace(
      "ghcr.io/jzkk720/cubecloud-console-kiosk:",
      "",
    );
    expect(text).toContain(`KIOSK_IMAGE_TAG:-${tagAndDigest}`);
    expect(text).not.toContain("KIOSK_IMAGE_TAG:-edge");
  });

  it("makes the desktop discovery identity match the site pin", () => {
    expect(read("agent-desktop/src/main/helix-foundry.ts")).toContain(
      exactPins.site,
    );
  });
});

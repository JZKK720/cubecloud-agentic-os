// Edgeless Chromium kiosk lane.
//
// The browser shell at :6770 is a normal web app, so an operator who wants a
// dedicated, chrome-free workstation view has to supply a browser themselves.
// This lane ships that browser: a small Debian image that runs Chromium in
// --app --kiosk mode under Xvfb, forwards 127.0.0.1:6770 to the console
// service on the stack network, and exposes the framebuffer over noVNC.
//
// These tests pin the properties that make it usable and safe:
//   - no browser chrome (--kiosk / --app, no toolbar flags)
//   - a separate Compose project (never a service in the stack project, whose
//     orchestrator asserts an exact service set) joining the stack network as
//     an external network
//   - the in-container forwarder exists so the kernel's origin gate keeps
//     seeing http://127.0.0.1:6770
//   - loopback binding of the noVNC port
//   - the console stays the authority: the kiosk holds no credentials
//   - the script refuses destructive volume deletion

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const requireCjs = createRequire(import.meta.url);
const repoRoot = join(__dirname, "..", "..");
const read = (relativePath: string): string =>
  readFileSync(join(repoRoot, relativePath), "utf8");

const kiosk = requireCjs(
  join(repoRoot, "scripts", "console-kiosk.cjs"),
) as {
  PROJECT: string;
  KIOSK_FILE: string;
  MODES: Record<
    "core" | "full",
    { project: string; network: string; upstreamHost: string }
  >;
  composeArgs: (
    mode: "core" | "full",
    action: "up" | "down" | "ps",
    extra?: string[],
  ) => string[];
  kioskEnv: (mode: "core" | "full") => Record<string, string | undefined>;
  parseCli: (args: string[]) => {
    action: string;
    mode: string | null;
    passthrough: string[];
  };
};

describe("console kiosk Compose lane", () => {
  const compose = read("compose.kiosk.yaml");
  const composeConfig = compose
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
  const dockerfile = read("agent-desktop/console-kiosk/Dockerfile");
  const entrypoint = read("agent-desktop/console-kiosk/entrypoint.sh");

  it("declares the kiosk as its own Compose project file", () => {
    expect(compose).toMatch(/^name:\s*cc-kiosk$/m);
    expect(compose).toMatch(/^\s{2}kiosk:\s*$/m);
  });

  it("joins the stack network as an external network", () => {
    expect(compose).toMatch(/networks:\s*\n\s{2}stack:\s*\n\s{4}external:\s*true/);
    expect(compose).toContain("KIOSK_NETWORK");
    expect(compose).toContain("cubecloud-stack_default");
    expect(compose).not.toMatch(/network_mode:\s*service:/);
  });

  it("forwards to the console service rather than a host port", () => {
    expect(compose).toContain("KIOSK_UPSTREAM_HOST");
    expect(compose).toContain("console-backend");
    expect(composeConfig).not.toContain("host-gateway");
    expect(composeConfig).not.toContain("host.docker.internal");
    expect(entrypoint).toContain("socat");
    expect(entrypoint).toContain("127.0.0.1");
  });

  it("forwards the Foundry loopback port so its popup loads", () => {
    // The console opens http://localhost:3900/... for Foundry. Without a
    // forwarder Chromium inside the kiosk shows ERR_CONNECTION_REFUSED.
    expect(entrypoint).toContain("KIOSK_FOUNDRY_PORT");
    expect(entrypoint).toContain("KIOSK_FOUNDRY_UPSTREAM");
    expect(entrypoint).toMatch(
      /TCP-LISTEN:\$\{FOUNDRY_PORT\}.*bind=127\.0\.0\.1/,
    );
    expect(entrypoint).toContain(
      "TCP:${FOUNDRY_UPSTREAM_HOST}:${FOUNDRY_UPSTREAM_PORT}",
    );
    expect(compose).toContain("KIOSK_FOUNDRY_UPSTREAM");
  });

  it("runs a window manager so --kiosk fills the Xvfb screen", () => {
    // Bare Xvfb has no WM: Chromium --kiosk then falls back to 1050x880 on a
    // 1440x900 screen, clipping the Runtime Hub's lower cards.
    expect(dockerfile).toContain("matchbox-window-manager");
    expect(entrypoint).toContain("matchbox-window-manager");
    expect(entrypoint).toContain("-use_titlebar no");
  });

  it("binds the noVNC port to loopback only", () => {
    expect(compose).toContain("127.0.0.1:${KIOSK_NOVNC_PORT:-6080}:6080");
    expect(compose).not.toMatch(/["']?0\.0\.0\.0:\$\{KIOSK_NOVNC_PORT/);
  });

  it("runs the kiosk without browser chrome", () => {
    for (const flag of [
      "--kiosk",
      "--app=",
      "--no-first-run",
      "--no-default-browser-check",
    ]) {
      expect(entrypoint, `entrypoint missing ${flag}`).toContain(flag);
    }
  });

  it("pins the base image and runs as a non-root user", () => {
    expect(dockerfile).toMatch(
      /^FROM node:24-bookworm-slim@sha256:[0-9a-f]{64}$/m,
    );
    expect(dockerfile).toMatch(/^USER \d+:\d+$/m);
    expect(dockerfile).not.toMatch(/^USER root$/m);
  });

  it("keeps the operator token out of the kiosk container", () => {
    expect(compose).not.toContain("CONSOLE_KERNEL_BOOTSTRAP_TOKEN");
    expect(entrypoint).not.toContain("CONSOLE_KERNEL_BOOTSTRAP_TOKEN");
    expect(entrypoint).not.toContain("x-console-token");
    expect(compose).not.toContain("operator-token");
  });

  it("publishes a healthcheck that proves the kiosk page is served", () => {
    expect(entrypoint).toContain("KIOSK_HEALTH");
    expect(dockerfile).toContain("HEALTHCHECK");
  });
});

describe("console kiosk operator script", () => {
  it("exposes exact argv on the kiosk project", () => {
    expect(kiosk.composeArgs("core", "up", ["-d"])).toEqual([
      "compose",
      "-p",
      "cc-kiosk",
      "-f",
      join(repoRoot, "compose.kiosk.yaml"),
      "up",
      "-d",
    ]);
    expect(kiosk.composeArgs("full", "ps")).toEqual([
      "compose",
      "-p",
      "cc-kiosk",
      "-f",
      join(repoRoot, "compose.kiosk.yaml"),
      "ps",
    ]);
  });

  it("maps each console mode to its stack network and upstream service", () => {
    expect(kiosk.MODES.core).toEqual({
      project: "cc",
      network: "cc_default",
      upstreamHost: "console-backend",
    });
    expect(kiosk.MODES.full).toEqual({
      project: "cubecloud-stack",
      network: "cubecloud-stack_default",
      upstreamHost: "pod",
    });
    expect(kiosk.kioskEnv("core").KIOSK_NETWORK).toBe("cc_default");
    expect(kiosk.kioskEnv("full").KIOSK_NETWORK).toBe("cubecloud-stack_default");
    expect(kiosk.kioskEnv("full").KIOSK_UPSTREAM_HOST).toBe("pod");
    expect(kiosk.kioskEnv("full").KIOSK_FOUNDRY_UPSTREAM).toBe("site");
    expect(kiosk.kioskEnv("core").KIOSK_FOUNDRY_UPSTREAM).toBe("");
  });

  it("parses the supported operator commands", () => {
    expect(kiosk.parseCli(["up", "core"])).toEqual({
      action: "up",
      mode: "core",
      passthrough: [],
    });
    expect(kiosk.parseCli(["up", "full"])).toEqual({
      action: "up",
      mode: "full",
      passthrough: [],
    });
    expect(kiosk.parseCli(["down"])).toEqual({
      action: "down",
      mode: null,
      passthrough: [],
    });
    expect(kiosk.parseCli(["status"])).toEqual({
      action: "status",
      mode: null,
      passthrough: [],
    });
  });

  it("refuses destructive volume deletion", () => {
    expect(() => kiosk.composeArgs("core", "down", ["-v"])).toThrowError(
      "volume deletion is not supported",
    );
    expect(() => kiosk.composeArgs("core", "down", ["--volumes"])).toThrowError(
      "volume deletion is not supported",
    );
  });

  it("refuses an unknown mode", () => {
    expect(() => kiosk.parseCli(["up", "standaloneFoundry"])).toThrowError(
      "mode must be core or full",
    );
  });
});
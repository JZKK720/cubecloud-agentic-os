import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

/**
 * Slice 3 — one resolver for "which AI Workspace am I talking to?".
 *
 * The answer used to be scattered: `CUBECLOUD_AGENT_URL` was read in two
 * env-only places, and `ssh-tunnel.ts` exposed `getSshTunnelUrl()` that
 * nothing in the workspace family consumed. So an operator could START an
 * SSH tunnel and the console would still probe loopback — the "remote" verb
 * only half-worked.
 *
 * Precedence, most-specific first:
 *   1. SSH tunnel — an active tunnel is the operator's explicit remote
 *      choice, and its local end is already loopback.
 *   2. Setting    — a persisted, USER-entered origin (loopback-only).
 *   3. Env        — `CUBECLOUD_AGENT_URL`, OPERATOR-set (may be a
 *      container DNS name, so NOT loopback-restricted).
 *   4. Default    — loopback :6767.
 *
 * The two validation regimes differ on purpose: user input is
 * loopback-restricted (the shipped hardened-webview posture), operator
 * configuration is trusted.
 *
 * SAFETY: `HERMES_HOME` is pinned to a scratch directory for this file's
 * lifetime, so even the cases that exercise the real persisted-setting
 * reader cannot touch a real profile.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "workspace-target-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;

afterAll(() => {
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  rmSync(SCRATCH_HOME, { recursive: true, force: true });
});

interface Deps {
  connectionMode?: () => string;
  sshTunnelUrl?: () => string | null;
  readSetting?: () => string | null;
  envUrl?: () => string | undefined;
}

/** Every dependency defaults to "nothing configured", so a case only states
 *  the input under test. */
async function resolve(
  deps: Deps = {},
): Promise<{ baseUrl: string; kind: string; source: string }> {
  const { resolveWorkspaceTarget } = await import(
    "../src/main/workspace-target"
  );
  return resolveWorkspaceTarget({
    connectionMode: () => "local",
    sshTunnelUrl: () => null,
    readSetting: () => null,
    envUrl: () => undefined,
    ...deps,
  });
}

/** Same defaults, but WITHOUT overriding `readSetting` — so the real
 *  `desktop.json` reader runs (against the scratch HERMES_HOME). */
async function resolveWithRealSetting(
  deps: Deps = {},
): Promise<{ baseUrl: string; kind: string; source: string }> {
  const { resolveWorkspaceTarget } = await import(
    "../src/main/workspace-target"
  );
  return resolveWorkspaceTarget({
    connectionMode: () => "local",
    sshTunnelUrl: () => null,
    envUrl: () => undefined,
    ...deps,
  });
}

describe("resolveWorkspaceTarget — precedence", () => {
  it("prefers the SSH tunnel when one is active and the mode is ssh", async () => {
    const target = await resolve({
      connectionMode: () => "ssh",
      sshTunnelUrl: () => "http://127.0.0.1:16767",
      readSetting: () => "http://127.0.0.1:6767",
      envUrl: () => "http://host.docker.internal:6767",
    });
    expect(target.baseUrl).toBe("http://127.0.0.1:16767");
    // kind describes the transport shape; a tunnel's local end IS loopback.
    // `source` is what distinguishes it from a plain local run.
    expect(target.kind).toBe("local");
    expect(target.source).toBe("tunnel");
  });

  it("ignores a tunnel URL when the mode is not ssh", async () => {
    const target = await resolve({
      connectionMode: () => "local",
      sshTunnelUrl: () => "http://127.0.0.1:16767",
    });
    expect(target.source).toBe("default");
  });

  it("prefers a persisted setting over the env var", async () => {
    const target = await resolve({
      readSetting: () => "http://127.0.0.1:6768",
      envUrl: () => "http://host.docker.internal:6767",
    });
    expect(target.baseUrl).toBe("http://127.0.0.1:6768");
    expect(target.source).toBe("setting");
  });

  it("falls back to the env var when there is no setting", async () => {
    const target = await resolve({
      envUrl: () => "http://host.docker.internal:6767",
    });
    expect(target.baseUrl).toBe("http://host.docker.internal:6767");
    expect(target.source).toBe("env");
  });

  it("falls back to loopback :6767 when nothing is configured", async () => {
    const target = await resolve();
    expect(target.baseUrl).toBe("http://127.0.0.1:6767");
    expect(target.kind).toBe("local");
    expect(target.source).toBe("default");
  });
});

describe("resolveWorkspaceTarget — validation regimes", () => {
  it("rejects a non-loopback USER setting instead of trusting it", async () => {
    const target = await resolve({
      readSetting: () => "http://evil.example.com:6767",
    });
    // Falls through to the default rather than probing an arbitrary host.
    expect(target.baseUrl).toBe("http://127.0.0.1:6767");
    expect(target.source).toBe("default");
  });

  it("accepts a non-loopback OPERATOR env value", async () => {
    const target = await resolve({
      envUrl: () => "http://agent-meow-server:6767",
    });
    expect(target.baseUrl).toBe("http://agent-meow-server:6767");
    expect(target.source).toBe("env");
  });

  it("reports kind 'remote' for an operator-provided non-loopback origin", async () => {
    const target = await resolve({ envUrl: () => "http://10.0.0.5:6767" });
    expect(target.kind).toBe("remote");
  });
});

describe("resolveWorkspaceActionOrigin — action target pinning", () => {
  it("uses the SSH tunnel origin for an absent action target", async () => {
    const target = await resolve({
      connectionMode: () => "ssh",
      sshTunnelUrl: () => "http://127.0.0.1:16767",
      readSetting: () => "http://127.0.0.1:6767",
    });
    const { resolveWorkspaceActionOrigin } = await import(
      "../src/main/cubecloud-agent-probe"
    );

    expect(resolveWorkspaceActionOrigin(null, target.baseUrl)).toEqual({
      ok: true,
      baseUrl: "http://127.0.0.1:16767",
      source: "configured-default",
    });
  });

  it("uses the persisted origin for an absent action target", async () => {
    const target = await resolve({
      readSetting: () => "http://127.0.0.1:6769",
      envUrl: () => "http://agent-meow-server:6767",
    });
    const { resolveWorkspaceActionOrigin } = await import(
      "../src/main/cubecloud-agent-probe"
    );

    expect(resolveWorkspaceActionOrigin(undefined, target.baseUrl)).toEqual({
      ok: true,
      baseUrl: "http://127.0.0.1:6769",
      source: "configured-default",
    });
  });

  it("accepts an explicit target only when it normalizes to loopback or the configured target", async () => {
    const { resolveWorkspaceActionOrigin } = await import(
      "../src/main/cubecloud-agent-probe"
    );

    expect(
      resolveWorkspaceActionOrigin(
        "http://agent-meow-server:6767/path",
        "agent-meow-server:6767/",
      ),
    ).toEqual({
      ok: true,
      baseUrl: "http://agent-meow-server:6767",
      source: "explicit",
    });
    expect(
      resolveWorkspaceActionOrigin(
        "http://127.0.0.1:17767/",
        "http://agent-meow-server:6767",
      ),
    ).toEqual({
      ok: true,
      baseUrl: "http://127.0.0.1:17767",
      source: "explicit",
    });
  });

  it("rejects a different explicit remote target instead of falling back", async () => {
    const { resolveWorkspaceActionOrigin } = await import(
      "../src/main/cubecloud-agent-probe"
    );

    expect(
      resolveWorkspaceActionOrigin(
        "https://old-origin.example.test:6767",
        "http://agent-meow-server:6767",
      ),
    ).toEqual({
      ok: false,
      baseUrl: "",
      source: "explicit",
      error: expect.stringMatching(/invalid.*workspace.*target/i),
    });
  });
});

describe("resolveWorkspaceTarget — persisted setting reader", () => {
  it("names the desktop.json key it reads", async () => {
    const { WORKSPACE_URL_SETTING_KEY } = await import(
      "../src/main/workspace-target"
    );
    expect(WORKSPACE_URL_SETTING_KEY).toBe("workspaceUrl");
  });

  it("honors a persisted workspaceUrl and reports source 'setting'", async () => {
    const { writeDesktopConfig } = await import("../src/main/config");
    // Lands in the scratch profile, never a real one.
    writeDesktopConfig({ workspaceUrl: "http://127.0.0.1:6769" });

    const target = await resolveWithRealSetting();
    expect(target.baseUrl).toBe("http://127.0.0.1:6769");
    expect(target.source).toBe("setting");
  });

  it("ignores a malformed persisted value instead of throwing", async () => {
    const { writeDesktopConfig } = await import("../src/main/config");
    writeDesktopConfig({ workspaceUrl: "not a url" });

    const target = await resolveWithRealSetting();
    expect(target.source).toBe("default");
  });
});

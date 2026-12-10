import { afterAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

/**
 * Tier-A configure verbs must be reachable from the kernel.
 *
 * These six channels (`set-model-config`, `set-active-profile`, `set-env`,
 * `set-connection-config`, `set-platform-enabled`, `set-ssh-config`) were
 * registered by the generic bridge as `notBridged` STUBS even though the
 * pure functions they wrap already exist in `src/main`. The kernel could
 * therefore read a profile but never configure one — so the whole
 * "configure the AI Workspace from the console" verb was unreachable,
 * because the browser shell has no Electron IPC to fall back on.
 *
 * SAFETY: these verbs genuinely WRITE (config.yaml, desktop.json, .env).
 * This file pins `HERMES_HOME` to a scratch directory at module scope —
 * before anything imports `homer.ts`, which resolves the path once as a
 * module-level constant — so no case in this suite can reach a real
 * profile. An explicit assertion below fails loudly if that were to
 * regress.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "kernel-configure-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;

type Handler = (args: unknown[]) => Promise<unknown>;

interface TestRegistry {
  register: (cap: { name: string; handler: Handler }) => void;
  list: () => Array<{ name: string; ipcChannel: string }>;
  has: (name: string) => boolean;
  size: number;
  call: (name: string, args: unknown[]) => Promise<unknown>;
}

/** Minimal registry stand-in matching ConsoleRouteRegistry's surface. */
function makeRegistry(): TestRegistry {
  const routes = new Map<string, Handler>();
  const channels = new Map<string, string>();
  return {
    register: (cap): void => {
      routes.set(cap.name, cap.handler);
      if (typeof cap.ipcChannel === "string") channels.set(cap.name, cap.ipcChannel);
    },
    // Mirror the real registry: `list()` returns the RECORDED ipcChannel, not the
    // capability name. A stand-in that conflated them would make the
    // duplicate-channel fix untestable — the bug was precisely that the two differ.
    list: (): Array<{ name: string; ipcChannel: string }> =>
      [...routes.keys()].map((name) => ({
        name,
        ipcChannel: channels.get(name) ?? name,
      })),
    has: (name): boolean => routes.has(name),
    size: routes.size,
    call: (name, args): Promise<unknown> => {
      const handler = routes.get(name);
      if (!handler) throw new Error(`capability not registered: ${name}`);
      return handler(args);
    },
  };
}

const TIER_A_CHANNELS = [
  "set-model-config",
  "set-active-profile",
  "set-env",
  "set-connection-config",
  "set-platform-enabled",
  "set-ssh-config",
];

/** kebab channel → camel capability name (mirrors channelToName). */
function toCapabilityName(channel: string): string {
  return channel.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

async function seededRegistry(): Promise<TestRegistry> {
  const { seedGenericBridge } = await import("../console-backend/generic-bridge");
  const registry = makeRegistry();
  await seedGenericBridge(registry as never, new Map() as never);
  return registry;
}

afterAll(() => {
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  rmSync(SCRATCH_HOME, { recursive: true, force: true });
});

describe("Tier-A configure verbs are bridged, not stubbed", () => {
  it("keeps tests off the real profile", async () => {
    const homer = await import("../src/main/homer");
    expect(homer.HERMES_HOME).toBe(SCRATCH_HOME);
  });

  it("registers every Tier-A configure channel", async () => {
    const registry = await seededRegistry();
    for (const channel of TIER_A_CHANNELS) {
      const name = toCapabilityName(channel);
      expect(registry.has(name), `${name} missing from the kernel`).toBe(true);
    }
  });

  it("setEnv reaches the real validator instead of returning notBridged", async () => {
    const registry = await seededRegistry();

    // Throws inside `validateEnvEntry` before any write. The old stub
    // returned { success: false, notBridged: true } and never threw.
    await expect(registry.call("setEnv", ["1INVALID", "x"])).rejects.toThrow(
      /Invalid environment variable name/,
    );
  });

  it("setEnv rejects a multi-line value through the real handler", async () => {
    const registry = await seededRegistry();

    await expect(
      registry.call("setEnv", ["GOOD_KEY", "line1\nline2"]),
    ).rejects.toThrow(/single-line/);
  });

  it("no Tier-A verb answers with the notBridged stub envelope", async () => {
    const registry = await seededRegistry();

    for (const channel of TIER_A_CHANNELS) {
      const name = toCapabilityName(channel);
      let outcome: unknown;
      try {
        outcome = await registry.call(name, []);
      } catch (error) {
        outcome = { threw: true, message: String(error) };
      }
      expect(
        JSON.stringify(outcome),
        `${name} still answers as an unbridged stub`,
      ).not.toContain("notBridged");
    }
  });

  it("setEnv actually writes the value it is given", async () => {
    const registry = await seededRegistry();

    await expect(
      registry.call("setEnv", ["KERNEL_CONFIGURE_PROOF", "written"]),
    ).resolves.toBe(true);

    const { readEnv } = await import("../src/main/config");
    expect(readEnv().KERNEL_CONFIGURE_PROOF).toBe("written");
  });
});

describe("generateApiServerKey is a real bridge, not a dead stub", () => {
  // Settings calls `generateApiServerKey` behind a "Generate & save a key for
  // me" button and, on any resolved promise, hides the banner and shows
  // "API key generated". The kernel answered the unmapped-manual stub
  // `{ success: false, notBridged: true }`, so in the browser shell the button
  // reported success and wrote nothing. The handler is manual (it calls
  // setEnvValue twice plus a gateway restart), so it needs a hand-mapped
  // kernel handler like the Tier-A verbs above.
  it("does not answer with the notBridged stub envelope", async () => {
    const registry = await seededRegistry();
    const outcome = await registry.call("generateApiServerKey", []);
    expect(JSON.stringify(outcome)).not.toContain("notBridged");
  });

  it("writes the generated key to the profile .env", async () => {
    const registry = await seededRegistry();
    const result = (await registry.call("generateApiServerKey", [
      "default",
    ])) as { key?: string };
    expect(result.key).toMatch(/^desk-[0-9a-f-]{36}$/);

    const { readEnv } = await import("../src/main/config");
    expect(readEnv("default").API_SERVER_KEY).toBe(result.key);
  });
});

describe("XERJ configured probe bridge", () => {  it("does not forward or return the stored authorization on another origin", async () => {
    const storedSecret = "ApiKey kernel-must-not-forward";
    const sentHeaders: Array<string | null> = [];
    const tools = await import("../src/main/managed-apps/tools");
    expect(
      tools.saveXerjPublicConfig({
        baseUrl: "https://xerj.example.test:9443",
        authHeader: storedSecret,
      }).ok,
    ).toBe(true);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: RequestInit) => {
        sentHeaders.push(
          new Headers(init?.headers).get("authorization"),
        );
        const url = String(input);
        const body = url.endsWith("/_cluster/health")
          ? { status: "green" }
          : url.includes("/_cat/indices")
            ? []
            : { version: { number: storedSecret } };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    try {
      const registry = await seededRegistry();
      const result = await registry.call("xerjProbeConfigured", [
        "https://other.example.test:9443",
      ]);

      expect(sentHeaders).toEqual([null, null, null]);
      expect(JSON.stringify(result)).not.toContain(storedSecret);
      expect(result).not.toHaveProperty("authHeader");
    } finally {
      vi.unstubAllGlobals();
      tools.saveXerjPublicConfig({ clearAuth: true });
    }
  });
});

/**
 * Tier-B: the contract's two operator-gated writes. Both were unreachable
 * from the kernel, so "set up the workspace from the console" stopped at
 * reading a profile.
 *
 * The provision gate gets its own tests because it had a real hole: an empty
 * `writePath` fell back to `""`, which `fs.writeFile` resolves against the
 * process cwd — outside the workspace's provision location, exactly what the
 * gate spec forbids. Both front ends (kernel bridge and Electron IPC) now
 * refuse it, and both are asserted here.
 */
describe("Tier-B operator writes are bridged and gated", () => {
  it("registers both Tier-B channels", async () => {
    const registry = await seededRegistry();
    expect(registry.has("workspaceProvisionEnv")).toBe(true);
    expect(registry.has("workspaceProvisionFingerprint")).toBe(true);
    expect(registry.has("agentBundlePromote")).toBe(true);
  });

  it("workspaceProvisionEnv dry-runs without touching the filesystem", async () => {
    const registry = await seededRegistry();
    const target = join(SCRATCH_HOME, "provision-dry.env");

    const result = (await registry.call("workspaceProvisionEnv", [
      { workspaceBaseUrl: "http://127.0.0.1:6767" },
      { write: false, writePath: target },
    ])) as { env: string; stamp: string; written: boolean };

    expect(typeof result.env).toBe("string");
    expect(result.stamp).toMatch(/^[0-9a-f]{12}$/);
    expect(result.written).toBe(false);
    // The dry run must be pure — building then discarding is the whole point.
    expect(existsSync(target)).toBe(false);
  });

  it("workspaceProvisionEnv REFUSES to write without an explicit path", async () => {
    const registry = await seededRegistry();

    const result = (await registry.call("workspaceProvisionEnv", [
      { workspaceBaseUrl: "http://127.0.0.1:6767" },
      { write: true },
    ])) as { written: boolean; error: string | null };

    expect(result.written).toBe(false);
    // An empty path would land in the kernel's cwd. The gate spec says the
    // fragment goes in the workspace's provision location or nowhere.
    expect(result.error).toMatch(/writePath is required/);
  });

  it("workspaceProvisionEnv writes the fragment and reports fingerprints only", async () => {
    const registry = await seededRegistry();
    const target = join(SCRATCH_HOME, "provision-write.env");

    const result = (await registry.call("workspaceProvisionEnv", [
      {
        workspaceBaseUrl: "http://127.0.0.1:6767",
        hermesApiKey: "sk-abcdefghijklmnop",
      },
      { write: true, writePath: target },
    ])) as { written: boolean; fingerprintedKeys: string[]; error: string | null };

    expect(result.written).toBe(true);
    expect(result.error).toBeNull();

    const content = readFileSync(target, "utf-8");
    expect(content).toContain("CUBECLOUD_WORKSPACE_BASE_URL=http://127.0.0.1:6767");
    expect(content).toContain("# cubecloud-agent provision v1 ");

    // The fragment MUST carry the real key — the workspace needs it to
    // authenticate. Only the *report* is fingerprinted, so a log or a UI toast
    // cannot leak it. Both halves of that bargain are asserted.
    expect(content).toContain("HERMES_API_KEY=sk-abcdefghijklmnop");
    expect(result.fingerprintedKeys).toEqual(["HERMES_API_KEY=sk-a…mnop"]);
    expect(JSON.stringify(result.fingerprintedKeys)).not.toContain("sk-abcdefghijklmnop");
  });

  it("workspaceProvisionFingerprint never echoes the key", async () => {
    const registry = await seededRegistry();

    const short = await registry.call("workspaceProvisionFingerprint", ["abc"]);
    const full = await registry.call("workspaceProvisionFingerprint", [
      "sk-abcdefghijklmnop",
    ]);
    const none = await registry.call("workspaceProvisionFingerprint", [""]);

    expect(short).toBe("(set, short)");
    expect(full).toBe("sk-a…mnop");
    expect(none).toBe("(none)");
  });

  it("agentBundlePromote rejects an unnamed bundle before any network call", async () => {
    const registry = await seededRegistry();

    const result = (await registry.call("agentBundlePromote", [
      null,
      { name: "" },
    ])) as { success: boolean; error: string };

    // Validation happens inside the module, so this cannot be a 401 from a
    // real server — which is what proves no request was attempted.
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/non-empty name/);
  });

  it("never answers with the notBridged stub envelope", async () => {
    const registry = await seededRegistry();

    for (const name of [
      "workspaceProvisionEnv",
      "workspaceProvisionFingerprint",
      "agentBundlePromote",
    ]) {
      let outcome: unknown;
      try {
        outcome = await registry.call(name, [null, {}]);
      } catch (error) {
        outcome = { threw: true, message: String(error) };
      }
      expect(
        JSON.stringify(outcome),
        `${name} still answers as an unbridged stub`,
      ).not.toContain("notBridged");
    }
  });
});

/**
 * The bridge must not register a dead twin for a channel a hand seed already
 * serves under a different capability name.
 *
 * Hand seeds name capabilities after the PRELOAD METHOD (`listWorkspaceSessions`)
 * while the bridge derives its name from the CHANNEL (`workspaceSessionsList`),
 * so the bridge's already-present skip could not see the overlap. Measured live
 * before the fix: `workspaceSessionsList` and `workspaceAgentsList` both answered
 * `notBridged: true` — the shim advertised two capabilities that did nothing.
 */
describe("no dead stub twins for hand-seeded channels", () => {
  /** Register a hand seed exactly as the kernel does: capability named after the
   *  PRELOAD METHOD, while recording the CHANNEL it serves. That mismatch is the
   *  whole bug — a stand-in that set `ipcChannel = name` would make this vacuous. */
  function seedLikeKernel(registry: TestRegistry): void {
    registry.register({
      name: "listWorkspaceSessions",
      ipcChannel: "workspace-sessions-list",
      handler: async () => ({ success: true, data: [], hasMore: false }),
    });
    registry.register({
      name: "listWorkspaceAgents",
      ipcChannel: "workspace-agents-list",
      handler: async () => ({ success: true, data: [], hasMore: false }),
    });
  }

  it("skips a channel a hand seed already claimed under another name", async () => {
    const { seedGenericBridge } = await import(
      "../console-backend/generic-bridge"
    );
    const registry = makeRegistry();
    seedLikeKernel(registry);
    expect(registry.has("listWorkspaceSessions")).toBe(true);

    await seedGenericBridge(registry as never, new Map() as never);

    // The channel is already served; registering `workspaceSessionsList` would be
    // a stub the shim advertises as a working capability.
    expect(
      registry.has("workspaceSessionsList"),
      "bridge registered a dead twin for workspace-sessions-list",
    ).toBe(false);
    expect(
      registry.has("workspaceAgentsList"),
      "bridge registered a dead twin for workspace-agents-list",
    ).toBe(false);

    // And the live seed is untouched.
    const result = (await registry.call("listWorkspaceSessions", [])) as {
      notBridged?: boolean;
      success?: boolean;
    };
    expect(result.notBridged).toBeFalsy();
    expect(result.success).toBe(true);
  });

  it("still bridges channels that no hand seed claims", async () => {
    const { seedGenericBridge } = await import(
      "../console-backend/generic-bridge"
    );
    const registry = makeRegistry();
    seedLikeKernel(registry);
    await seedGenericBridge(registry as never, new Map() as never);

    // The fix must not become "skip everything": these channels have no hand
    // seed, so the bridge is still their only source.
    expect(registry.has("setEnv")).toBe(true);
    expect(registry.has("workspaceProvisionEnv")).toBe(true);
  });
});

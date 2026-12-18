import { afterAll, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { WORKSPACE_CONSOLE_SCOPES } from "../src/shared/workspace-scopes";
import {
  WORKSPACE_CONTRACT_FINGERPRINT,
  WORKSPACE_CONTRACT_OPERATION_COUNT,
  workspaceOperationPath,
} from "../src/shared/workspace-contract.generated";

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

describe("workspace probe target resolution", () => {
  it("uses the configured default for both generic-bridge auth and fetch", async () => {
    const probeModule = await import("../src/main/cubecloud-agent-probe");
    const client = await import("../src/main/workspace-client");
    const currentOrigin = probeModule.normalizeTrustedWorkspaceOrigin(
      probeModule.CUBECLOUD_AGENT_DEFAULT_URL,
    );
    expect(currentOrigin).not.toBeNull();

    const oldOrigin =
      currentOrigin === "http://127.0.0.1:6768"
        ? "http://127.0.0.1:6769"
        : "http://127.0.0.1:6768";
    client.clearWorkspaceCredential(currentOrigin!);
    client.clearWorkspaceCredential(oldOrigin);
    client.writeWorkspaceCredential({
      origin: oldOrigin,
      accessToken: "old-origin-token",
      refreshToken: "old-origin-refresh",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });

    const authorization: Array<string | null> = [];
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      authorization.push(new Headers(init?.headers).get("authorization"));
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const registry = await seededRegistry();
      const withoutCurrentCredential = (await registry.call(
        "workspaceProbe",
        [],
      )) as { reachable: boolean; baseUrl: string };

      expect(withoutCurrentCredential).toMatchObject({
        reachable: true,
        baseUrl: currentOrigin,
      });
      expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
      expect(authorization.every((value) => value === null)).toBe(true);

      client.writeWorkspaceCredential({
        origin: currentOrigin!,
        accessToken: "current-origin-token",
        refreshToken: "current-origin-refresh",
        expiresAt: Date.now() + 600_000,
        tokenType: "Bearer",
        scopes: [...WORKSPACE_CONSOLE_SCOPES],
      });
      fetchMock.mockClear();
      authorization.length = 0;

      const withCurrentCredential = (await registry.call(
        "workspaceProbe",
        [],
      )) as { reachable: boolean; baseUrl: string };

      expect(withCurrentCredential).toMatchObject({
        reachable: true,
        baseUrl: currentOrigin,
      });
      expect(fetchMock.mock.calls.length).toBeGreaterThan(0);
      expect(
        authorization.every(
          (value) => value === "Bearer current-origin-token",
        ),
      ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      client.clearWorkspaceCredential(currentOrigin!);
      client.clearWorkspaceCredential(oldOrigin);
    }
  });

  it("rejects an invalid explicit origin before credential refresh or fetch", async () => {
    const invalidOrigin = "https://old-origin.example.test:6767";
    const client = await import("../src/main/workspace-client");
    client.writeWorkspaceCredential({
      origin: invalidOrigin,
      accessToken: "expired-old-origin-token",
      refreshToken: "old-origin-refresh",
      expiresAt: Date.now() - 1,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    try {
      const registry = await seededRegistry();
      const result = (await registry.call("workspaceProbe", [
        invalidOrigin,
      ])) as { reachable: boolean; baseUrl: string; error: string | null };

      expect(result.reachable).toBe(false);
      expect(result.baseUrl).toBe("");
      expect(result.error).toMatch(/invalid.*workspace.*target/i);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      client.clearWorkspaceCredential(invalidOrigin);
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

  it("agentBundlePromote fails closed in the generic bridge before upload", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "Not Found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const registry = await seededRegistry();
      const result = (await registry.call("agentBundlePromote", [
        "http://127.0.0.1:6767",
        {
          name: "kernel-agent",
          prompt: "test",
          harness: "openai-agents",
          model: "gpt-4o-mini",
        },
      ])) as { success: boolean; error: string };

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "workspace control contract is unsupported",
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![1]?.method).toBe("GET");
    } finally {
      vi.unstubAllGlobals();
    }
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

describe("OpenViking config bridge", () => {
  it("registers read, save, and configured-probe capabilities", async () => {
    const registry = await seededRegistry();
    expect(registry.has("openvikingConfigRead")).toBe(true);
    expect(registry.has("openvikingConfigSave")).toBe(true);
    expect(registry.has("openvikingConfigProbe")).toBe(true);
  });

  it("read defaults to the loopback endpoint with no key", async () => {
    const registry = await seededRegistry();
    const before = (await registry.call("openvikingConfigRead", [])) as {
      baseUrl: string;
      apiKeyConfigured: boolean;
    };
    expect(before.baseUrl).toMatch(/^http:\/\/(127\.0\.0\.1|host\.docker\.internal):1933$/);
    expect(typeof before.apiKeyConfigured).toBe("boolean");
  });

  it("save rejects unsupported fields before writing", async () => {
    const registry = await seededRegistry();
    await expect(
      registry.call("openvikingConfigSave", [{ baseUrl: "http://127.0.0.1:1933", token: "x" }]),
    ).rejects.toThrow(/unsupported fields/);
  });

  it("save stores a key without returning it and read reports only presence", async () => {
    const registry = await seededRegistry();
    const secret = "ov-console-kernel-secret";
    const saved = (await registry.call("openvikingConfigSave", [
      { baseUrl: "http://127.0.0.1:1933", apiKey: secret },
    ])) as { ok: boolean; config?: { baseUrl: string; apiKeyConfigured: boolean } };
    expect(saved.ok).toBe(true);
    expect(saved.config?.apiKeyConfigured).toBe(true);
    expect(JSON.stringify(saved)).not.toContain(secret);
    const read = (await registry.call("openvikingConfigRead", [])) as { apiKeyConfigured: boolean };
    expect(read.apiKeyConfigured).toBe(true);
    expect(JSON.stringify(read)).not.toContain(secret);
  });

  it("save refuses to carry a stored key across an origin change", async () => {
    const registry = await seededRegistry();
    await registry.call("openvikingConfigSave", [
      { baseUrl: "http://127.0.0.1:1933", apiKey: "ov-origin-change-secret" },
    ]);
    const changed = (await registry.call("openvikingConfigSave", [
      { baseUrl: "http://127.0.0.1:1934" },
    ])) as { ok: boolean; error?: string };
    expect(changed.ok).toBe(false);
    expect(changed.error).toMatch(/explicitly replaced or cleared/);
  });
});

describe("workspace credential sign-out bridge", () => {
  it("preserves the credential when remote revocation returns 503", async () => {
    const origin = "http://127.0.0.1:6767";
    const client = await import("../src/main/workspace-client");
    client.writeWorkspaceCredential({
      origin,
      accessToken: "kernel-access",
      refreshToken: "kernel-refresh",
      expiresAt: Date.now() + 600_000,
      tokenType: "Bearer",
      scopes: [...WORKSPACE_CONSOLE_SCOPES],
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "temporarily_unavailable" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const registry = await seededRegistry();
      const result = await registry.call("workspaceCredentialSignOut", [
        `${origin}/ignored-path/`,
      ]);

      expect(result).toEqual({
        success: false,
        reason: "malformed_response",
        error: "HTTP 503 from /oauth/revoke",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]?.[0]).toBe(`${origin}/oauth/revoke`);
      expect(client.readWorkspaceCredential(origin)?.refreshToken).toBe(
        "kernel-refresh",
      );
    } finally {
      vi.unstubAllGlobals();
      client.clearWorkspaceCredential(origin);
    }
  });
});

describe("kernel governance mutation guards", () => {
  async function assertUnsupportedBeforePost(
    seed: (registry: TestRegistry) => void | Promise<void>,
  ): Promise<void> {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: "Not Found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const registry = makeRegistry();
      await seed(registry);
      const result = (await registry.call("workspaceGovernanceResolve", [
        "http://127.0.0.1:6767",
        "session-1",
        "elicitation-1",
        { action: "accept" },
      ])) as { success: boolean; error: string };

      expect(result.success).toBe(false);
      expect(result.error).toBe(
        "workspace control contract is unsupported",
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]![1]?.method).toBe("GET");
    } finally {
      vi.unstubAllGlobals();
    }
  }

  it("keeps the hand-seeded governance wrapper fail-closed", async () => {
    const { seedGovernance } = await import(
      "../console-backend/governance-seed"
    );
    await assertUnsupportedBeforePost((registry) =>
      seedGovernance(registry as never),
    );
  });

  it("keeps the generic governance bridge fail-closed", async () => {
    const { seedGenericBridge } = await import(
      "../console-backend/generic-bridge"
    );
    await assertUnsupportedBeforePost((registry) =>
      seedGenericBridge(registry as never, new Map() as never),
    );
  });

  it.each(["hand-seeded", "generic"] as const)(
    "rejects a missing or invalid verdict action in the %s lane",
    async (lane) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = makeRegistry();
        if (lane === "hand-seeded") {
          const { seedGovernance } = await import(
            "../console-backend/governance-seed"
          );
          seedGovernance(registry as never);
        } else {
          const { seedGenericBridge } = await import(
            "../console-backend/generic-bridge"
          );
          await seedGenericBridge(registry as never, new Map() as never);
        }

        for (const verdict of [
          undefined,
          {},
          "accept",
          { action: "bogus" },
        ]) {
          await expect(
            registry.call("workspaceGovernanceResolve", [
              "http://127.0.0.1:6767",
              "session-1",
              "elicitation-1",
              verdict,
            ]),
          ).rejects.toThrow(/action.*accept.*decline.*cancel/i);
        }
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});

describe("workspace action origin pinning in the console kernel", () => {
  const lanes = ["hand-seeded", "generic"] as const;

  async function seedWorkspaceLane(
    lane: (typeof lanes)[number],
  ): Promise<TestRegistry> {
    const registry = makeRegistry();
    if (lane === "hand-seeded") {
      const { seedGovernance } = await import(
        "../console-backend/governance-seed"
      );
      seedGovernance(registry as never);
    } else {
      const { seedGenericBridge } = await import(
        "../console-backend/generic-bridge"
      );
      await seedGenericBridge(registry as never, new Map() as never);
    }
    return registry;
  }

  it.each(lanes)(
    "rejects an invalid explicit action origin before fetch in the %s lane",
    async (lane) => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ success: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedWorkspaceLane(lane);

        await expect(
          registry.call("workspaceGovernanceSurfaces", [
            "https://old-origin.example.test:6767",
          ]),
        ).rejects.toThrow(/invalid.*workspace.*target/i);
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(lanes)(
    "routes mirrored elicitation verdicts to the target session in the %s lane",
    async (lane) => {
      const manifest = {
        schema_version: 1,
        server: {
          name: "cubecloud-agent",
          version: "test",
          build_commit: null,
          deployment_id: "test",
        },
        auth: {
          enabled: false,
          mode: "single-user",
          delegation: "none",
          delegated_scopes: [],
        },
        workspace: { id: "workspace-1", label: "test" },
        runtime: {
          provider: "hermes",
          base_url: "http://127.0.0.1:8642",
        },
        lifecycle: {
          owner: "local-cli",
          mode: "local-cli",
          compose_project: "",
          adoptable: false,
        },
        contract: {
          openapi_version: "3.2.0",
          openapi_hash: WORKSPACE_CONTRACT_FINGERPRINT,
          operation_count: WORKSPACE_CONTRACT_OPERATION_COUNT,
        },
        capabilities: [],
      };
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify(manifest), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ queued: true }), {
            status: 202,
            headers: { "content-type": "application/json" },
          }),
        );
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedWorkspaceLane(lane);
        const result = (await registry.call("workspaceGovernanceResolve", [
          "http://127.0.0.1:6767",
          "parent-session",
          "elicitation-1",
          { action: "accept", targetSessionId: "child-session" },
        ])) as { success: boolean };

        expect(result.success).toBe(true);
        expect(String(fetchMock.mock.calls[1]![0])).toBe(
          `http://127.0.0.1:6767${workspaceOperationPath(
            "resolveElicitation",
            {
              session_id: "child-session",
              elicitation_id: "elicitation-1",
            },
          )}`,
        );
        expect(JSON.parse(String(fetchMock.mock.calls[1]![1]?.body))).toEqual({
          action: "accept",
        });
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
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

describe("workspace device authorization console parity", () => {
  const expectedMcpScope = [
    ...WORKSPACE_CONSOLE_SCOPES,
    "workspace.mcp.manage",
  ].join(" ");

  async function seedAuthorizeRoute(
    lane: "hand-seeded" | "generic",
  ): Promise<TestRegistry> {
    const registry = makeRegistry();
    if (lane === "hand-seeded") {
      const { seedGovernance } = await import(
        "../console-backend/governance-seed"
      );
      seedGovernance(registry as never);
    } else {
      const { seedGenericBridge } = await import(
        "../console-backend/generic-bridge"
      );
      await seedGenericBridge(registry as never, new Map() as never);
    }
    return registry;
  }

  it.each(["hand-seeded", "generic"] as const)(
    "requests the six-scope profile through the %s console lane",
    async (lane) => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            device_code: "device-mcp",
            user_code: "MCP1-2345",
            verification_uri: "http://127.0.0.1:6767/oauth/device",
            scope: expectedMcpScope,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedAuthorizeRoute(lane);
        const result = (await registry.call("workspaceDeviceAuthorize", [
          "http://127.0.0.1:6767",
          { includeMcpScope: true },
        ])) as { success: boolean };

        expect(result.success).toBe(true);
        expect((result as { scopes: string[] }).scopes).toEqual(
          expectedMcpScope.split(" "),
        );
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(
          JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).scope,
        ).toBe(expectedMcpScope);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each([
    [
      "bundle",
      "hand-seeded",
      { includeMcpScope: false, includeBundleScope: true },
    ],
    [
      "MCP and bundle",
      "hand-seeded",
      { includeMcpScope: true, includeBundleScope: true },
    ],
    [
      "bundle",
      "generic",
      { includeMcpScope: false, includeBundleScope: true },
    ],
    [
      "MCP and bundle",
      "generic",
      { includeMcpScope: true, includeBundleScope: true },
    ],
  ] as const)(
    "requests the %s scope profile through the %s console lane",
    async (_label, lane, options) => {
      const expectedScope = [
        ...WORKSPACE_CONSOLE_SCOPES,
        ...(options.includeMcpScope ? ["workspace.mcp.manage"] : []),
        ...(options.includeBundleScope ? ["workspace.bundle.promote"] : []),
      ].join(" ");
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            device_code: "device-bundle",
            user_code: "BNDL-2345",
            verification_uri: "http://127.0.0.1:6767/oauth/device",
            scope: expectedScope,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedAuthorizeRoute(lane);
        const result = (await registry.call("workspaceDeviceAuthorize", [
          "http://127.0.0.1:6767",
          options,
        ])) as { success: boolean };

        expect(result.success).toBe(true);
        expect((result as { scopes: string[] }).scopes).toEqual(
          expectedScope.split(" "),
        );
        expect(
          JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)).scope,
        ).toBe(expectedScope);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["hand-seeded", "generic"] as const)(
    "rejects non-closed authorization payloads in the %s console lane",
    async (lane) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedAuthorizeRoute(lane);

        await expect(
          registry.call("workspaceDeviceAuthorize", [
            "http://127.0.0.1:6767",
            { includeMcpScope: "true" },
          ]),
        ).rejects.toThrow(/boolean.*includeMcpScope.*includeBundleScope/i);
        await expect(
          registry.call("workspaceDeviceAuthorize", [
            "http://127.0.0.1:6767",
            { includeBundleScope: "true" },
          ]),
        ).rejects.toThrow(/boolean.*includeMcpScope.*includeBundleScope/i);
        await expect(
          registry.call("workspaceDeviceAuthorize", [
            "http://127.0.0.1:6767",
            { includeMcpScope: true },
            "extra",
          ]),
        ).rejects.toThrow(/arguments/i);
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["hand-seeded", "generic"] as const)(
    "cancels a late token response through the %s console lane",
    async (lane) => {
      const origin = "http://127.0.0.1:6767";
      const deviceCode = `device-cancel-${lane}`;
      let resolveResponse: ((response: Response) => void) | null = null;
      let markFetchStarted: (() => void) | null = null;
      const fetchStarted = new Promise<void>((resolve) => {
        markFetchStarted = resolve;
      });
      const fetchResponse = new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
      let observedSignal: AbortSignal | undefined;
      const fetchMock = vi.fn(async (_input, init) => {
        observedSignal = init?.signal;
        markFetchStarted?.();
        return fetchResponse;
      });
      vi.stubGlobal("fetch", fetchMock);
      const { clearWorkspaceCredential, readWorkspaceCredential } =
        await import("../src/main/workspace-client");
      clearWorkspaceCredential(origin);
      let polling: Promise<unknown> | null = null;
      try {
        const registry = await seedAuthorizeRoute(lane);
        polling = registry.call("workspaceDevicePoll", [
          origin,
          {
            deviceCode,
            interval: 0,
            expiresIn: 600,
            expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
          },
        ]);
        await fetchStarted;
        const cancelled = await registry.call("workspaceDevicePollCancel", [
          origin,
          deviceCode,
        ]);
        expect(cancelled).toBe(true);
        expect(observedSignal?.aborted).toBe(true);
        resolveResponse?.(
          new Response(
            JSON.stringify({
              access_token: `access-${lane}`,
              refresh_token: `refresh-${lane}`,
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );
        await expect(polling).resolves.toMatchObject({
          success: false,
          reason: "cancelled",
        });
        expect(readWorkspaceCredential(origin)).toBeNull();
      } finally {
        resolveResponse?.(
          new Response(
            JSON.stringify({
              access_token: "access-finally",
              refresh_token: "refresh-finally",
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );
        await polling?.catch(() => undefined);
        clearWorkspaceCredential(origin);
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["hand-seeded", "generic"] as const)(
    "cancels the captured remote origin after the configured target changes in the %s console lane",
    async (lane) => {
      const previousTarget = process.env.CUBECLOUD_AGENT_URL;
      const origin = "https://workspace-a.example.test";
      const nextOrigin = "https://workspace-b.example.test";
      const deviceCode = `device-target-change-${lane}`;
      let resolveResponse: ((response: Response) => void) | null = null;
      let markFetchStarted: (() => void) | null = null;
      const fetchStarted = new Promise<void>((resolve) => {
        markFetchStarted = resolve;
      });
      const response = new Promise<Response>((resolve) => {
        resolveResponse = resolve;
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          markFetchStarted?.();
          return response;
        }),
      );
      const { clearWorkspaceCredential, readWorkspaceCredential } =
        await import("../src/main/workspace-client");
      clearWorkspaceCredential(origin);
      process.env.CUBECLOUD_AGENT_URL = origin;
      let polling: Promise<unknown> | null = null;
      try {
        const registry = await seedAuthorizeRoute(lane);
        polling = registry.call("workspaceDevicePoll", [
          origin,
          {
            deviceCode,
            interval: 0,
            expiresIn: 600,
            expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
          },
        ]);
        await fetchStarted;

        process.env.CUBECLOUD_AGENT_URL = nextOrigin;
        await expect(
          registry.call("workspaceDevicePollCancel", [origin, deviceCode]),
        ).resolves.toBe(true);
        const result = await polling;
        expect(result).toMatchObject({
          success: false,
          reason: "cancelled",
        });
        expect(readWorkspaceCredential(origin)).toBeNull();
      } finally {
        resolveResponse?.(
          new Response(
            JSON.stringify({
              access_token: "access-after-target-change",
              refresh_token: "refresh-after-target-change",
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );
        await polling?.catch(() => undefined);
        clearWorkspaceCredential(origin);
        vi.unstubAllGlobals();
        if (previousTarget === undefined) delete process.env.CUBECLOUD_AGENT_URL;
        else process.env.CUBECLOUD_AGENT_URL = previousTarget;
      }
    },
  );

  it.each(["hand-seeded", "generic"] as const)(
    "supersedes an older poll for the same target in the %s console lane",
    async (lane) => {
      const origin = "http://127.0.0.1:6767";
      const deviceCode = `device-retry-${lane}`;
      const responses: Array<(response: Response) => void> = [];
      const starts: Array<() => void> = [];
      const fetchMock = vi.fn(
        async () =>
          new Promise<Response>((resolve) => {
            responses.push(resolve);
            starts.shift()?.();
          }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const { clearWorkspaceCredential, readWorkspaceCredential } =
        await import("../src/main/workspace-client");
      clearWorkspaceCredential(origin);
      try {
        const registry = await seedAuthorizeRoute(lane);
        const firstStarted = new Promise<void>((resolve) => starts.push(resolve));
        const first = registry.call("workspaceDevicePoll", [
          origin,
          {
            deviceCode,
            interval: 0,
            expiresIn: 600,
            expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
          },
        ]);
        await firstStarted;

        const secondStarted = new Promise<void>((resolve) =>
          starts.push(resolve),
        );
        const second = registry.call("workspaceDevicePoll", [
          origin,
          {
            deviceCode,
            interval: 0,
            expiresIn: 600,
            expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
          },
        ]);
        await secondStarted;

        responses[0](
          new Response(
            JSON.stringify({
              access_token: "access-stale",
              refresh_token: "refresh-stale",
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );
        await expect(first).resolves.toMatchObject({
          success: false,
          reason: "cancelled",
        });
        expect(readWorkspaceCredential(origin)).toBeNull();

        responses[1](
          new Response(
            JSON.stringify({
              access_token: "access-current",
              refresh_token: "refresh-current",
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );
        await expect(second).resolves.toMatchObject({ success: true });
        expect(readWorkspaceCredential(origin)?.accessToken).toBe(
          "access-current",
        );
      } finally {
        clearWorkspaceCredential(origin);
        vi.unstubAllGlobals();
      }
    },
  );

  it.each(["hand-seeded", "generic"] as const)(
    "keeps polls for different device codes independent in the %s console lane",
    async (lane) => {
      const origin = "http://127.0.0.1:6767";
      const responses: Array<(response: Response) => void> = [];
      const starts: Array<() => void> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string) => {
          if (input.endsWith("/oauth/revoke")) {
            return new Response(
              JSON.stringify({ revoked: true, matched: true }),
              { status: 200 },
            );
          }
          return new Promise<Response>((resolve) => {
              responses.push(resolve);
              starts.shift()?.();
            });
        }),
      );
      const { clearWorkspaceCredential, readWorkspaceCredential } =
        await import("../src/main/workspace-client");
      clearWorkspaceCredential(origin);
      try {
        const registry = await seedAuthorizeRoute(lane);
        const firstStarted = new Promise<void>((resolve) =>
          starts.push(resolve),
        );
        const first = registry.call("workspaceDevicePoll", [
          origin,
          {
            deviceCode: `device-a-${lane}`,
            interval: 0,
            expiresIn: 600,
            expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
          },
        ]);
        await firstStarted;
        const secondStarted = new Promise<void>((resolve) =>
          starts.push(resolve),
        );
        const second = registry.call("workspaceDevicePoll", [
          origin,
          {
            deviceCode: `device-b-${lane}`,
            interval: 0,
            expiresIn: 600,
            expectedScopes: [...WORKSPACE_CONSOLE_SCOPES],
          },
        ]);
        await secondStarted;

        responses[0](
          new Response(
            JSON.stringify({
              access_token: "access-device-a",
              refresh_token: "refresh-device-a",
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );
        responses[1](
          new Response(
            JSON.stringify({
              access_token: "access-device-b",
              refresh_token: "refresh-device-b",
              token_type: "Bearer",
              expires_in: 3600,
              scope: WORKSPACE_CONSOLE_SCOPES.join(" "),
            }),
            { status: 200 },
          ),
        );

        await expect(first).resolves.toMatchObject({ success: true });
        await expect(second).resolves.toMatchObject({ success: true });
        expect([
          "access-device-a",
          "access-device-b",
        ]).toContain(readWorkspaceCredential(origin)?.accessToken);
      } finally {
        clearWorkspaceCredential(origin);
        vi.unstubAllGlobals();
      }
    },
  );

  it.each([
    [
      "six-scope",
      "hand-seeded",
      [
        ...WORKSPACE_CONSOLE_SCOPES,
        "workspace.mcp.manage",
      ] as const,
      { includeMcpScope: true, includeBundleScope: false },
    ],
    [
      "seven-scope",
      "hand-seeded",
      [
        ...WORKSPACE_CONSOLE_SCOPES,
        "workspace.mcp.manage",
        "workspace.bundle.promote",
      ] as const,
      { includeMcpScope: true, includeBundleScope: true },
    ],
    [
      "six-scope",
      "generic",
      [
        ...WORKSPACE_CONSOLE_SCOPES,
        "workspace.mcp.manage",
      ] as const,
      { includeMcpScope: true, includeBundleScope: false },
    ],
    [
      "seven-scope",
      "generic",
      [
        ...WORKSPACE_CONSOLE_SCOPES,
        "workspace.mcp.manage",
        "workspace.bundle.promote",
      ] as const,
      { includeMcpScope: true, includeBundleScope: true },
    ],
  ] as const)(
    "preserves the existing %s grant through the %s refresh lane",
    async (_label, lane, scopes, options) => {
      const origin = "http://127.0.0.1:6767";
      const {
        clearWorkspaceCredential,
        readWorkspaceCredential,
        writeWorkspaceCredential,
      } = await import("../src/main/workspace-client");
      clearWorkspaceCredential(origin);
      writeWorkspaceCredential({
        origin,
        accessToken: "access-before-renewal",
        refreshToken: "refresh-before-renewal",
        expiresAt: Date.now() - 1000,
        tokenType: "Bearer",
        scopes: [...scopes],
      });
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            access_token: "access-after-renewal",
            refresh_token: "refresh-after-renewal",
            token_type: "Bearer",
            expires_in: 3600,
            scope: scopes.join(" "),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedAuthorizeRoute(lane);
        const result = (await registry.call("workspaceCredentialRefresh", [
          origin,
          options,
        ])) as { success: boolean };

        expect(result.success).toBe(true);
        const body = new URLSearchParams(
          String(fetchMock.mock.calls[0]?.[1]?.body),
        );
        expect(body.get("scope")).toBe(scopes.join(" "));
        expect(readWorkspaceCredential(origin)?.scopes).toEqual([...scopes]);
      } finally {
        vi.unstubAllGlobals();
        clearWorkspaceCredential(origin);
      }
    },
  );

  it.each(["hand-seeded", "generic"] as const)(
    "rejects non-closed refresh payloads in the %s console lane",
    async (lane) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      try {
        const registry = await seedAuthorizeRoute(lane);

        await expect(
          registry.call("workspaceCredentialRefresh", [
            "http://127.0.0.1:6767",
            { includeMcpScope: "true" },
          ]),
        ).rejects.toThrow(/boolean.*includeMcpScope.*includeBundleScope/i);
        await expect(
          registry.call("workspaceCredentialRefresh", [
            "http://127.0.0.1:6767",
            { includeBundleScope: true },
          ]),
        ).rejects.toThrow(/boolean.*includeMcpScope.*includeBundleScope/i);
        await expect(
          registry.call("workspaceCredentialRefresh", [
            "http://127.0.0.1:6767",
            { includeMcpScope: true },
            "extra",
          ]),
        ).rejects.toThrow(/arguments/i);
        expect(fetchMock).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});

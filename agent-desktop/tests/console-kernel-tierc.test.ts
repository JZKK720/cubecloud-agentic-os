import { afterAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

/**
 * Tier-C: EverOS + Headroom are reachable from the kernel.
 *
 * These twelve `kind: "manual"` channels were registered by the generic bridge
 * as `notBridged` STUBS even though the `src/main` functions they wrap are pure
 * and already exist. The browser shell has no Electron IPC to fall back on, so
 * the console could not configure or query either support surface.
 *
 * SAFETY: `everos-save-config` genuinely WRITES `<HERMES_HOME>/desktop.json`
 * via `saveEverOsConfig` → `writeConfigToHome`, with no `enabled` guard. This
 * file therefore pins `HERMES_HOME` to a scratch directory at module scope —
 * before anything imports `homer.ts`, which resolves the path ONCE as a
 * module-level constant. The first case below fails loudly if that regresses.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "kernel-tierc-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;

type Handler = (args: unknown[]) => Promise<unknown>;

interface TestRegistry {
  register: (cap: { name: string; handler: Handler; ipcChannel?: string }) => void;
  list: () => Array<{ name: string; ipcChannel: string }>;
  has: (name: string) => boolean;
  call: (name: string, args: unknown[]) => Promise<unknown>;
}

function makeRegistry(): TestRegistry {
  const routes = new Map<string, Handler>();
  const channels = new Map<string, string>();
  return {
    register: (cap): void => {
      routes.set(cap.name, cap.handler);
      if (typeof cap.ipcChannel === "string") channels.set(cap.name, cap.ipcChannel);
    },
    // Mirror the real registry: `list()` returns the RECORDED ipcChannel, not the
    // capability name. A stand-in that conflated them would hide a whole class of
    // duplicate-registration bug.
    list: (): Array<{ name: string; ipcChannel: string }> =>
      [...routes.keys()].map((name) => ({
        name,
        ipcChannel: channels.get(name) ?? name,
      })),
    has: (name): boolean => routes.has(name),
    call: (name, args): Promise<unknown> => {
      const handler = routes.get(name);
      if (!handler) throw new Error(`capability not registered: ${name}`);
      return handler(args);
    },
  };
}

const TIER_C_CHANNELS = [
  "everos-get-config",
  "everos-save-config",
  "everos-ping",
  "everos-add-memory",
  "everos-search",
  "everos-list-recent",
  "headroom-get-config",
  "headroom-save-config",
  "headroom-ping",
  "headroom-compress",
  "headroom-retrieve",
  "headroom-stats",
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

describe("Tier-C EverOS + Headroom are bridged, not stubbed", () => {
  it("keeps tests off the real profile", async () => {
    const homer = await import("../src/main/homer");
    expect(homer.HERMES_HOME).toBe(SCRATCH_HOME);
  });

  it("registers all twelve channels", async () => {
    const registry = await seededRegistry();
    for (const channel of TIER_C_CHANNELS) {
      const name = toCapabilityName(channel);
      expect(registry.has(name), `${name} missing from the kernel`).toBe(true);
    }
  });

  it("no Tier-C channel answers with the notBridged stub envelope", async () => {
    const registry = await seededRegistry();
    for (const channel of TIER_C_CHANNELS) {
      const name = toCapabilityName(channel);
      const outcome = (await registry.call(name, [null])) as Record<string, unknown>;
      expect(outcome?.notBridged, `${name} is still the unmapped stub`).not.toBe(true);
    }
  });

  it("everos-get-config returns the default config shape", async () => {
    const registry = await seededRegistry();
    const cfg = (await registry.call("everosGetConfig", [])) as {
      baseUrl?: string;
      enabled?: boolean;
    };
    expect(typeof cfg.baseUrl).toBe("string");
    expect(cfg.enabled).toBe(false);
  });

  it("headroom-stats reports a shape, not a stub", async () => {
    const registry = await seededRegistry();
    const stats = (await registry.call("headroomStats", [])) as {
      success?: boolean;
      totalRequests?: number;
    };
    expect(stats.notBridged).not.toBe(true);
    expect(stats).toHaveProperty("success");
    expect(typeof stats.totalRequests).toBe("number");
  });

  it("everos-save-config writes only inside the scratch home", async () => {
    const registry = await seededRegistry();
    await registry.call("everosSaveConfig", [{ enabled: false }]);
    // The handler resolves the home from HERMES_HOME; if the module-scope pin
    // above ever regresses, this file would have written the operator's real
    // profile. Prove the write landed in the scratch dir.
    const { existsSync } = await import("fs");
    expect(existsSync(join(SCRATCH_HOME, "desktop.json"))).toBe(true);
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "http";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import type { AddressInfo } from "net";

/**
 * Remote mode must be reachable from the kernel.
 *
 * `gateway-status` branches on the connection mode: in remote mode it probes
 * the configured endpoint with `diagnoseRemoteConnection` instead of running
 * the local PID/image check. Commit e7f9881 added that branch to index.ts but
 * `dispatch-table.json` was never regenerated, so it still classified the
 * channel as `delegate` → `isGatewayRunning()`. The kernel therefore ran the
 * LOCAL check against a remote connection: it always answered `false`, the Home
 * deck rendered `运行时不可达 / 远程：http://host.docker.internal:8642`, and a
 * gateway that answers `/health` 200 was reported as down.
 *
 * Measured on the live console kernel 2026-12-09:
 *   getConnectionConfig    → { mode: "remote", remoteUrl: "http://host.docker.internal:8642" }
 *   diagnoseRemoteConnection → { ok: true, runtime: "hermes" }
 *   gatewayStatus          → false          ← the bug
 *
 * SAFETY: the gateway is a stub on a loopback port in this process; no real
 * gateway and no operator machine are contacted.
 */

const SCRATCH_HOME = mkdtempSync(join(tmpdir(), "kernel-remote-"));
const ORIGINAL_HOME = process.env.HERMES_HOME;
process.env.HERMES_HOME = SCRATCH_HOME;
// The env override describes where THIS process runs and would win over the
// config file, so clear it for the duration of the suite.
const ORIGINAL_RUNTIME_URL = process.env.CONSOLE_RUNTIME_BASE_URL;
delete process.env.CONSOLE_RUNTIME_BASE_URL;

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

async function seededRegistry(): Promise<TestRegistry> {
  const { seedGenericBridge } = await import("../console-backend/generic-bridge");
  const registry = makeRegistry();
  await seedGenericBridge(registry as never, new Map() as never);
  return registry;
}

/** Point this profile at a remote gateway the way Settings would. */
function configureRemote(remoteUrl: string): void {
  writeFileSync(
    join(SCRATCH_HOME, "desktop.json"),
    JSON.stringify({
      connectionMode: "remote",
      remoteUrl,
      remoteApiKey: "",
      gatewayRuntimePreset: "hermes",
    }),
    "utf-8",
  );
}

let gateway: Server;
let gatewayUrl = "";

beforeAll(async () => {
  gateway = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"status":"ok","platform":"hermes-agent"}');
      return;
    }
    // A real gateway secures /v1 without a key. 401 (not 404) is what
    // `diagnoseRemoteConnection` accepts as "surface exists".
    res.writeHead(401, { "content-type": "application/json" });
    res.end('{"error":"gateway_auth_failed"}');
  });
  await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
});

afterAll(() => {
  gateway.close();
  if (ORIGINAL_HOME === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = ORIGINAL_HOME;
  if (ORIGINAL_RUNTIME_URL === undefined)
    delete process.env.CONSOLE_RUNTIME_BASE_URL;
  else process.env.CONSOLE_RUNTIME_BASE_URL = ORIGINAL_RUNTIME_URL;
  rmSync(SCRATCH_HOME, { recursive: true, force: true });
});

describe("remote-mode runtime status is bridged to the endpoint probe", () => {
  it("gateway-status reports a reachable remote gateway as up", async () => {
    configureRemote(gatewayUrl);
    const registry = await seededRegistry();
    const status = await registry.call("gatewayStatus", []);
    expect(status).toBe(true);
  });

  it("gateway-status still reports an unreachable endpoint as down", async () => {
    // A closed loopback port: diagnosis must be `unreachable`, not an error.
    configureRemote("http://127.0.0.1:1");
    const registry = await seededRegistry();
    const status = await registry.call("gatewayStatus", []);
    expect(status).toBe(false);
  });

  it("local-mode gateway-status keeps using the local process check", async () => {
    writeFileSync(
      join(SCRATCH_HOME, "desktop.json"),
      JSON.stringify({ connectionMode: "local", remoteUrl: "" }),
      "utf-8",
    );
    const registry = await seededRegistry();
    // No gateway is spawned in this suite, so the local check answers false
    // regardless of the stub server above.
    const status = await registry.call("gatewayStatus", []);
    expect(status).toBe(false);
  });
});

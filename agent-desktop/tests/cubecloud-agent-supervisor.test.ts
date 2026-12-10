/**
 * P1 — AI Workspace lifecycle supervisor tests
 * (`src/main/cubecloud-agent-supervisor.ts`).
 *
 * Contract row B of the workspace↔desktop control-console plan
 * (`docs/plans/2026-10-06-cubecloud-agent-integration-plan.md` §5.2):
 * the desktop can start/stop/probe the cubecloud-agent (AI Workspace)
 * server through the installed `omnigent` / `cubecloud-agent` CLI —
 * `omnigent server start` (detached, pidfile-tracked, reuse-gated on
 * config signature upstream) and `omnigent server stop`.
 *
 * Tests verify (mirroring `everos-sidecar.test.ts` conventions):
 *   1. Status returns `state: "stopped"` + reason when no CLI is on PATH.
 *   2. Status returns the probed running shape when the CLI exists and
 *      /health answers.
 *   3. Start() in no-binary mode reports `state: "stopped"` with a
 *      helpful reason — never throws.
 *   4. Stop() is a no-op when the CLI is absent and never throws.
 *   5. Workspace URL resolution prefers the CLI-reported URL and falls
 *      back to the probe default.
 *
 * Both `child_process` runs (`where.exe` + spawn) and `fetch` are mocked;
 * no real CLI or network I/O runs in tests.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "events";

const { spawnMock, spawnSyncMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  spawnSyncMock: vi.fn(),
}));

vi.mock("child_process", () => ({
  spawn: spawnMock,
  spawnSync: spawnSyncMock,
  default: { spawn: spawnMock, spawnSync: spawnSyncMock },
}));

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("cubecloud-agent supervisor", () => {
  beforeEach(() => {
    vi.resetModules();
    spawnMock.mockReset();
    spawnSyncMock.mockReset();
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("status returns stopped + reason when the CLI is not on PATH", async () => {
    const { getWorkspaceSupervisorStatus } = await import(
      "../src/main/cubecloud-agent-supervisor"
    );
    const result = getWorkspaceSupervisorStatus();
    expect(result.state).toBe("stopped");
    expect(result.running).toBe(false);
    expect(result.reason).toMatch(/PATH|resolve/i);
  });

  it("never throws from stop() when the CLI is absent", async () => {
    const { stopWorkspaceSupervisor } = await import(
      "../src/main/cubecloud-agent-supervisor"
    );
    await expect(stopWorkspaceSupervisor()).resolves.toBeDefined();
  });

  it("start in no-binary mode reports stopped with a helpful reason", async () => {
    const { startWorkspaceSupervisor } = await import(
      "../src/main/cubecloud-agent-supervisor"
    );
    const result = await startWorkspaceSupervisor();
    expect(result.state).toBe("stopped");
    expect(result.reason).toMatch(/PATH|resolve/i);
  });

  it("start spawns the resolved CLI server command and reaches running", async () => {
    // PATH lookup succeeds (where.exe returns a candidate line)
    spawnSyncMock.mockImplementation((cmd: unknown, args: unknown[]) => {
      if (Array.isArray(args) && args[0] === "cubecloud-agent") {
        return { error: null, status: 0, stdout: "C:\\mock\\cubecloud-agent.exe\n" };
      }
      return { error: null, status: 0, stdout: "C:\\mock-cwd\\nothing\n" };
    });
    const child = new EventEmitter() as EventEmitter & {
      pid: number;
      killed: boolean;
      kill: (s?: string) => boolean;
    };
    child.pid = 4242;
    child.killed = false;
    child.kill = () => true;
    spawnMock.mockReturnValue(child);

    // /health answers → the supervisor flips state to running via the
    // readiness probe.
    fetchMock.mockResolvedValue(jsonResponse({ status: "ok" }));

    const { startWorkspaceSupervisor, getWorkspaceSupervisorStatus } =
      await import("../src/main/cubecloud-agent-supervisor");

    const result = await startWorkspaceSupervisor({ port: 6767 });
    expect(result.state).toBe("running");
    expect(result.pid).toBe(4242);

    expect(getWorkspaceSupervisorStatus().running).toBe(true);
  });

  // The command contract belongs to the upstream CLI, not to us.
  //
  // Measured against agent-meow's own parser (`agent_meow/cli.py`):
  //   `omni server start --help` lists exactly one option, `--help`.
  //   `omni server start --port 6767` exits 2 with
  //     "Click CLI error: No such option '--port'."
  //
  // So the supervisor was spawning a command that can only fail, while
  // treating the spawned child as the server. The CLI picks its own free
  // loopback port and prints `Started background server at <url>`; the
  // supervisor has to read that line to learn where the server is.
  it("spawns `server start` with no port flag, because the CLI rejects one", async () => {
    spawnSyncMock.mockImplementation((cmd: unknown, args: unknown[]) => {
      if (Array.isArray(args) && args[0] === "cubecloud-agent") {
        return { error: null, status: 0, stdout: "C:\\mock\\cubecloud-agent.exe\n" };
      }
      return { error: null, status: 0, stdout: "C:\\mock-cwd\\nothing\n" };
    });
    const child = new EventEmitter() as EventEmitter & {
      pid: number;
      stdout: EventEmitter;
      stderr: EventEmitter;
    };
    child.pid = 4242;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    spawnMock.mockReturnValue(child);
    fetchMock.mockResolvedValue(jsonResponse({ status: "ok" }));

    const { startWorkspaceSupervisor } = await import(
      "../src/main/cubecloud-agent-supervisor"
    );
    void startWorkspaceSupervisor({ port: 6767 });

    const [command, argv] = spawnMock.mock.calls[0] as [string, string[]];
    expect(command).toBe("C:\\mock\\cubecloud-agent.exe");
    expect(argv.slice(0, 2)).toEqual(["server", "start"]);
    // The CLI has no `--port` option; passing one is an immediate usage error.
    expect(argv).not.toContain("--port");
    expect(argv).not.toContain("6767");
  });

  it("adopts the URL the CLI prints instead of assuming the requested port", async () => {
    spawnSyncMock.mockImplementation((cmd: unknown, args: unknown[]) => {
      if (Array.isArray(args) && args[0] === "cubecloud-agent") {
        return { error: null, status: 0, stdout: "C:\\mock\\cubecloud-agent.exe\n" };
      }
      return { error: null, status: 0, stdout: "C:\\mock-cwd\\nothing\n" };
    });
    const child = new EventEmitter() as EventEmitter & {
      pid: number;
      stdout: EventEmitter;
      stderr: EventEmitter;
    };
    child.pid = 4242;
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    spawnMock.mockReturnValue(child);
    // Nothing is listening on the requested port; the CLI's real port answers.
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("http://127.0.0.1:54321")
        ? jsonResponse({ status: "ok" })
        : Promise.reject(new Error("ECONNREFUSED")),
    );

    const { startWorkspaceSupervisor, getWorkspaceSupervisorStatus } =
      await import("../src/main/cubecloud-agent-supervisor");
    const pending = startWorkspaceSupervisor({ port: 6767 });

    // The CLI's actual output line, verbatim from `server_start()`.
    child.stdout.emit(
      "data",
      Buffer.from("Started background server at http://127.0.0.1:54321\n"),
    );

    const result = await pending;
    expect(result.state).toBe("running");
    expect(getWorkspaceSupervisorStatus().port).toBe(54321);
  });
});
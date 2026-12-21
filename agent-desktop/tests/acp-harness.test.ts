/**
 * First-class ACP pairing tests — `src/main/acp-client.ts` and
 * `src/main/harnesses/acp-harness.ts`.
 *
 * The client is transport-agnostic: these tests inject a fake ACP process that
 * speaks the verified wire shape (initialize → session/new → session/prompt →
 * session/update* → result), so no agent binary runs.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const { spawnSyncSpy } = vi.hoisted(() => ({ spawnSyncSpy: vi.fn() }));
vi.mock("child_process", () => ({
  spawnSync: spawnSyncSpy,
  default: { spawnSync: spawnSyncSpy },
}));
import type { HarnessTurnDelta } from "@cubecloud/platform-core";

vi.mock("../src/main/config", () => ({
  getConfigValue: () => null,
  setConfigValue: () => undefined,
  getConnectionConfig: () => ({ mode: "local" }),
  getPublicConnectionConfig: () => ({ mode: "local" }),
  readDesktopConfig: () => ({}),
  validateConfig: () => ({ valid: true, errors: [] }),
  getApiServerKey: () => "",
  getApiServerPort: () => 8642,
}));
vi.mock("../src/main/ssh-tunnel", () => ({
  isSshTunnelActive: () => false,
  getSshTunnelUrl: () => null,
}));

type Handler = (line: string) => void;

/** Fake ACP agent: answers initialize / session/new / session/prompt. */
function createFakeAcpAgent(script: {
  replyText?: string;
  thought?: string;
  tool?: boolean;
  stopReason?: string;
  failPrompt?: { code: number; message: string };
  exitEarly?: boolean;
}) {
  let onLine: Handler | null = null;
  const writes: Array<Record<string, unknown>> = [];
  let killed = false;

  const emit = (obj: Record<string, unknown>): void => {
    queueMicrotask(() => onLine?.(JSON.stringify(obj)));
  };

  return {
    process: {
      write(line: string) {
        const msg = JSON.parse(line) as Record<string, unknown>;
        writes.push(msg);
        const method = msg.method as string;
        if (method === "initialize") {
          emit({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
        } else if (method === "session/new") {
          emit({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "sess-1" } });
        } else if (method === "session/prompt") {
          if (script.exitEarly) {
            // simulate the process dying mid-turn via onExit
            return;
          }
          if (script.failPrompt) {
            emit({ jsonrpc: "2.0", id: msg.id, error: script.failPrompt });
            return;
          }
          if (script.thought) {
            emit({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "sess-1",
                update: {
                  sessionUpdate: "agent_thought_chunk",
                  content: { type: "text", text: script.thought },
                },
              },
            });
          }
          if (script.tool) {
            emit({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "sess-1",
                update: {
                  sessionUpdate: "tool_call",
                  toolCallId: "c1",
                  kind: "read",
                  _meta: { "raven.toolName": "read_file" },
                  rawInput: { path: "a" },
                },
              },
            });
            emit({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "sess-1",
                update: {
                  sessionUpdate: "tool_call_update",
                  toolCallId: "c1",
                  status: "completed",
                  content: [{ type: "content", text: "file contents" }],
                },
              },
            });
          }
          if (script.replyText) {
            emit({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "sess-1",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: script.replyText },
                },
              },
            });
          }
          emit({
            jsonrpc: "2.0",
            id: msg.id,
            result: { stopReason: script.stopReason ?? "end_turn" },
          });
        }
      },
      onLine(handler: Handler) {
        onLine = handler;
      },
      onExit(_handler: (code: number | null) => void) {
        /* exit is driven by the test */
      },
      kill() {
        killed = true;
      },
    },
    writes,
    get killed() {
      return killed;
    },
  };
}

async function collect(
  iterable: AsyncIterable<HarnessTurnDelta>,
): Promise<HarnessTurnDelta[]> {
  const out: HarnessTurnDelta[] = [];
  for await (const d of iterable) out.push(d);
  return out;
}

describe("acp client + harness (first-class pairing)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("drives initialize → session/new → session/prompt and streams text", async () => {
    const fake = createFakeAcpAgent({ replyText: "hello from acp", thought: "thinking" });
    const { runAcpTurn } = await import("../src/main/acp-client");
    const deltas = await collect(
      runAcpTurn("hi", {
        spawn: () => fake.process,
        command: "fake-acp",
        args: ["acp"],
      }),
    );
    const methods = fake.writes.map((w) => w.method);
    expect(methods).toEqual(
      expect.arrayContaining(["initialize", "session/new", "session/prompt"]),
    );
    expect(deltas.find((d) => d.type === "text")).toMatchObject({
      content: "hello from acp",
    });
    expect(deltas.find((d) => d.type === "reasoning")).toMatchObject({
      content: "thinking",
    });
    expect(deltas.at(-1)?.type).toBe("done");
    expect(fake.killed).toBe(true);
  });

  it("maps tool_call / tool_call_update onto canonical deltas", async () => {
    const fake = createFakeAcpAgent({ tool: true, replyText: "done" });
    const { runAcpTurn } = await import("../src/main/acp-client");
    const deltas = await collect(
      runAcpTurn("go", { spawn: () => fake.process, command: "fake-acp" }),
    );
    expect(deltas.find((d) => d.type === "tool_call")).toMatchObject({
      callId: "c1",
      name: "read_file",
    });
    expect(deltas.find((d) => d.type === "tool_result")).toMatchObject({
      callId: "c1",
      content: "file contents",
    });
  });

  it("surfaces an ACP error as a canonical error delta + done", async () => {
    const fake = createFakeAcpAgent({
      failPrompt: { code: -32602, message: "invalid params" },
    });
    const { runAcpTurn } = await import("../src/main/acp-client");
    const deltas = await collect(
      runAcpTurn("hi", { spawn: () => fake.process, command: "fake-acp" }),
    );
    const err = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(err?.code).toBe("protocol-error");
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("honestly reports no configured ACP agent", async () => {
    const { createAcpHarness } = await import(
      "../src/main/harnesses/acp-harness"
    );
    const harness = createAcpHarness({
      agents: () => [],
      pickAgent: () => null,
    });
    const deltas = await collect(
      harness.turns.runTurn({ sessionId: "s1", message: "hi", history: [] }),
    );
    const err = deltas.find((d) => d.type === "error") as
      | { code?: string; message: string }
      | undefined;
    expect(err?.code).toBe("provider-unavailable");
    expect(err?.message).toMatch(/acp\.agents/);
    expect(deltas.at(-1)?.type).toBe("done");
  });

  it("parses the acp.agents list from config.yaml", async () => {
    const { parseAcpAgents, splitCommand } = await import(
      "../src/main/harnesses/acp-harness"
    );
    const agents = parseAcpAgents(
      [
        "host:",
        "  name: cubecloud01",
        "acp:",
        "  agents:",
        "  - name: Raven",
        '    command: raven acp',
        "  - name: Hermes",
        '    command: "hermes acp --accept-hooks"',
      ].join("\n"),
    );
    expect(agents).toEqual([
      { name: "Raven", command: "raven acp" },
      { name: "Hermes", command: "hermes acp --accept-hooks" },
    ]);
    expect(splitCommand("hermes acp --accept-hooks")).toEqual({
      bin: "hermes",
      args: ["acp", "--accept-hooks"],
    });
  });

  it("persistent connection reuses one process and session across turns", async () => {
    const { createAcpConnection } = await import("../src/main/acp-client");
    let spawns = 0;
    const conn = createAcpConnection({
      command: "fake-acp",
      spawn: () => {
        spawns++;
        return createFakeAcpAgent({ replyText: "ok" }).process;
      },
    });
    const first = await collect(conn.turn("one"));
    const second = await collect(conn.turn("two"));
    expect(first.find((d) => d.type === "text")).toMatchObject({ content: "ok" });
    expect(second.find((d) => d.type === "text")).toMatchObject({ content: "ok" });
    // One process, one session — the whole point of a persistent connection.
    expect(spawns).toBe(1);
    expect(conn.sessionId).toBe("sess-1");
    expect(conn.alive).toBe(true);
    conn.dispose();
    expect(conn.alive).toBe(false);
  });

  it("harness keeps one ACP connection per session key and drops it on reset", async () => {
    const { createAcpHarness } = await import(
      "../src/main/harnesses/acp-harness"
    );
    const spawns: number[] = [];
    const harness = createAcpHarness({
      agents: () => [{ name: "Raven", command: "raven acp" }],
      pickAgent: () => ({ name: "Raven", command: "raven acp" }),
      spawn: () => {
        spawns.push(1);
        return createFakeAcpAgent({ replyText: "ok" }).process;
      },
    });
    await collect(
      harness.turns.runTurn({ sessionId: "sess-A", message: "one", history: [] }),
    );
    await collect(
      harness.turns.runTurn({ sessionId: "sess-A", message: "two", history: [] }),
    );
    expect(spawns.length).toBe(1);
    await harness.turns.resetSession("sess-A");
    await collect(
      harness.turns.runTurn({ sessionId: "sess-A", message: "three", history: [] }),
    );
    expect(spawns.length).toBe(2);
    await harness.turns.close();
  });

  it("merges the cubecloud-agent acp.agents list into the desktop reader", async () => {
    const { mergeAcpAgents } = await import(
      "../src/main/harnesses/acp-harness"
    );
    // Dedupe by name (case-insensitive); desktop list wins on collision.
    const merged = mergeAcpAgents(
      [{ name: "Raven", command: "raven acp" }],
      [
        { name: "raven", command: "raven acp --other" },
        { name: "Hermes", command: "hermes acp --accept-hooks" },
      ],
    );
    expect(merged).toEqual([
      { name: "Raven", command: "raven acp" },
      { name: "Hermes", command: "hermes acp --accept-hooks" },
    ]);
  });

  it("writeAcpAgents writes the desktop acp.agents block and readAcpAgents reads it back", async () => {
    const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    const mod = await import("../src/main/harnesses/acp-harness");
    const dir = mkdtempSync(join(tmpdir(), "acp-write-"));
    const file = join(dir, "config.yaml");
    writeFileSync(file, "model: x\n", "utf-8");
    // acpConfigPath() uses HERMES_HOME; point it at the temp dir for this test.
    const prevHome = process.env.HERMES_HOME;
    process.env.HERMES_HOME = dir;
    try {
      // Re-import so HERMES_HOME is re-read (homer caches it at module load).
      vi.resetModules();
      const fresh = await import("../src/main/harnesses/acp-harness");
      const ok = fresh.writeAcpAgents([{ name: "Raven", command: "raven acp" }], undefined);
      expect(ok.ok).toBe(true);
      const content = readFileSync(file, "utf-8");
      expect(content).toContain("acp:");
      expect(content).toContain("name: Raven");
      expect(content).toContain("raven acp");
      // readCubecloudAcpAgents never writes; it just reads the cubecloud file.
      expect(Array.isArray(fresh.readCubecloudAcpAgents())).toBe(true);
    } finally {
      if (prevHome === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = prevHome;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("bridges to cubecloud-agent own CLI (list/parse), never its config file", async () => {
    spawnSyncSpy.mockReset();
    spawnSyncSpy.mockImplementation((cmd: string) => {
      if (cmd === "where.exe" || cmd === "which") {
        return { status: 0, stdout: "C:\\tools\\cubecloud-agent.exe\n", stderr: "" } as any;
      }
      return {
        status: 0,
        stdout: JSON.stringify([{ name: "Raven", command: "raven acp", slug: "raven" }]),
        stderr: "",
      } as any;
    });
    vi.resetModules();
    const { readCubecloudAcpAgentsViaCli } = await import(
      "../src/main/harnesses/acp-harness"
    );
    const agents = readCubecloudAcpAgentsViaCli();
    expect(agents).toEqual([{ name: "Raven", command: "raven acp" }]);
    spawnSyncSpy.mockReset();
  });

  it("mutates the cubecloud list through its CLI add/remove verbs", async () => {
    spawnSyncSpy.mockReset();
    const calls: string[][] = [];
    spawnSyncSpy.mockImplementation((cmd: string, args?: any) => {
      if (cmd === "where.exe" || cmd === "which") {
        return { status: 0, stdout: "C:\\tools\\cubecloud-agent.exe\n", stderr: "" } as any;
      }
      calls.push(Array.isArray(args) ? args.map(String) : []);
      return { status: 0, stdout: "", stderr: "" } as any;
    });
    vi.resetModules();
    const { mutateCubecloudAcpAgentsViaCli } = await import(
      "../src/main/harnesses/acp-harness"
    );
    expect(mutateCubecloudAcpAgentsViaCli("add", { name: "Goose", command: "goose acp" })).toEqual({ ok: true });
    expect(mutateCubecloudAcpAgentsViaCli("remove", { name: "Raven" })).toEqual({ ok: true });
    expect(calls[0]).toEqual(["acp-agent", "add", "--name", "Goose", "--command", "goose acp"]);
    expect(calls[1]).toEqual(["acp-agent", "remove", "Raven"]);
    spawnSyncSpy.mockReset();
  });

  it("registry exposes the acp lane", async () => {
    const { createHarnessRegistry } = await import(
      "../src/main/harnesses/registry"
    );
    const registry = createHarnessRegistry();
    const lane = registry.adapters.get("acp");
    expect(lane?.profile.providerId).toBe("acp");
    expect(lane?.profile.transport).toBe("stdio");
    expect(lane?.profile.supportsTurnExecution).toBe(true);
  });
});

// End-to-end smoke: write through the production MCP writers, read back
// through the production reader (`listMcpServers`).
//
// Why this exists: the unit tests assert what is *written* to disk. That
// is not the same as what the app *shows the user*. `listMcpServers` is a
// separate hand-rolled parser, so a value can be written correctly and
// still surface wrong in the UI. This test crosses that boundary.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { join } from "path";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";

vi.mock("electron", () => ({
  BrowserWindow: class {
    static getAllWindows(): unknown[] {
      return [];
    }
  },
  ipcMain: {
    on: (): void => {},
    handle: (): void => {},
    removeHandler: (): void => {},
    removeAllListeners: (): void => {},
  },
  app: { getPath: (): string => tmpdir() },
}));

vi.mock("../src/main/utils", () => ({
  profileHome: (): string => process.env.HERMES_TEST_HOME ?? process.cwd(),
}));

const TEST_DIR = join(tmpdir(), `hermes-mcp-e2e-${Date.now()}`);

const BASE_CONFIG = `provider: openai

mcp_servers:
  github:
    command: npx
    args:
      - "-y"
      - "@modelcontextprotocol/server-github@2025.4.8"
    enabled: true

hermes:
  name: default
`;

beforeEach(() => {
  mkdirSync(TEST_DIR, { recursive: true });
  process.env.HERMES_TEST_HOME = TEST_DIR;
  writeFileSync(join(TEST_DIR, "config.yaml"), BASE_CONFIG);
});

afterEach(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
});

describe("MCP write → read round-trip (e2e)", () => {
  it("XERJ registration survives the read path intact", async () => {
    const { registerXerjMcpServer, listMcpServers } = await import(
      "../src/main/installer"
    );

    expect(registerXerjMcpServer().ok).toBe(true);

    const servers = listMcpServers();
    const xerj = servers.find((s) => s.name === "xerj");
    expect(xerj, "xerj must appear in the MCP list after registration").toBeTruthy();
    expect(xerj?.type).toBe("stdio");
    expect(xerj?.enabled).toBe(true);
    // `detail` is the display form: the executable plus its args, so the
    // MCP screen shows the command the user can actually run.
    expect(xerj?.detail).toBe("xerj mcp");
  });

  it("XERJ registration does not disturb existing servers", async () => {
    const { registerXerjMcpServer, listMcpServers } = await import(
      "../src/main/installer"
    );

    registerXerjMcpServer();

    const names = listMcpServers().map((s) => s.name);
    expect(names).toContain("github");
    expect(names).toContain("xerj");
  });

  it("XERJ re-registration stays idempotent through the read path", async () => {
    const { registerXerjMcpServer, listMcpServers } = await import(
      "../src/main/installer"
    );

    registerXerjMcpServer();
    registerXerjMcpServer();
    registerXerjMcpServer();

    const xerjRows = listMcpServers().filter((s) => s.name === "xerj");
    expect(xerjRows).toHaveLength(1);
  });

  it("an http server added via addMcpServer reads back with its URL", async () => {
    const { addMcpServer, listMcpServers } = await import(
      "../src/main/installer"
    );

    expect(
      addMcpServer({
        name: "context7",
        type: "http",
        enabled: true,
        detail: "https://mcp.context7.com/mcp",
      }).ok,
    ).toBe(true);

    const row = listMcpServers().find((s) => s.name === "context7");
    expect(row?.type).toBe("http");
    expect(row?.detail).toBe("https://mcp.context7.com/mcp");
  });

  it("a stdio command with spaces is not truncated by the reader", async () => {
    // Very common on Windows: "C:\Program Files\..." and multi-word
    // npx invocations. The reader must not cut the value at the first
    // space, or the UI shows a command the user cannot run.
    const { addMcpServer, listMcpServers } = await import(
      "../src/main/installer"
    );

    const detail = "npx -y @modelcontextprotocol/server-github@2025.4.8";
    expect(
      addMcpServer({ name: "spaced", type: "stdio", enabled: true, detail }).ok,
    ).toBe(true);

    const row = listMcpServers().find((s) => s.name === "spaced");
    expect(row?.detail, "the full command must survive the read path").toBe(
      detail,
    );
  });

  // Regression: Hermes exec's `command:` as a single executable path. It
  // does NOT run the value through a shell and does NOT split it. Writing
  // `command: 'npx -y firecrawl-mcp'` made Hermes look for a file literally
  // named "npx -y firecrawl-mcp" and fail with [WinError 2]. Hermes'
  // own `hermes mcp add --command npx --args ...` writes the split form,
  // and that is the only form it can launch — so every stdio server this
  // app installed was dead on arrival.
  it("a stdio command is written split into command + args", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const { readFileSync } = await import("fs");

    expect(
      addMcpServer({
        name: "firecrawl",
        type: "stdio",
        enabled: true,
        detail: "npx -y firecrawl-mcp",
      }).ok,
    ).toBe(true);

    const yaml = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    const block = yaml.slice(yaml.indexOf("  firecrawl:"));
    expect(block, "command must be the executable alone").toContain(
      "command: 'npx'",
    );
    expect(block, "args must be a YAML sequence").toContain("args:");
    expect(block).toContain("- 'firecrawl-mcp'");
    // The single-string form is exactly what Hermes cannot exec.
    expect(block).not.toContain("command: 'npx -y firecrawl-mcp'");
  });

  it("a quoted path with spaces stays one argument when split", async () => {
    const { splitStdioCommand } = await import("../src/main/installer");
    expect(
      splitStdioCommand('"C:\\Program Files\\nodejs\\npx.cmd" -y pkg'),
    ).toEqual({ command: "C:\\Program Files\\nodejs\\npx.cmd", args: ["-y", "pkg"] });
    expect(splitStdioCommand("npx -y firecrawl-mcp")).toEqual({
      command: "npx",
      args: ["-y", "firecrawl-mcp"],
    });
  });

  // Repair half of the same bug: installs created before the split writer
  // carry entries Hermes cannot launch, and would stay broken forever.
  it("normalizeMcpCommands repairs a legacy single-string command", async () => {
    const { normalizeMcpCommands, listMcpServers } = await import(
      "../src/main/installer"
    );
    const { readFileSync, writeFileSync } = await import("fs");

    // Legacy shape: the whole command line packed into `command:`.
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      `provider: openai

mcp_servers:
  legacy:
    command: 'npx -y firecrawl-mcp'
    enabled: true
  modern:
    command: 'npx'
    args:
      - '-y'
      - 'other'
    enabled: true
`,
    );

    expect(normalizeMcpCommands()).toEqual(["legacy"]);

    const yaml = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(yaml).toContain("command: 'npx'");
    expect(yaml).toContain("- 'firecrawl-mcp'");
    expect(yaml).not.toContain("command: 'npx -y firecrawl-mcp'");
    // Already-split entries are untouched.
    expect(yaml).toContain("- 'other'");
    // The read path still shows the full runnable command.
    expect(listMcpServers().find((s) => s.name === "legacy")?.detail).toBe(
      "npx -y firecrawl-mcp",
    );
  });

  it("normalizeMcpCommands is idempotent", async () => {
    const { normalizeMcpCommands } = await import("../src/main/installer");
    const { readFileSync, writeFileSync } = await import("fs");

    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      `mcp_servers:
  legacy:
    command: 'npx -y firecrawl-mcp'
    enabled: true
`,
    );

    expect(normalizeMcpCommands()).toEqual(["legacy"]);
    const once = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(normalizeMcpCommands()).toEqual([]);
    expect(readFileSync(join(TEST_DIR, "config.yaml"), "utf-8")).toBe(once);
  });

  it("normalizeMcpCommands reports each repaired server once", async () => {
    const { normalizeMcpCommands } = await import("../src/main/installer");
    const { writeFileSync } = await import("fs");

    // Regression: attribution scanned *backwards* over the already-emitted
    // output, so it matched the header of the entry above and reported
    // ["filesystem","filesystem",...] instead of each server once.
    writeFileSync(
      join(TEST_DIR, "config.yaml"),
      `mcp_servers:
  alpha:
    command: 'npx -y one'
    enabled: true
  beta:
    command: 'npx -y two'
    enabled: true
  gamma:
    command: 'npx -y three'
    enabled: true
`,
    );

    expect(normalizeMcpCommands()).toEqual(["alpha", "beta", "gamma"]);
  });

  it("a toggled server reads back disabled", async () => {
    const { setMcpServerEnabled, listMcpServers } = await import(
      "../src/main/installer"
    );

    expect(setMcpServerEnabled("github", false).ok).toBe(true);

    const row = listMcpServers().find((s) => s.name === "github");
    expect(row?.enabled).toBe(false);
  });
});

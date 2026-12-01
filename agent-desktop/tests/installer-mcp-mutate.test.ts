import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { join } from "path";
import { existsSync, mkdirSync, writeFileSync, rmSync } from "fs";
import { tmpdir } from "os";

const desktopConfigState = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock("../src/main/config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/main/config")>();
  return {
    ...actual,
    readDesktopConfig: vi.fn(() => ({ ...desktopConfigState.value })),
    writeDesktopConfig: vi.fn((data: Record<string, unknown>) => {
      desktopConfigState.value = { ...data };
    }),
  };
});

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
  app: {
    getPath: (): string => tmpdir(),
  },
}));

// profileHome() reads HERMES_HOME (or LOCALAPPDATA/hermes) at module
// load time. For these unit tests we don't want the real home
// resolution to fire; we point it at TEST_DIR so profileHome(undefined)
// resolves there. The mock has to be declared before any import that
// pulls in installer.ts.
vi.mock("../src/main/utils", () => ({
  profileHome: (profile?: string): string =>
    process.env.HERMES_TEST_HOME ?? process.cwd(),
}));

const TEST_DIR = join(tmpdir(), `hermes-mcp-mut-${Date.now()}`);

const SAMPLE_YAML = `provider: openai

mcp_servers:
  github:
    command: npx
    args:
      - "-y"
      - "@modelcontextprotocol/server-github@2025.4.8"
    enabled: true
  exa:
    type: http
    url: https://mcp.exa.ai/mcp
    enabled: true
  playwright:
    command: npx
    args:
      - "-y"
      - "@playwright/mcp@0.0.69"
    enabled: false

hermes:
  name: default
`;

beforeEach(() => {
  desktopConfigState.value = {};
  mkdirSync(TEST_DIR, { recursive: true });
  // profileHome() reads HERMES_TEST_HOME (via our mock) as the home
  // root and writes config.yaml there.
  process.env.HERMES_TEST_HOME = TEST_DIR;
  writeFileSync(join(TEST_DIR, "config.yaml"), SAMPLE_YAML);
});

afterEach(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
});

describe("setMcpServerEnabled", () => {
  it("flips an existing enabled: true to false", async () => {
    const { setMcpServerEnabled } = await import("../src/main/installer");
    const res = setMcpServerEnabled("github", false);
    expect(res.ok).toBe(true);
  });

  it("flips an existing enabled: false to true", async () => {
    const { setMcpServerEnabled } = await import("../src/main/installer");
    const res = setMcpServerEnabled("playwright", true);
    expect(res.ok).toBe(true);
  });

  it("returns ok: false when the server does not exist", async () => {
    const { setMcpServerEnabled } = await import("../src/main/installer");
    const res = setMcpServerEnabled("ghost", true);
    expect(res.ok).toBe(false);
  });

  it("rejects names that contain invalid characters", async () => {
    const { setMcpServerEnabled } = await import("../src/main/installer");
    const res = setMcpServerEnabled("bad name!", true);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/invalid/i);
  });

  it("preserves surrounding YAML when toggling", async () => {
    const { setMcpServerEnabled } = await import("../src/main/installer");
    setMcpServerEnabled("github", false);
    const updated = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    // Untouched sections are preserved.
    expect(updated).toContain("provider: openai");
    expect(updated).toContain("hermes:");
    expect(updated).toContain("name: default");
    // The github server's enabled: was true and is now false.
    const githubBlock = updated.match(
      /github:\n((?:[ \t]+.+\n)*)/m,
    )?.[0];
    expect(githubBlock).toBeTruthy();
    expect(githubBlock).toMatch(/enabled:\s*false/);
    // exa is untouched (enabled: true).
    const exaBlock = updated.match(/exa:\n((?:[ \t]+.+\n)*)/m)?.[0] ?? "";
    expect(exaBlock).toMatch(/enabled:\s*true/);
  });
});

describe("addMcpServer", () => {
  it("appends a new http server to the block", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const res = addMcpServer({
      name: "context7",
      type: "http",
      enabled: true,
      detail: "https://mcp.context7.com/mcp",
    });
    expect(res.ok).toBe(true);
  });

  it("rejects duplicate names", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const res = addMcpServer({
      name: "github",
      type: "http",
      enabled: true,
      detail: "https://x.example/mcp",
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already exists/i);
  });

  // `sse` is the legacy HTTP+SSE transport that fastapi-mcp and most
  // Python MCP servers expose (DataFlow mounts /mcp at :8000). Without
  // it the only way to register such a server was hand-editing
  // config.yaml, which is exactly what the MCP screen exists to avoid.
  it("appends an sse server and writes an explicit type", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const res = addMcpServer({
      name: "dataflow",
      type: "sse",
      enabled: true,
      detail: "http://127.0.0.1:8000/mcp",
    });
    expect(res.ok).toBe(true);

    const { readFileSync } = await import("fs");
    const yaml = readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");
    expect(yaml).toContain("dataflow:");
    expect(yaml).toContain("type: sse");
    expect(yaml).toContain('url: "http://127.0.0.1:8000/mcp"');
  });

  it("round-trips an sse server through listMcpServers", async () => {
    const { addMcpServer, listMcpServers } = await import(
      "../src/main/installer"
    );
    addMcpServer({
      name: "dataflow",
      type: "sse",
      enabled: true,
      detail: "http://127.0.0.1:8000/mcp",
    });

    const row = listMcpServers().find((s) => s.name === "dataflow");
    expect(row?.type).toBe("sse");
    expect(row?.enabled).toBe(true);
    expect(row?.detail).toBe("http://127.0.0.1:8000/mcp");
  });

  it("infers type from shape for configs without an explicit type", async () => {
    const { listMcpServers } = await import("../src/main/installer");
    const byName = Object.fromEntries(
      listMcpServers().map((s) => [s.name, s.type]),
    );
    // `exa` has `type: http` + url; `github` has only a command.
    expect(byName.exa).toBe("http");
    expect(byName.github).toBe("stdio");
  });

  it("rejects a remote transport whose detail is not a URL", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const res = addMcpServer({
      name: "bogus",
      type: "sse",
      enabled: true,
      detail: "npx -y something",
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/http/i);
  });

  it("rejects names that contain invalid characters", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const res = addMcpServer({
      name: "has space",
      type: "http",
      enabled: true,
      detail: "https://x.example/mcp",
    });
    expect(res.ok).toBe(false);
  });

  it("rejects empty or overlong detail fields", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const empty = addMcpServer({
      name: "newone",
      type: "http",
      enabled: true,
      detail: "",
    });
    expect(empty.ok).toBe(false);
    const long = addMcpServer({
      name: "newone2",
      type: "http",
      enabled: true,
      detail: "x".repeat(3000),
    });
    expect(long.ok).toBe(false);
  });
});

describe("removeMcpServer", () => {
  it("removes an existing server", async () => {
    const { removeMcpServer } = await import("../src/main/installer");
    const res = removeMcpServer("playwright");
    expect(res.ok).toBe(true);
  });

  it("returns ok: false when the server does not exist", async () => {
    const { removeMcpServer } = await import("../src/main/installer");
    const res = removeMcpServer("ghost");
    expect(res.ok).toBe(false);
  });

  it("rejects names that contain invalid characters", async () => {
    const { removeMcpServer } = await import("../src/main/installer");
    const res = removeMcpServer("bad name!");
    expect(res.ok).toBe(false);
  });
});

describe("registerXerjMcpServer", () => {
  it("registers the origin and secret saved through the public config boundary", async () => {
    const { saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const secret = "ApiKey mcp-registration-secret";
    const saved = saveXerjPublicConfig({
      baseUrl: "https://xerj.example.test:9443/",
      authHeader: secret,
    });
    expect(saved.config).toEqual({
      baseUrl: "https://xerj.example.test:9443",
      authConfigured: true,
    });
    expect(JSON.stringify(saved)).not.toContain(secret);

    const { registerXerjMcpServer } = await import("../src/main/installer");
    expect(registerXerjMcpServer().ok).toBe(true);

    const updated = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    expect(updated).toContain(
      "XERJ_URL: 'https://xerj.example.test:9443'",
    );
    expect(updated).toContain(`XERJ_AUTH: '${secret}'`);
  });

  it("keeps the registered config on the saved origin after a rejected origin change", async () => {
    const { saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const secret = "ApiKey retained-registration-secret";
    expect(
      saveXerjPublicConfig({
        baseUrl: "https://xerj.example.test:9443",
        authHeader: secret,
      }).ok,
    ).toBe(true);
    expect(
      saveXerjPublicConfig({
        baseUrl: "https://other.example.test:9555",
      }),
    ).toMatchObject({ ok: false });

    const { registerXerjMcpServer } = await import("../src/main/installer");
    expect(registerXerjMcpServer().ok).toBe(true);

    const updated = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    expect(updated).toContain("XERJ_URL: 'https://xerj.example.test:9443'");
    expect(updated).toContain(`XERJ_AUTH: '${secret}'`);
    expect(updated).not.toContain("https://other.example.test:9555");
  });

  it("adds a xerj stdio entry with args and env", async () => {
    const { registerXerjMcpServer } = await import("../src/main/installer");
    const res = registerXerjMcpServer();
    expect(res.ok).toBe(true);
    const updated = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    const xerjBlock = updated.match(/xerj:\n((?:[ \t]+.+\n)*)/m)?.[0] ?? "";
    expect(xerjBlock).toContain('command: "xerj"');
    expect(xerjBlock).toContain('"mcp"');
    expect(xerjBlock).toContain("XERJ_URL");
    expect(xerjBlock).toContain("enabled: true");
  });

  it("replaces an existing xerj entry instead of duplicating it", async () => {
    const { registerXerjMcpServer } = await import("../src/main/installer");
    expect(registerXerjMcpServer().ok).toBe(true);
    expect(registerXerjMcpServer().ok).toBe(true);
    const updated = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    const matches = updated.match(/^[ ]{2}xerj:\s*$/gm) ?? [];
    expect(matches).toHaveLength(1);
  });

  it("writes single-quoted YAML scalars so backslashes survive", async () => {
    // A Windows-style path or a base64 key must not be reinterpreted as
    // YAML double-quote escapes. Single quotes make backslashes literal.
    const { registerXerjMcpServer } = await import("../src/main/installer");
    expect(registerXerjMcpServer().ok).toBe(true);
    const updated = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    // No double-quoted env values anywhere in the xerj block.
    expect(updated).not.toMatch(/XERJ_(URL|AUTH):\s*"/);
    expect(updated).toMatch(/XERJ_URL:\s*'http:\/\/127\.0\.0\.1:9200'/);
  });
});

// The append path (add-mcp-server) had the same double-quote bug as the
// XERJ path. Both now share `yamlScalar`, so this pins the shared
// behaviour: a value containing a backslash and a single quote must
// round-trip through the emitted YAML unchanged.
describe("MCP YAML scalar escaping", () => {
  it("does not let a backslash become an escape character", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    // Representative of a real Windows path and a base64 key.
    const detail = String.raw`"C:\Users\me\mcp server\run.cmd"`;
    expect(
      addMcpServer({ name: "winpath", type: "stdio", enabled: true, detail })
        .ok,
    ).toBe(true);

    const written = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    const line = written
      .split("\n")
      .find((l) => l.includes("run.cmd"));
    expect(line, "the emitted command line must be present").toBeTruthy();
    // A double-quoted scalar would have turned `\U` into an escape.
    expect(line?.trim().startsWith("command: '")).toBe(true);
    // Backslashes are preserved verbatim inside single quotes, and the
    // quoting that held the path together is not part of the path.
    expect(line).toContain(String.raw`C:\Users\me\mcp server\run.cmd`);
  });

  it("doubles embedded single quotes so the scalar stays valid", async () => {
    const { addMcpServer } = await import("../src/main/installer");
    const detail = `npx -y '@scope/pkg@1.0.0' it's`;
    expect(
      addMcpServer({ name: "quoted", type: "stdio", enabled: true, detail })
        .ok,
    ).toBe(true);

    const written = await import("fs").then((m) =>
      m.readFileSync(join(TEST_DIR, "config.yaml"), "utf-8"),
    );
    // YAML single-quoted style escapes `'` by doubling it.
    expect(written).toContain(`it''s`);
  });
});

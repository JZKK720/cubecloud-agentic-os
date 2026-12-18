// V2.10.87 — generated-artifact freshness.
//
// Purpose: pin the root cause of the "dispatch-table generator disagrees
// with the parity checker" defect.
//
// What actually happened (verified, not guessed): parity-check-v2.cjs
// reads generated-route-map.json, NOT dispatch-table.json. The committed
// route map was stale — it listed 309 preload methods while the preload
// source had 312. The six missing entries (listManagedApps, officecliRun,
// officecliView, officecliStatus, probeLocalLlm, probeMcpServer) therefore
// never entered the kernel capability set, and regenerating the dispatch
// table alone made parity fail on all six.
//
// The fix is not a code change in the generator: the two generated
// artifacts are outputs of two different scripts and must be regenerated
// together. This test fails if either artifact is stale, so the next
// person hits a clear message instead of a confusing parity failure.
//
// V2.10.96 — dispatch-table.json freshness. The 2026-12-08 change to
// `gateway-status` (a bare `() => isGatewayRunning()` delegate became a
// three-branch mode router) was never regenerated into the table, so the
// kernel kept calling the LOCAL process check for a REMOTE connection and
// answered `false`. Measured live: gatewayStatus → false while
// diagnoseRemoteConnection → ok:true. No existing check could see it:
// parity-check-v2 proves a channel EXISTS, and audit-delegate-exports
// proves its target RESOLVES — neither compares classification to source.
// This test regenerates the table and diffs it, so ANY future handler
// change that alters classification fails here.

import { describe, expect, it } from "vitest";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";

const requireCjs = createRequire(import.meta.url);
const consoleBackend = join(process.cwd(), "console-backend");

function runGenerator(script: string): string {
  // The generators write to disk; run them against a temp copy is
  // overkill for a test, so instead we compare the committed artifact's
  // own reported totals against a fresh parse of the source of truth.
  const modulePath = join(consoleBackend, script);
  return modulePath;
}

function committed(name: string): any {
  return JSON.parse(readFileSync(join(consoleBackend, name), "utf8"));
}

/**
 * Regenerate the dispatch table into a temp file and return the parsed result.
 * `generatedAt` is a timestamp and is excluded from every comparison.
 */
function regenerateDispatchTable(): any {
  const dir = mkdtempSync(join(tmpdir(), "dispatch-table-"));
  const outPath = join(dir, "dispatch-table.json");
  try {
    execFileSync(
      process.execPath,
      [join(consoleBackend, "extract-dispatch-table.cjs"), "--out", outPath],
      { cwd: process.cwd(), stdio: "pipe" },
    );
    return JSON.parse(readFileSync(outPath, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("generated console-backend artifacts are not stale", () => {
  it("generated-route-map.json covers every preload method", () => {
    const preload = readFileSync(
      join(process.cwd(), "src", "preload", "index.ts"),
      "utf8",
    );
    // Count top-level contextBridge members the same way extract-route-map
    // does: 2-space-indented `name: (` shapes.
    const memberLines = preload
      .split("\n")
      .map((l) => l.replace(/\r$/, ""))
      .filter((l) => /^ {2}([a-zA-Z]\w*):\s*(\(|async|function)/.test(l));
    const map = committed("generated-route-map.json");
    expect(memberLines.length).toBeGreaterThan(0);
    expect(map.totals.methods).toBe(memberLines.length);
  });

  it("generated-route-map.json records the six channels that previously vanished", () => {
    // Regression pin: these were absent from the stale artifact, which is
    // what made the dispatch table regeneration fail parity.
    const map = committed("generated-route-map.json");
    const byName = new Map<string, any>(
      map.methods.map((m: any) => [m.name, m]),
    );
    for (const [name, channel] of [
      ["listManagedApps", "list-managed-apps"],
      ["officecliRun", "officecli-run"],
      ["officecliView", "officecli-view"],
      ["officecliStatus", "officecli-status"],
      ["probeLocalLlm", "probe-local-llm"],
      ["probeMcpServer", "probe-mcp-server"],
    ] as const) {
      const entry = byName.get(name);
      expect(entry, `${name} missing from generated-route-map.json`).toBeDefined();
      expect(entry.channel).toBe(channel);
    }
  });

  it("generated-route-map.json records the Xerj and Foundry control routes", () => {
    const map = committed("generated-route-map.json");
    const byName = new Map<string, any>(
      map.methods.map((m: any) => [m.name, m]),
    );
    for (const [name, channel] of [
      ["xerjConfigRead", "xerj-config-read"],
      ["xerjConfigSave", "xerj-config-save"],
      ["openvikingConfigRead", "openviking-config-read"],
      ["openvikingConfigSave", "openviking-config-save"],
      ["openvikingConfigProbe", "openviking-config-probe"],
      ["helixFoundryStart", "helix-foundry-start"],
      ["helixFoundryStop", "helix-foundry-stop"],
    ] as const) {
      const entry = byName.get(name);
      expect(entry, `${name} missing from generated-route-map.json`).toBeDefined();
      expect(entry.channel).toBe(channel);
    }
  });

  it("records the configured XERJ probe route", () => {
    const map = committed("generated-route-map.json");
    const entry = (map.methods as any[]).find(
      (method) => method.name === "xerjProbeConfigured",
    );
    expect(entry).toEqual({
      name: "xerjProbeConfigured",
      channel: "xerj-probe-configured",
      kind: "invoke",
    });
  });

  it("dispatch-table.json has an entry for every generated kernel channel", () => {
    const map = committed("generated-route-map.json");
    const table = committed("dispatch-table.json");
    const tableChannels = new Set<string>(
      table.entries.map((e: any) => e.channel),
    );
    // Push channels ride SSE and are not dispatch-table entries. `send`
    // channels (ipcMain.on / ack shape, e.g. show-media-menu) are
    // registered as kernel capabilities but are not dispatch-table
    // entries either — the table only maps handle() channels.
    const push = new Set<string>(map.pushChannels ?? []);
    const invokable = (map.methods as any[])
      .filter((m) => m.kind === "invoke" && m.channel && !push.has(m.channel))
      // getPathForFile is a direct webUtils call with no IPC channel.
      .filter((m) => m.name !== "getPathForFile");
    const missing = invokable
      .map((m) => m.channel as string)
      .filter((c) => !tableChannels.has(c));
    expect(missing, `channels missing from dispatch-table.json: ${missing.join(", ")}`).toEqual([]);
  });

  it("dispatch-table.json matches a fresh extraction from src/main/index.ts", () => {
    const fresh = regenerateDispatchTable();
    const stored = committed("dispatch-table.json");

    // Compare the CLASSIFICATION only. `generatedAt` is a timestamp, so the
    // entries array is what "stale" means here — a change to how index.ts
    // classifies a handler must be regenerated into the committed table.
    const byChannel = (t: any): Map<string, any> =>
      new Map(t.entries.map((e: any) => [e.channel, e]));

    const freshMap = byChannel(fresh);
    const storedMap = byChannel(stored);

    const missing = [...freshMap.keys()].filter((c) => !storedMap.has(c));
    const extra = [...storedMap.keys()].filter((c) => !freshMap.has(c));
    expect(
      missing,
      `handlers in index.ts with no dispatch-table entry: ${missing.join(", ")}`,
    ).toEqual([]);
    expect(
      extra,
      `dispatch-table entries with no handler in index.ts: ${extra.join(", ")}`,
    ).toEqual([]);

    const stale: string[] = [];
    for (const [channel, freshEntry] of freshMap) {
      const storedEntry = storedMap.get(channel);
      if (JSON.stringify(freshEntry) !== JSON.stringify(storedEntry)) {
        stale.push(
          `${channel}\n    committed:   ${JSON.stringify(storedEntry)}\n    regenerated: ${JSON.stringify(freshEntry)}`,
        );
      }
    }
    expect(
      stale,
      "dispatch-table.json is stale — regenerate with `node " +
        "console-backend/extract-dispatch-table.cjs` (cwd agent-desktop):\n  " +
        stale.join("\n  "),
    ).toEqual([]);

    expect(stored.totals).toEqual(fresh.totals);
  });
});

describe("compose console origin defaults", () => {
  it("uses the published GHCR release image contract in the full stack", () => {
    const source = readFileSync(
      join(process.cwd(), "..", "compose.stack.yaml"),
      "utf8",
    );
    expect(source).toContain(
      "image: ${CONSOLE_IMAGE:-ghcr.io/jzkk720/cubecloud-console-backend}:${CONSOLE_IMAGE_TAG:-sha-62c1f51@sha256:09107dc993d38a53c7367844edd53064b946984ac876d4a652ff0a446d1e5bee}",
    );
    expect(source).toContain("pull_policy: ${CONSOLE_PULL:-missing}");
  });

  it("forwards the host runtime and gateway secret in the full stack", () => {
    const source = readFileSync(
      join(process.cwd(), "..", "compose.stack.yaml"),
      "utf8",
    );
    expect(source).toContain(
      "CONSOLE_RUNTIME_BASE_URL: ${CONSOLE_RUNTIME_BASE_URL:-http://host.docker.internal:8642}",
    );
    expect(source).toContain(
      "HERMES_API_SERVER_KEY: ${HERMES_API_SERVER_KEY:-}",
    );
  });

  it("copies every standalone Foundry AI provider setting", () => {
    const standalone = readFileSync(
      join(
        process.cwd(),
        "resources",
        "foundry",
        "compose.yaml",
      ),
      "utf8",
    );
    const fullStack = readFileSync(
      join(process.cwd(), "..", "compose.stack.yaml"),
      "utf8",
    );
    const providerSettings =
      standalone.match(/^\s+HELIX_FOUNDRY__AI__.+$/gm) ?? [];

    expect(providerSettings.length).toBeGreaterThan(0);
    for (const setting of providerSettings) {
      expect(fullStack).toContain(setting.trim());
    }
  });

  it("pins full-stack volumes to the canonical existing names", () => {
    const source = readFileSync(
      join(process.cwd(), "..", "compose.stack.yaml"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    for (const [key, name] of [
      ["console-data", "cc_console-data"],
      ["secrets", "cubecloud-foundry_secrets"],
      ["work", "cubecloud-foundry_work"],
      ["storage", "cubecloud-foundry_storage"],
      ["mysql", "cubecloud-foundry_mysql"],
      ["helix", "cubecloud-foundry_helix"],
    ] as const) {
      expect(source).toContain(
        `  ${key}:\n    name: ${name}\n    external: true`,
      );
    }
  });

  it("bounds Vector to the two supported console containers", () => {
    const source = readFileSync(
      join(process.cwd(), "..", "observability", "vector.yaml"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const dockerLogs = source.slice(
      source.indexOf("  docker_logs:"),
      source.indexOf("\n\ntransforms:"),
    );

    expect(dockerLogs).toContain(
      '    include_containers:\n      - "cc-console-backend-1"\n      - "cubecloud-stack-console-backend-1"',
    );
    const containerNames = [...dockerLogs.matchAll(/^\s+- "([^"]+)"$/gm)].map(
      (match) => match[1],
    );
    // An omitted or empty filter would make this source unbounded.
    expect(containerNames).toEqual([
      "cc-console-backend-1",
      "cubecloud-stack-console-backend-1",
    ]);
  });

  it.each(["compose.console.yaml", "compose.stack.yaml"])(
    "%s follows the published loopback port",
    (composeFile) => {
      const source = readFileSync(
        join(process.cwd(), "..", composeFile),
        "utf8",
      );
      expect(source).toContain(
        "CONSOLE_PUBLIC_ORIGIN: ${CONSOLE_PUBLIC_ORIGIN:-http://127.0.0.1:${CONSOLE_PORT:-6770}}",
      );
    },
  );

  it("publishes the console port on loopback only", () => {
    const source = readFileSync(
      join(process.cwd(), "..", "compose.console.yaml"),
      "utf8",
    );
    expect(source).toContain(
      '- "127.0.0.1:${CONSOLE_PORT:-6770}:6770"',
    );
  });
});

// Keep the unused helper referenced only for documentation purposes; it
// is deliberately not invoked because the generators mutate files on disk
// and this suite asserts on committed state, matching CI.
void runGenerator;
void requireCjs;

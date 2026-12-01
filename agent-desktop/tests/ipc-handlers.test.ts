import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..");
const indexSrc = readFileSync(join(ROOT, "src/main/index.ts"), "utf-8");
const preloadSrc = readFileSync(join(ROOT, "src/preload/index.ts"), "utf-8");
const xerjToolsSrc = readFileSync(
  join(ROOT, "src/main/managed-apps/tools.ts"),
  "utf-8",
);
const genericBridgeSrc = readFileSync(
  join(ROOT, "console-backend/generic-bridge.ts"),
  "utf-8",
);
const foundryManagedSrc = readFileSync(
  join(ROOT, "src/main/managed-apps/helix-foundry.ts"),
  "utf-8",
);

/**
 * Extract all IPC channel names registered in main/index.ts.
 */
function extractIpcHandleChannels(src: string): string[] {
  const channels: string[] = [];
  const re = /ipcMain\.handle\(\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    channels.push(m[1]);
  }
  return [...new Set(channels)];
}

/**
 * Extract all ipcRenderer.invoke channel names from preload.
 */
function extractPreloadInvokeChannels(src: string): string[] {
  const channels: string[] = [];
  const re = /ipcRenderer\.invoke\(\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    channels.push(m[1]);
  }
  return [...new Set(channels)];
}

const mainChannels = extractIpcHandleChannels(indexSrc);
const preloadChannels = extractPreloadInvokeChannels(preloadSrc);

describe("IPC Handler ↔ Preload Consistency", () => {
  it("main process registers IPC handlers", () => {
    expect(mainChannels.length).toBeGreaterThan(30);
  });

  it("preload invokes IPC channels", () => {
    expect(preloadChannels.length).toBeGreaterThan(30);
  });

  it("every preload invoke has a matching main handler", () => {
    const missing = preloadChannels.filter((ch) => !mainChannels.includes(ch));
    expect(missing).toEqual([]);
  });

  it("every main handler has a matching preload invoke", () => {
    const missing = mainChannels.filter((ch) => !preloadChannels.includes(ch));
    expect(missing).toEqual([]);
  });
});

// ─── New feature handlers registered ────────────────────

describe("New IPC handlers from v0.8/v0.9 features", () => {
  const newChannels = [
    "run-hermes-backup",
    "run-hermes-import",
    "read-logs",
    "run-hermes-dump",
    "list-mcp-servers",
    "discover-memory-providers",
    "helix-foundry-start",
    "helix-foundry-stop",
    "xerj-probe-configured",
    "xerj-config-read",
    "xerj-config-save",
  ];

  for (const ch of newChannels) {
    it(`main has handler: ${ch}`, () => {
      expect(mainChannels).toContain(ch);
    });

    it(`preload invokes: ${ch}`, () => {
      expect(preloadChannels).toContain(ch);
    });
  }
});

describe("XERJ config IPC boundary", () => {
  it("imports the public config helpers and shared validator in main", () => {
    expect(indexSrc).toContain("validateXerjConfigPatchInput,");
    expect(indexSrc).toMatch(
      /ipcMain\.handle\(\s*"xerj-config-read",\s*\(\)\s*=>\s*readXerjPublicConfig\(\),?\s*\);?/,
    );
    expect(indexSrc).toMatch(
      /ipcMain\.handle\(\s*"xerj-config-save",[\s\S]*?saveXerjPublicConfig\(validateXerjConfigPatchInput\(patch\)\),?\s*\);/,
    );
  });

  it("uses the shared validator in the kernel bridge", () => {
    expect(genericBridgeSrc).toMatch(
      /import \{[\s\S]*?validateXerjConfigPatchInput,[\s\S]*?\} from "\.\.\/src\/main\/managed-apps\/tools\.ts";/,
    );
    expect(genericBridgeSrc).toContain(
      "const patch = validateXerjConfigPatchInput(args[0]);",
    );
    expect(genericBridgeSrc).not.toMatch(
      /function\s+validateXerj(?:Config)?PatchInput/,
    );
  });

  it("allowlists only the documented config fields and primitive types", () => {
    expect(xerjToolsSrc).toMatch(
      /export function validateXerjConfigPatchInput\([\s\S]*?\): XerjConfigPatch/,
    );
    expect(xerjToolsSrc).toMatch(
      /validateXerjConfiguredProbeOptionsInput\([\s\S]*?key !== "authHeader"/,
    );
    expect(xerjToolsSrc).toMatch(
      /typeof patch\.baseUrl !== "string"[\s\S]*?typeof patch\.authHeader !== "string"[\s\S]*?typeof patch\.clearAuth !== "boolean"/,
    );
    expect(indexSrc).not.toMatch(
      /function\s+validateXerj(?:Config)?PatchInput/,
    );
  });

  it("routes configured probes through the secret-safe main and kernel helpers", () => {
    expect(indexSrc).toMatch(
      /ipcMain\.handle\(\s*"xerj-probe-configured",[\s\S]*?probeXerjConfigured\([\s\S]*?validateXerjConfiguredProbeOptionsInput\(options\)/,
    );
    expect(genericBridgeSrc).toContain(
      'case "xerj-probe-configured":',
    );
    expect(genericBridgeSrc).toMatch(
      /validateXerjConfiguredProbeOptionsInput\(args\[1\]\)[\s\S]*?tools\.probeXerjConfigured/,
    );
    expect(xerjToolsSrc).toContain(
      'new Set(["baseUrl", "authHeader", "clearAuth"])',
    );
    expect(xerjToolsSrc).toMatch(
      /export async function probeXerjConfigured\([\s\S]*?loadXerjAppConfig\(\)[\s\S]*?normalizeXerjBaseUrl\(/,
    );
  });
});

describe("Foundry read connection boundary", () => {
  it("routes every desktop Foundry read through the discovery-bound resolver", () => {
    expect(indexSrc.match(/resolveFoundryReadConnection\(\)/g)).toHaveLength(4);
    expect(indexSrc).not.toContain("FOUNDRY_API_PORT");
  });

  it("routes every kernel Foundry read through the same resolver", () => {
    expect(
      genericBridgeSrc.match(
        /mod\.resolveFoundryReadConnection/g,
      ),
    ).toHaveLength(3);
    expect(genericBridgeSrc).not.toContain("FOUNDRY_API_PORT");
  });

  it("routes managed inventory reads through the accepted discovery", () => {
    expect(foundryManagedSrc).toContain(
      "resolveFoundryReadConnection({",
    );
    expect(foundryManagedSrc).toContain("discovery: found");
    expect(foundryManagedSrc).not.toContain("readSiteToken");
  });
});

// ─── Legacy handlers still present ──────────────────────

describe("Legacy IPC handlers preserved", () => {
  const legacyChannels = [
    "check-install",
    "start-install",
    "get-hermes-version",
    "run-hermes-doctor",
    "run-hermes-update",
    "get-env",
    "set-env",
    "get-config",
    "set-config",
    "get-model-config",
    "set-model-config",
    "send-message",
    "abort-chat",
    "start-gateway",
    "stop-gateway",
    "gateway-status",
    "get-platform-enabled",
    "set-platform-enabled",
    "list-sessions",
    "get-session-messages",
    "list-profiles",
    "create-profile",
    "list-cron-jobs",
    "create-cron-job",
    "open-external",
  ];

  for (const ch of legacyChannels) {
    it(`${ch} handler still registered`, () => {
      expect(mainChannels).toContain(ch);
    });
  }
});

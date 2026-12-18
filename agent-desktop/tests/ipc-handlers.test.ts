import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const ROOT = join(__dirname, "..");
const indexSrc = readFileSync(join(ROOT, "src/main/index.ts"), "utf-8");
const preloadSrc = readFileSync(join(ROOT, "src/preload/index.ts"), "utf-8");
const preloadTypesSrc = readFileSync(
  join(ROOT, "src/preload/index.d.ts"),
  "utf-8",
);
const xerjToolsSrc = readFileSync(
  join(ROOT, "src/main/managed-apps/tools.ts"),
  "utf-8",
);
const genericBridgeSrc = readFileSync(
  join(ROOT, "console-backend/generic-bridge.ts"),
  "utf-8",
);
const governanceSeedSrc = readFileSync(
  join(ROOT, "console-backend/governance-seed.ts"),
  "utf-8",
);
const consoleServerSrc = readFileSync(
  join(ROOT, "console-backend/server.ts"),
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
    "openviking-config-read",
    "openviking-config-save",
    "openviking-config-probe",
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

  it("wires the OpenViking config IPC boundary through the shared validator", () => {
    expect(indexSrc).toMatch(
      /ipcMain\.handle\(\s*"openviking-config-read",\s*\(\)\s*=>\s*readOpenVikingPublicConfig\(\),?\s*\);?/,
    );
    expect(indexSrc).toMatch(
      /ipcMain\.handle\(\s*"openviking-config-save",[\s\S]*?saveOpenVikingPublicConfig\(validateOpenVikingConfigPatchInput\(patch\)\),?\s*\);/,
    );
    expect(indexSrc).toContain("validateOpenVikingConfigPatchInput,");
    expect(genericBridgeSrc).toContain(
      "tools.validateOpenVikingConfigPatchInput as (v: unknown) => unknown",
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

describe("Workspace device authorization IPC boundary", () => {
  it("exposes only the closed MCP and bundle scope opt-ins through preload", () => {
    const closedMode =
      /options\?:\s*\{\s*includeMcpScope:\s*boolean;\s*includeBundleScope\?:\s*boolean;\s*\}/;
    expect(preloadSrc).toMatch(closedMode);
    expect(preloadTypesSrc).toMatch(closedMode);
    expect(preloadSrc).toContain(
      'ipcRenderer.invoke("workspace-device-authorize", rawUrl, options)',
    );
    expect(preloadSrc).toMatch(
      /workspaceDeviceAuthorize:[\s\S]{0,800}scopes:\s*WorkspaceDelegatedScope\[\]/,
    );
    expect(preloadTypesSrc).toMatch(
      /workspaceDeviceAuthorize:[\s\S]{0,800}scopes:\s*WorkspaceDelegatedScope\[\]/,
    );
  });

  it("validates the closed mode again in Electron main and the console bridge", () => {
    expect(indexSrc).toContain(
      "validateWorkspaceDeviceAuthorizationOptions(options)",
    );
    expect(genericBridgeSrc).toContain(
      "validateWorkspaceDeviceAuthorizationOptions(args[1])",
    );
    expect(genericBridgeSrc).toMatch(
      /case "workspace-device-authorize":[\s\S]{0,300}if \(args\.length > 2\)/,
    );
  });

  it("carries exact scopes into poll and exposes cancellation on every lane", () => {
    for (const source of [preloadSrc, preloadTypesSrc]) {
      expect(source).toMatch(
        /workspaceDevicePoll:[\s\S]{0,500}expectedScopes:\s*(?:readonly\s+)?(?:WorkspaceDelegatedScope|string)\[\]/,
      );
      expect(source).toContain("workspaceDevicePollCancel:");
    }
    expect(preloadSrc).toContain(
      'ipcRenderer.invoke("workspace-device-poll-cancel", rawUrl, deviceCode)',
    );
    for (const source of [indexSrc, genericBridgeSrc, governanceSeedSrc]) {
      expect(source).toContain("workspace-device-poll-cancel");
    }
    expect(indexSrc).toMatch(
      /workspaceDevicePollControllers[\s\S]*?new Map<string, AbortController>/,
    );
    expect(genericBridgeSrc).toMatch(
      /workspaceDevicePollControllers[\s\S]*?new Map<string, AbortController>/,
    );
    expect(governanceSeedSrc).toMatch(
      /workspaceDevicePollControllers[\s\S]*?new Map<string, AbortController>/,
    );
  });
});

describe("Workspace probe target boundary", () => {
  it("passes the configured workspace target through Electron and both console probe lanes", () => {
    for (const [source, marker, endMarker] of [
      [
        indexSrc,
        '"workspace-probe"',
        "// The origin the renderer feeds the hardened webview embed",
      ],
      [
        genericBridgeSrc,
        'case "workspace-probe":',
        'case "workspace-sessions-list":',
      ],
      [
        consoleServerSrc,
        'name: "workspaceProbe"',
        'name: "workspaceProbeUrl"',
      ],
    ] as const) {
      const start = source.indexOf(marker);
      const end = source.indexOf(endMarker, start + marker.length);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      const handler = source.slice(start, end);
      expect(handler).toContain("resolveWorkspaceTarget().baseUrl");
    }
  });
});

describe("Workspace governance verdict IPC boundary", () => {
  it("validates the action in Electron and both kernel lanes", () => {
    for (const source of [indexSrc, governanceSeedSrc, genericBridgeSrc]) {
      expect(source).toContain("validateGovernanceVerdictBody");
    }
    expect(indexSrc).toContain(
      "const verdictBody = validateGovernanceVerdictBody(verdict);",
    );
    expect(governanceSeedSrc).not.toContain('rawVerdict.action ?? "decline"');
    expect(genericBridgeSrc).not.toContain(
      'const action = String(rawVerdict.action ?? "");',
    );
  });
});

describe("Workspace credential IPC boundary", () => {
  it("does not expose the credential store path on any renderer surface", () => {
    for (const source of [
      indexSrc,
      genericBridgeSrc,
      governanceSeedSrc,
      preloadSrc,
      preloadTypesSrc,
    ]) {
      expect(source).not.toContain("storePath");
    }
  });

  it("uses token-free public serializers for Electron and both console paths", () => {
    expect(indexSrc).toContain("publicWorkspaceCredentialStatus(credential)");
    expect(governanceSeedSrc).toContain(
      "publicWorkspaceCredentialStatus(credential)",
    );
    expect(genericBridgeSrc).toContain(
      "publicWorkspaceCredentialStatus(credential)",
    );
    expect(indexSrc).toContain(
      "publicWorkspaceCredentialRefreshResult(result)",
    );
    expect(governanceSeedSrc).toContain(
      "publicWorkspaceCredentialRefreshResult(result)",
    );
    expect(genericBridgeSrc).toContain(
      "publicWorkspaceCredentialRefreshResult(result)",
    );
  });

  it("sanitizes device-poll responses instead of returning credentials", () => {
    expect(indexSrc).toContain("publicWorkspaceDevicePollResult(result)");
    expect(governanceSeedSrc).toContain(
      "publicWorkspaceDevicePollResult(result)",
    );
    expect(genericBridgeSrc).toContain(
      "publicWorkspaceDevicePollResult(result)",
    );
    expect(genericBridgeSrc).not.toMatch(
      /case "workspace-device-poll":[\s\S]*?return\s+\(client\.pollForDeviceToken/,
    );
    expect(genericBridgeSrc).not.toMatch(
      /case "workspace-credential-refresh":[\s\S]*?return\s+\(client\.refreshWorkspaceCredential/,
    );
  });

  it("defines the preload status contract as metadata only", () => {
    expect(preloadSrc).toMatch(
      /workspaceCredentialStatus:[\s\S]{0,400}signedIn: boolean;[\s\S]{0,200}origin: string \| null;[\s\S]{0,200}expiresAt: number \| null;[\s\S]{0,200}scopes: string\[\];/,
    );
    expect(preloadTypesSrc).toMatch(
      /workspaceCredentialStatus:[\s\S]{0,400}signedIn: boolean;[\s\S]{0,200}origin: string \| null;[\s\S]{0,200}expiresAt: number \| null;[\s\S]{0,200}scopes: string\[\];/,
    );
  });

  it("keeps refresh scope preservation behind the closed preload and console arguments", () => {
    const closedRefresh =
      /workspaceCredentialRefresh:\s*\(\s*rawUrl:\s*string\s*\|\s*null,\s*options\?:\s*\{\s*includeMcpScope:\s*boolean;\s*includeBundleScope\?:\s*boolean;\s*\}\s*,?\s*\)/;
    expect(preloadSrc).toMatch(closedRefresh);
    expect(preloadTypesSrc).toMatch(closedRefresh);
    expect(preloadSrc).toContain(
      'ipcRenderer.invoke("workspace-credential-refresh", rawUrl, options)',
    );
    expect(indexSrc).toMatch(
      /"workspace-credential-refresh",[\s\S]*?validateWorkspaceDeviceAuthorizationOptions\(options\)[\s\S]*?resolveWorkspaceActionOrigin\([\s\S]*?refreshWorkspaceCredential\(\s*base,\s*authorizationOptions \?\? \{\},?\s*\)/,
    );
    expect(genericBridgeSrc).toMatch(
      /case "workspace-credential-refresh":[\s\S]*?validateWorkspaceDeviceAuthorizationOptions\(args\[1\]\)[\s\S]*?client\.refreshWorkspaceCredential[\s\S]*?\)\(base,\s*authorizationOptions\)/,
    );
    expect(governanceSeedSrc).toMatch(
      /name: "workspaceCredentialRefresh"[\s\S]*?validateWorkspaceDeviceAuthorizationOptions\(args\[1\]\)[\s\S]*?const base = actionOrigin\(args\[0\]\)[\s\S]*?refreshWorkspaceCredential\(\s*base,\s*authorizationOptions \?\? \{\},?\s*\)/,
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

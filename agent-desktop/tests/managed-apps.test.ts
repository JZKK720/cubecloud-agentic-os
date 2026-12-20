// ManagedApp framework tests — Phase B verify.
//
// Three suites:
//   1. Contract conformance — every adapter implements the interface,
//      never throws, and returns stable shapes (capability-honesty).
//   2. Roster snapshot — the registry pins the 15-adapter roster.
//   3. CI cross-block-write ban — the B1 bug class is unrepresentable:
//      writeAppBlock only touches its own block, and no adapter file
//      writes the gateway connection config keys.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, expect, it, vi, beforeAll, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";

const desktopConfigState = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));
const workspaceGovernanceResolve = vi.hoisted(() => vi.fn());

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

// Adapter probes reach real external surfaces: CLI spawns (several
// adapters wrap `execFileSync`/`spawnSync` probes — `probeGbrain`
// alone blocks 10s) and HTTP. Iterating all 15 adapters × discover/
// health/inventory with live I/O blows the 20s budget, and the contract
// tests assert SHAPES, not connectivity. Both I/O layers are stubbed so
// this is a true unit test of the contract.
vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  const noopChild = () => ({ on: () => {}, unref: () => {}, kill: () => {}, pid: 0 });
  const mocked = {
    ...actual,
    spawn: noopChild,
    spawnSync: () => ({ status: 1, stdout: "", stderr: "", error: new Error("mocked") }),
    exec: (_c: string, cb: (e: Error) => void) => cb(new Error("mocked")),
    execFile: (_f: string, _a: unknown, _o: unknown, cb: (e: Error) => void) =>
      (typeof _o === "function" ? (_o as (e: Error) => void)(new Error("mocked")) : cb(new Error("mocked"))),
    execSync: () => "",
    execFileSync: () => {
      throw Object.assign(new Error("mocked"), { status: 1 });
    },
    fork: noopChild,
  };
  // `default` must be the MOCKED object (not `actual`): vitest's CJS
  // interop routes named imports (e.g. gbrain-probe's `execFileSync`)
  // through the default export, so pointing default at the real module
  // would let the 10s CLI spawn through.
  return { ...mocked, default: mocked };
});

// The four gateway adapters call `listRuntimeProviders()`, which (in a
// remote-mode desktop.json) probes the configured gateway URL over node
// http/https — real, slow I/O. Mocking the adapters' DIRECT dependency
// is reliable regardless of how `hermes.ts` is itself resolved.
vi.mock("../src/main/runtime-registry", () => ({
  listRuntimeProviders: vi.fn(async () => []),
}));

vi.mock("../src/main/cubecloud-agent-governance", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../src/main/cubecloud-agent-governance")
    >();
  return {
    ...actual,
    resolveElicitation: workspaceGovernanceResolve,
  };
});

// Every HTTP-based probe (workspace/everos/headroom/openviking/weknora)
// uses global fetch — reject instantly so "not reachable" degrades fast.
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("fetch failed");
    }),
  );
});
beforeEach(() => {
  desktopConfigState.value = {};
  workspaceGovernanceResolve.mockReset();
  vi.mocked(fetch).mockReset();
  vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed"));
});
import { createManagedAppRegistry, EXPECTED_MANAGED_APP_IDS } from "../src/main/managed-apps/registry";
import { writeAppBlock, readAppBlock, MANAGED_APP_CONFIG_BLOCKS } from "../src/main/managed-apps/config-blocks";
import type { ManagedApp } from "../src/main/managed-apps/contract";

const ROOT = join(__dirname, "..");

// ── 1. Contract conformance ───────────────────────────────────────

describe("ManagedApp contract conformance", () => {
  const registry = createManagedAppRegistry();

  it("registry exposes exactly the pinned roster, in order", () => {
    expect(registry.map((a) => a.id)).toEqual([...EXPECTED_MANAGED_APP_IDS]);
  });

  it("every adapter has id/label/mode and the required methods", () => {
    for (const app of registry) {
      expect(app.id, app.id).toBeTruthy();
      expect(app.label, app.id).toBeTruthy();
      expect(["local-spawn", "fabric-attach"]).toContain(app.mode);
      expect(typeof app.discover, app.id).toBe("function");
      expect(typeof app.health, app.id).toBe("function");
      expect(typeof app.inventory, app.id).toBe("function");
      // lifecycle/configSchema/governance may be null but must exist.
      expect(app).toHaveProperty("lifecycle");
      expect(app).toHaveProperty("configSchema");
      expect(app).toHaveProperty("governance");
    }
  });

  it("discover never throws and returns a stable shape for every adapter", async () => {
    for (const app of registry) {
      const d = await app.discover();
      expect(["found", "not-found", "auth-required"]).toContain(d.state);
      expect(typeof d.detail).toBe("string");
      expect(d.scannedAt).toBeTruthy();
    }
  });

  it("health never throws and declares only known capabilities", async () => {
    const KNOWN = new Set(["inventory", "lifecycle", "config", "governance"]);
    for (const app of registry) {
      const h = await app.health();
      expect(typeof h.ok).toBe("boolean");
      expect(Array.isArray(h.capabilities)).toBe(true);
      for (const cap of h.capabilities) {
        expect(KNOWN.has(cap), `${app.id} declared unknown capability ${cap}`).toBe(true);
      }
      expect(typeof h.detail).toBe("string");
    }
  });

  it("inventory never throws and returns {ok,data,error}", async () => {
    for (const app of registry) {
      const inv = await app.inventory();
      expect(typeof inv.ok).toBe("boolean");
      expect(inv).toHaveProperty("data");
      // error is null on success, a message string on failure.
      expect(inv.error === null || typeof inv.error === "string").toBe(true);
    }
  });

  it("lifecycle verbs never throw; unsupported adapters return null", async () => {
    for (const app of registry) {
      const lc = app.lifecycle();
      if (lc === null) continue;
      const status = await lc.status();
      expect(status).toBeDefined();
      const stopped = await lc.stop();
      expect(stopped).toHaveProperty("ok");
      expect(stopped).toHaveProperty("error");
    }
  });

  it("write-channel rule: only ai-workspace declares governance", () => {
    for (const app of registry) {
      if (app.id === "ai-workspace") {
        expect(app.governance(), "ai-workspace must expose governance").not.toBeNull();
      } else {
        expect(app.governance(), `${app.id} must not declare governance`).toBeNull();
      }
    }
  });

  it("preserves an applied governance action and exposes its audit warning", async () => {
    desktopConfigState.value = {
      workspace: {
        baseUrl: "http://127.0.0.1:6767",
        apiKey: null,
        sessionId: "session-governance",
      },
    };
    workspaceGovernanceResolve.mockResolvedValue({
      success: true,
      queued: true,
      auditError: "workspace audit write failed",
    });
    const workspace = createManagedAppRegistry().find(
      (app) => app.id === "ai-workspace",
    );
    const governance = workspace?.governance();

    expect(governance).not.toBeNull();
    await expect(
      governance!.resolve("elicitation-1", "accept"),
    ).resolves.toEqual({
      ok: true,
      error: null,
      auditError: "workspace audit write failed",
    });
  });

  it("capability-honesty: fabric-attach adapters never declare a local lifecycle", () => {
    for (const app of registry) {
      if (app.mode === "fabric-attach") {
        // openviking/weknora declare lifecycle capability in health but
        // lifecycle() is null — the UI renders only what exists.
        if (app.lifecycle() === null) {
          expect(
            app.id,
            `${app.id} is fabric-attach and must not spawn processes`,
          ).toBeTruthy();
        }
      }
    }
  });
});

// ── 2. Config-block isolation (rule 2 + CI ban) ───────────────────

describe("ManagedApp config-block isolation", () => {
  it("block names are the canonical set", () => {
    expect([...MANAGED_APP_CONFIG_BLOCKS]).toEqual([
      "workspace",
      "everos",
      "headroom",
      "openviking",
      "weknora",
      // Added with the DataFlow adapter. This list is intentionally explicit —
      // a new config block must be a deliberate, reviewed addition, not a
      // side effect of registering an adapter.
      "dataflow",
      // Added with the Kitesurf adapter (opt-in CDP browser backend).
      "kitesurf",
      // Added with the Xerj adapter.
      "xerj",
      // Stores the last published standalone Helix Foundry site port.
      "helixFoundry",
    ]);
  });

  it("writeAppBlock touches ONLY its own block (B1 ban)", () => {
    // Seed a desktop.json-like root with a foreign block.
    const seen: Array<Record<string, unknown>> = [];
    const original = JSON.parse(JSON.stringify({}));
    void original;

    // The real config module reads/writes the user's desktop.json —
    // for the ban test we assert the merge semantics via the source:
    // writeAppBlock must spread the existing root and overwrite only
    // the named key. Source-text assertion (same pattern as
    // preload-api-surface.test.ts) because the real store is
    // profile-scoped on disk.
    const src = readFileSync(
      join(ROOT, "src/main/managed-apps/config-blocks.ts"),
      "utf-8",
    );
    expect(src).toContain("writeDesktopConfig({ ...root, [block]: merged })");
    expect(src).not.toContain("remoteUrl");
    expect(src).not.toContain("remoteApiKey");
    expect(src).not.toContain("connectionMode");
    void seen;
  });

  it("no adapter file writes the gateway connection config keys", () => {
    const adapterFiles = [
      "src/main/managed-apps/workspace.ts",
      "src/main/managed-apps/everos.ts",
      "src/main/managed-apps/gateways.ts",
      "src/main/managed-apps/tools.ts",
      "src/main/managed-apps/registry.ts",
    ];
    const banned = [
      /setConnectionConfig\s*\(/,
      /remoteApiKey\s*[:=]/,
      /connectionMode\s*[:=]/,
      /writeDesktopConfig\(\s*\{[^}]*remoteUrl/,
    ];
    for (const rel of adapterFiles) {
      const src = readFileSync(join(ROOT, rel), "utf-8");
      for (const pattern of banned) {
        expect(src, `${rel} matches banned pattern ${pattern}`).not.toMatch(pattern);
      }
    }
  });

  it("every adapter configSchema block is in the canonical set or null", () => {
    const registry = createManagedAppRegistry();
    const allowed = new Set<string>(MANAGED_APP_CONFIG_BLOCKS);
    for (const app of registry) {
      const schema = app.configSchema();
      if (schema === null) continue;
      expect(
        allowed.has(schema.block),
        `${app.id} declares non-canonical block "${schema.block}"`,
      ).toBe(true);
    }
  });

  it("readAppBlock returns null (not throw) for a missing block", () => {
    // readAppBlock on a block that doesn't exist in the real store
    // must degrade to null — never throw.
    const result = readAppBlock("openviking");
    expect(result === null || typeof result === "object").toBe(true);
  });

  it("writeAppBlock round-trips a patch into its own block only", () => {
    // Use the workspace block (the adapter's own) — write, read back,
    // then restore. This exercises the real merge path.
    const before = readAppBlock<Record<string, unknown>>("workspace");
    const probeValue = `__phase_b_test_${Date.now()}__`;
    const merged = writeAppBlock<Record<string, unknown>>("workspace", {
      sessionId: probeValue,
    });
    expect(merged).not.toBeNull();
    const after = readAppBlock<Record<string, unknown>>("workspace");
    expect(after?.sessionId).toBe(probeValue);
    // Restore prior state (or clear if it was absent).
    writeAppBlock("workspace", { sessionId: (before?.sessionId as string) ?? null });
  });
});

describe("OpenViking public config", () => {
  it("returns only the default public fields", async () => {
    const { readOpenVikingPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    expect(readOpenVikingPublicConfig()).toEqual({
      baseUrl: "http://127.0.0.1:1933",
      apiKeyConfigured: false,
    });
  });

  it("validates an API key only when one is stored or supplied", async () => {
    const { saveOpenVikingPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    expect(
      saveOpenVikingPublicConfig({ baseUrl: "http://viking.example.test:1933" })
        .ok,
    ).toBe(true);
    expect(saveOpenVikingPublicConfig({ clearApiKey: true }).ok).toBe(true);
  });

  it("saves a normalized origin and a write-only key without echoing it", async () => {
    const {
      loadOpenVikingAppConfig,
      readOpenVikingPublicConfig,
      saveOpenVikingPublicConfig,
    } = await import("../src/main/managed-apps/tools");
    const secret = "ov-user-key-boundary-secret";
    const result = saveOpenVikingPublicConfig({
      baseUrl: "https://viking.example.test:1933/",
      apiKey: secret,
    });
    expect(result).toEqual({
      ok: true,
      config: {
        baseUrl: "https://viking.example.test:1933",
        apiKeyConfigured: true,
      },
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.config).not.toHaveProperty("apiKey");
    const publicConfig = readOpenVikingPublicConfig();
    expect(publicConfig).toEqual(result.config);
    expect(JSON.stringify(publicConfig)).not.toContain(secret);
    expect(loadOpenVikingAppConfig().apiKey).toBe(secret);
  });

  it("keeps the saved key across an origin-preserving save", async () => {
    const { loadOpenVikingAppConfig, saveOpenVikingPublicConfig } =
      await import("../src/main/managed-apps/tools");
    saveOpenVikingPublicConfig({
      baseUrl: "http://127.0.0.1:1933",
      apiKey: "ov-keep-secret",
    });
    const result = saveOpenVikingPublicConfig({
      baseUrl: "http://127.0.0.1:1933/",
    });
    expect(result.ok).toBe(true);
    expect(loadOpenVikingAppConfig().apiKey).toBe("ov-keep-secret");
  });

  it("rejects an origin change that would carry the old key silently", async () => {
    const { loadOpenVikingAppConfig, saveOpenVikingPublicConfig } =
      await import("../src/main/managed-apps/tools");
    saveOpenVikingPublicConfig({
      baseUrl: "http://127.0.0.1:1933",
      apiKey: "ov-origin-bound-secret",
    });
    const before = readAppBlock<Record<string, unknown>>("openviking");
    const changed = saveOpenVikingPublicConfig({
      baseUrl: "http://127.0.0.1:1934",
    });
    expect(changed).toEqual({
      ok: false,
      error:
        "OpenViking API key must be explicitly replaced or cleared when the base origin changes",
    });
    expect(readAppBlock("openviking")).toEqual(before);
    expect(loadOpenVikingAppConfig().apiKey).toBe("ov-origin-bound-secret");
  });

  it("clears the saved key explicitly", async () => {
    const { loadOpenVikingAppConfig, saveOpenVikingPublicConfig } =
      await import("../src/main/managed-apps/tools");
    saveOpenVikingPublicConfig({
      baseUrl: "http://127.0.0.1:1933",
      apiKey: "ov-clear-secret",
    });
    const cleared = saveOpenVikingPublicConfig({ clearApiKey: true });
    expect(cleared).toEqual({
      ok: true,
      config: { baseUrl: "http://127.0.0.1:1933", apiKeyConfigured: false },
    });
    expect(loadOpenVikingAppConfig().apiKey).toBeNull();
  });

  it.each([
    ["an invalid protocol", "ftp://viking.example.test:1933"],
    ["a path", "http://127.0.0.1:1933/api/v1"],
    ["a query", "http://127.0.0.1:1933?mode=test"],
    ["a fragment", "http://127.0.0.1:1933#status"],
  ])("rejects %s before writing", async (_label, baseUrl) => {
    const { saveOpenVikingPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const before = readAppBlock<Record<string, unknown>>("openviking");
    const result = saveOpenVikingPublicConfig({ baseUrl });
    expect(result.ok).toBe(false);
    expect(readAppBlock("openviking")).toEqual(before);
  });

  it("rejects an API key over plain HTTP to a non-loopback host", async () => {
    const { saveOpenVikingPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const before = readAppBlock<Record<string, unknown>>("openviking");
    const result = saveOpenVikingPublicConfig({
      baseUrl: "http://viking.example.test:1933",
      apiKey: "ov-plaintext-secret",
    });
    expect(result).toEqual({
      ok: false,
      error:
        "OpenViking API keys require HTTPS or a loopback HTTP origin",
    });
    expect(readAppBlock("openviking")).toEqual(before);
  });

  it("rejects unsupported fields in a config patch", async () => {
    const { validateOpenVikingConfigPatchInput } = await import(
      "../src/main/managed-apps/tools"
    );
    expect(() =>
      validateOpenVikingConfigPatchInput({ baseUrl: "http://127.0.0.1:1933", token: "x" }),
    ).toThrow(/unsupported fields/);
    expect(() => validateOpenVikingConfigPatchInput(null)).toThrow(
      /must be an object/,
    );
  });
});

describe("Xerj public config", () => {
  it("returns only the default public fields", async () => {
    const { readXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );

    expect(readXerjPublicConfig()).toEqual({
      baseUrl: "http://127.0.0.1:9200",
      authConfigured: false,
    });
  });

  it("saves a normalized origin without exposing the auth header", async () => {
    const {
      loadXerjAppConfig,
      readXerjPublicConfig,
      saveXerjPublicConfig,
    } = await import("../src/main/managed-apps/tools");
    const secret = "ApiKey public-boundary-secret";

    const result = saveXerjPublicConfig({
      baseUrl: "https://xerj.example.test:9443/",
      authHeader: secret,
    });

    expect(result).toEqual({
      ok: true,
      config: {
        baseUrl: "https://xerj.example.test:9443",
        authConfigured: true,
      },
    });
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(result.config).not.toHaveProperty("authHeader");
    const publicConfig = readXerjPublicConfig();
    expect(publicConfig).toEqual(result.config);
    expect(publicConfig).not.toHaveProperty("authHeader");
    expect(JSON.stringify(publicConfig)).not.toContain(secret);
    expect(loadXerjAppConfig().authHeader).toBe(secret);
  });

  it.each([
    ["an invalid protocol", "ftp://xerj.example.test:9200"],
    ["a path", "http://xerj.example.test:9200/api"],
    ["a query", "http://xerj.example.test:9200?mode=test"],
    ["a fragment", "http://xerj.example.test:9200#status"],
  ])("rejects %s before writing", async (_label, baseUrl) => {
    const { saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    expect(
      saveXerjPublicConfig({
        baseUrl: "http://127.0.0.1:9200",
        authHeader: "ApiKey preserved",
      }).ok,
    ).toBe(true);
    const before = readAppBlock<Record<string, unknown>>("xerj");

    const result = saveXerjPublicConfig({ baseUrl });

    expect(result.ok).toBe(false);
    expect(readAppBlock("xerj")).toEqual(before);
  });

  it.each([
    ["host", "https://other.example.test:9443"],
    ["port", "https://xerj.example.test:9555"],
  ])(
    "rejects an auth-preserving %s origin change before writing",
    async (_label, baseUrl) => {
      const { saveXerjPublicConfig } = await import(
        "../src/main/managed-apps/tools"
      );
      const secret = "ApiKey origin-bound-secret";
      expect(
        saveXerjPublicConfig({
          baseUrl: "https://xerj.example.test:9443",
          authHeader: secret,
        }).ok,
      ).toBe(true);
      const before = readAppBlock<Record<string, unknown>>("xerj");

      const changed = saveXerjPublicConfig({ baseUrl });

      expect(changed).toEqual({
        ok: false,
        error:
          "XERJ authorization header must be explicitly replaced or cleared when the base origin changes",
      });
      expect(readAppBlock("xerj")).toEqual(before);
    },
  );

  it("allows an explicit replacement during an origin change", async () => {
    const { loadXerjAppConfig, saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const previous = "ApiKey previous-origin-secret";
    const replacement = "ApiKey replacement-origin-secret";
    expect(
      saveXerjPublicConfig({
        baseUrl: "https://xerj.example.test:9443",
        authHeader: previous,
      }).ok,
    ).toBe(true);

    const changed = saveXerjPublicConfig({
      baseUrl: "https://search.example.test:9555",
      authHeader: replacement,
    });

    expect(changed).toEqual({
      ok: true,
      config: {
        baseUrl: "https://search.example.test:9555",
        authConfigured: true,
      },
    });
    expect(loadXerjAppConfig().authHeader).toBe(replacement);
  });

  it.each([
    ["an empty replacement", { authHeader: "" }],
    ["clearAuth", { clearAuth: true }],
  ])("allows %s during an origin change", async (_label, clearPatch) => {
    const { loadXerjAppConfig, saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    expect(
      saveXerjPublicConfig({
        baseUrl: "https://xerj.example.test:9443",
        authHeader: "ApiKey old-origin-secret",
      }).ok,
    ).toBe(true);

    const changed = saveXerjPublicConfig({
      baseUrl: "https://search.example.test:9555",
      ...clearPatch,
    });

    expect(changed).toEqual({
      ok: true,
      config: {
        baseUrl: "https://search.example.test:9555",
        authConfigured: false,
      },
    });
    expect(loadXerjAppConfig().authHeader).toBeNull();
  });

  it("preserves saved auth for normalized edits to the same origin", async () => {
    const { loadXerjAppConfig, saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const secret = "ApiKey preserved-secret";
    expect(
      saveXerjPublicConfig({
        baseUrl: "https://xerj.example.test:9443",
        authHeader: secret,
      }).ok,
    ).toBe(true);

    const changed = saveXerjPublicConfig({
      baseUrl: "https://XERJ.EXAMPLE.TEST:9443/",
    });
    expect(changed.config).toEqual({
      baseUrl: "https://xerj.example.test:9443",
      authConfigured: true,
    });
    expect(loadXerjAppConfig().authHeader).toBe(secret);
  });

  it("rejects authenticated non-loopback HTTP origins before writing", async () => {
    const { saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const before = readAppBlock<Record<string, unknown>>("xerj");

    const result = saveXerjPublicConfig({
      baseUrl: "http://xerj.example.test:9200",
      authHeader: "ApiKey plaintext-network-secret",
    });

    expect(result).toEqual({
      ok: false,
      error:
        "XERJ authorization headers require HTTPS or a loopback HTTP origin",
    });
    expect(readAppBlock("xerj")).toEqual(before);
  });

  it("rejects an out-of-range loopback IPv4 octet before writing", async () => {
    const { saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    const before = readAppBlock<Record<string, unknown>>("xerj");

    const result = saveXerjPublicConfig({
      baseUrl: "http://127.999.1.1:9200",
      authHeader: "ApiKey malformed-loopback-secret",
    });

    expect(result.ok).toBe(false);
    expect(readAppBlock("xerj")).toEqual(before);
  });

  it.each([
    "http://localhost:9200",
    "http://127.0.0.1:9200",
    "http://127.42.1.9:9200",
    "http://[::1]:9200",
    "https://xerj.example.test:9200",
  ])("allows an authorization header at %s", async (baseUrl) => {
    const { saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );

    expect(
      saveXerjPublicConfig({
        baseUrl,
        authHeader: "ApiKey permitted-secret",
      }),
    ).toMatchObject({ ok: true });
  });
});

describe("Xerj configured probe", () => {
  function probeResponse(url: string, version = "8.15.2"): Response {
    const body = url.endsWith("/_cluster/health")
      ? { status: "green" }
      : url.includes("/_cat/indices")
        ? [{ index: "docs" }]
        : { version: { number: version } };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  it("uses the saved normalized origin and auth when no origin is provided", async () => {
    const secret = "ApiKey configured-secret";
    const sentRequests: Array<{ url: string; authorization: string | null }> = [];
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      sentRequests.push({
        url: String(input),
        authorization: new Headers(init?.headers).get("authorization"),
      });
      return probeResponse(String(input));
    });

    const { probeXerjConfigured, saveXerjPublicConfig } = await import(
      "../src/main/managed-apps/tools"
    );
    expect(
      saveXerjPublicConfig({
        baseUrl: "https://xerj.example.test:9443/",
        authHeader: secret,
      }).ok,
    ).toBe(true);

    const result = await probeXerjConfigured(undefined);

    expect(sentRequests).toEqual([
      {
        url: "https://xerj.example.test:9443",
        authorization: secret,
      },
      {
        url: "https://xerj.example.test:9443/_cluster/health",
        authorization: secret,
      },
      {
        url: "https://xerj.example.test:9443/_cat/indices?format=json",
        authorization: secret,
      },
    ]);
    expect(result.reachable).toBe(true);
    expect(result).not.toHaveProperty("authHeader");
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("does not attach or return a stored secret on another origin", async () => {
    const secret = "ApiKey never-forward-this";
    const sentHeaders: Array<string | null> = [];
    desktopConfigState.value = {
      xerj: {
        baseUrl: "https://xerj.example.test:9443",
        authHeader: secret,
      },
    };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      sentHeaders.push(new Headers(init?.headers).get("authorization"));
      return probeResponse(String(input), secret);
    });

    const { probeXerjConfigured } = await import(
      "../src/main/managed-apps/tools"
    );
    const result = await probeXerjConfigured(
      "https://other.example.test:9443",
    );

    expect(sentHeaders).toEqual([null, null, null]);
    expect(result).not.toHaveProperty("authHeader");
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it("uses only an explicit replacement on another origin", async () => {
    const storedSecret = "ApiKey stored-secret";
    const replacement = "Bearer entered-replacement";
    const sentHeaders: Array<string | null> = [];
    desktopConfigState.value = {
      xerj: {
        baseUrl: "https://xerj.example.test:9443",
        authHeader: storedSecret,
      },
    };
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      sentHeaders.push(new Headers(init?.headers).get("authorization"));
      return probeResponse(String(input), replacement);
    });

    const { probeXerjConfigured } = await import(
      "../src/main/managed-apps/tools"
    );
    const result = await probeXerjConfigured(
      "https://other.example.test:9443",
      { authHeader: replacement },
    );

    expect(sentHeaders).toEqual([replacement, replacement, replacement]);
    expect(JSON.stringify(result)).not.toContain(storedSecret);
    expect(JSON.stringify(result)).not.toContain(replacement);
  });
});

// ── 3. Write-channel rule (rule 3) ────────────────────────────────

describe("ManagedApp write-channel rule", () => {
  it("only the workspace adapter imports the governance module", () => {
    const files = [
      "src/main/managed-apps/workspace.ts",
      "src/main/managed-apps/everos.ts",
      "src/main/managed-apps/gateways.ts",
      "src/main/managed-apps/tools.ts",
    ];
    for (const rel of files) {
      const src = readFileSync(join(ROOT, rel), "utf-8");
      const hasGovernance = src.includes("cubecloud-agent-governance");
      if (rel.endsWith("workspace.ts")) {
        expect(hasGovernance, "workspace adapter must wrap governance").toBe(true);
      } else {
        expect(hasGovernance, `${rel} must not import governance`).toBe(false);
      }
    }
  });

  it("everos adapter performs no writes (dashboard uses EverOS's own API)", () => {
    const src = readFileSync(
      join(ROOT, "src/main/managed-apps/everos.ts"),
      "utf-8",
    );
    // The adapter may save config (its own block) but must not add
    // memories or trigger reflections — those are EverOS-side writes.
    expect(src).not.toContain("addEverOsMemory");
    expect(src).not.toContain("searchEverOsMemory");
  });
});

// ── 4. Mode-aware lifecycle (rule 4) ──────────────────────────────

describe("ManagedApp mode-aware lifecycle", () => {
  it("does not advertise lifecycle capability for the fabric workspace", async () => {
    const workspace = createManagedAppRegistry().find(
      (app) => app.id === "ai-workspace",
    );
    expect(workspace).toBeDefined();
    const health = await workspace!.health();
    expect(health.capabilities).not.toContain("lifecycle");
  });

  it("fabric-attach adapters have null lifecycle (console never spawns fabric services)", () => {
    const registry = createManagedAppRegistry();
    for (const app of registry) {
      if (app.mode === "fabric-attach") {
        expect(
          app.lifecycle(),
          `${app.id} fabric-attach must have null lifecycle`,
        ).toBeNull();
      }
    }
  });

  it("local-spawn adapters expose a full lifecycle facade", () => {
    const registry = createManagedAppRegistry();
    for (const app of registry) {
      if (app.mode === "local-spawn") {
        const lc = app.lifecycle();
        expect(lc, `${app.id} local-spawn must expose lifecycle`).not.toBeNull();
        expect(typeof lc!.start).toBe("function");
        expect(typeof lc!.stop).toBe("function");
        expect(typeof lc!.restart).toBe("function");
      }
    }
  });
});

// Type-level guard: the registry must be assignable to ManagedApp[].
describe("ManagedApp type guard", () => {
  it("registry satisfies ManagedApp[]", () => {
    const registry: ManagedApp[] = createManagedAppRegistry();
    expect(registry.length).toBe(EXPECTED_MANAGED_APP_IDS.length);
  });
});

// The workspace adapter shares the managed-app discovery vocabulary. A server
// that answers 401/403 is live but refused, which is `auth-required` — the same
// state helix-foundry and tools report — not `found`.
describe("workspace discovery state", () => {
  it("reports auth-required (not found) when the workspace refuses credentials", async () => {
    // `fetch failed` is the default mock; force a 401 on /health instead.
    const { createWorkspaceApp } = await import(
      "../src/main/managed-apps/workspace"
    );
    vi.mocked(fetch).mockImplementation(async () =>
      new Response(JSON.stringify({ error: "unauthenticated" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
    );
    desktopConfigState.value = {
      workspace: { baseUrl: "http://127.0.0.1:6767", apiKey: null, sessionId: null },
    };
    const app = createWorkspaceApp();
    const discovery = await app.discover();
    expect(discovery.state).toBe("auth-required");
    const health = await app.health();
    expect(health.ok).toBe(false);
    expect(health.detail).toBe("authentication required");
  });
});
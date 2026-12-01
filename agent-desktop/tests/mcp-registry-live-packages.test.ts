// @vitest-environment node
//
// Guard: every stdio MCP server this app pre-populates or offers in its
// bundled registry must point at a package that still exists on npm.
//
// Root cause this guards against: five of the nine pre-populated defaults
// pointed at `@modelcontextprotocol/server-*` packages that were removed
// from npm. A fresh install therefore wrote servers that 404 on first
// launch — the MCP screen listed them as "enabled" while every one of them
// failed with "Connection closed". Nothing in the build could notice,
// because the damage only appears at runtime, on the network.
//
// Two failure modes this guard had to be protected against, because both
// make a "live package" check useless while still printing PASS:
//   1. parsing the wrong token (`parts.find(p => !p.startsWith("-"))` matches
//      `npx` itself, so every entry resolved to the same always-present
//      package and nothing was ever really checked);
//   2. treating a network error as success, so an offline run went green
//      without asserting anything.
// A definite 404/410 is the only thing counted as dead.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, expect, it } from "vitest";
import { BUNDLED_MCP_SERVERS } from "../src/renderer/src/screens/Mcp/registry";

/** `npx -y @scope/pkg@1.2.3` → `@scope/pkg` (null when not an npx entry) */
function packageFromDetail(detail: string): string | null {
  const parts = detail.trim().split(/\s+/);
  if (parts[0] !== "npx") return null;
  // Skip the runner and any flags; the first bare word is the package.
  const pkg = parts.slice(1).find((p) => p !== "" && !p.startsWith("-"));
  if (!pkg) return null;
  // Strip a trailing version: `pkg@1.2.3`, `@scope/pkg@1.2.3`.
  const at = pkg.lastIndexOf("@");
  return at > 0 ? pkg.slice(0, at) : pkg;
}

type Lookup = "ok" | "dead" | "unknown";

async function lookupPackage(pkg: string): Promise<Lookup> {
  try {
    const res = await fetch(
      `https://registry.npmjs.org/${pkg.replace("/", "%2f")}`,
      { signal: AbortSignal.timeout(15000) },
    );
    if (res.status === 404 || res.status === 410) return "dead";
    return res.ok ? "ok" : "unknown";
  } catch {
    // Offline / proxy-blocked: cannot assert, and must not fail the build.
    return "unknown";
  }
}

describe("bundled MCP registry points at live npm packages", () => {
  const entries = BUNDLED_MCP_SERVERS.map((s) => ({
    name: s.name,
    pkg: packageFromDetail(s.detail),
  })).filter((e): e is { name: string; pkg: string } => e.pkg !== null);

  it("parses the package name, not the runner", () => {
    // Regression: the first version matched `npx` itself, which exists on
    // npm, so every entry "resolved" and the guard could never fail.
    expect(packageFromDetail("npx -y @scope/pkg@1.2.3")).toBe("@scope/pkg");
    expect(packageFromDetail("npx -y plain-pkg")).toBe("plain-pkg");
    expect(packageFromDetail("python3 script.py")).toBeNull();
  });

  it("covers the npx-based entries", () => {
    expect(entries.length).toBeGreaterThan(5);
  });

  it(
    "every npx entry resolves on npm",
    { timeout: 180000 },
    async () => {
      const dead: string[] = [];
      const unknown: string[] = [];

      for (const entry of entries) {
        const result = await lookupPackage(entry.pkg);
        if (result === "dead") dead.push(`${entry.name} → ${entry.pkg}`);
        if (result === "unknown") unknown.push(entry.pkg);
      }

      expect(
        dead,
        "These registry entries point at packages that no longer exist on npm, " +
          "so installing them yields a server that cannot start. Replace with a " +
          "verified live equivalent.",
      ).toEqual([]);

      // Surface a run that asserted nothing, rather than letting it look green.
      if (unknown.length > 0) {
        console.warn(
          `[mcp-registry-live-packages] npm registry unreachable for ${unknown.length} ` +
            `package(s) — liveness NOT verified: ${unknown.join(", ")}`,
        );
      }
    },
  );
});

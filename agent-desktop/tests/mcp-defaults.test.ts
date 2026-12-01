// V2.10.89 — agentic-OS knowledge/search MCP entries.
//
// Three services were adopted outside this repo and never linked here:
// xerj (local search + agent memory), helix-foundry (ontology over
// HelixDB), and firecrawl (web search/scrape). Each is reached over MCP.
//
// They are seeded DISABLED on purpose. None of the three is installed by
// this build, so enabling them by default would advertise a capability
// that fails the first time an agent calls a tool. The operator turns one
// on from Settings once the backing service is running.
//
// These tests pin the shape of that contract at the source level, matching
// this repo's existing installer tests.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..");
const installer = readFileSync(join(ROOT, "src/main/installer.ts"), "utf8");

const block = (() => {
  const start = installer.indexOf("export function ensureDefaultMcpServers");
  const end = installer.indexOf("export function", start + 10);
  return installer.slice(start, end === -1 ? undefined : end);
})();

function entry(name: string): { type: string; enabled: boolean; detail: string } {
  const re = new RegExp(
    `\\{\\s*name:\\s*"${name}",\\s*type:\\s*"(stdio|http|sse)",\\s*enabled:\\s*(true|false),\\s*detail:\\s*"([^"]+)"`,
  );
  const m = block.match(re);
  if (!m) throw new Error(`MCP default entry '${name}' not found`);
  return { type: m[1], enabled: m[2] === "true", detail: m[3] };
}

describe("agentic-OS MCP defaults", () => {
  it("seeds xerj as a stdio server running `xerj mcp`", () => {
    const e = entry("xerj");
    expect(e.type).toBe("stdio");
    expect(e.detail).toBe("xerj mcp");
  });

  it("seeds helix-foundry and firecrawl as http servers", () => {
    expect(entry("helix-foundry").type).toBe("http");
    expect(entry("firecrawl").type).toBe("http");
  });

  it("leaves all three disabled so no uninstalled capability is advertised", () => {
    for (const name of ["xerj", "helix-foundry", "firecrawl"]) {
      expect(entry(name).enabled, `${name} must be seeded disabled`).toBe(false);
    }
  });

  it("keeps remote http entries pointing at an http(s) URL", () => {
    // addMcpServer rejects a non-http detail for remote transports; the
    // seeded defaults must satisfy that or the block is unusable.
    for (const name of ["helix-foundry", "firecrawl"]) {
      expect(entry(name).detail).toMatch(/^https?:\/\//);
    }
  });

  it("keeps the previously shipped defaults enabled", () => {
    for (const name of ["filesystem", "git", "fetch", "memory", "playwright"]) {
      expect(entry(name).enabled, `${name} must stay enabled`).toBe(true);
    }
  });
});

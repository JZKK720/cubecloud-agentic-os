// Read-only view over the profile's `mcp_servers:` block.
//
// Kept out of `installer.ts` on purpose: `installer.ts` imports `electron`,
// and the console kernel reaches this reader through the harness registry.
// Anything the kernel needs must stay in an electron-free module — see
// `tests/console-kernel-electron-free.test.ts`.

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { profileHome } from "./utils";

export type McpServerType = "http" | "stdio" | "sse";

/**
 * Read one scalar value for `key:` out of a server's YAML sub-block.
 *
 * The old reader was `["']?([^\s"']+)`, which stopped at the first space and
 * so reported `npx` for `npx -y @scope/server`. Handles the styles this app
 * writes and the styles users hand-edit: single-quoted (backslashes literal),
 * double-quoted (escapable), and bare.
 */
export function readYamlScalar(block: string, key: string): string | null {
  const line = block.match(new RegExp(`^[ \t]+${key}:[ \t]*(.*)$`, "m"))?.[1];
  if (line === undefined) return null;
  const raw = line.trim();
  if (raw === "") return null;

  if (raw.startsWith("'")) {
    const end = raw.lastIndexOf("'");
    const body = end > 0 ? raw.slice(1, end) : raw.slice(1);
    return body.replace(/''/g, "'");
  }

  if (raw.startsWith('"')) {
    const end = raw.lastIndexOf('"');
    const body = end > 0 ? raw.slice(1, end) : raw.slice(1);
    return body.replace(/\\(["\\nt])/g, (_m, ch: string) =>
      ch === "n" ? "\n" : ch === "t" ? "\t" : ch,
    );
  }

  return raw;
}

/** Read a YAML block sequence (`args:\n  - 'x'\n  - y`) out of a sub-block. */
export function readYamlList(block: string, key: string): string[] {
  const lines = block.split(/\r?\n/);
  const start = lines.findIndex((l) =>
    new RegExp(`^[ \\t]+${key}:[ \\t]*$`).test(l),
  );
  if (start === -1) return [];
  const indent = lines[start].match(/^[ \t]+/)![0].length;
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const item = line.match(/^[ \t]*-[ \t]+(.*)$/);
    if (!item || line.match(/^[ \t]+/)![0].length <= indent) break;
    const raw = item[1].trim();
    if (raw.startsWith("'")) {
      const end = raw.lastIndexOf("'");
      out.push((end > 0 ? raw.slice(1, end) : raw.slice(1)).replace(/''/g, "'"));
    } else if (raw.startsWith('"')) {
      const end = raw.lastIndexOf('"');
      out.push(
        (end > 0 ? raw.slice(1, end) : raw.slice(1)).replace(
          /\\(["\\nt])/g,
          (_m, ch: string) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch),
        ),
      );
    } else {
      out.push(raw);
    }
  }
  return out;
}

export function listMcpServers(
  profile?: string,
): Array<{ name: string; type: string; enabled: boolean; detail: string }> {
  try {
    const configPath = join(profileHome(profile), "config.yaml");
    if (!existsSync(configPath)) return [];
    const content = readFileSync(configPath, "utf-8");
    // Simple YAML parse for mcp_servers section
    const match = content.match(/^mcp_servers:\s*\n((?:[ \t]+.+\n)*)/m);
    if (!match) return [];

    const servers: Array<{
      name: string;
      type: string;
      enabled: boolean;
      detail: string;
    }> = [];
    const block = match[1];
    // Each top-level key under mcp_servers is a server name (2-space indent)
    const nameRe = /^[ ]{2}(\w[\w-]*):\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = nameRe.exec(block)) !== null) {
      const name = m[1];
      // Extract following indented block for this server.
      // Find the next line at exactly 2-space indent (next server name).
      const start = m.index + m[0].length;
      const nextMatch = /\n {2}\w/g;
      nextMatch.lastIndex = start;
      const next = nextMatch.exec(block);
      const serverBlock = block.slice(start, next ? next.index : undefined);
      const hasUrl = /url:/.test(serverBlock);
      const hasCommand = /command:/.test(serverBlock);
      const enabledMatch = serverBlock.match(/enabled:\s*(true|false)/i);
      const enabled =
        enabledMatch === null || enabledMatch[1].toLowerCase() === "true";

      let detail = "";
      if (hasUrl) {
        const url = readYamlScalar(serverBlock, "url");
        detail = url ?? "HTTP";
      } else if (hasCommand) {
        const command = readYamlScalar(serverBlock, "command");
        // `hermes mcp add --command npx --args ...` writes the command and its
        // arguments as separate keys. Reading only `command:` reports `npx` for
        // `npx -y firecrawl-mcp`, and the MCP screen then shows a truncated
        // command. Re-join the block sequence so the detail is launchable.
        const args = readYamlList(serverBlock, "args");
        detail = command ? [command, ...args].join(" ") : "stdio";
      }

      // Prefer an explicit `type:` when present so `sse` survives a
      // read/write round-trip; fall back to inferring from the URL vs
      // command shape for configs written before the type key existed.
      const typeMatch = serverBlock.match(/type:\s*(http|stdio|sse)\b/i);
      const inferred: McpServerType = hasUrl ? "http" : "stdio";

      servers.push({
        name,
        type: typeMatch ? typeMatch[1].toLowerCase() : inferred,
        enabled,
        detail,
      });
    }
    return servers;
  } catch {
    return [];
  }
}

// acp-harness.ts — first-class pairing over the Agent Client Protocol (ACP).
//
// Every paired agent is an ACP command in one place: the desktop's
// `~/.hermes/config.yaml` `acp.agents` list (the same block cubecloud-agent
// reads for its `acp:<slug>` harness). One list, one adapter, one runtime id:
//
//   acp:
//     agents:
//       - { name: Raven,  command: "raven acp" }
//       - { name: Hermes, command: "hermes acp --accept-hooks" }
//
// The harness adapter (providerId `acp`) resolves the named agent from that
// list, then drives it through `acp-client.ts`:
//   spawn → initialize → session/new → session/prompt → session/update* → result
//
// `runtime.provider` selects the lane; `runtime.acp_agent` selects which list
// entry to drive (default: the first one).
//
// Cubecloud original work (2026). Distributed under the repo's dual license
// per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { existsSync, readFileSync, writeFileSync } from "fs";
import { spawnSync } from "child_process";
import { homedir } from "os";
import { join } from "path";
import { HERMES_HOME } from "../homer";
import type {
  Harness,
  HarnessAdapterProfile,
  HarnessTurnInput,
  HarnessTurnDelta,
  HarnessTurnController,
  HarnessModelUtilities,
  HarnessToolPresentation,
  CompactionResult,
} from "@cubecloud/platform-core";
import { getConfigValue } from "../config";
import {
  createAcpConnection,
  type AcpConnection,
  type AcpSpawn,
} from "../acp-client";
import {
  harnessDone,
  harnessError,
  resolveDoneSessionId,
  resolveSessionKey,
} from "./semantics";

export const ACP_HARNESS_PROVIDER_ID = "acp";

/** One entry from the `acp.agents` list. */
export interface AcpAgentEntry {
  name: string;
  /** Full command string, e.g. "raven acp" or "hermes acp --accept-hooks". */
  command: string;
}

export interface AcpHarnessOptions {
  /** Override spawn for tests. */
  spawn?: AcpSpawn;
  /** Override the agent list (tests). Defaults to the config reader. */
  agents?: () => AcpAgentEntry[];
  /** Override which agent is picked (tests). */
  pickAgent?: () => AcpAgentEntry | null;
  cwd?: string;
  timeoutMs?: number;
}

/** Split a command string the way a shell would for the argv tail. */
export function splitCommand(command: string): { bin: string; args: string[] } {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (const ch of command.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        parts.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) parts.push(current);
  const [bin = "", ...args] = parts;
  return { bin, args };
}

/** Parse the `acp:` block's `agents` list out of a YAML document. */
export function parseAcpAgents(yaml: string): AcpAgentEntry[] {
  const lines = yaml.split(/\r?\n/);
  const agents: AcpAgentEntry[] = [];
  let inAcp = false;
  let acpIndent = -1;
  let inAgents = false;
  let agentsIndent = -1;
  let current: Partial<AcpAgentEntry> | null = null;

  const flush = (): void => {
    if (current && current.name && current.command) {
      agents.push({ name: current.name, command: current.command });
    }
    current = null;
  };

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const indent = line.match(/^[ \t]*/)![0].length;
    const trimmed = line.trim();

    if (!inAcp) {
      if (trimmed === "acp:") {
        inAcp = true;
        acpIndent = indent;
      }
      continue;
    }
    if (indent <= acpIndent && !trimmed.startsWith("-") && trimmed.includes(":")) {
      // left the acp block
      break;
    }
    if (trimmed === "agents:") {
      inAgents = true;
      agentsIndent = indent;
      continue;
    }
    if (!inAgents) continue;
    if (trimmed.startsWith("- ")) {
      flush();
      current = {};
      const rest = trimmed.slice(2).trim();
      if (rest) {
        const m = rest.match(/^([A-Za-z_]+):\s*(.*)$/);
        if (m) {
          if (m[1] === "name") current.name = stripQuotes(m[2]);
          if (m[1] === "command") current.command = stripQuotes(m[2]);
        }
      }
      continue;
    }
    if (indent > agentsIndent && current) {
      const m = trimmed.match(/^([A-Za-z_]+):\s*(.*)$/);
      if (m) {
        if (m[1] === "name") current.name = stripQuotes(m[2]);
        if (m[1] === "command") current.command = stripQuotes(m[2]);
      }
    }
  }
  flush();
  return agents;
}

function stripQuotes(value: string): string {
  const v = value.trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    return v.slice(1, -1);
  }
  const hash = v.indexOf(" #");
  return (hash === -1 ? v : v.slice(0, hash)).trim();
}

/** The config file the desktop reads for the `acp.agents` list. */
export function acpConfigPath(profile?: string): string {
  // Reuse the desktop's real HERMES_HOME (on Windows %LOCALAPPDATA%\hermes,
  // resolved by homer.ts) — a guessed `~/.hermes` reads the wrong file on
  // machines where the installer put the profile under LOCALAPPDATA.
  const hermesHome = HERMES_HOME;
  const normalized = (profile ?? "").trim();
  const base = normalized
    ? join(hermesHome, "profiles", normalized)
    : hermesHome;
  return join(base, "config.yaml");
}

/** Read the configured ACP agents. Returns [] when none / unreadable. */
/** The cubecloud-agent ACP config file (`~/.cubecloud/config.yaml`). */
export function cubecloudAcpConfigPath(): string {
  const home = process.env.CUBECLOUD_CONFIG_HOME?.trim() ||
    process.env.CUBECLOUD_DATA_DIR?.trim() ||
    join(homedir(), ".cubecloud");
  return join(home, "config.yaml");
}

/** Dedupe agents by lowercased name, keeping the first occurrence. */
export function mergeAcpAgents(...lists: AcpAgentEntry[][]): AcpAgentEntry[] {
  const seen = new Set<string>();
  const out: AcpAgentEntry[] = [];
  for (const list of lists) {
    for (const agent of list) {
      const key = agent.name.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(agent);
    }
  }
  return out;
}

export function readAcpAgents(profile?: string): AcpAgentEntry[] {
  const read = (file: string): AcpAgentEntry[] => {
    try {
      if (!existsSync(file)) return [];
      return parseAcpAgents(readFileSync(file, "utf-8"));
    } catch {
      return [];
    }
  };
  // One pairing list, two readers: the desktop's own config first, then the
  // cubecloud-agent list (`~/.cubecloud/config.yaml`), which Hermes 0.23+
  // reads too — so pairing an agent once reaches both lanes.
  return mergeAcpAgents(
    read(acpConfigPath(profile)),
    read(cubecloudAcpConfigPath()),
  );
}

/** Resolve one of cubecloud-agent's CLI entry points on PATH. */
function resolveCubecloudCli(): string | null {
  const candidates = ["cubecloud-agent", "omnigent", "omni"];
  const lookup = process.platform === "win32" ? "where.exe" : "which";
  for (const name of candidates) {
    const res = spawnSync(lookup, [name], {
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
    });
    if (res.status !== 0 || !res.stdout) continue;
    const first = String(res.stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0];
    if (first) return first;
  }
  return null;
}

/**
 * Ask cubecloud-agent's OWN CLI for its ACP agent list.
 *
 * The desktop never writes the workspace's config (coordination §3.1); it
 * shells out to the product's own verb instead, so cubecloud-agent stays the
 * single writer. Returns null when the CLI is not on PATH.
 */
export function runCubecloudAcpCli(args: string[]): { ok: boolean; stdout: string; error?: string } {
  const cli = resolveCubecloudCli();
  if (!cli) return { ok: false, stdout: "", error: "cubecloud-agent CLI not found on PATH" };
  const res = spawnSync(cli, ["acp-agent", ...args], {
    encoding: "utf8",
    timeout: 15_000,
    windowsHide: true,
  });
  if (res.error) return { ok: false, stdout: "", error: res.error.message };
  if (res.status !== 0) {
    return { ok: false, stdout: res.stdout ?? "", error: (res.stderr || `exit ${res.status}`).trim() };
  }
  return { ok: true, stdout: res.stdout ?? "" };
}

/** Read the cubecloud-agent ACP list via its own CLI (JSON). */
export function readCubecloudAcpAgentsViaCli(): AcpAgentEntry[] | null {
  const res = runCubecloudAcpCli(["list"]);
  if (!res.ok) return null;
  try {
    const parsed = JSON.parse(res.stdout) as Array<{ name?: string; command?: string }>;
    if (!Array.isArray(parsed)) return null;
    return parsed
      .filter((a) => a && typeof a.name === "string" && typeof a.command === "string")
      .map((a) => ({ name: a.name as string, command: a.command as string }));
  } catch {
    return null;
  }
}

/** Add/remove on the cubecloud-agent side through its own CLI. */
export function mutateCubecloudAcpAgentsViaCli(
  action: "add" | "remove",
  agent: { name: string; command?: string },
): { ok: boolean; error?: string } {
  const args =
    action === "add"
      ? ["add", "--name", agent.name, "--command", agent.command ?? ""]
      : ["remove", agent.name];
  const res = runCubecloudAcpCli(args);
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

/** Read ONLY the cubecloud-agent pairing list (read-only; the workspace owns it). */
export function readCubecloudAcpAgents(): AcpAgentEntry[] {
  try {
    const file = cubecloudAcpConfigPath();
    if (!existsSync(file)) return [];
    return parseAcpAgents(readFileSync(file, "utf-8"));
  } catch {
    return [];
  }
}

/** Quote a YAML scalar when it needs it. */
function yamlScalar(value: string): string {
  if (/^[A-Za-z0-9_.\-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

/** Render the `acp:` block from a list of agents. */
function renderAcpBlock(agents: AcpAgentEntry[]): string {
  if (agents.length === 0) return "acp:\n  agents: []\n";
  const lines = ["acp:", "  agents:"];
  for (const a of agents) {
    lines.push(`    - name: ${yamlScalar(a.name)}`);
    lines.push(`      command: ${yamlScalar(a.command)}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Replace (or append) the `acp:` block in the DESKTOP-OWNED config only.
 *
 * The workspace's `~/.cubecloud/config.yaml` is never written — the
 * coordination matrix §3.1 single-writer rule, enforced by CI, forbids it.
 */
export function writeAcpAgents(
  agents: AcpAgentEntry[],
  profile?: string,
): { ok: boolean; error?: string } {
  for (const a of agents) {
    if (!a.name?.trim()) return { ok: false, error: "agent name is required" };
    if (!a.command?.trim()) return { ok: false, error: "agent command is required" };
  }
  try {
    const file = acpConfigPath(profile);
    if (!existsSync(file)) return { ok: false, error: "config.yaml not found" };
    const content = readFileSync(file, "utf-8");
    const blockRe = /^acp:\s*\n(?:[ \t]+.*\n)*/m;
    const rendered = renderAcpBlock(agents);
    const next = blockRe.test(content)
      ? content.replace(blockRe, rendered)
      : content + (content.endsWith("\n") ? "" : "\n") + "\n" + rendered;
    writeFileSync(file, next, "utf-8");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Pick the configured ACP agent: `runtime.acp_agent` by name, else the first. */
export function pickConfiguredAcpAgent(
  agents: AcpAgentEntry[],
): AcpAgentEntry | null {
  if (agents.length === 0) return null;
  let wanted: string | null = null;
  try {
    wanted = getConfigValue("runtime.acp_agent");
  } catch {
    wanted = null;
  }
  if (wanted) {
    const hit = agents.find(
      (a) => a.name.toLowerCase() === wanted!.toLowerCase(),
    );
    if (hit) return hit;
  }
  return agents[0];
}

/** Create the ACP harness adapter (first-class pairing). */
export function createAcpHarness(options: AcpHarnessOptions = {}): Harness {
  const profile: HarnessAdapterProfile = {
    transport: "stdio",
    supportsStreaming: true,
    supportsToolCalls: true,
    supportsCompaction: false,
    supportsSessionReset: true,
    supportsTurnExecution: true,
    providerId: ACP_HARNESS_PROVIDER_ID,
    displayName: "ACP agent",
  };

  // One persistent ACP connection per session key: the agent's own session
  // state survives across turns instead of a fresh process per turn.
  const connections = new Map<string, AcpConnection>();
  const connectionKey = (sessionId: string | undefined): string => {
    const trimmed = (sessionId ?? "").trim();
    return trimmed || "default";
  };
  const disposeAll = (): void => {
    for (const c of connections.values()) c.dispose();
    connections.clear();
  };

  const turns: HarnessTurnController = {
    async *runTurn(input: HarnessTurnInput): AsyncIterable<HarnessTurnDelta> {
      const agents = options.agents ? options.agents() : readAcpAgents();
      const agent = options.pickAgent
        ? options.pickAgent()
        : pickConfiguredAcpAgent(agents);
      if (!agent) {
        yield harnessError(
          "provider-unavailable",
          "No ACP agent is configured. Add one under `acp.agents` in config.yaml (for example { name: Raven, command: \"raven acp\" }) and retry.",
        );
        yield harnessDone();
        return;
      }
      const { bin, args } = splitCommand(agent.command);
      if (!bin) {
        yield harnessError(
          "protocol-error",
          `ACP agent '${agent.name}' has an empty command.`,
        );
        yield harnessDone();
        return;
      }

      const key = connectionKey(input.sessionId);
      let connection = connections.get(key);
      if (!connection) {
        connection = createAcpConnection({
          spawn: options.spawn,
          command: bin,
          args,
          cwd: options.cwd,
        });
        connections.set(key, connection);
      }

      let sawDone = false;
      for await (const delta of connection.turn(
        input.message,
        input.signal,
        options.timeoutMs,
      )) {
        if (delta.type === "done") {
          sawDone = true;
          yield harnessDone(
            resolveDoneSessionId(delta.sessionId, input.sessionId),
          );
          continue;
        }
        yield delta;
      }
      if (!sawDone) {
        yield harnessDone(resolveSessionKey(input.sessionId));
      }
      // A connection that died (e.g. agent crash) must not be reused.
      if (!connection.alive) connections.delete(key);
    },

    async resetSession(sessionId: string): Promise<void> {
      const key = connectionKey(sessionId);
      const connection = connections.get(key);
      if (connection) {
        connection.dispose();
        connections.delete(key);
      }
    },

    async close(): Promise<void> {
      disposeAll();
    },
  };

  const models: HarnessModelUtilities = {
    shouldRespond: (_history: unknown[]) => true,

    async compactHistory(
      history: unknown[],
      _budget: number,
    ): Promise<CompactionResult> {
      return { compacted: false, history };
    },

    async oneShot(prompt: string): Promise<string> {
      let text = "";
      let failure: string | null = null;
      for await (const delta of turns.runTurn({ sessionId: "", message: prompt })) {
        if (delta.type === "text") text += delta.content;
        if (delta.type === "error") failure = delta.message;
      }
      if (failure) throw new Error(failure);
      return text;
    },
  };

  const tools: HarnessToolPresentation = {
    mapToolName: (name: string) => name,
    unmapToolName: (name: string) => name,
  };

  return { profile, turns, models, tools };
}

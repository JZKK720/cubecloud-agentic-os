import { useCallback, useEffect, useMemo, useRef } from "react";
import { useI18n } from "../../../components/useI18n";
import { SLASH_COMMANDS } from "../slashCommands";
import { loadOperatorPosture } from "../operatorPosture";
import type { UsageState } from "../types";

interface UseLocalCommandsArgs {
  profile?: string;
  usage: UsageState | null;
  setFastMode: (next: boolean) => Promise<void>;
  onNewChat?: () => void;
  onClear: () => void;
  addAgentMessage: (content: string) => void;
}

interface UseLocalCommandsResult {
  /** Returns true if the text was handled locally and should not be sent to the backend. */
  executeLocal: (text: string) => Promise<boolean>;
  /** Synchronously checks whether a slash command would be handled locally. */
  isLocal: (text: string) => boolean;
}

function isLocallyHandled(text: string): boolean {
  if (!text.startsWith("/")) return false;
  const cmd = text.split(/\s+/)[0].toLowerCase();
  return SLASH_COMMANDS.some(
    (c) => c.name === cmd && (c.local || c.category === "info"),
  );
}

/**
 * Encapsulates slash commands that the desktop app handles without talking to
 * the agent. Captures `usage` via a ref so the returned callback stays stable
 * across streaming updates (avoids re-rendering memoized children).
 */
export function useLocalCommands({
  profile,
  usage,
  setFastMode,
  onNewChat,
  onClear,
  addAgentMessage,
}: UseLocalCommandsArgs): UseLocalCommandsResult {
  const { t } = useI18n();
  const usageRef = useRef(usage);
  useEffect(() => {
    usageRef.current = usage;
  });

  const executeLocal = useCallback(
    async (cmdText: string): Promise<boolean> => {
      const cmd = cmdText.trim().split(/\s+/)[0].toLowerCase();

      switch (cmd) {
        case "/console": {
          const posture = await loadOperatorPosture(profile);
          const lines = [
            `**Foundry Console Posture**\n`,
            `- **Runtimes:** ${posture.runtimesReady}/${posture.runtimesTotal} available`,
            `- **Plans:** ${posture.plansActive} dispatched`,
            `- **Swarm:** ${posture.swarmActive} active subagent(s)`,
            `- **MCP:** ${posture.mcpEnabled}/${posture.mcpServers} enabled`,
            `- **Approvals:** ${posture.approvalsPending} waiting`,
          ];
          addAgentMessage(lines.join("\n"));
          return true;
        }

        case "/runtimes": {
          const runtimes = await window.hermesAPI.listRuntimeProviders();
          const rows = (Array.isArray(runtimes) ? runtimes : [])
            .map(
              (r) =>
                `- **${r.definition?.displayName ?? r.definition?.id ?? "runtime"}** — ${r.available ? "available" : r.status}`,
            )
            .join("\n");
          addAgentMessage(
            rows ? `**Runtime Lanes**\n\n${rows}` : "_No runtime lanes reported._",
          );
          return true;
        }

        case "/workspaces": {
          const result = await window.hermesAPI.foundryWorkspaces();
          if (!result || result.ok === false) {
            addAgentMessage(
              `**Workspaces**\n\n_Could not read workspaces: ${(result as { error?: string })?.error ?? "unavailable"}._`,
            );
            return true;
          }
          const rows = result.workspaces
            .map((w) => `- **${w.workspaceId}** (${w.role})`)
            .join("\n");
          addAgentMessage(
            rows
              ? `**Workspaces** (owner: ${result.owner})\n\n${rows}`
              : "_No workspaces visible._",
          );
          return true;
        }

        case "/plans": {
          const plans = await window.hermesAPI.plansList(profile);
          const rows = (Array.isArray(plans) ? plans : [])
            .map(
              (p) =>
                `- **${p.title}** — ${p.dispatchedAt ? "dispatched" : "not dispatched"}`,
            )
            .join("\n");
          addAgentMessage(
            rows ? `**Plans**\n\n${rows}` : "_No plans yet._",
          );
          return true;
        }

        case "/swarm": {
          const agents = await window.hermesAPI.listSwarmAgents();
          const rows = (Array.isArray(agents) ? agents : [])
            .map((a) => `- \`${a.id.slice(-6)}\` — ${a.status}: ${a.message}`)
            .join("\n");
          addAgentMessage(
            rows ? `**Swarm Subagents**\n\n${rows}` : "_No swarm subagents._",
          );
          return true;
        }

        case "/agents": {
          const pairing = await window.hermesAPI.listAcpAgents(profile);
          const desktop = pairing?.desktop ?? [];
          const cubecloud = pairing?.cubecloud ?? [];
          const section = (label: string, rows: typeof desktop): string =>
            `**${label}**\n` +
            (rows.length
              ? rows.map((a) => `- **${a.name}** — \`${a.command}\``).join("\n")
              : "_none configured_");
          addAgentMessage(
            `${section("Desktop ACP agents", desktop)}\n\n${section("Cubecloud ACP agents", cubecloud)}`,
          );
          return true;
        }

        case "/new":
          onNewChat?.();
          return true;

        case "/clear":
          onClear();
          return true;

        case "/model": {
          const mc = await window.hermesAPI.getModelConfig(profile);
          const display = mc.model || "Not set";
          const prov = mc.provider || "auto";
          addAgentMessage(
            `**Current model:** \`${display}\`\n**Provider:** ${prov}` +
              (mc.baseUrl ? `\n**Base URL:** ${mc.baseUrl}` : ""),
          );
          return true;
        }

        case "/memory": {
          const mem = await window.hermesAPI.readMemory(profile);
          const lines: string[] = ["**Agent Memory**\n"];
          if (mem.memory.exists && mem.memory.content.trim()) {
            lines.push(mem.memory.content.trim());
          } else {
            lines.push(t("memory.noMemoryEntries"));
          }
          lines.push(
            `\n**Stats:** ${mem.stats.totalSessions} sessions, ${mem.stats.totalMessages} messages`,
          );
          addAgentMessage(lines.join("\n"));
          return true;
        }

        case "/tools": {
          const tools = await window.hermesAPI.getToolsets(profile);
          if (!tools.length) {
            addAgentMessage(t("memory.noToolsetsFound"));
          } else {
            const rows = tools
              .map(
                (tool) =>
                  `- **${tool.label}** — ${tool.description} ${tool.enabled ? "*(enabled)*" : "*(disabled)*"}`,
              )
              .join("\n");
            addAgentMessage(`**Available Toolsets**\n\n${rows}`);
          }
          return true;
        }

        case "/skills": {
          const skills = await window.hermesAPI.listInstalledSkills(profile);
          if (!skills.length) {
            addAgentMessage("No skills installed.");
          } else {
            const rows = skills
              .map((s) => `- **${s.name}** (${s.category}) — ${s.description}`)
              .join("\n");
            addAgentMessage(`**Installed Skills**\n\n${rows}`);
          }
          return true;
        }

        case "/persona": {
          const soul = await window.hermesAPI.readSoul(profile);
          addAgentMessage(
            soul.trim()
              ? `**Current Persona**\n\n${soul.trim()}`
              : "_No persona configured._",
          );
          return true;
        }

        case "/version": {
          const [hermesVer, appVer] = await Promise.all([
            window.hermesAPI.getHermesVersion(),
            window.hermesAPI.getAppVersion(),
          ]);
          // Coerce: neither bridge value is guaranteed to be a string
          // (a desktop-only channel answers with an envelope in the
          // browser shell). Render "unknown" rather than "[object Object]".
          const verText =
            typeof hermesVer === "string" && hermesVer ? hermesVer : "unknown";
          const appText =
            typeof appVer === "string" && appVer ? appVer : "unknown";
          addAgentMessage(
            `**Hermes Agent:** ${verText}\n**Desktop App:** v${appText}`,
          );
          return true;
        }

        case "/fast": {
          const current = await window.hermesAPI.getConfig(
            "agent.service_tier",
            profile,
          );
          const isOn = current === "fast" || current === "priority";
          const next = !isOn;
          await setFastMode(next);
          addAgentMessage(
            next
              ? "**Fast Mode: ON** — Priority processing enabled for lower latency."
              : "**Fast Mode: OFF** — Standard processing restored.",
          );
          return true;
        }

        case "/usage": {
          const u = usageRef.current;
          if (u) {
            const lines = [
              `**Token Usage**\n`,
              `- **Prompt:** ${u.promptTokens.toLocaleString()} tokens`,
              `- **Completion:** ${u.completionTokens.toLocaleString()} tokens`,
              `- **Total:** ${u.totalTokens.toLocaleString()} tokens`,
            ];
            if (u.cost != null) lines.push(`- **Cost:** $${u.cost.toFixed(4)}`);
            addAgentMessage(lines.join("\n"));
          } else {
            addAgentMessage(t("chat.noUsageData"));
          }
          return true;
        }

        case "/help": {
          const categoryLabels: Record<string, string> = {
            operator: t("chat.categoryOperator"),
            chat: t("chat.categoryChat"),
            agent: t("chat.categoryAgent"),
            tools: t("chat.categoryTools"),
            info: t("chat.categoryInfo"),
          };
          const grouped = new Map<string, typeof SLASH_COMMANDS>();
          for (const c of SLASH_COMMANDS) {
            const arr = grouped.get(c.category) ?? [];
            arr.push(c);
            grouped.set(c.category, arr);
          }
          let md = `**${t("chat.availableCommands")}**\n`;
          for (const cat of ["operator", "chat", "agent", "tools", "info"] as const) {
            const cmds = grouped.get(cat);
            if (!cmds) continue;
            md += `\n**${categoryLabels[cat]}**\n`;
            for (const c of cmds) md += `\`${c.name}\` — ${c.description}\n`;
          }
          addAgentMessage(md);
          return true;
        }

        default:
          return false;
      }
    },
    [profile, t, setFastMode, onNewChat, onClear, addAgentMessage],
  );

  return useMemo(
    () => ({ executeLocal, isLocal: isLocallyHandled }),
    [executeLocal],
  );
}

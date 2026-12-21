// operatorBrief.tsx — the Foundry operator assistant's starting points.
//
// Chat is not a general chat room: it is the operator assistant for the
// console. Its job is to configure, tune and drive the Foundry (runtime
// lanes, workspaces, plans, swarm subagents, MCP servers, approvals);
// the harness lanes (Hermes, Raven, cubecloud-agent, DeepSeek) already
// carry the chat purposes themselves.
//
// Each brief names a real control-plane surface and the operator prompt
// that asks the assistant to work on it. Clicking a brief drops the prompt
// into the composer; nothing here invents a capability the console lacks.

import {
  Boxes,
  Cable,
  ListTree,
  Users,
  Wrench,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

export interface OperatorBrief {
  /** Stable id, also the i18n suffix under `chat.operatorBrief.<id>`. */
  id: string;
  icon: LucideIcon;
  /** i18n key for the brief's short label. */
  labelKey: string;
  /** i18n key for the prompt the operator runs. */
  promptKey: string;
}

export const OPERATOR_BRIEFS: OperatorBrief[] = [
  {
    id: "runtime",
    icon: Boxes,
    labelKey: "chat.operatorBrief.runtime",
    promptKey: "chat.operatorBrief.runtimePrompt",
  },
  {
    id: "workspaces",
    icon: Cable,
    labelKey: "chat.operatorBrief.workspaces",
    promptKey: "chat.operatorBrief.workspacesPrompt",
  },
  {
    id: "plans",
    icon: ListTree,
    labelKey: "chat.operatorBrief.plans",
    promptKey: "chat.operatorBrief.plansPrompt",
  },
  {
    id: "swarm",
    icon: Users,
    labelKey: "chat.operatorBrief.swarm",
    promptKey: "chat.operatorBrief.swarmPrompt",
  },
  {
    id: "mcp",
    icon: Wrench,
    labelKey: "chat.operatorBrief.mcp",
    promptKey: "chat.operatorBrief.mcpPrompt",
  },
  {
    id: "approvals",
    icon: ShieldCheck,
    labelKey: "chat.operatorBrief.approvals",
    promptKey: "chat.operatorBrief.approvalsPrompt",
  },
];

// registry.ts — P1 part 3: Harness registry.
//
// Wires the runtime adapters (Hermes, Raven)
// into a HarnessRouter. The resolver reads the active runtime provider
// from the desktop's config.
//
// Currently only Hermes has a full adapter. Raven will get their own adapters in follow-up work. For now, they
// are registered as stubs that throw when called — this allows the
// router to know they exist (for UI display) while gracefully
// rejecting turns routed to them.

import {
  createHarnessRouter,
  type Harness,
  type HarnessRouter,
  type HarnessResolver,
} from "@cubecloud/platform-core";
import { createHermesHarness } from "./hermes-harness";
import { createRavenHarness } from "./raven-harness";
import { createDeepSeekHarness } from "./deepseek-harness";
import { createCubecloudAgentHarness } from "./cubecloud-agent-harness";
import { createAcpHarness } from "./acp-harness";
import { listMcpServers } from "../mcp-config";
import { getConfigValue } from "../config";

/** A stub harness for runtimes that don't have a full adapter yet. */

/** The harness registry: all adapters + router + resolver. */
export interface HarnessRegistry {
  /** Map of providerId → Harness adapter. */
  readonly adapters: ReadonlyMap<string, Harness>;
  /** The router that dispatches turns to the active harness. */
  readonly router: HarnessRouter;
  /** Resolve the active provider for a session. */
  readonly resolve: HarnessResolver;
  /** Close all harnesses. */
  close(): Promise<void>;
}

/** Create the harness registry with all 4 runtime providers. */
export function createHarnessRegistry(): HarnessRegistry {
  const adapters = new Map<string, Harness>([
    ["hermes", createHermesHarness()],
    // Raven's 18792 gateway is WebSocket RPC (no /v1 chat route); this
    // adapter drives `turn.send` directly. See raven-harness.ts.
    ["raven", createRavenHarness()],
    // Fifth lane: dsh speaks JSON-RPC 2.0 over stdio, not HTTP. The MCP
    // inventory is projected into the runtime per turn, so a server the
    // operator registered in the MCP screen reaches the agent.
    [
      "deepseek-harness",
      createDeepSeekHarness({
        mcpServers: () => listMcpServers(),
      }),
    ],
    // AI Workspace (cubecloud-agent) — its own session turn lane
    // (`/v1/sessions` + SSE). The console is otherwise a read-only viewer.
    ["cubecloud-agent", createCubecloudAgentHarness()],
    // First-class ACP pairing: one adapter drives any agent under `acp.agents`.
    ["acp", createAcpHarness()],
  ]);

  const resolve: HarnessResolver = async (_sessionId: string) => {
    // Read the active runtime provider from config.
    // Default to "hermes" if not set.
    const providerId = getConfigValue("runtime.provider") || "hermes";
    return providerId;
  };

  const router = createHarnessRouter(adapters, resolve);

  return {
    adapters,
    router,
    resolve,
    async close() {
      await router.close();
    },
  };
}

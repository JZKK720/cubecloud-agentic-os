// registry.ts — Harness registry.
//
// Wires the runtime adapters into a HarnessRouter. IMPORTANT: this
// layer does NOT dispatch the chat hot path — see the note on
// `router` below. Today it exists for (a) capability/profile metadata
// and (b) the `runtimeRoute` middleware's routing *label*.
//
// Adapter status (keep this list accurate — it has drifted before):
//   hermes   — real adapter (bridges hermes.ts#sendMessage)
//   raven    — real adapter (OpenAI-compatible gateway on 8855)
//   ironclaw — stub that throws when a turn is run
//   openclaw — stub that throws when a turn is run
//
// Chat dispatch is NOT routed through `router.runTurn`. The live path is
// `hermes.ts#sendMessage`, which picks its transport from
// `getConnectionConfig()` (gatewayRuntimePreset / URL probing). Until
// that is unified, treat the harness router as metadata, not dispatch.

import {
  createHarnessRouter,
  type Harness,
  type HarnessRouter,
  type HarnessResolver,
} from "@cubecloud/platform-core";
import { createHermesHarness } from "./hermes-harness";
import { createRavenHarness } from "./raven-harness";
import { getConfigValue } from "../config";
import { DEFAULT_RUNTIME_PROVIDER_ID } from "../../shared/runtime-orchestration";

/** A stub harness for runtimes that don't have a full adapter yet. */
function createStubHarness(
  providerId: string,
  displayName: string,
): Harness {
  return {
    profile: {
      // Honest metadata: a stub cannot stream or run tools. Advertising
      // `true` here made capability probes report support that throws on
      // first use.
      transport: "http",
      supportsStreaming: false,
      supportsToolCalls: false,
      supportsCompaction: false,
      supportsSessionReset: false,
      providerId,
      displayName,
    },
    turns: {
      async *runTurn() {
        throw new Error(
          `${displayName} harness not yet implemented — no adapter is registered for turns`,
        );
      },
      async resetSession() {},
      async close() {},
    },
    models: {
      shouldRespond: () => false,
      async compactHistory(history: unknown[]) {
        return { compacted: false, history };
      },
      async oneShot() {
        throw new Error(`${displayName} oneShot not yet implemented`);
      },
    },
    tools: {
      mapToolName: (name: string) => name,
      unmapToolName: (name: string) => name,
    },
  };
}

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
    ["ironclaw", createStubHarness("ironclaw", "IronClaw")],
    ["openclaw", createStubHarness("openclaw", "OpenClaw")],
    // I-phase: the real adapter replaced the throwing stub — Raven is
    // an OpenAI-compatible gateway (8855) the desktop can stream from.
    ["raven", createRavenHarness()],
  ]);

  // Invariant: the map key MUST equal the adapter's own providerId, or
  // `resolve()` can return an id the router looks up under a different
  // key and reports "No harness for provider".
  for (const [key, adapter] of adapters) {
    if (key !== adapter.profile.providerId) {
      throw new Error(
        `harness registry key "${key}" does not match adapter providerId "${adapter.profile.providerId}"`,
      );
    }
  }

  const resolve: HarnessResolver = async (_sessionId: string) => {
    // Read the configured provider for the DEFAULT profile. The chat path
    // is profile-scoped (hermes.ts#sendMessage takes a profile), but
    // HarnessResolver's signature only carries a sessionId — it cannot
    // reach the profile. Until that signature carries profile context,
    // this returns the default profile's setting and must not be treated
    // as authoritative for named profiles.
    const configured = getConfigValue("runtime.provider");
    if (!configured) return DEFAULT_RUNTIME_PROVIDER_ID;
    // An unknown/typo'd id would otherwise become "No harness for
    // provider" and be swallowed into route:error by the middleware.
    return adapters.has(configured)
      ? configured
      : DEFAULT_RUNTIME_PROVIDER_ID;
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
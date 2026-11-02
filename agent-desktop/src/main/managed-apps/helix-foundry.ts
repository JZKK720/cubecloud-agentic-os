// helix-foundry adapter — ManagedApp contract, Phase 1 (read-only).
//
// Wraps `src/main/helix-foundry.ts` into the contract from
// `docs/plans/2026-10-08-desktop-overhaul-design.md` §2. Phase 1 of the
// adoption plan (§5.1) is deliberately the smallest slice that is still
// useful: discover, health, inventory. `lifecycle()` is null until Phase 2
// (operator-started compose), and `configSchema()` is null until the
// operator's AI-provider write path lands — nothing here writes anything.
//
// Capabilities declared: `inventory` only. Per contract rule 1
// (capability-honest) the UI renders nothing else, so a screen cannot
// accidentally offer a Start button that has no implementation behind it.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import {
  inspectFoundry,
  type DockerRunner,
  type FoundryDiscovery,
} from "../helix-foundry";
import type {
  ManagedApp,
  ManagedAppDiscovery,
  ManagedAppHealth,
  ManagedAppInventory,
} from "./contract";
import { startFoundry, stopFoundry } from "../helix-foundry";

/** Compose verbs the desktop may drive for this app, in operator-local mode. */
export { startFoundry, stopFoundry };

export function createHelixFoundryApp(
  runner?: DockerRunner,
): ManagedApp {
  const inspect = () => inspectFoundry(runner);
  return {
    id: "helix-foundry",
    label: "Helix Foundry",
    mode: "fabric-attach",

    async discover(): Promise<ManagedAppDiscovery> {
      const found: FoundryDiscovery = await inspect();
      switch (found.state) {
        case "running":
          // A project whose site runs an unpinned image is reachable, but the
          // operator has to make the call — that is what auth-required means
          // in this contract: not "log in", but "a human must decide".
          return {
            state: found.imagePinned ? "found" : "auth-required",
            detail: found.detail,
            scannedAt: found.scannedAt,
          };
        case "stopped":
          return {
            state: "not-found",
            detail: found.detail,
            scannedAt: found.scannedAt,
          };
        case "no-docker":
        default:
          return {
            state: "not-found",
            detail: found.detail,
            scannedAt: found.scannedAt,
          };
      }
    },

    async health(): Promise<ManagedAppHealth> {
      const found = await inspect();
      const ok = found.state === "running" && found.imagePinned;
      return {
        ok,
        capabilities: ["inventory"],
        detail: found.detail,
        raw: found,
        scannedAt: found.scannedAt,
      };
    },

    async inventory(): Promise<ManagedAppInventory> {
      const found = await inspect();
      const ok = found.state === "running" && found.imagePinned;
      return {
        ok,
        data: found,
        // An absent stack is a legitimate state, but "inventory failed" must
        // always carry a reason or the UI cannot tell a refusal from an
        // empty read.
        error: ok ? null : (found.error ?? found.state),
      };
    },

    lifecycle() {
      // Rule 4 is strict and a roster test enforces it: a `fabric-attach`
      // adapter returns null, because in fabric mode the console never spawns
      // services. Foundry is fabric-attach — its containers belong to the
      // operator's compose — so this must be null even though
      // `startFoundry`/`stopFoundry` exist and are tested.
      //
      // Those functions are exported from this module for a future
      // local-spawn variant (adoption plan §5.2 follow-up). They are not
      // reachable through the ManagedApp contract, which is the point: a
      // fabric-attach surface can be *seen*, not *driven*.
      return null;
    },

    configSchema() {
      // Phase 2 writes HELIX_FOUNDRY__AI__DEFAULT__* from the operator's
      // existing Models/Providers selection, so this stays null until then.
      return null;
    },

    governance() {
      return null;
    },
  };
}

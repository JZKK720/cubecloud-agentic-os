// ManagedApp registry — Phase B. One place that knows every adapter;
// the snapshot test pins the roster so accidental additions/removals
// are caught.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { createWorkspaceApp } from "./workspace";
import { createEverOsApp } from "./everos";
import { createGatewayApps } from "./gateways";
import { createDataFlowApp } from "./dataflow";
import { createKitesurfApp } from "./kitesurf";
import { createHelixFoundryApp } from "./helix-foundry";
import {
  createOpenVikingApp,
  createWeknoraApp,
  createGbrainApp,
  createAgentReachApp,
  createGraphifyApp,
  createBrowserHarnessApp,
  createLayaApp,
  createCodeGraphApp,
  createHeadroomApp,
  createXerjApp,
} from "./tools";
import type { ManagedApp } from "./contract";

/** The full adapter roster (design §2.2). Order is display order. */
export function createManagedAppRegistry(): ManagedApp[] {
  return [
    createWorkspaceApp(),
    createEverOsApp(),
    ...createGatewayApps(),
    createOpenVikingApp(),
    createWeknoraApp(),
    createGbrainApp(),
    createHeadroomApp(),
    createCodeGraphApp(),
    createXerjApp(),
    createAgentReachApp(),
    createGraphifyApp(),
    createBrowserHarnessApp(),
    createLayaApp(),
    createDataFlowApp(),
    createKitesurfApp(),
    createHelixFoundryApp(),
  ];
}

/** The expected roster ids — pinned by the snapshot test. */
export const EXPECTED_MANAGED_APP_IDS = [
  "ai-workspace",
  "everos",
  "hermes",
  "openclaw",
  "raven",
  "openviking",
  "weknora",
  "gbrain",
  "headroom",
  "codegraph",
  "xerj",
  "agent-reach",
  "graphify",
  "browser-harness",
  "laya",
  "dataflow",
  "kitesurf",
  "helix-foundry",
] as const;

export type ManagedAppId = (typeof EXPECTED_MANAGED_APP_IDS)[number];
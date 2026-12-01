import { describe, expect, it } from "vitest";
import {
  getRuntimeProviderDefinition,
  getTaskOrchestratorDefinition,
} from "../src/shared/runtime-orchestration";

describe("runtime orchestration contract", () => {
  it("maps current runtime providers to truthful onboarding surfaces", () => {
    const hermes = getRuntimeProviderDefinition("hermes");
    const raven = getRuntimeProviderDefinition("raven");
    const deepseek = getRuntimeProviderDefinition("deepseek-harness");

    expect(hermes.onboardingSurface).toBe("welcome");
    expect(hermes.capabilities.canInstallLocally).toBe(true);
    expect(hermes.preferredTaskOrchestratorIds).toContain("hermes");

    // IronClaw was removed from the catalog, so the definition lookup must
    // throw rather than silently return a stale entry.
    expect(() => getRuntimeProviderDefinition("ironclaw" as never)).toThrow(
      /Unknown runtime provider/,
    );

    expect(deepseek.integrationStatus).toBe("optional");
    expect(deepseek.capabilities.exposesChatGateway).toBe(false);


    expect(raven.onboardingSurface).toBe("setup");
    expect(raven.role).toBe("primary-runtime");
    expect(raven.integrationStatus).toBe("optional");
    expect(raven.capabilities.canInstallLocally).toBe(true);
    expect(raven.capabilities.exposesChatGateway).toBe(true);
    expect(raven.notes.join(" ")).toMatch(/EverMind|EverOS/i);
  });

  it("has the Hermes task orchestrator and no others (ECC and OpenClaw removed)", () => {
    const hermes = getTaskOrchestratorDefinition("hermes");
    expect(hermes.displayName).toBe("Hermes Task Dispatch");
    expect(hermes.integrationMode).toBe("native-core");
    expect(hermes.compatibleRuntimeProviderIds).toEqual(["hermes"]);
    expect(() => getTaskOrchestratorDefinition("openclaw" as never)).toThrow(/Unknown task orchestrator/);
  });
});
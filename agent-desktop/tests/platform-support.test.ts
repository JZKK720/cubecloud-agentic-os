// Guard: the Gateway UI must not offer toggles for platforms the desktop
// cannot actually persist.
//
// Root cause this guards against: `PLATFORM_RULES` (config.ts) contains
// only telegram / discord / slack / whatsapp / signal / matrix /
// mattermost / home_assistant. The Gateway screen nevertheless renders
// Feishu / DingTalk / WeCom cards with toggles. `setPlatformEnabled`
// returns early for any platform missing from PLATFORM_RULES, but the
// `set-platform-enabled` IPC handler returned `true` regardless — so the
// switch showed an optimistic "on" with no write and no error.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { join } from "path";
import { mkdirSync, rmSync } from "fs";
import { tmpdir } from "os";

const TEST_DIR = join(tmpdir(), `hermes-test-platform-support-${Date.now()}`);

async function importConfigWithHome(): Promise<typeof import("../src/main/config")> {
  vi.resetModules();
  process.env.HERMES_HOME = TEST_DIR;
  return await import("../src/main/config");
}

beforeEach(() => {
  mkdirSync(TEST_DIR, { recursive: true });
});

afterEach(() => {
  delete process.env.HERMES_HOME;
  vi.resetModules();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

describe("isSupportedPlatform", () => {
  it("accepts every platform the desktop can actually write", async () => {
    const { isSupportedPlatform } = await importConfigWithHome();
    for (const p of [
      "telegram",
      "discord",
      "slack",
      "whatsapp",
      "signal",
      "matrix",
      "mattermost",
      "home_assistant",
    ]) {
      expect(isSupportedPlatform(p), p).toBe(true);
    }
  });

  it("rejects the IM cards the Gateway screen renders but cannot persist", async () => {
    const { isSupportedPlatform } = await importConfigWithHome();
    // These three are rendered in Gateway.tsx (G1 IM channels) but are
    // absent from PLATFORM_RULES, so setPlatformEnabled is a silent no-op
    // for them.
    for (const p of ["feishu", "dingtalk", "wecom"]) {
      expect(isSupportedPlatform(p), p).toBe(false);
    }
  });

  it("rejects arbitrary / prototype keys", async () => {
    const { isSupportedPlatform } = await importConfigWithHome();
    expect(isSupportedPlatform("")).toBe(false);
    expect(isSupportedPlatform("nope")).toBe(false);
    // Must not be fooled by Object.prototype members.
    expect(isSupportedPlatform("toString")).toBe(false);
    expect(isSupportedPlatform("__proto__")).toBe(false);
  });
});

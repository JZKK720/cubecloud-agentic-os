import { describe, expect, it } from "vitest";
import {
  GATEWAY_RUNTIME_PRESETS,
  applyGatewayRuntimePresetToRemoteUrl,
  coerceGatewayRuntimePreset,
  inferGatewayRuntimePreset,
  resolveGatewayRuntimePreset,
  type GatewayRuntimePresetId,
} from "../src/shared/gateway-runtime-presets";
import { OPENCLAW_LOCAL_GATEWAY_PORT } from "../src/shared/runtime-defaults";

describe("gateway runtime preset contract", () => {





  it("falls back to hermes when the URL is empty or unparseable", () => {
    expect(inferGatewayRuntimePreset({ remoteUrl: "" })).toBe("hermes");
    expect(inferGatewayRuntimePreset({ remoteUrl: "not a url" })).toBe(
      "hermes",
    );
  });

  it("respects a stored preset id before re-inferring", () => {
    expect(
      resolveGatewayRuntimePreset({
        storedPreset: "raven",
        remoteUrl: "http://gpu-host.lan:11435/v1",
      }),
    ).toBe("raven");
  });


});

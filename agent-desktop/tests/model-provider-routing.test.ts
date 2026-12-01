// A1 (P2) — provider-prefix model routing.
//
// A model id may carry an explicit provider prefix so the *model id* can be
// authoritative instead of requiring the user to also flip the provider
// switch: `anthropic:claude-…` dispatches to Anthropic.
//
// The risk this guards is over-eager parsing. Real saved ids include
// OpenRouter `vendor/model` strings (`anthropic/claude-sonnet-4-…`) and bare
// ids (`deepseek-reasoner`); neither may be misread as a prefix.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect } from "vitest";
import { resolveModelProvider } from "../src/main/models";

describe("resolveModelProvider (P2 prefix routing)", () => {
  it("honours a recognised provider prefix", () => {
    expect(resolveModelProvider("anthropic:claude-sonnet-4", "openrouter")).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-4",
    });
    expect(resolveModelProvider("ollama:llama3.3", "openai")).toEqual({
      provider: "ollama",
      model: "llama3.3",
    });
  });

  it("keeps the configured provider for a bare model id", () => {
    expect(resolveModelProvider("deepseek-reasoner", "deepseek")).toEqual({
      provider: "deepseek",
      model: "deepseek-reasoner",
    });
  });

  it("does NOT misread an OpenRouter vendor/model id as a prefix", () => {
    // `anthropic/claude-…` contains a slash, not a colon.
    expect(
      resolveModelProvider("anthropic/claude-sonnet-4-20250514", "openrouter"),
    ).toEqual({
      provider: "openrouter",
      model: "anthropic/claude-sonnet-4-20250514",
    });
  });

  it("does NOT misread an unknown prefix", () => {
    expect(resolveModelProvider("myvendor:model-x", "openai")).toEqual({
      provider: "openai",
      model: "myvendor:model-x",
    });
  });

  it("does NOT treat a pasted URL as a provider prefix", () => {
    expect(
      resolveModelProvider("https://api.example.com/v1", "custom"),
    ).toEqual({ provider: "custom", model: "https://api.example.com/v1" });
  });

  it("falls back to openai when no provider is configured", () => {
    expect(resolveModelProvider("gpt-4.1", "")).toEqual({
      provider: "openai",
      model: "gpt-4.1",
    });
  });

  it("handles empty input without throwing", () => {
    expect(resolveModelProvider("", "anthropic")).toEqual({
      provider: "anthropic",
      model: "",
    });
  });

  it("is case-insensitive on the prefix only", () => {
    expect(resolveModelProvider("Anthropic:claude-x", "openai")).toEqual({
      provider: "anthropic",
      model: "claude-x",
    });
  });
});

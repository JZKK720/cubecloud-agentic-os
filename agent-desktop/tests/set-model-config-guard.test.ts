import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { join } from "path";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";

// setModelConfig writes whatever it is handed via `upsertBlockChild`, which
// made an argument-less call destructive: it overwrote a live
// `model.default: "hermes-agent"` with `""`. Measured 2026-11-03 — a
// capability probe that invoked set-model-config with no args wiped this
// machine's model selection, and because the write "succeeded", every later
// read reported the empty value as though the user had chosen it.
//
// Clearing a model is a legitimate operation, but it must be explicit. These
// tests pin the guard: an empty triple cannot erase a configured model, while
// real writes (including a genuine clear of an unconfigured profile) still work.

const TEST_DIR = join(tmpdir(), `hermes-test-setmodel-${Date.now()}-${Math.random().toString(36).slice(2)}`);

async function configWith(home: string) {
  vi.resetModules();
  process.env.HERMES_HOME = home;
  return await import("../src/main/config");
}

const write = (content: string): void => {
  writeFileSync(join(TEST_DIR, "config.yaml"), content);
};

const read = (): string => readFileSync(join(TEST_DIR, "config.yaml"), "utf-8");

beforeEach(() => {
  mkdirSync(TEST_DIR, { recursive: true });
});

afterEach(() => {
  delete process.env.HERMES_HOME;
  vi.resetModules();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

describe("setModelConfig — refuses to erase a configured model", () => {
  it("throws on an all-empty triple and leaves the file byte-identical", async () => {
    const original = [
      "model:",
      '  base_url: "http://localhost:8789"',
      '  default: "hermes-agent"',
      '  provider: "auto"',
      "",
    ].join("\n");
    write(original);

    const { setModelConfig } = await configWith(TEST_DIR);

    expect(() => setModelConfig("", "", "")).toThrow(/Refusing to erase/i);
    expect(read()).toBe(original);
  });

  it("names the value it protected, so the error is actionable", async () => {
    write(["model:", '  default: "hermes-agent"', '  provider: "auto"', ""].join("\n"));
    const { setModelConfig } = await configWith(TEST_DIR);

    expect(() => setModelConfig("", "", "")).toThrow(/auto\/hermes-agent/);
  });

  it("still allows an explicit clear when NO model is configured", async () => {
    // Nothing to destroy — the guard must not block the empty-profile case,
    // which is the first-run flow (issue #228) that this function exists for.
    write(["model:", '  default: ""', '  provider: "auto"', ""].join("\n"));
    const { setModelConfig } = await configWith(TEST_DIR);

    expect(() => setModelConfig("", "", "")).not.toThrow();
  });

  it("still allows an explicit clear on a brand-new HERMES_HOME", async () => {
    const { setModelConfig } = await configWith(TEST_DIR);
    expect(() => setModelConfig("", "", "")).not.toThrow();
  });

  it("allows a real write to replace the model", async () => {
    write(["model:", '  default: "hermes-agent"', '  provider: "auto"', ""].join("\n"));
    const { setModelConfig, getModelConfig } = await configWith(TEST_DIR);

    setModelConfig("auto", "qwen3-coder", "");

    expect(getModelConfig().model).toBe("qwen3-coder");
    expect(read()).toContain("qwen3-coder");
  });

  it("does not block a base-URL-only update", async () => {
    write(["model:", '  default: "hermes-agent"', '  provider: "auto"', ""].join("\n"));
    const { setModelConfig } = await configWith(TEST_DIR);

    // One non-empty field is a real write, not an argument-less probe.
    expect(() => setModelConfig("", "", "http://localhost:9000")).not.toThrow();
    expect(read()).toContain("http://localhost:9000");
  });
});

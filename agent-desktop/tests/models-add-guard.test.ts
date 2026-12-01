/**
 * Saved-model integrity.
 *
 * A probe calling `addModel` with empty arguments wrote `{id, baseUrl:"",
 * createdAt}` — no name, no provider, no model id. The Models grid then drew a
 * completely blank card that the user could not identify or remove, and
 * `listModels` handed it to the Chat picker as a selectable option.
 *
 * These tests pin the guard so the write path refuses the entry instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

let home: string;

beforeEach(() => {
  vi.resetModules();
  home = mkdtempSync(join(tmpdir(), "models-guard-"));
  process.env.HERMES_HOME = home;
  mkdirSync(home, { recursive: true });
});

afterEach(() => {
  delete process.env.HERMES_HOME;
  rmSync(home, { recursive: true, force: true });
});

async function loadModels() {
  return import("../src/main/models");
}

describe("addModel refuses an unrenderable entry", () => {
  it("rejects an entirely empty call", async () => {
    const { addModel } = await loadModels();
    expect(() => addModel("", "", "", "")).toThrow(/refusing to store an empty entry/);
  });

  it("rejects a blank name", async () => {
    const { addModel } = await loadModels();
    expect(() => addModel("   ", "openai", "gpt-4.1", "")).toThrow();
  });

  it("rejects a blank provider", async () => {
    const { addModel } = await loadModels();
    expect(() => addModel("GPT-4.1", "", "gpt-4.1", "")).toThrow();
  });

  it("rejects a blank model id", async () => {
    const { addModel } = await loadModels();
    expect(() => addModel("GPT-4.1", "openai", "", "")).toThrow();
  });

  it("leaves the store untouched when it rejects", async () => {
    const { addModel, listModels } = await loadModels();
    writeFileSync(join(home, "models.json"), JSON.stringify([]), "utf-8");
    expect(() => addModel("", "", "", "")).toThrow();
    expect(listModels()).toEqual([]);
    expect(JSON.parse(readFileSync(join(home, "models.json"), "utf-8"))).toEqual([]);
  });
});

describe("addModel accepts a complete entry", () => {
  it("stores a normal local model and returns it", async () => {
    const { addModel } = await loadModels();
    writeFileSync(join(home, "models.json"), JSON.stringify([]), "utf-8");
    const entry = addModel("gemma4:12b-it-qat", "custom", "gemma4:12b-it-qat", "http://localhost:11434/v1");
    expect(entry.name).toBe("gemma4:12b-it-qat");
    expect(entry.provider).toBe("custom");
    expect(entry.model).toBe("gemma4:12b-it-qat");
    expect(entry.id).toBeTruthy();
  });

  it("deduplicates on provider + model rather than storing a second row", async () => {
    const { addModel, listModels } = await loadModels();
    writeFileSync(join(home, "models.json"), JSON.stringify([]), "utf-8");
    const a = addModel("GPT-4.1", "openai", "gpt-4.1", "");
    const b = addModel("GPT-4.1 (again)", "openai", "gpt-4.1", "");
    expect(b.id).toBe(a.id);
    expect(listModels()).toHaveLength(1);
  });
});

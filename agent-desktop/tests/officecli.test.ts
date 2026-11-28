import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";

const spawnMock = vi.fn();
vi.mock("child_process", () => ({
  default: { spawn: (...args: unknown[]) => spawnMock(...args) },
  spawn: (...args: unknown[]) => spawnMock(...args),
}));
vi.mock("../src/main/agent-clis", () => ({
  resolveCommandOnPath: () => "C:\\OfficeCLI\\officecli.exe",
}));
vi.mock("../src/main/homer", () => ({
  getEnhancedPath: () => "/usr/bin",
}));

import {
  validateArgs,
  validateInvocation,
  resolveWithinRoots,
  isDocumentSelector,
  isRootedPath,
  runOfficeCli,
  OFFICECLI_VERBS,
} from "../src/main/officecli";

const HOME = tmpdir();

function fakeChild() {
  const child = new EventEmitter() as any;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  return child;
}

describe("officecli validator", () => {
  it("allows a document selector like /slide[1]", () => {
    const r = validateArgs("get", ["/slide[1]"], [HOME]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args).toContain("/slide[1]");
  });

  it("rejects parent traversal", () => {
    const r = validateArgs("get", ["../../etc/passwd"], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("rejects an out-of-root absolute output path", () => {
    const r = validateArgs("view", ["text", "--out", "/etc/passwd"], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("accepts an in-root --out path and resolves it", () => {
    const target = path.join(HOME, "out.txt");
    const r = validateArgs("view", ["text", "--out", target], [HOME]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.args).toContain(path.resolve(target));
  });

  it("rejects a verb outside the whitelist", () => {
    const r = validateInvocation("shell", path.join(HOME, "a.xlsx"), [], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("rejects a file path outside allowed roots", () => {
    const r = validateInvocation("get", "/etc/passwd", [], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("rejects path flags with no value", () => {
    const r = validateArgs("view", ["--out"], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("rejects a path escape inside a JSON batch payload", () => {
    const payload = JSON.stringify({ command: "set", path: "/etc/passwd" });
    const r = validateArgs("batch", [payload], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("accepts an in-root path inside a JSON batch payload", () => {
    const p = path.join(HOME, "in.xlsx");
    const payload = JSON.stringify({ command: "set", path: p });
    const r = validateArgs("batch", [payload], [HOME]);
    expect(r.ok).toBe(true);
  });

  it("treats /slide[1] as a document selector, not a filesystem path", () => {
    expect(isDocumentSelector("/slide[1]")).toBe(true);
    const r = validateArgs("get", ["/slide[1]"], [HOME]);
    expect(r.ok).toBe(true);
  });

  it("rejects absolute POSIX paths that escape the allowed roots", () => {
    expect(isDocumentSelector("/etc/passwd")).toBe(false);
    const r = validateArgs("get", ["/etc/passwd"], [HOME]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/outside allowed roots/);
  });

  it("rejects /Windows and /Program Files style absolute paths", () => {
    expect(isDocumentSelector("/Windows/System32/drivers/etc/hosts")).toBe(false);
    const r = validateArgs("get", ["/Windows/System32/drivers/etc/hosts"], [HOME]);
    expect(r.ok).toBe(false);
  });
  it("rejects bare OS-root segments even with a predicate", () => {
    expect(isDocumentSelector("/etc[0]")).toBe(false);
    expect(isDocumentSelector("/etc")).toBe(false);
    expect(isDocumentSelector("/var")).toBe(false);
    expect(isDocumentSelector("/home")).toBe(false);
    expect(isDocumentSelector("/Windows")).toBe(false);
    for (const arg of ["/etc[0]", "/etc", "/var", "/home"]) {
      const r = validateArgs("get", [arg], [HOME]);
      expect(r.ok, arg).toBe(false);
    }
  });

  it("rejects selectors with unbalanced brackets", () => {
    expect(isDocumentSelector("/slide[1")).toBe(false);
    expect(isDocumentSelector("/slide]1[")).toBe(false);
  });

  it("still accepts ordinary selectors with predicates", () => {
    expect(isDocumentSelector("/slide[1]")).toBe(true);
    expect(isDocumentSelector("/body/table[1]")).toBe(true);
    expect(isDocumentSelector("/@name[1]")).toBe(true);
    expect(isDocumentSelector("/slide")).toBe(true);
  });

  it("contains paths with ../ inside mixed separators", () => {
    expect(resolveWithinRoots("../../etc", [HOME])).toBeNull();
  });

  // --- adversarial pass (2026-11-28): each of these bypassed containment
  // before the fix. Keep them here so a regression fails loudly.

  it("rejects Windows-normalized OS-root selector paths (trailing dot/space)", () => {
    for (const arg of ["/windows./system32/drivers/etc/hosts", "/etc ./passwd", "/usr./bin/x[1]", "/Program Files./x[1]"]) {
      expect(isDocumentSelector(arg), arg).toBe(false);
      const r = validateArgs("get", [arg], [HOME]);
      expect(r.ok, arg).toBe(false);
    }
  });

  it("rejects UNC, drive-relative and single-backslash rooted args", () => {
    for (const arg of ["\\\\server\\share\\doc.docx", "C:relative.docx", "\\Windows\\win.ini"]) {
      const r = validateArgs("set", ["--flag", arg], [HOME]);
      expect(r.ok, JSON.stringify(arg)).toBe(false);
    }
    expect(isRootedPath("\\\\server\\share\\doc.docx")).toBe(true);
    expect(isRootedPath("C:relative.docx")).toBe(true);
    expect(isRootedPath("\\Windows\\win.ini")).toBe(true);
  });

  it("rejects URL-scheme paths passed as arguments", () => {
    expect(isRootedPath("file:///etc/passwd")).toBe(true);
    expect(isRootedPath("smb://server/share/x.docx")).toBe(true);
    // http(s) is not a filesystem path and must not be rerouted to the containment check
    expect(isRootedPath("https://example.com/x.docx")).toBe(false);
    expect(resolveWithinRoots("file:///etc/passwd", [HOME])).toBeNull();
  });

  it("rejects UNC, URL and drive-relative paths inside a JSON batch payload", () => {
    for (const bad of [
      { command: "set", path: "\\\\server\\share\\secret.docx" },
      { command: "set", path: "file:///etc/passwd" },
      { command: "set", path: "C:relative.docx" },
      { command: "set", path: "  /etc/passwd" },
    ]) {
      const r = validateArgs("batch", [JSON.stringify(bad)], [HOME]);
      expect(r.ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it("rejects a rooted path used as a JSON object key", () => {
    const r = validateArgs("batch", [JSON.stringify({ "C:\\\\Windows\\win.ini": "x" })], [HOME]);
    expect(r.ok).toBe(false);
  });

  it("still accepts an in-root JSON payload with nested paths", () => {
    const p = path.join(HOME, "nested", "in.xlsx");
    const payload = JSON.stringify({ outer: [{ path: p }, { ok: 1 }], note: "plain text" });
    const r = validateArgs("batch", [payload], [HOME]);
    expect(r.ok).toBe(true);
  });

  it("every exposed verb is lowercase and whitelisted", () => {
    for (const v of OFFICECLI_VERBS) expect(v).toBe(v.toLowerCase());
    expect(OFFICECLI_VERBS).not.toContain("shell");
    expect(OFFICECLI_VERBS).not.toContain("exec");
  });
});

describe("runOfficeCli", () => {
  beforeEach(() => spawnMock.mockReset());
  afterEach(() => spawnMock.mockReset());

  it("spawns the binary with the validated argv and reports exit code", async () => {
    const child = fakeChild();
    spawnMock.mockReturnValue(child);
    const doc = path.join(HOME, "book.xlsx");
    const p = runOfficeCli({ verb: "view", file: doc, args: ["text"] });
    process.nextTick(() => {
      child.stdout.emit("data", Buffer.from("cell=1"));
      child.emit("close", 0);
    });
    const res = await p;
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.stdout).toContain("cell=1");
    expect(res.exitCode).toBe(0);
  });
});

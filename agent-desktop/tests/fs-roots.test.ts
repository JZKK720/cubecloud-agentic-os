import { describe, expect, it } from "vitest";
import { isInsideRoots, allowedFsRoots } from "../console-backend/fs-roots";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

// read-file / read-directory / read-image-file are bridged to the kernel, which
// listens on a port. Without confinement they would hand out any file by path.
// These pin the guard: segment-aware containment, symlink escape, and the
// "sibling with a shared prefix" case that a naive startsWith would allow.

const real = (p: string): string => realpathSync(p);

describe("isInsideRoots", () => {
  const root = "/data/hermes";

  it("accepts the root itself", () => {
    expect(isInsideRoots("/data/hermes", [root])).toBe(true);
  });

  it("accepts a descendant", () => {
    expect(isInsideRoots("/data/hermes/skills/foo.md", [root])).toBe(true);
  });

  it("rejects a sibling that merely shares the prefix", () => {
    // The bug a naive startsWith(root) would introduce: this is NOT inside.
    expect(isInsideRoots("/data/hermes-evil/secrets", [root])).toBe(false);
  });

  it("rejects a traversal that escapes the root", () => {
    expect(isInsideRoots("/data/hermes/../../etc/passwd", [root])).toBe(false);
  });

  it("rejects an absolute path elsewhere entirely", () => {
    expect(isInsideRoots("/etc/passwd", [root])).toBe(false);
    expect(isInsideRoots("/", [root])).toBe(false);
  });

  it("fails closed with no roots", () => {
    expect(isInsideRoots("/data/hermes/x", [])).toBe(false);
  });

  it("fails closed on an empty target", () => {
    expect(isInsideRoots("", [root])).toBe(false);
  });

  it("accepts when ANY of several roots matches", () => {
    expect(isInsideRoots("/work/repo/a.ts", ["/data/hermes", "/work/repo"])).toBe(true);
  });
});

describe("symlink escape", () => {
  it("a resolved symlink pointing outside the root is rejected", () => {
    const base = mkdtempSync(join(tmpdir(), "fsroots-"));
    const inside = join(base, "inside");
    const outside = join(base, "outside");
    mkdirSync(inside, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "secret.txt"), "top secret");
    const link = join(inside, "link.txt");
    try {
      symlinkSync(join(outside, "secret.txt"), link);
    } catch {
      rmSync(base, { recursive: true, force: true });
      return; // symlinks unavailable (needs privilege on Windows); skip
    }

    const roots = allowedFsRoots(real(inside));
    // The guard is applied to the REALPATH, which resolves to `outside`.
    expect(roots.some((r) => real(outside).startsWith(r))).toBe(false);
    expect(isInsideRoots(real(outside), roots)).toBe(false);
    // The genuine file inside the root still passes. (The link itself
    // resolves outside; use a real inside file for this half of the check.)
    const insideFile = join(inside, "inside.txt");
    writeFileSync(insideFile, "inside");
    expect(isInsideRoots(real(insideFile), allowedFsRoots(real(inside)))).toBe(true);
    rmSync(base, { recursive: true, force: true });
  });
});

describe("allowedFsRoots", () => {
  it("defaults to HERMES_HOME when CONSOLE_FS_ROOTS is unset", () => {
    const home = mkdtempSync(join(tmpdir(), "fsdefault-"));
    const saved = { roots: process.env.CONSOLE_FS_ROOTS };
    delete process.env.CONSOLE_FS_ROOTS;
    try {
      expect(allowedFsRoots(home)).toEqual([real(home)]);
    } finally {
      if (saved.roots !== undefined) process.env.CONSOLE_FS_ROOTS = saved.roots;
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("ignores relative entries so cwd cannot become a root", () => {
    const saved = process.env.CONSOLE_FS_ROOTS;
    process.env.CONSOLE_FS_ROOTS = "relative/path";
    try {
      // A relative root is dropped, so the list falls back to HERMES_HOME.
      // The assertion is that the relative entry never appears as a root.
      const roots = allowedFsRoots("/tmp");
      expect(roots).not.toContain("relative/path");
      expect(roots.every((r) => r.startsWith("/") || /^[A-Za-z]:[\\/]/.test(r))).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.CONSOLE_FS_ROOTS;
      else process.env.CONSOLE_FS_ROOTS = saved;
    }
  });

  it("returns an empty list when nothing is configured and there is no home", () => {
    const savedRoots = process.env.CONSOLE_FS_ROOTS;
    const savedHome = process.env.HERMES_HOME;
    delete process.env.CONSOLE_FS_ROOTS;
    delete process.env.HERMES_HOME;
    try {
      // Passing `undefined` would trigger the parameter default and re-read
      // HERMES_HOME, so pass null-ish via a cast to prove the empty case.
      expect(allowedFsRoots(null as unknown as string | undefined)).toEqual([]);
    } finally {
      if (savedRoots !== undefined) process.env.CONSOLE_FS_ROOTS = savedRoots;
      if (savedHome !== undefined) process.env.HERMES_HOME = savedHome;
    }
  });
});

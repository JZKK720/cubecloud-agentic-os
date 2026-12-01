import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

import {
  readFlatBundledRoot,
  listBundledRootsUnder,
} from "../src/main/skills";

/**
 * skills-bundle-kit integration — flat-root parsing + multi-root dedup.
 *
 * The hub (cubecloud-skills-bundle-kit) installs into `~/.agents/skills/`
 * as `<name>/SKILL.md` (flat) and — measured against the real install —
 * writes a `category:` frontmatter field in only 1 of 321 skills. The
 * desktop used to invent a synthetic `"desktop"` category for the other
 * 320, which collided with the real `bundled-desktop` *source* label.
 *
 * The other half is dedup: the shipped repo skills and the hub's global
 * copies collide on 34 names, and the repo copy silently wins. These
 * tests pin both behaviors so neither regresses.
 *
 * The fixture is a scratch tree, not the real `~/.agents/skills`, so the
 * assertions are deterministic on any machine.
 */

function skill(
  name: string,
  description = `Description for ${name}`,
  category?: string,
): string {
  const cat = category ? `category: ${category}\n` : "";
  return `---\nname: ${name}\ndescription: ${description}\n${cat}---\n\nBody.\n`;
}

function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "skills-flat-root-"));
  mkdirSync(join(root, "plain-skill"), { recursive: true });
  writeFileSync(join(root, "plain-skill", "SKILL.md"), skill("plain-skill"));
  mkdirSync(join(root, "declared-skill"), { recursive: true });
  writeFileSync(
    join(root, "declared-skill", "SKILL.md"),
    skill("declared-skill", "Declared category", "research"),
  );
  return root;
}

describe("readFlatBundledRoot — hub flat layout", () => {
  it("reads each <name>/SKILL.md as one row", () => {
    const rows = readFlatBundledRoot(makeRoot(), "user-global");
    expect(rows.map((r) => r.name).sort()).toEqual([
      "declared-skill",
      "plain-skill",
    ]);
  });

  it("uses 'uncategorized' — never the synthetic 'desktop' — as fallback", () => {
    const rows = readFlatBundledRoot(makeRoot(), "user-global");
    const plain = rows.find((r) => r.name === "plain-skill");
    expect(plain, "plain skill missing").toBeTruthy();
    expect(plain!.category).toBe("uncategorized");
    expect(rows.some((r) => r.category === "desktop")).toBe(false);
  });

  it("lets a SKILL.md frontmatter category win over the fallback", () => {
    const rows = readFlatBundledRoot(makeRoot(), "user-global");
    const declared = rows.find((r) => r.name === "declared-skill");
    expect(declared, "declared-category skill missing").toBeTruthy();
    expect(declared!.category).toBe("research");
  });

  it("keeps the requested source label on every row", () => {
    const rows = readFlatBundledRoot(makeRoot(), "user-global");
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((r) => r.source === "user-global")).toBe(true);
  });

  it("returns an empty array for a missing root", () => {
    expect(
      readFlatBundledRoot(join(tmpdir(), "nope-does-not-exist"), "x"),
    ).toEqual([]);
  });
});

describe("listBundledRootsUnder — name-collision precedence", () => {
  function collide(): { hubRoot: string; repoRoot: string } {
    const hubRoot = makeRoot();
    const repoRoot = mkdtempSync(join(tmpdir(), "skills-repo-root-"));
    mkdirSync(join(repoRoot, "plain-skill"), { recursive: true });
    writeFileSync(
      join(repoRoot, "plain-skill", "SKILL.md"),
      skill("plain-skill", "Repo copy of plain-skill"),
    );
    return { hubRoot, repoRoot };
  }

  it("lets the first root win a name collision by default", () => {
    const { hubRoot, repoRoot } = collide();
    const rows = listBundledRootsUnder([
      { path: repoRoot, source: "bundled-desktop" },
      { path: hubRoot, source: "user-global" },
    ]);
    const flat = rows.filter((r) => r.name === "plain-skill");
    expect(flat).toHaveLength(1);
    expect(flat[0].source).toBe("bundled-desktop");
  });

  it("prefers the named source's copy when the caller asks", () => {
    const { hubRoot, repoRoot } = collide();
    const rows = listBundledRootsUnder(
      [
        { path: repoRoot, source: "bundled-desktop" },
        { path: hubRoot, source: "user-global" },
      ],
      { prefer: "user-global" },
    );
    const flat = rows.filter((r) => r.name === "plain-skill");
    expect(flat).toHaveLength(1);
    expect(flat[0].source).toBe("user-global");
    expect(flat[0].description).toContain("Description for plain-skill");
  });

  it("keeps non-colliding skills from every root", () => {
    const { hubRoot, repoRoot } = collide();
    const rows = listBundledRootsUnder([
      { path: repoRoot, source: "bundled-desktop" },
      { path: hubRoot, source: "user-global" },
    ]);
    expect(rows.map((r) => r.name).sort()).toEqual([
      "declared-skill",
      "plain-skill",
    ]);
  });
});

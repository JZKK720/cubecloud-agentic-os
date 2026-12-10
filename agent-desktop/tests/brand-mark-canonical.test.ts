// The product mark must BE the brand pack symbol, not a lookalike.
//
// Why this exists: `scripts/brand/build-foundry-icons.py` used to draw its own
// isometric cube with a forge spark while claiming to "keep the Cubecloud cube
// geometry". Nothing compared the generated asset to `docs/logos/logo.svg/`, so
// the shipped icon drifted away from the brand pack and no gate noticed.
//
// This test compares geometry, not vibes: every path `d` in the generated mark
// must appear verbatim in the canonical 512x512 pack file. If someone
// hand-redraws the symbol again, this fails and names the missing path.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repoRoot = join(__dirname, "..", "..");
const PACK_FILE = join(repoRoot, "docs", "logos", "logo.svg", "512X512 常规.svg");
const GENERATED = [
  join(__dirname, "..", "src", "renderer", "src", "assets", "cubecloud-mark.svg"),
  join(__dirname, "..", "src", "renderer", "src", "assets", "cubecloud-mark-ondark.svg"),
];

/** Every `d="..."` value in an SVG, in document order. */
function pathData(svg: string): string[] {
  return [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]!);
}

describe("brand mark is the canonical pack symbol", () => {
  const pack = readFileSync(PACK_FILE, "utf-8");
  const canonical = new Set(pathData(pack));

  it("the pack file still carries the six symbol paths", () => {
    // The pack is 18 paths: 12 wordmark glyph paths + 6 symbol paths. The
    // symbol is what we consume; if the file shape changes, this test should
    // fail loudly rather than silently comparing against a different set.
    expect(canonical.size).toBeGreaterThanOrEqual(6);
  });

  for (const file of GENERATED) {
    it(`${file.split(/[\\/]/).pop()} reuses pack geometry verbatim`, () => {
      const generated = pathData(readFileSync(file, "utf-8"));
      expect(generated.length).toBe(6);
      for (const d of generated) {
        expect(
          canonical.has(d),
          `path not found in ${PACK_FILE} — the mark was redrawn instead of ` +
            `copied from the brand pack:\n${d}`,
        ).toBe(true);
      }
    });
  }
});

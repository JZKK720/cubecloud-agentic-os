// Guard: the click-path harness must probe the labels the sidebar actually renders.
//
// Root cause this guards against: `scripts/verify-click-paths.js` keeps its own
// list of nav labels. The first version used "Agents" — but
// `navigation.agents` renders as "Profiles" — so that screen was silently
// never visited while the suite still reported a clean pass. A harness that
// silently skips a screen is worse than no harness.
//
// The label list is derived here from Layout.tsx's labelKey order resolved
// against the English navigation locale, so the test fails if either drifts.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import navigation from "../src/shared/i18n/locales/en/navigation";
import runtime from "../src/shared/i18n/locales/en/runtime";

const ROOT = join(__dirname, "..");
const layoutSrc = readFileSync(
  join(ROOT, "src/renderer/src/screens/Layout/Layout.tsx"),
  "utf-8",
);
const scriptSrc = readFileSync(
  join(ROOT, "scripts/verify-click-paths.js"),
  "utf-8",
);
const catalogSrc = readFileSync(
  join(ROOT, "src/renderer/src/screens/RuntimeHub/catalog.ts"),
  "utf-8",
);

/** Nav labelKeys in sidebar order, from Layout.tsx's PRIMARY_ITEMS. */
function layoutNavKeys(): string[] {
  const keys: string[] = [];
  const re = /labelKey:\s*"navigation\.(\w+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(layoutSrc)) !== null) keys.push(m[1]);
  return keys;
}

/**
 * Every view the sidebar can reach: the primary items in Layout.tsx plus the
 * RuntimeHub catalog cards. Upstream moved 17 screens behind RuntimeHub, so a
 * list built from Layout.tsx alone would report them as bogus.
 */
function sidebarNavKeys(): string[] {
  const keys = new Set(layoutNavKeys());
  for (const m of catalogSrc.matchAll(/titleKey:\s*"(\w+)"/g)) keys.add(m[1]);
  return [...keys];
}

/** The VIEWS array the harness declares. */
function scriptViews(): string[] {
  const block = scriptSrc.match(/const VIEWS = \[([\s\S]*?)\];/)?.[1];
  if (!block) return [];
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

describe("click-path harness coverage", () => {
  it("probes every nav label the sidebar renders, by its rendered string", () => {
    const keys = sidebarNavKeys();
    expect(keys.length).toBeGreaterThan(15);

    const navigationLocale = navigation as unknown as Record<string, string>;
    const runtimeLocale = runtime as unknown as Record<string, string>;
    const expected = keys
      .map((k) => navigationLocale[k] ?? runtimeLocale[k])
      .filter((v): v is string => typeof v === "string");

    const views = new Set(scriptViews());
    const missing = expected.filter((label) => !views.has(label));
    expect(
      missing,
      "verify-click-paths.js VIEWS is missing rendered nav labels — those " +
        "screens are silently skipped",
    ).toEqual([]);
  });

  it("does not probe labels that do not exist (typos skip silently)", () => {
    const navigationLocale = navigation as unknown as Record<string, string>;
    const runtimeLocale = runtime as unknown as Record<string, string>;
    const rendered = new Set(
      sidebarNavKeys()
        .map((k) => navigationLocale[k] ?? runtimeLocale[k])
        .filter((v): v is string => typeof v === "string"),
    );
    const bogus = scriptViews().filter((v) => !rendered.has(v));
    expect(
      bogus,
      "verify-click-paths.js VIEWS contains labels the sidebar never renders",
    ).toEqual([]);
  });
});

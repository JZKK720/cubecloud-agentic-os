// Guard: every literal i18n key referenced in renderer/shared source must
// exist in the English locale tree.
//
// Root cause this guards against: `t("tools.panels.xerj.subtitle", {
// defaultValue: "..." })` type-checks fine (the signature accepts any
// string) and looks right at runtime (the defaultValue renders), so a
// typo'd or never-created key is invisible — until a translator, a
// non-English locale, or a `defaultValue`-free call site hits it and the
// user sees a raw dotted key like `tools.panels.xerj.subtitle`.
//
// English is the source of truth (`README.i18n.md`), so a key missing
// there is a bug regardless of which locale is active.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { createRequire } from "node:module";
import { join } from "path";

const ROOT = join(__dirname, "..");
const EN_LOCALES = join(ROOT, "src/shared/i18n/locales/en");
const requireLocale = createRequire(import.meta.url);
const SEARCH_DIRS = [
  join(ROOT, "src/renderer/src"),
  join(ROOT, "src/shared"),
];

/** Flatten the English locale modules into `namespace.dotted.path` keys. */
function loadEnglishKeys(): Set<string> {
  const keys = new Set<string>();

  const walk = (value: unknown, path: string[]): void => {
    if (value === null || typeof value !== "object") {
      keys.add(path.join("."));
      return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      walk(v, [...path, k]);
    }
  };

  for (const file of readdirSync(EN_LOCALES)) {
    if (!file.endsWith(".ts")) continue;
    const namespace = file.replace(/\.ts$/, "");
    const mod = requireLocale(join(EN_LOCALES, file)) as {
      default?: Record<string, unknown>;
    };
    const tree = mod.default ?? (mod as unknown as Record<string, unknown>);
    // `export default { ... } as const` → the namespace is the file name.
    walk(tree, [namespace]);
  }

  return keys;
}

/** Recursively collect .ts/.tsx source files, skipping tests. */
function collectSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "test") continue;
      collectSources(full, out);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry)) continue;
    if (/\.test\.(ts|tsx)$/.test(entry)) continue;
    out.push(full);
  }
  return out;
}

/**
 * Extract `t("a.b.c")` / `t('a.b.c')` keys. Keys built by interpolation
 * (`` t(`ns.${x}`) ``) are skipped — they cannot be statically verified.
 * Namespaced keys are required here; a bare `t("stop")` is a different
 * (pre-existing) call convention and is not asserted.
 */
function extractKeys(src: string): string[] {
  const keys: string[] = [];
  const re = /\bt\(\s*["']([a-zA-Z][\w-]*(?:\.[\w-]+)+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (!m[1].includes("${")) keys.push(m[1]);
  }
  return [...new Set(keys)];
}

describe("i18n key existence (English source of truth)", () => {
  it("every literal t() key exists in the English locale tree", () => {
    const englishKeys = loadEnglishKeys();
    expect(englishKeys.size).toBeGreaterThan(100);

    const missing: Array<{ file: string; key: string }> = [];
    for (const dir of SEARCH_DIRS) {
      for (const file of collectSources(dir)) {
        for (const key of extractKeys(readFileSync(file, "utf-8"))) {
          if (!englishKeys.has(key)) {
            missing.push({
              file: file.replace(`${ROOT}${join("", "")}`, "").replace(ROOT, ""),
              key,
            });
          }
        }
      }
    }

    // Report every offender at once so a fix round is not needed per key.
    expect(
      missing.map((m) => `${m.key}  (${m.file})`),
      "Add the key to src/shared/i18n/locales/en/<namespace>.ts",
    ).toEqual([]);
  });

  it("defines every PoliciesPanel sharing key in native and fallback locales", () => {
    const policiesSource = readFileSync(
      join(
        ROOT,
        "src/renderer/src/screens/WorkspaceConsole/PoliciesPanel.tsx",
      ),
      "utf8",
    );
    const keys = [
      ...new Set(
        [...policiesSource.matchAll(/workspaceConsole\.(sharing[A-Za-z]+)/g)].map(
          (match) => match[1],
        ),
      ),
    ];
    expect(keys).toEqual(
      expect.arrayContaining([
        "sharingMode",
        "sharingOptions",
        "sharingPublicEnabled",
        "sharingPublicDisabled",
        "sharingModeEditable",
        "sharingModeManaged",
        "sharingPublicEditable",
        "sharingPublicManaged",
        "sharingEmpty",
      ]),
    );

    for (const locale of [
      "en",
      "zh-CN",
      "es",
      "id",
      "ja",
      "pt-BR",
      "pt-PT",
      "zh-TW",
    ]) {
      const source = readFileSync(
        join(
          ROOT,
          "src/shared/i18n/locales",
          locale,
          "workspaceConsole.ts",
        ),
        "utf8",
      );
      const missing = keys.filter(
        (key) => !new RegExp(`\\b${key}\\s*:`).test(source),
      );
      expect(missing, `${locale} workspaceConsole sharing keys`).toEqual([]);
    }
  });
});

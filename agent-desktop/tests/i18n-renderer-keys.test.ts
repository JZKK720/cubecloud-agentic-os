import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { t } from "../src/shared/i18n";

// Renderer components call `t("namespace.key")` for every user-facing
// string. If the key is absent from the dictionaries, i18next renders
// the raw key instead of text — which is exactly what shipped on the
// CodeGraph, EverOS, Headroom, and Tools screens. `t()` falls back to
// returning the key verbatim, so asserting `t(key) !== key` catches
// the whole class of regression.

const rendererSrc = resolve(__dirname, "..", "src", "renderer", "src");

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(full, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

// Only literal keys are checked. Dynamic keys such as
// `t(\`tools.${id}.label\`)` cannot be resolved statically, and the
// dictionary-parity test below covers namespace drift for those.
function collectLiteralKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  const pattern = /\bt\(\s*["']([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)["']/g;

  for (const file of collectSourceFiles(rendererSrc)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(pattern)) {
      if (!keys.has(match[1])) {
        keys.set(match[1], relative(rendererSrc, file));
      }
    }
  }

  return keys;
}

describe("renderer i18n keys", () => {
  it("resolves every literal t() key to real copy", () => {
    const keys = collectLiteralKeys();
    expect(keys.size).toBeGreaterThan(500);

    const unresolved = [...keys]
      .filter(([key]) => t(key, "en") === key)
      .map(([key, file]) => `${key} (${file})`)
      .sort();

    expect(unresolved).toEqual([]);
  });

  it("falls back to English copy in every non-English locale", () => {
    // Non-English locales re-export the English file for screens that
    // have not been natively reviewed yet. That is intentional, but it
    // must still resolve to text — a raw key means the namespace was
    // never registered in `resources`, so the whole screen renders as
    // `codegraph.title` instead of copy.
    const keys = [...collectLiteralKeys().keys()];
    const rawKeys = [];

    for (const locale of ["es", "id", "ja", "pt-BR", "pt-PT", "zh-CN", "zh-TW"]) {
      for (const key of keys) {
        if (t(key, locale) === key) rawKeys.push(`${locale}: ${key}`);
      }
    }

    expect(rawKeys).toEqual([]);
  });

  // The two checks above only see literal `t("a.b")` calls. The screens that
  // render backend-supplied text resolve *dynamic* keys instead —
  // `t(\`settings.carefulReasons.${guardId}\`)` and friends — so a new guard,
  // schema pack, schema type, or gateway preset could ship with its English
  // literal visible on a zh-CN surface and neither test above would notice.
  //
  // Scope is `zh-CN`/`zh-TW` deliberately: "identical to English" is a false
  // positive for the other six locales on strings like "Runbook" or "FAQ",
  // which are the correct rendering there. For a Chinese surface it is a real
  // defect, which is the complaint this guards.
  it("resolves every dynamic key family on the Chinese surfaces", () => {
    const mainSrc = resolve(__dirname, "..", "src", "main");
    const sharedSrc = resolve(__dirname, "..", "src", "shared");
    const readMain = (name: string) => readFileSync(join(mainSrc, name), "utf8");

    // Enumerate each family from its main-process source of truth. The
    // alternatives are derived from the guard blocks so the guard ids and the
    // "has a safer rewrite" set cannot drift from `checkCareful()`.
    const safetySrc = readMain("safety.ts");
    const guardNames = [...safetySrc.matchAll(/name:\s*"([a-z0-9-]+)",/g)];
    const guardsWithAlt: string[] = [];
    const guardIds: string[] = [];
    for (let i = 0; i < guardNames.length; i++) {
      const start = guardNames[i].index!;
      const end =
        i + 1 < guardNames.length
          ? guardNames[i + 1].index!
          : safetySrc.indexOf("];", start);
      const block = safetySrc.slice(start, end);
      guardIds.push(guardNames[i][1]);
      if (/softerAlternative:/.test(block)) guardsWithAlt.push(guardNames[i][1]);
    }

    const packIds = [...readMain("schemas.ts").matchAll(/\bid:\s*"([a-z0-9-]+)"/g)]
      .map((m) => m[1])
      .filter((id) => id.startsWith("cubecloud-"));
    const enSettings = readFileSync(
      join(sharedSrc, "i18n", "locales", "en", "settings.ts"),
      "utf8",
    );
    const typeIds = [...enSettings.matchAll(/^      "([a-z]+)": \{ label:/gm)].map(
      (m) => m[1],
    );
    const presetIds = [
      ...readFileSync(join(sharedSrc, "gateway-runtime-presets.ts"), "utf8").matchAll(
        /^\s{2}([a-z]+):\s*\{$/gm,
      ),
    ].map((m) => m[1]);
    const providerIds = [
      ...readFileSync(join(sharedSrc, "runtime-orchestration.ts"), "utf8").matchAll(
        /^\s{2}([a-z]+):\s*\{$/gm,
      ),
    ].map((m) => m[1]);
    // The legal modal renders two fixed lists; their indices are positional.
    const legalPointIndices = ["0", "1"];
    const legalStepIndices = ["0", "1", "2"];

    // Guard the enumeration itself: a refactor that stops matching the source
    // must fail here instead of silently turning this test into a no-op.
    expect(guardIds.length).toBeGreaterThanOrEqual(13);
    expect(guardsWithAlt.length).toBeGreaterThanOrEqual(8);
    expect(packIds.length).toBeGreaterThanOrEqual(2);
    expect(typeIds.length).toBeGreaterThanOrEqual(10);
    expect(presetIds.length).toBeGreaterThanOrEqual(2);
    expect(providerIds.length).toBeGreaterThanOrEqual(2);

    const families = [
      ...guardIds.map((id) => `settings.carefulReasons.${id}`),
      ...guardsWithAlt.map((id) => `settings.carefulAlternatives.${id}`),
      ...packIds.flatMap((id) => [
        `settings.schemaPacks.${id}.label`,
        `settings.schemaPacks.${id}.description`,
      ]),
      ...typeIds.flatMap((id) => [
        `settings.schemaTypes.${id}.label`,
        `settings.schemaTypes.${id}.description`,
      ]),
      ...presetIds.flatMap((id) => [
        `settings.gatewayPresets.${id}.remoteSecretLabel`,
        `settings.gatewayPresets.${id}.remoteSecretHint`,
        `settings.gatewayPresets.${id}.remoteHint`,
        `settings.gatewayPresets.${id}.sshSecretHint`,
      ]),
      ...providerIds.flatMap((id) =>
        id === "raven"
          ? [
              `settings.runtimeProviders.raven.summaryAttached`,
              `settings.runtimeProviders.raven.summaryDetected`,
              `settings.runtimeProviders.raven.summaryOptional`,
            ]
          : [
              `settings.runtimeProviders.${id}.summaryInstalled`,
              `settings.runtimeProviders.${id}.summaryMissing`,
            ],
      ),
      ...legalPointIndices.map((i) => `navigation.legalStatusPoints.${i}`),
      ...legalStepIndices.map((i) => `navigation.legalReplacementSteps.${i}`),
    ];

    // Proper nouns that are correctly identical across locales.
    const ALLOWED_IDENTICAL = new Set([
      "settings.schemaPacks.cubecloud-base-v1.label",
      "settings.schemaPacks.cubecloud-recommended.label",
      "settings.schemaTypes.runbook.label",
      "settings.schemaTypes.faq.label",
    ]);

    const untranslated: string[] = [];
    for (const locale of ["zh-CN", "zh-TW"]) {
      for (const key of families) {
        const value = t(key, locale);
        if (value === key) {
          untranslated.push(`${locale}: ${key} (raw key)`);
        } else if (value === t(key, "en") && !ALLOWED_IDENTICAL.has(key)) {
          untranslated.push(`${locale}: ${key} = ${JSON.stringify(value)}`);
        }
      }
    }

    expect(untranslated.sort()).toEqual([]);
  });
});

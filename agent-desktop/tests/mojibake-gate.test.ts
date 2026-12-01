// @vitest-environment node
//
// The mojibake gate is only worth having if it can FAIL. This test pins the
// three properties that make it trustworthy, each of which has been wrong at
// some point in this repo's history:
//
//   1. It does not walk into vendored gitlink subtrees. CI checks those out
//      EMPTY while a developer machine has them populated, so scanning them made
//      the gate fail locally and pass on CI — a result that depends on clone
//      mode is a result nobody can act on.
//   2. It catches the SILENT class (valid UTF-8, wrong characters) and not just
//      U+FFFD. Measured 2026-10-16: 20 files carried it and the gate passed them.
//   3. It fails on NEW corruption and on a baselined file getting WORSE, while
//      staying green on the known debt. A baseline that cannot fail is theatre.
//   4. The gate and the repair tool read the SAME exemption lists. They used to
//      keep separate copies, which drifted: the repair tool was missing two
//      entries and had no CORRUPTION_TOOLING_FILES, so `--write` would have
//      rewritten this repo's own quoted evidence and test fixtures.
//
// Spawned as a subprocess because the gate is a script with process.exit().

import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { readFileSync, rmSync, writeFileSync } from "fs";
import { join, sep } from "path";

const ROOT = join(__dirname, "..", "..");
const GATE = join(ROOT, "scripts", "check-mojibake.cjs");
const REPAIR = join(ROOT, "scripts", "repair-gbk-mojibake.cjs");
const BASELINE = join(ROOT, "scripts", "mojibake-baseline.json");
const EXEMPTIONS = join(ROOT, "scripts", "mojibake-exemptions.cjs");

/** Run a script FROM THE REPO ROOT — the gate resolves paths from
 *  `process.cwd()`, so running it from elsewhere silently scans the wrong tree
 *  and reports "clean" for a directory that has no source in it. */
function run(script: string, args: string[] = []): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [script, ...args], {
      cwd: ROOT,
      encoding: "utf8",
    });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

/** A path the gate must not read, restored after the test. */
let dirty: string | null = null;
afterEach(() => {
  if (dirty) {
    // `force` covers the probes this file creates itself; the tracked-file cases
    // rely on `git checkout` to restore content.
    rmSync(join(ROOT, dirty), { force: true });
    try {
      execFileSync("git", ["checkout", "--", dirty], {
        cwd: ROOT,
        // An untracked probe makes git print a pathspec error to stderr. That is
        // the expected path, not a failure, so keep it out of the test output.
        stdio: ["ignore", "ignore", "ignore"],
      });
    } catch {
      // Untracked probe: removing it above was the whole cleanup.
    }
    dirty = null;
  }
});

describe("mojibake gate", () => {
  /**
   * Seed the baseline with one probe file and run `fn`, restoring the real
   * baseline afterwards. The repo's own debt is now zero (every artefact was
   * repaired), so a test that needs "a baselined file" must create one rather
   * than depend on whatever debt happens to exist that day.
   */
  function withSeededBaseline(
    probeRel: string,
    ceiling: number,
    fn: (seeded: string) => void,
  ): void {
    const original = readFileSync(BASELINE, "utf8");
    const seeded = { ...(JSON.parse(original) as Record<string, number>) };
    // The gate builds keys with path.join, so use the platform separator —
    // a hardcoded backslash key silently never matches on Linux CI.
    const key = probeRel.split("/").join(sep);
    seeded[key] = ceiling;
    writeFileSync(BASELINE, JSON.stringify(seeded, null, 2) + "\n", "utf8");
    try {
      fn(key);
    } finally {
      writeFileSync(BASELINE, original, "utf8");
    }
  }

  it("passes on the committed tree, reporting the baseline rather than blocking", () => {
    const { code, out } = run(GATE);
    expect(code).toBe(0);
    expect(out).toContain("no NEW mojibake");
  });

  it("does not scan the vendored subtree that CI checks out empty", () => {
    const { out } = run(REPAIR);
    // The repair tool walks the same roots; if it reached external-repos it
    // would report the upstream files the gate deliberately skips. (It exits 1
    // while known debt remains — that is its dry-run contract, not a failure.)
    expect(out).not.toContain("external-repos");
    expect(out).toMatch(/scanned \d+ files/);
  });

  it("FAILS when new corruption appears in a previously-clean file", () => {
    // The silent class specifically: valid UTF-8, wrong characters. Before the
    // GBK detector this exact input passed the gate.
    dirty = "agent-desktop/src/shared/i18n/locales/en/agents.ts";
    const before = readFileSync(join(ROOT, dirty), "utf8");
    writeFileSync(join(ROOT, dirty), `${before}\n// 鍙彃鎷旂殑璁板繂\n`, "utf8");

    const { code, out } = run(GATE);
    expect(code).toBe(1);
    expect(out).toContain("agents.ts");
    expect(out).toMatch(/GBK=[1-9]/);
    // Named as not-baselined, so the reader knows it is new debt, not old.
    expect(out).toContain("not baselined");
  });

  it("FAILS when a baselined file gets worse", () => {
    // Seed the baseline with a probe file that is clean today, then corrupt it
    // past the seeded ceiling. The repo's real debt is zero after the repair
    // pass, so depending on an existing entry would pin this to a moving target
    // (which is what happened the last time it named a file literally).
    const probe = "agent-desktop/src/shared/i18n/locales/en/agents.ts";
    dirty = probe;
    const before = readFileSync(join(ROOT, probe), "utf8");

    withSeededBaseline(probe, 1, () => {
      // Two separate artefact lines = severity 2, above the seeded ceiling of 1.
      writeFileSync(
        join(ROOT, probe),
        `${before}\n// 鍙彃鎷旂殑璁板繂\n// 鍜岃璁板繂\n`,
        "utf8",
      );

      const { code, out } = run(GATE);
      expect(code).toBe(1);
      // Reported as exceeding its ceiling, with both numbers, so the reader can
      // see the debt grew rather than being told "a file is corrupt".
      expect(out).toMatch(/baseline \d+, now \d+/);
    });
  });

  it("keeps a ceiling in the baseline rather than a licence to add debt", () => {
    // Every entry must be a number, so the gate can enforce "worse than before".
    // A boolean or a string would silently disable that check. Assert the shape
    // on a seeded entry, not on the repo's (now empty) real baseline.
    withSeededBaseline(
      "agent-desktop/src/shared/i18n/locales/en/agents.ts",
      2,
      () => {
        const baseline = JSON.parse(
          readFileSync(BASELINE, "utf8"),
        ) as Record<string, unknown>;
        expect(Object.keys(baseline).length).toBeGreaterThan(0);
        for (const [file, ceiling] of Object.entries(baseline)) {
          expect(typeof ceiling, `${file} ceiling must be a number`).toBe("number");
          expect(ceiling as number).toBeGreaterThan(0);
        }
      },
    );
  });

  it("excuses the repair tool by path, so other files still fail", () => {
    // `CORRUPTION_TOOLING_FILES` names `scripts/v2.10.24-handbook-zh.cjs`, which
    // repairs Chinese-handbook mojibake and therefore legitimately contains the
    // markers. If the exemption were marker-scoped instead of path-scoped the
    // gate would stop working everywhere, so prove a DIFFERENT file carrying the
    // same marker is still caught. U+9225 is the em-dash marker the repair tool
    // itself carries.
    const marker = "\u9225";
    dirty = "scripts/__mojibake-exemption-probe.cjs";
    writeFileSync(join(ROOT, dirty), `// probe: ${marker}?\nmodule.exports = 1;\n`, "utf8");

    const { code, out } = run(GATE);

    expect(code).toBe(1);
    expect(out).toContain("__mojibake-exemption-probe.cjs");
    expect(out).toContain("not baselined");
  });

  it("keeps the gate and the repair tool on ONE exemption list", () => {
    // They used to be two hand-synced copies and they drifted. Assert neither
    // script re-declares the lists locally: a `const MARKER_QUOTING_FILES = new
    // Set(` in either file means the duplication is back, and the next drift
    // will silently let `repair --write` rewrite the repo's own evidence.
    for (const script of [GATE, REPAIR]) {
      const src = readFileSync(script, "utf8");
      expect(src, `${script} must import its exemptions, not declare them`).not.toMatch(
        /const\s+(MARKER_QUOTING_FILES|CORRUPTION_TOOLING_FILES)\s*=\s*new Set/
      );
      expect(src, `${script} must require mojibake-exemptions`).toContain(
        "mojibake-exemptions.cjs"
      );
    }

    // And the shared module must actually carry the entries that were missing.
    const { MARKER_QUOTING_FILES, CORRUPTION_TOOLING_FILES } = require(EXEMPTIONS) as {
      MARKER_QUOTING_FILES: Set<string>;
      CORRUPTION_TOOLING_FILES: Set<string>;
    };
    expect([...MARKER_QUOTING_FILES].some((p) => p.endsWith("next-steps-plan.md"))).toBe(true);
    expect([...MARKER_QUOTING_FILES].some((p) => p.endsWith("mojibake-gate.test.ts"))).toBe(true);
    expect([...CORRUPTION_TOOLING_FILES].some((p) => p.endsWith("v2.10.24-handbook-zh.cjs"))).toBe(
      true
    );
  });
});

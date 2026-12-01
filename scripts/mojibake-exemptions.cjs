// scripts/mojibake-exemptions.cjs
//
// The single source of truth for which paths the mojibake tooling must not
// treat as corruption. Both `check-mojibake.cjs` (the gate) and
// `repair-gbk-mojibake.cjs` (the fixer) consume this module.
//
// Why it exists: the two scripts each carried their own copy of these lists, and
// they drifted. The repair tool was missing `2026-10-17-next-steps-plan.md` and
// `mojibake-gate.test.ts`, and had no equivalent of `CORRUPTION_TOOLING_FILES`.
// The consequence was not cosmetic — `repair-gbk-mojibake.cjs --write` would have
// rewritten the plan document's quoted evidence and the test file's fixtures,
// i.e. destroyed the very artefacts that document and pin this corruption class.
// Two hand-synced copies of a security-relevant list is a bug generator; one
// module cannot drift from itself.

const path = require("path");

// Directories never walked. `dist`/`out`/`coverage` are build output;
// `external-repos` holds vendored gitlink checkouts that CI fetches EMPTY while a
// developer machine has them populated, so scanning them yields a
// clone-mode-dependent answer.
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "out",
  "previews",
  "docs-archive",
  ".next",
  "coverage",
  "release",
  "release-files",
  "node_modules-cache",
  ".agents-cache",
  "graphify-out",
  "external-repos",
  // Generated bundle staging for the registry-free container deploy path
  // (agent-desktop/scripts/deploy-console.cjs). Holds a copy of
  // agent-desktop/out/renderer, which is already skipped as `out`; without this
  // the copied bundle is scanned as source and its minified strings report as
  // NEW mojibake, turning the gate red over a build artifact.
  "_rgen",
]);

// Individual files never scanned, because they quote the CP1252 marker strings
// on purpose as illustrative examples.
const SKIP_FILES = new Set([
  // the checker itself contains the CP1252 marker strings intentionally
  path.join("scripts", "check-mojibake.cjs"),
  // the drift report quotes CP1252 markers as illustrative examples
  path.join("docs", "i18n", "EN-ZH-DRIFT-REPORT.md"),
]);

// Vendored upstream checkouts live under here as gitlinks (mode 160000) with no
// `.gitmodules` entry, so CI checks them out EMPTY while a developer machine has
// them populated. Scanning them made the gate fail locally and pass on CI — a
// result that depends on clone mode is a gate nobody can trust. Skip it, so
// local == CI.
const SKIP_SUBTREES = [path.join("docs", "plans", "external-repos")];

// Files allowed to CONTAIN the GBK markers because they name or demonstrate
// them. Every entry needs a reason; an unexplained entry defeats the gate.
const MARKER_QUOTING_FILES = new Set([
  // this module lists the markers in its own table, and documents them
  path.join("scripts", "mojibake-exemptions.cjs"),
  // this checker lists the markers as its detector table
  path.join("scripts", "check-mojibake.cjs"),
  // the repair tool carries the same detector table
  path.join("scripts", "repair-gbk-mojibake.cjs"),
  // the drift report quotes markers as illustrative examples
  path.join("docs", "i18n", "EN-ZH-DRIFT-REPORT.md"),
  // the control-plane design doc quotes `鈥` as an example of the class
  path.join("docs", "plans", "2026-10-15-workspace-control-plane-design.md"),
  // the honest-failure design doc discusses the class
  path.join("docs", "plans", "2026-10-15-console-honest-failure-design.md"),
  // the production audit reports the class
  path.join("docs", "plans", "2026-10-16-production-audit.md"),
  // the next-steps plan quotes the real corrupt bytes from the baselined
  // locale files as the evidence for each repair, so the markers are load-bearing
  path.join("docs", "plans", "2026-10-17-next-steps-plan.md"),
  // the gate's own test uses corrupt strings as fixtures
  path.join("agent-desktop", "tests", "mojibake-gate.test.ts"),
]);

// Files allowed to NAME the corruption as a whole, not merely quote a marker.
// `v2.10.24-handbook-zh.cjs` repairs Chinese-handbook mojibake, so its subject
// matter IS the corrupt text. Excusing it through the numeric baseline would
// claim the file is itself damaged and awaiting translation, which is false —
// and would quietly hide the next real corruption of that file.
const CORRUPTION_TOOLING_FILES = new Set([
  path.join("scripts", "v2.10.24-handbook-zh.cjs"),
]);

module.exports = {
  SKIP_DIRS,
  SKIP_FILES,
  SKIP_SUBTREES,
  MARKER_QUOTING_FILES,
  CORRUPTION_TOOLING_FILES,
};

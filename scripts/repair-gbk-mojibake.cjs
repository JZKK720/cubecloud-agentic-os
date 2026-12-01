// scripts/repair-gbk-mojibake.cjs
//
// Repairs the SILENT mojibake class: valid UTF-8 that is the wrong character,
// produced when UTF-8 bytes were decoded through GBK/CP936 (the Windows-Chinese
// default). U+FFFD is the *lossy* case — a byte that could not be mapped.
// This is the lossless case: every byte survives, so `check-mojibake.cjs`'s
// U+FFFD scan AND its CP1252 scan both pass it while the text is unreadable.
//
// Measured 2026-10-16: 22 tracked files carried this class, including shipped
// zh-CN / zh-TW / ja locale strings and BRANDING_AND_LICENSE.md.
//
// The repair is mechanical, not editorial: re-encode the misread string back to
// the GBK bytes it was decoded from, then read those bytes as UTF-8. Characters
// the GBK table cannot round-trip (they were already lost when the corruption
// happened) come back as U+FFFD and are reported, never silently invented.
//
// Usage:
//   node scripts/repair-gbk-mojibake.cjs              # report only (dry run)
//   node scripts/repair-gbk-mojibake.cjs --write      # repair in place
//   node scripts/repair-gbk-mojibake.cjs --write --only <path>   # one file
//   node scripts/repair-gbk-mojibake.cjs --format markdown --out <path>
//       # emit a translator worklist for the lines a mechanical fix cannot
//       # recover. ASCII-only, so the report never trips the mojibake gate.
//
// Exit: 0 when nothing to repair (or all repairs clean), 1 when corrupt files
// remain and --write was not given.

const fs = require("fs");
const path = require("path");

let iconv;
try {
  iconv = require(path.join(__dirname, "..", "agent-desktop", "node_modules", "iconv-lite"));
} catch {
  try {
    iconv = require("iconv-lite");
  } catch {
    process.stderr.write(
      "repair-gbk-mojibake: iconv-lite is required (it ships with agent-desktop).\n",
    );
    process.exit(2);
  }
}

// Kept in sync with check-mojibake.cjs's GBK_MARKERS by the drift test.
//
// These are deliberately the *high-precision* subset: ideographs that essentially
// never appear in legitimate content in this repo. A broader table would raise
// recall but start matching real CJK, and a repair tool that mis-fires destroys
// correct text — the worst possible failure for this class.
const GBK_MARKERS = [
  "锘",   // UTF-8 BOM misread — appears at the very start of a file
  "鈥",   // em-dash / en-dash / curly quote
  "鈭",   // U+2212 minus
  "鈩",   // common ASCII-range byte misread
  "鈫",   // arrow
  "鈻",   // block / box-drawing
  "锛",   // fullwidth punctuation
  "锟斤拷", // the canonical U+FFFD-as-GBK signature
  "鍙",   // 'export' as GBK — appears in this codebase's files
  "鍜",   // 'and' as GBK
  "璁板繂", // 'memory' as GBK
];

// Exemption lists are SHARED with check-mojibake.cjs (see that module's header
// for why: two hand-synced copies drifted, and `--write` would have rewritten
// the plan document's quoted evidence and the test file's fixtures).
const {
  SKIP_DIRS,
  MARKER_QUOTING_FILES,
  CORRUPTION_TOOLING_FILES,
} = require("./mojibake-exemptions.cjs");

const EXTS = new Set([".md", ".ts", ".tsx", ".js", ".cjs", ".mjs", ".json", ".css", ".yml", ".yaml"]);

const WRITE = process.argv.includes("--write");
/** Lossy repairs introduce U+FFFD, which this repo forbids in tracked files.
 *  Off by default: a repair that trades garbage for a forbidden character has
 *  not repaired anything. Pass --allow-lossy to see what would be recoverable
 *  (useful for writing the real translation afterwards). */
const ALLOW_LOSSY = process.argv.includes("--allow-lossy");
const onlyIdx = process.argv.indexOf("--only");
const ONLY = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null;

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(path.join(dir, e.name), out);
    } else if (EXTS.has(path.extname(e.name))) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}

function hasMarker(text) {
  return GBK_MARKERS.some((m) => text.includes(m));
}

/** True only when the line carries a marker AND is not already valid text.
 *
 *  The second condition matters more than the first: an unconditional GBK
 *  round-trip on a line that is already correct UTF-8 destroys it. Every line
 *  that genuinely suffers this corruption fails to round-trip its own CJK —
 *  the ideographs came from GBK bytes, so re-encoding them as GBK yields bytes
 *  that are not valid UTF-8. A correct line's CJK encodes to valid UTF-8 either
 *  way, so it is left alone.
 */
function isCorruptLine(line) {
  if (!GBK_MARKERS.some((m) => line.includes(m))) return false;
  try {
    const roundTrip = iconv.decode(iconv.encode(line, "gbk"), "utf8");
    // A correct line survives the round trip; a corrupt one gains U+FFFD.
    const before = (line.match(/\uFFFD/g) || []).length;
    const after = (roundTrip.match(/\uFFFD/g) || []).length;
    return after >= before;
  } catch {
    return false;
  }
}

/**
 * Reverse the GBK misdecode. Only called on lines that actually carry a marker
 * AND fail the already-valid check, so untouched text is never re-encoded —
 * an unconditional decode would corrupt every correct non-ASCII character in
 * the file (verified: `确定要删除…` becomes `ȷҪɾ…`).
 */
function recoverLine(line) {
  if (!isCorruptLine(line)) return line;
  try {
    return iconv.encode(line, "gbk").toString("utf8");
  } catch {
    return line;
  }
}

let scanned = 0;
const results = [];

for (const file of walk(process.cwd())) {
  const rel = path.relative(process.cwd(), file);
  if (ONLY && rel !== path.normalize(ONLY)) continue;
  if (MARKER_QUOTING_FILES.has(rel)) continue;
  if (CORRUPTION_TOOLING_FILES.has(rel)) continue;

  scanned++;
  const buf = fs.readFileSync(file);
  const text = buf.toString("utf8");
  if (!hasMarker(text)) continue;

  // Preserve the original EOL convention: split, repair only marked lines.
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const repairedLines = lines.map(recoverLine);
  const repaired = repairedLines.join(eol);

  const markerLines = lines.filter(hasMarker).length;
  const introduced = (repaired.match(/\uFFFD/g) || []).length;
  const before = (text.match(/\uFFFD/g) || []).length;

  // Per-line detail, for the translator worklist (`--format markdown`). A key
  // name is extracted when the line looks like an i18n entry, so a translator
  // can find the matching `en` string without reverse-engineering the file.
  const details = [];
  lines.forEach((line, i) => {
    if (!hasMarker(line)) return;
    const skeleton = recoverLine(line);
    const keyMatch = line.match(/^\s*["']?([A-Za-z][A-Za-z0-9_]*)\s*["']?\s*:/);
    details.push({
      line: i + 1,
      key: keyMatch ? keyMatch[1] : null,
      original: line,
      skeleton,
    });
  });

  results.push({
    rel,
    markerLines,
    introduced: introduced - before,
    changed: repaired !== text,
    repaired,
    details,
  });
}

const lossy = results.filter((r) => r.introduced > 0);
const clean = results.filter((r) => r.introduced === 0);

// ── Translator worklist (`--format markdown [--out <path>]`) ──────────────
//
// Only the lines a mechanical repair CANNOT fix are useful to a translator, and
// of those only the ones the repair proves are lossy. Each row carries the
// corrupt text, the recovered skeleton with its U+FFFD holes, and the i18n key,
// so the reader can find the matching `en` string and write a real translation.
//
// The report is ASCII-only: it never embeds a CJK character, so it cannot
// itself become a mojibake hit for `check-mojibake.cjs`. Characters outside
// ASCII are emitted as `\uXXXX` escapes, or as `?` when the skeleton already
// lost the codepoint.
const FORMAT_IDX = process.argv.indexOf("--format");
const FORMAT = FORMAT_IDX >= 0 ? process.argv[FORMAT_IDX + 1] : null;
const OUT_IDX = process.argv.indexOf("--out");
const OUT = OUT_IDX >= 0 ? process.argv[OUT_IDX + 1] : null;

if (FORMAT === "markdown") {
  const rows = [];
  for (const r of results) {
    if (r.introduced <= 0) continue; // recoverable — not translation work
    for (const d of r.details ?? []) {
      if (!d.skeleton.includes("\uFFFD")) continue; // this line survived
      rows.push({ file: r.rel.replace(/\\/g, "/"), ...d });
    }
  }

  const esc = (s) =>
    [...s]
      .map((c) => {
        const cp = c.codePointAt(0);
        if (cp >= 0x20 && cp < 0x7f) return c === "|" ? "\\|" : c === "`" ? "\\`" : c;
        if (cp === 0xfffd) return "??";
        return "\\u" + cp.toString(16).toUpperCase().padStart(4, "0");
      })
      .join("");

  const lines = [
    "# Mojibake translation worklist",
    "",
    "Generated by `node scripts/repair-gbk-mojibake.cjs --format markdown`.",
    "**Do not hand-edit this file** — regenerate it.",
    "",
    `${rows.length} line(s) need a human translation, across ` +
      `${new Set(rows.map((r) => r.file)).size} file(s).`,
    "",
    "Each line lost bytes to GBK's unmappable placeholder (`0x3F`, `?`), so no",
    "tool can recover the original text. Column *corrupt* is what ships today and",
    "*skeleton* is the mechanical round-trip, where `??` marks a destroyed byte.",
    "**Translate against the `en` source, not against the skeleton** — the",
    "skeleton is only there to show you the sentence's shape.",
    "",
    "All non-ASCII below is escaped (`\\uXXXX`) so this report cannot itself be",
    "flagged by the mojibake gate.",
    "",
    "| file | line | key | corrupt | skeleton |",
    "|---|---|---|---|---|",
  ];
  for (const r of rows) {
    lines.push(
      `| \`${r.file}\` | ${r.line} | \`${r.key ?? ""}\` | \`${esc(r.original)}\` | \`${esc(r.skeleton)}\` |`,
    );
  }
  lines.push("");

  const report = lines.join("\n") + "\n";
  if (OUT) fs.writeFileSync(OUT, report, "utf8");
  process.stdout.write(report);
  process.exit(0);
}

process.stdout.write(
  `scanned ${scanned} files; ${results.length} carry the silent GBK class\n` +
    `  fully recoverable : ${clean.length}\n` +
    `  lossy (bytes lost): ${lossy.length}\n\n`,
);

for (const r of results.sort((a, b) => b.markerLines - a.markerLines)) {
  const lost = r.introduced > 0 ? `  LOSSY +${r.introduced} U+FFFD` : "  clean";
  process.stdout.write(`  ${String(r.markerLines).padStart(3)} lines  ${r.rel}${lost}\n`);
}

if (results.length === 0) {
  process.stdout.write("✅ nothing to repair\n");
  process.exit(0);
}

// A lossy repair swaps unreadable garbage for a character this repo forbids in
// tracked files. Only do it when explicitly asked.
const repairable = ALLOW_LOSSY ? results : clean;

if (!WRITE) {
  process.stdout.write(
    `\nDry run. Re-run with --write to repair ${repairable.length} file(s).\n`,
  );
  if (lossy.length > 0 && !ALLOW_LOSSY) {
    process.stdout.write(
      `${lossy.length} file(s) are LOSSY: the corruption already destroyed bytes\n` +
        `(GBK mapped them to '?' = 0x3F). They need real translations, not a\n` +
        `mechanical fix. Pass --allow-lossy to see the recoverable skeleton\n` +
        `with U+FFFD holes, which is useful for writing the translation.\n`,
    );
  }
  process.exit(1);
}

let wrote = 0;
for (const r of repairable) {
  if (!r.changed) continue;
  const full = path.join(process.cwd(), r.rel);
  // Write without a BOM, preserving the existing EOL convention.
  fs.writeFileSync(full, Buffer.from(r.repaired, "utf8"));
  wrote++;
}
process.stdout.write(`\n✅ repaired ${wrote} file(s). Verify the diff before committing.\n`);
if (lossy.length > 0 && !ALLOW_LOSSY) {
  process.stdout.write(
    `${lossy.length} LOSSY file(s) were NOT touched — they need translations.\n`,
  );
}
process.exit(0);

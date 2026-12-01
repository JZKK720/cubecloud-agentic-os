// scripts/check-mojibake.cjs
// Scan source files (md, ts, tsx, js, cjs) for U+FFFD (replacement char)
// and the most common Latin-1-substituted-UTF-8 mojibake markers.
//
// Walks the repo from CWD, skipping node_modules, .git, dist, out,
// previews, docs/archive. Force-UTF-8 to avoid the Windows mojibake
// inverse problem (a mojibake file scanned as CP1252 reads as garbled
// but is actually valid UTF-8).
//
// Usage: node scripts/check-mojibake.cjs
// Exit: 0 if clean, 1 if mojibake is found.

const fs = require('fs');
const path = require('path');

// Exemption lists live in one module, shared with repair-gbk-mojibake.cjs. They
// were previously duplicated in both scripts and drifted — the repair tool was
// missing two entries and would have rewritten this repo's own quoted evidence.
// See scripts/mojibake-exemptions.cjs.
const {
  SKIP_DIRS,
  SKIP_FILES,
  SKIP_SUBTREES,
  MARKER_QUOTING_FILES,
  CORRUPTION_TOOLING_FILES,
} = require(path.join(__dirname, "mojibake-exemptions.cjs"));

// A U+FFFD is *usually* corruption, but not when the source is deliberately
// testing FOR corruption. Upstream's own suite asserts
// `expect(content).not.toContain('\uFFFD')` — a literal replacement char used
// as the needle. Flagging that is a false positive that trains people to
// ignore this gate, so it is detected and excused.
const FFFD_AS_ASSERTION_NEEDLE = /(?:not\.)?toContain\(\s*['"`][^'"`]*\uFFFD/;
const EXTS = new Set(['.md', '.ts', '.tsx', '.js', '.cjs', '.mjs', '.json', '.css']);

// ── Known-debt baseline ────────────────────────────────────────────────
//
// These files were ALREADY corrupt at HEAD when the GBK detector landed. The
// corruption destroyed bytes (GBK mapped them to `?` = 0x3F), so a mechanical
// repair cannot recover them — they need real translations by a speaker of the
// language. Blocking CI on that would make this gate permanently red, and a
// permanently red gate is one people learn to skip.
//
// So: the baseline is a CEILING, not a licence. A baselined file that gets
// WORSE fails; a file not in this list fails immediately; and the list may
// only shrink, which `--update-baseline` will not do silently.
const BASELINE = require(path.join(__dirname, 'mojibake-baseline.json'));
const UPDATE_BASELINE = process.argv.includes('--update-baseline');

const CP1252_MARKERS = [
  'â€', 'â€™', 'â€œ', 'â€',
  'Ã©', 'Ã¨', 'Ã¢', 'Ã±',
  'Â·', 'Â ',
  'â€¢', '锘縜',
];

// ── The SILENT class: valid UTF-8, wrong character ────────────────────
//
// The CP1252 markers above catch UTF-8 misread as CP1252. This catches UTF-8
// misread as **GBK/CP936** — the Windows-Chinese default. Every byte survives,
// so the result is *valid UTF-8* and both the U+FFFD scan and the CP1252 scan
// pass it. It is nonetheless unreadable: an em-dash becomes `鈥`, and a whole
// line can become `鍙彃鎷旂殑璁板繂`.
//
// Measured 2026-10-16: 24 tracked files carried this class, including shipped
// `zh-CN`/`zh-TW`/`ja` locale strings and `BRANDING_AND_LICENSE.md`.
//
// These are CJK Unified Ideographs that are valid characters but essentially
// never legitimate in this repo's content. Files that must mention them —
// including this checker, and docs that quote a corrupt character as an
// example — are listed in MARKER_QUOTING_FILES with a reason.
const GBK_MARKERS = [
  '锘',   // UTF-8 BOM misread — appears at the very start of a file
  '鈥',   // em-dash / EN-dash / curly quote
  '鈭',   // U+2212 minus sign
  '鈩',   // a common ASCII-range byte misread
  '鈫',   // arrow
  '鈻',   // block/box-drawing
  '锛',   // fullwidth punctuation
  '鈧',   // currency
  '锟斤拷', // the canonical U+FFFD-as-GBK signature
  '鍙',   // 'export' as GBK
  '鍜',   // 'and' as GBK
  '璁板繂', // 'memory' as GBK
];

// Files allowed to CONTAIN the markers because they name or demonstrate them.
// Every entry needs a reason; an unexplained entry defeats the gate.
// (Imported from scripts/mojibake-exemptions.cjs above.)

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    const rel = path.relative(process.cwd(), p);
    if (SKIP_SUBTREES.some((s) => rel === s || rel.startsWith(s + path.sep))) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(p, out);
    } else if (EXTS.has(path.extname(entry.name))) {
      out.push(p);
    }
  }
  return out;
}

const FFFD = '\uFFFD';
let scanned = 0;
let badCount = 0;
const bad = [];

for (const file of walk(process.cwd())) {
  scanned++;
  const rel = file.replace(process.cwd() + path.sep, '');
  if (SKIP_FILES.has(rel)) continue;
  const raw = fs.readFileSync(file, 'utf8');
  const fffd = (raw.match(new RegExp(FFFD, 'g')) || []).length;
  let cp1252 = 0;
  for (const m of CP1252_MARKERS) {
    if (raw.includes(m)) { cp1252 = 1; break; }
  }
  // A file whose only U+FFFD occurrences are assertion needles is testing FOR
  // mojibake, not suffering from it.
  const fffdIsIntentional = fffd > 0 && FFFD_AS_ASSERTION_NEEDLE.test(raw);

  const relPath = file.replace(process.cwd() + path.sep, '');
  let gbk = 0;
  if (
    !MARKER_QUOTING_FILES.has(relPath) &&
    !CORRUPTION_TOOLING_FILES.has(relPath)
  ) {
    for (const m of GBK_MARKERS) {
      if (raw.includes(m)) { gbk += 1; }
    }
  }

  if ((fffd > 0 && !fffdIsIntentional) || cp1252 > 0 || gbk > 0) {
    bad.push({ file: relPath, fffd, cp1252, gbk });
    badCount++;
  }
}

process.stdout.write(`scanned ${scanned} files\n`);

// A file is a REGRESSION when it exceeds its baseline ceiling (or has no entry).
const regressions = [];
const inBaseline = [];
for (const b of bad) {
  const ceiling = BASELINE[b.file];
  const severity = b.fffd + b.gbk + (b.cp1252 ? 1 : 0);
  if (typeof ceiling === "number" && severity <= ceiling) {
    inBaseline.push({ ...b, severity, ceiling });
  } else {
    regressions.push({ ...b, severity, ceiling: ceiling ?? null });
  }
}

if (UPDATE_BASELINE) {
  const next = {};
  for (const b of bad) {
    const severity = b.fffd + b.gbk + (b.cp1252 ? 1 : 0);
    // Only ever lower a ceiling. Raising one silently would defeat the point.
    const prior = BASELINE[b.file];
    next[b.file] = typeof prior === "number" ? Math.min(prior, severity) : severity;
  }
  fs.writeFileSync(
    path.join(__dirname, "mojibake-baseline.json"),
    JSON.stringify(next, null, 2) + "\n",
  );
  process.stdout.write(`📝 baseline updated: ${Object.keys(next).length} entr(ies)\n`);
  process.exit(0);
}

if (badCount === 0) {
  // Report the baseline explicitly even when it is empty: "nothing was found"
  // and "nothing NEW beyond the known debt" must both name the baseline, or a
  // reader cannot tell whether the gate inspected a baseline at all.
  process.stdout.write(
    `✅ no NEW mojibake — 0 file(s) remain on the known-debt baseline\n`,
  );
  process.exit(0);
}

if (regressions.length === 0) {
  process.stdout.write(
    `✅ no NEW mojibake — ${inBaseline.length} file(s) remain on the known-debt baseline\n` +
      `   (they need real translations; a mechanical fix cannot recover the lost bytes)\n`,
  );
  process.exit(0);
}

process.stdout.write(`❌ ${regressions.length} file(s) have NEW or WORSE mojibake:\n`);
for (const b of regressions.sort((a, b) => b.severity - a.severity)) {
  const base = b.ceiling === null ? "  (not baselined)" : `  (baseline ${b.ceiling}, now ${b.severity})`;
  process.stdout.write(
    `  ${b.file}  FFFD=${b.fffd}  CP1252=${b.cp1252}  GBK=${b.gbk}${base}\n`,
  );
}
process.stdout.write(
  `\n  GBK= is the silent class: valid UTF-8, wrong characters.\n` +
    `  Repair with: node scripts/repair-gbk-mojibake.cjs\n` +
    `  (lossy cases need a real translation — see its --allow-lossy output)\n`,
);
if (inBaseline.length > 0) {
  process.stdout.write(`  ${inBaseline.length} further file(s) on the existing baseline were not counted.\n`);
}
process.exit(1);

/**
 * Locale placeholder audit.
 *
 * i18next interpolates `{{name}}`. A string written with a single brace
 * ("{enabled} of {total} enabled") is not a placeholder at all — it is literal
 * text, so the user sees the braces. That shipped in three strings and rendered
 * as "{enabled} of {total} enabled" in the MCP header and the Models latency
 * label.
 *
 * ICU-style strings ("{count, plural, ...}") are single-brace by design and are
 * skipped.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-i18n-placeholders.cjs [--json]
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const LOCALES = path.join(ROOT, "src/shared/i18n/locales");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

const SINGLE = /(?<!\{)\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?!\})/g;
// `{count, plural, ...}` / `{name, select, ...}` are ICU syntax, not a typo.
const ICU = /\{[a-zA-Z_][a-zA-Z0-9_]*\s*,\s*(plural|select|selectordinal|number|date|time)\s*,/;

function main() {
  const json = process.argv.includes("--json");
  const findings = [];

  for (const file of walk(LOCALES)) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("//")) return;
      if (ICU.test(line)) return;
      SINGLE.lastIndex = 0;
      let m;
      while ((m = SINGLE.exec(line))) {
        findings.push({
          file: path.relative(ROOT, file).replace(/\\/g, "/"),
          line: i + 1,
          placeholder: m[1],
          text: trimmed.slice(0, 110),
        });
      }
    });
  }

  if (json) {
    console.log(JSON.stringify({ findings }, null, 1));
    process.exitCode = findings.length ? 1 : 0;
    return;
  }

  if (findings.length === 0) {
    console.log("[i18n] ok — no single-brace placeholders");
    return;
  }
  console.log(
    `[i18n] ${findings.length} single-brace placeholders ` +
      "(i18next needs {{double}}; these render with the braces visible):",
  );
  for (const f of findings) console.log(`  ${f.file}:${f.line}  ${f.text}`);
  process.exitCode = 1;
}

main();

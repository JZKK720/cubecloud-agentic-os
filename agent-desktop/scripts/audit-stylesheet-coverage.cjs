#!/usr/bin/env node
/**
 * Stylesheet coverage audit.
 *
 * Catches the defect class that made CodeGraph render as unstyled native HTML:
 * a panel written against class names the stylesheet never defines. Nothing
 * throws, nothing clips, nothing fails contrast — it just looks like 1996. The
 * browser audit cannot see it because every element is technically valid.
 *
 * Also reports the token/shape drift that produces an inconsistent UI even when
 * every class exists: hard-coded colours in TSX, and the number of distinct
 * border-radius values in the stylesheet.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-stylesheet-coverage.cjs [--json]
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const RENDERER = path.join(ROOT, "src/renderer/src");
const CSS_FILE = path.join(RENDERER, "assets/main.css");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "assets") {
        if (entry.name !== "assets") walk(full, out);
        continue;
      }
      walk(full, out);
    } else if (/\.(tsx|ts)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Class names defined anywhere in the stylesheet (`.foo`, `.foo:hover`, `.a .b`). */
function definedClasses(css) {
  const set = new Set();
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of withoutComments.matchAll(/\.(-?[a-zA-Z_][a-zA-Z0-9_-]*)/g)) set.add(m[1]);
  return set;
}

/**
 * Class tokens referenced from JSX. Handles className="a b", className={`a ${x}`},
 * className={"a"}, clsx("a", cond && "b"), and template heads only (a `${x}`
 * splice cannot be resolved statically, so its own fragment is skipped).
 */
function usedClasses(files) {
  const perFile = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const found = new Set();

    const consume = (raw) => {
      for (const token of String(raw).split(/[\s"'`]+/)) {
        if (/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(token)) found.add(token);
      }
    };

    // className= / clsx( / classNames( payloads
    for (const m of text.matchAll(
      /(?:className=|className:\s*|clsx\(|classNames\()\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|\{([^}]*)\})/g,
    )) {
      const payload = m[1] ?? m[2] ?? m[3] ?? m[4] ?? "";
      // Drop interpolation splices, keep the static fragments around them.
      for (const frag of payload.split(/\$\{[^}]*\}/)) consume(frag);
      for (const s of payload.matchAll(/"([^"]+)"|'([^']+)'/g)) consume(s[1] ?? s[2] ?? "");
    }

    if (found.size) perFile.set(file, found);
  }
  return perFile;
}

function main() {
  const json = process.argv.includes("--json");
  const css = fs.readFileSync(CSS_FILE, "utf8");
  const classes = definedClasses(css);
  const files = walk(RENDERER);
  const used = usedClasses(files);

  const results = [];
  for (const [file, names] of used) {
    const missing = [...names].filter((n) => !classes.has(n)).sort();
    // A token that appears in no rule at all is a typo or an orphan; report the
    // ratio so one or two stragglers do not drown out a genuinely unstyled file.
    const ratio = names.size ? missing.length / names.size : 0;
    results.push({
      file: path.relative(ROOT, file).replace(/\\/g, "/"),
      total: names.size,
      missing,
      ratio,
    });
  }
  results.sort((a, b) => b.missing.length - a.missing.length);

  const hardcodedHex = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      for (const m of line.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
        hardcodedHex.push({ file: path.relative(ROOT, file).replace(/\\/g, "/"), line: i + 1, value: m[0] });
      }
    });
  }

  const radii = {};
  for (const m of css.matchAll(/border-radius:\s*([^;]+);/g)) {
    const key = m[1].trim();
    radii[key] = (radii[key] || 0) + 1;
  }

  if (json) {
    console.log(JSON.stringify({ results, hardcodedHex, radii, definedClasses: classes.size }, null, 1));
    return;
  }

  console.log(`[css] ${classes.size} class names defined in main.css`);
  console.log(`[css] ${used.size} renderer files reference classes`);
  console.log("");

  const broken = results.filter((r) => r.missing.length >= 3);
  console.log(`[css] ${broken.length} files reference 3+ undefined classes:`);
  for (const r of broken) {
    console.log(`  ${r.missing.length}/${r.total} undefined  ${r.file}`);
    console.log(`     ${r.missing.slice(0, 14).join(" ")}${r.missing.length > 14 ? " ..." : ""}`);
  }
  const clean = results.filter((r) => r.missing.length === 0).length;
  console.log(`[css] ${clean} files fully covered`);
  console.log("");

  console.log(`[css] hard-coded hex colours in TSX: ${hardcodedHex.length}`);
  for (const h of hardcodedHex) console.log(`  ${h.value}  ${h.file}:${h.line}`);
  console.log("");

  const sorted = Object.entries(radii).sort((a, b) => b[1] - a[1]);
  console.log(`[css] distinct border-radius values: ${sorted.length}`);
  console.log("  " + sorted.map(([v, n]) => `${v}(${n})`).join("  "));

  if (broken.length > 0) process.exitCode = 1;
}

main();

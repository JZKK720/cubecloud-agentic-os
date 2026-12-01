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

/**
 * Components that nothing imports. `Versions.tsx` renders Electron/Chromium/Node
 * versions and was orphaned when the Electron shell was retired in favour of the
 * containerised browser shell — no route, screen or component references it, and
 * the util it wraps (`getRuntimeVersions`) is still used directly by analytics.
 * Excluded so the gate reports defects in live UI, not in code no user can reach.
 * Delete the file and this entry together.
 */
const UNREACHABLE_FILES = [/components[\\/]Versions\.tsx$/];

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
 * Extract the payload of a `className=` / `clsx(` / `classNames(` occurrence,
 * brace-balanced so `className={`a ${cond ? "b" : "c"}`}` yields the whole
 * template literal instead of stopping at the `}` inside the splice.
 * Returns the payload text and which kind it is, because each kind needs a
 * different token rule downstream.
 */
function readPayload(text, start) {
  const ch = text[start];
  if (ch === "`") {
    const end = findQuoteEnd(text, start);
    return { kind: "template", value: text.slice(start + 1, end === -1 ? text.length : end) };
  }
  if (ch === '"' || ch === "'") {
    const end = findQuoteEnd(text, start);
    return { kind: "string", value: text.slice(start + 1, end === -1 ? text.length : end) };
  }
  if (ch === "{") {
    let depth = 0;
    let i = start;
    let quote = null;
    for (; i < text.length; i++) {
      const c = text[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) return { kind: "expr", value: text.slice(start + 1, i) };
    }
    return { kind: "expr", value: text.slice(start + 1) };
  }
  return null;
}

/** Index of the closing quote for the literal opened at `start`, or -1. */
function findQuoteEnd(text, start) {
  const quote = text[start];
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === quote) return i;
  }
  return -1;
}

/**
 * Split a template/expression payload into class tokens with splices marked.
 *
 * A splice glued to a literal (`models-pill-${isLocal ? "local" : "api"}`,
 * `state-${x}`) produces a class name that cannot be known statically, so it is
 * dropped rather than reported as undefined. Only a splice that stands alone as
 * a whole token (`"card ${active ? "active" : ""}"`) contributes its branches.
 */
const SPLICE_MARK = "\u0000";

function classTokensFrom(payload) {
  if (!payload) return [];
  const out = [];
  const emit = (chunk) =>
    out.push(
      ...String(chunk)
        .split(/[^\w-]+/)
        .filter((t) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(t)),
    );

  if (payload.kind === "string") {
    emit(payload.value);
    return out;
  }

  const value = payload.value;
  let marked = "";
  const branches = [];
  let cursor = 0;
  for (const m of value.matchAll(/\$\{/g)) {
    marked += value.slice(cursor, m.index);
    let depth = 1;
    let i = m.index + 2;
    let quote = null;
    for (; i < value.length && depth > 0; i++) {
      const c = value[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    branches.push(value.slice(m.index + 2, i - 1));
    marked += `${SPLICE_MARK}${branches.length - 1}${SPLICE_MARK}`;
    cursor = i;
  }
  marked += value.slice(cursor);

  if (payload.kind === "expr") {
    // Braces here are code, not splice markers. Only string literals can be
    // class values; the surrounding identifiers (`filter`, `Boolean`, `join`,
    // `expandedId`) are code and must never be reported as class names.
    for (const t of marked.matchAll(/`([^`]*)`/g)) {
      for (const token of classTokensFrom({ kind: "template", value: t[1] })) out.push(token);
    }
    for (const s of marked.matchAll(/(\w\s*\()?\s*(["'])([^"']*)\2/g)) {
      if (s[1]) continue; // a call argument, e.g. t("x") or join(" ")
      emit(s[3]);
    }
    return out;
  }

  return drain(out, marked, branches);
}

/** Walk marked tokens, emitting literal tokens and standalone splice branches. */
function drain(out, marked, branches) {
  for (const chunk of marked.split(/\s+/)) {
    if (!chunk) continue;
    const whole = chunk.match(/^\u0000(\d+)\u0000$/);
    if (whole) {
      const splice = branches[Number(whole[1])] ?? "";
      for (const t of splice.matchAll(/(?:[?:]|\|\||\?\?)\s*["']([^"']+)["']/g)) {
        out.push(
          ...t[1]
            .split(/\s+/)
            .filter((x) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(x)),
        );
      }
      continue;
    }
    // A token that mixes a literal with a splice is a dynamic class name.
    if (chunk.includes(SPLICE_MARK)) continue;
    out.push(
      ...chunk.split(/[^\w-]+/).filter((t) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(t)),
    );
  }
  return out;
}

/**
 * Class tokens referenced from JSX. Handles className="a b", className={`a ${x}`},
 * className={"a"}, clsx("a", cond && "b"). See classTokensFrom for the rules.
 */
function usedClasses(files) {
  const perFile = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const found = new Set();
    for (const m of text.matchAll(/(?:className=|className:\s*|clsx\(|classNames\()\s*(?=["'{`])/g)) {
      for (const token of classTokensFrom(readPayload(text, m.index + m[0].length))) found.add(token);
    }
    if (found.size) perFile.set(file, found);
  }
  return perFile;
}

function main() {
  const json = process.argv.includes("--json");
  const css = fs.readFileSync(CSS_FILE, "utf8");
  const classes = definedClasses(css);
  const files = walk(RENDERER).filter(
    (f) => !UNREACHABLE_FILES.some((re) => re.test(f)),
  );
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

  // Hard-coded colours must be real colour literals in a style position, not
  // `// see issue #130` or `#405`. The original scan matched any `#[0-9a-f]{3,8}`
  // and reported 45 hits of which 41 were issue numbers — an 11x overstatement
  // that made the metric easy to dismiss instead of fix. A colour literal here
  // is a quoted `"#rrggbb"` in a style object or a `color: #rrggbb` in a
  // template literal.
  const hardcodedHex = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, "").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of code.matchAll(
        /(?:^|[\s"'(])(#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{3}\b(?=["'],))/g,
      )) {
        hardcodedHex.push({
          file: path.relative(ROOT, file).replace(/\\/g, "/"),
          line: i + 1,
          value: m[1],
        });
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

#!/usr/bin/env node
/**
 * Verify every `delegate` dispatch entry points at an export that exists.
 *
 * The bridge registers a delegate by dynamic-importing `module` and calling
 * `fn` by name; when the name is wrong it only fails at call time, returning
 * `{ success: false, error: "module ./x has no export y" }`. That is a silent
 * contract break: the capability advertises as available and only the one
 * screen that uses it notices. Two of these were found by accident during the
 * 2026-11-03 audit, so this scans the whole table instead of waiting to trip
 * over the rest.
 *
 * Usage (from agent-desktop/): node scripts/audit-delegate-exports.cjs [--json out.json]
 * Exit 1 if any delegate names a missing export, or its module cannot resolve.
 */

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const srcMain = path.join(root, "src", "main");
const table = JSON.parse(
  fs.readFileSync(path.join(root, "console-backend", "dispatch-table.json"), "utf8"),
);

/** Collect exported names from a TS/JS source file (static scan). */
function exportedNames(file) {
  const src = fs.readFileSync(file, "utf8");
  const names = new Set();
  const patterns = [
    /\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
    /\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    /\bexport\s+(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g,
    /\bexport\s+(?:type|interface|enum)\s+([A-Za-z_$][\w$]*)/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(src))) names.add(m[1]);
  }
  // export { a, b as c }
  const reExportList = /\bexport\s*\{([^}]*)\}/g;
  let m;
  while ((m = reExportList.exec(src))) {
    for (const part of m[1].split(",")) {
      const seg = part.trim();
      if (!seg) continue;
      const as = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(seg);
      names.add(as ? as[1] : seg.split(/\s+/)[0]);
    }
  }
  // `export const { a, b } = factory()` — destructured re-export.
  const reDestructured = /\bexport\s+const\s*\{([^}]*)\}/g;
  while ((m = reDestructured.exec(src))) {
    for (const part of m[1].split(",")) {
      const seg = part.trim();
      if (!seg) continue;
      const as = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(seg);
      names.add(as ? as[1] : seg.split(/\s+/)[0]);
    }
  }
  return names;
}

/** Resolve a "./x" specifier to a file under src/main. */
function resolveModule(spec) {
  const base = path.join(srcMain, spec);
  for (const c of [`${base}.ts`, path.join(base, "index.ts"), `${base}.tsx`]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function main() {
  const jsonFlag = process.argv.indexOf("--json");
  const out = jsonFlag > -1 ? process.argv[jsonFlag + 1] : null;

  const delegates = table.entries.filter((e) => e.kind === "delegate" && e.fn && e.module);
  const problems = [];
  const seenModules = new Map();

  for (const e of delegates) {
    let file = resolveModule(e.module);
    if (!file) {
      problems.push({ channel: e.channel, module: e.module, fn: e.fn, reason: "module-not-found" });
      continue;
    }
    // Re-export barrel: follow one level so a re-export counts as present.
    if (!seenModules.has(file)) seenModules.set(file, exportedNames(file));
    const names = seenModules.get(file);
    if (!names.has(e.fn)) {
      problems.push({ channel: e.channel, module: e.module, fn: e.fn, reason: "missing-export", file });
    }
  }

  console.log(`delegates checked: ${delegates.length}`);
  console.log(`distinct modules:  ${seenModules.size}`);
  console.log(`problems:          ${problems.length}`);
  for (const p of problems) {
    console.log(`  ${p.reason.padEnd(17)} ${p.channel}  ->  ${p.module} . ${p.fn}`);
  }

  if (out) fs.writeFileSync(path.resolve(out), JSON.stringify({ delegates: delegates.length, problems }, null, 2));
  process.exit(problems.length ? 1 : 0);
}

main();

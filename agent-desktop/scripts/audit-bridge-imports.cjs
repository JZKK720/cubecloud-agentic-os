#!/usr/bin/env node
/**
 * Verify that every `importMain("./x")` + property access in the kernel bridge
 * resolves to a real export.
 *
 * The bridge reaches into main modules dynamically, so a wrong module name or
 * export name only fails at call time with a runtime TypeError. During the
 * 2026-11-03 work I guessed four module names wrong (./careful, ./weknora,
 * ./markitdown, ./knowledge-schemas) and a hand check found them; this makes
 * the check mechanical so the 31 new handlers cannot ship a typo.
 *
 * Usage (from agent-desktop/): node scripts/audit-bridge-imports.cjs
 */

const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const srcMain = path.join(root, "src", "main");
const bridge = fs.readFileSync(path.join(root, "console-backend", "generic-bridge.ts"), "utf8");

/** All module specifiers the bridge imports. */
const specs = [...new Set([...bridge.matchAll(/importMain\("(\.\/[^"]+)"\)/g)].map((m) => m[1]))];

function resolveModule(spec) {
  const base = path.join(srcMain, spec);
  for (const c of [`${base}.ts`, path.join(base, "index.ts"), `${base}.tsx`]) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function exportsOf(file) {
  const src = fs.readFileSync(file, "utf8");
  const names = new Set();
  for (const re of [
    /\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
    /\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    /\bexport\s+(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/g,
  ]) {
    let m;
    while ((m = re.exec(src))) names.add(m[1]);
  }
  for (const re of [/\bexport\s*\{([^}]*)\}/g, /\bexport\s+const\s*\{([^}]*)\}/g]) {
    let m;
    while ((m = re.exec(src))) {
      for (const part of m[1].split(",")) {
        const seg = part.trim();
        if (!seg) continue;
        const as = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(seg);
        names.add(as ? as[1] : seg.split(/\s+/)[0]);
      }
    }
  }
  return names;
}

// Property access on a variable that came from importMain("./x"):
//   const foo = await importMain("./x");  ... foo.bar
//   const { bar } = await importMain("./x");
const used = new Map(); // spec -> Set(prop)
const problems = [];

// Form A: destructuring
for (const m of bridge.matchAll(/const\s*\{([^}]+)\}\s*=\s*await\s+importMain\("(\.\/[^"]+)"\)/g)) {
  const spec = m[2];
  if (!used.has(spec)) used.set(spec, new Set());
  for (const raw of m[1].split(",")) {
    const name = raw.trim().split(":")[0].trim();
    if (name) used.get(spec).add(name);
  }
}

// Form B: variable then property access, scoped to the enclosing handler.
// A file-wide regex would attribute `const h = await importMain("./headroom")`
// to the wrong spec (the bridge has many same-named locals), producing 31 false
// positives. Split on handler boundaries and scope per block.
const blocks = bridge.split(/(?=\n\s{4}case ")/);
for (const block of blocks) {
  const locals = new Map();
  for (const m of block.matchAll(/const\s+(\w+)\s*=\s*await\s+importMain\("(\.\/[^"]+)"\)/g)) {
    locals.set(m[1], m[2]);
    if (!used.has(m[2])) used.set(m[2], new Set());
  }
  // Also catch `const { a } = await importMain()` inside the same block.
  for (const m of block.matchAll(/const\s*\{([^}]+)\}\s*=\s*await\s+importMain\("(\.\/[^"]+)"\)/g)) {
    if (!used.has(m[2])) used.set(m[2], new Set());
    for (const raw of m[1].split(",")) {
      const name = raw.trim().split(":")[0].trim();
      if (name) used.get(m[2]).add(name);
    }
  }
  for (const [varName, spec] of locals) {
    const re = new RegExp(`\\b${varName}\\.([A-Za-z_$][\\w$]*)`, "g");
    for (const p of block.matchAll(re)) used.get(spec).add(p[1]);
  }
}

const cache = new Map();
for (const [spec, props] of used) {
  const file = resolveModule(spec);
  if (!file) {
    problems.push(`module not found: ${spec}`);
    continue;
  }
  if (!cache.has(file)) cache.set(file, exportsOf(file));
  const ex = cache.get(file);
  for (const p of props) {
    if (!ex.has(p)) problems.push(`${spec} has no export ${p}`);
  }
}

console.log(`importMain specifiers: ${specs.length}`);
console.log(`specifiers with property use: ${used.size}`);
console.log(`problems: ${problems.length}`);
for (const p of problems) console.log("  " + p);
process.exit(problems.length ? 1 : 0);

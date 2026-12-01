#!/usr/bin/env node
/**
 * i18n key audit.
 *
 * The renderer asks i18next for dotted keys like `headroom.sidecar.title`.
 * When a key is absent from the bundle, i18next returns the KEY ITSELF, so the
 * user sees `headroom.sidecar.title` printed as body copy. The browser e2e
 * audit never caught this because the text is not clipped, not low-contrast,
 * and not a skeleton: it renders perfectly, just wrongly.
 *
 * This script flattens every English locale file into dotted keys and diffs
 * that set against every `t("...")` literal in the renderer + shared tree.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-i18n-keys.cjs [--json]
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const LOCALES = path.join(ROOT, "src/shared/i18n/locales/en");
const SEARCH_DIRS = [
  path.join(ROOT, "src/renderer/src"),
  path.join(ROOT, "src/shared"),
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Flatten a nested locale object into dotted keys. */
function flatten(obj, prefix = "", out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
    else out.add(key);
  }
  return out;
}

/**
 * Locale files export default {...} as const, which plain require() cannot read.
 * Rewrite the tiny subset of TS we use (strip `as const`, strip types) into CJS.
 */
function loadLocale(file) {
  let src = fs.readFileSync(file, "utf8");
  src = src.replace(/export\s+default\s+/g, "module.exports = ");
  src = src.replace(/\s+as\s+const\b/g, "");
  src = src.replace(/^\s*\/\/.*$/gm, "");
  const mod = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function("module", "exports", src)(mod, mod.exports);
  return mod.exports;
}

function loadBundle() {
  const keys = new Set();
  const perNamespace = {};
  for (const file of fs.readdirSync(LOCALES).filter((f) => f.endsWith(".ts"))) {
    const namespace = path.basename(file, ".ts");
    const bundle = loadLocale(path.join(LOCALES, file));
    // Each file is mounted at `translation.<namespace>`, so the dotted key the
    // renderer asks for is `namespace.<path inside the file>`.
    const flat = flatten(bundle, namespace);
    perNamespace[namespace] = flat.size;
    for (const k of flat) keys.add(k);
  }
  return { keys, perNamespace };
}

/** Collect every literal key the code asks for. */
function collectUsedKeys(files) {
  const used = new Map(); // key -> [{file, line}]
  // t("key") / t('key') / i18n.t("key") / t(`key`)
  const pattern = /\b(?:i18n\.)?t\(\s*(?:"([^"]+)"|'([^']+)'|`([^`$]+)`)/g;
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      let m;
      pattern.lastIndex = 0;
      while ((m = pattern.exec(line))) {
        const key = m[1] || m[2] || m[3];
        if (!key || !key.includes(".")) continue;
        if (!used.has(key)) used.set(key, []);
        used.get(key).push({
          file: path.relative(ROOT, file).replace(/\\/g, "/"),
          line: i + 1,
        });
      }
    });
  }
  return used;
}

function main() {
  const json = process.argv.includes("--json");
  const { keys: defined, perNamespace } = loadBundle();
  const files = SEARCH_DIRS.flatMap((d) => (fs.existsSync(d) ? walk(d) : []));
  const used = collectUsedKeys(files);

  const missing = [];
  for (const [key, refs] of used) {
    if (defined.has(key)) continue;
    // A trailing dot key is a dynamic prefix (`t(`ns.${x}`)`) and is fine.
    missing.push({ key, refs });
  }
  missing.sort((a, b) => b.refs.length - a.refs.length || a.key.localeCompare(b.key));

  if (json) {
    console.log(JSON.stringify({ definedTotal: defined.size, perNamespace, usedTotal: used.size, missing }, null, 1));
    return;
  }

  console.log(`[i18n] en bundle keys: ${defined.size} across ${Object.keys(perNamespace).length} namespaces`);
  console.log(`[i18n] keys referenced in code: ${used.size}`);
  if (missing.length === 0) {
    console.log("[i18n] ok — every referenced key exists");
    return;
  }
  console.log(`[i18n] MISSING ${missing.length} keys (renderer will print the raw key):`);
  for (const { key, refs } of missing) {
    console.log(`  ${key}   (${refs.length}x)  ${refs[0].file}:${refs[0].line}`);
  }
  process.exitCode = 1;
}

main();

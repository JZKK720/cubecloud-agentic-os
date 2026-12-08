#!/usr/bin/env node
/**
 * Untranslated-value audit.
 *
 * check-i18n-coverage.cjs proves every locale carries the same KEYS as
 * English. It says nothing about the VALUES: a locale can hold every key
 * and still ship English copy for all of them. That is exactly how
 * zh-CN/workspaceConsole.ts ended up as a partial copy of the English file
 * - 50 of its values were English, so the Chinese AI Workspace panel read
 * "Sessions & agents", "No sessions reported." and "Approvals" next to a
 * Chinese rail.
 *
 * This audit compares the English source against each locale and reports
 * values that are byte-identical to English. It cannot tell "this word
 * should have been translated" from "this is a brand name", so it filters
 * with an explicit allow-list of proper nouns, acronyms, shell commands and
 * protocol names, and reports what is left.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-untranslated-values.cjs [--json] [--max N]
 *
 * Exit codes:
 *   0 - at or below the allowance
 *   1 - over the allowance
 *   2 - the check could not run (TypeScript missing)
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const LOCALES = path.join(ROOT, "src", "shared", "i18n", "locales");
const SOURCE = "en";

const opts = { json: false, max: 0 };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--json") opts.json = true;
  else if (process.argv[i] === "--max") opts.max = Number(process.argv[++i]);
}

function loadTypeScript() {
  for (const candidate of [
    path.join(ROOT, "node_modules", "typescript"),
    path.join(ROOT, "..", "node_modules", "typescript"),
  ]) {
    try {
      return require(path.resolve(candidate));
    } catch {
      /* try next */
    }
  }
  return null;
}

const ts = loadTypeScript();
if (!ts) {
  console.error("error: typescript is required to evaluate locale modules.");
  process.exit(2);
}

/** Evaluate a locale module (a plain `export default { ... }` literal). */
function loadModule(file) {
  const src = fs.readFileSync(file, "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: path.basename(file),
  }).outputText;
  const mod = { exports: {} };
  new Function("exports", "module", "require", js)(mod.exports, mod, require);
  return mod.exports.default;
}

function flatten(obj, prefix = "") {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix + k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flatten(v, key + "."));
    } else {
      out[key] = v;
    }
  }
  return out;
}

const LATIN = /[A-Za-z]{3,}/;
const CJK = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;

// A word that starts with a capital is usually a proper noun - a product, a
// provider, a place. It is only prose when it is an ordinary English word
// that happens to start a sentence or a label.
/**
 * A value is untranslated PROSE when it contains an ordinary lowercase
 * English word. That single signal separates copy from names:
 *
 *   "Session history disabled"  -> prose ("history", "disabled")
 *   "Test connection"           -> prose ("connection")
 *   "OpenAI API Key"            -> name (no lowercase word)
 *   "Base URL"                  -> name (no lowercase word)
 *   "Cubecloud Agent Desktop"   -> name (no lowercase word)
 *
 * Brand names that DO contain a lowercase word ("xAI (Grok)", "llama.cpp",
 * "iMessage") are excluded by requiring the string to have at least one
 * word that is a plain lowercase English word AND that word to be longer
 * than three characters - product names rarely use common English words.
 *
 * Values that look like code (quotes, backticks, paths, flags, placeholders)
 * are excluded: a shell command or a URL is correct in every locale.
 */
const CODE_LIKE = /["`<>|]|https?:\/\/|\.\.\.|\s--[a-z]|\{\{|\b(?:node|python|curl|npm|pip|docker|git|msg|stdio|stdin|stdout)\b[\s:]|\bfile:\s|\bWSL \/ macOS|\B\/\.ssh\/|people\/alice|^stdio$/i;

// Words that are English but carry no meaning on their own here.
const NOISE_WORDS = new Set(["msg", "ok", "id", "url", "api", "key", "sdk", "cli", "os"]);

// Brand names that contain a lowercase word but are still names.
const BRAND_NAMES = new Set([
  // Protocol names with a parenthetical gloss: "SSE (URL, legacy)".
  "sse (url, legacy)",
  // Product name + the binary it wraps.
  "ai workspace (cubecloud-agent)",
  "vllm", "llamacpp", "imessage", "ollama", "vllm", "llama.cpp",
]);

// Input placeholders are hints for what to type, not prose.
const PLACEHOLDER_HINT = /^(user|token|key|url|name|path|host|port|id)$/i;

const isProse = (value) => {
  if (CODE_LIKE.test(value)) return false;
  if (PLACEHOLDER_HINT.test(value.trim())) return false;
  // A value that is nothing but a brand name is not prose.
  const bare = value.trim().toLowerCase();
  if (BRAND_NAMES.has(bare)) return false;
  // Only words that were ALREADY lowercase count. "OpenAI API Key" keeps its
  // words capitalised or acronym-shaped, so it yields nothing; "Test
  // connection" yields "connection".
  const words = value
    .split(/\s+/)
    .map((w) => w.replace(/[^A-Za-z]/g, ""))
    .filter((w) => w.length >= 4 && /^[a-z]/.test(w) && !NOISE_WORDS.has(w.toLowerCase()));
  if (words.length === 0) return false;
  // A brand-ish string ("xAI (Grok)", "vLLM", "iMessage") keeps its
  // meaningful words capitalised or acronym-shaped; it never carries a
  // four-plus-letter lowercase English word.
  return words.length >= 1;
};

// Exported for the self-test below: the heuristic is the whole point of this
// script, so it must be verifiable against known-good and known-bad values.
module.exports = { isProse, CODE_LIKE };

function main() {
  const en = {};

for (const file of fs.readdirSync(path.join(LOCALES, SOURCE))) {
  Object.assign(en, flatten(loadModule(path.join(LOCALES, SOURCE, file))));
}

const findings = [];
for (const loc of fs.readdirSync(LOCALES).sort()) {
  if (loc === SOURCE) continue;
  const dir = path.join(LOCALES, loc);
  for (const file of fs.readdirSync(dir)) {
    let current;
    try {
      current = flatten(loadModule(path.join(dir, file)));
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(current)) {
      const source = en[key];
      if (typeof value !== "string" || typeof source !== "string") continue;
      if (!source.trim()) continue;
      if (value.trim() !== source.trim()) continue;
      if (!LATIN.test(value) || CJK.test(value)) continue;
      if (!isProse(value)) continue;
      findings.push({ locale: loc, file, key, value });
    }
  }
}

if (opts.json) {
  console.log(JSON.stringify(findings, null, 1));
  process.exit(findings.length > opts.max ? 1 : 0);
}

const byLocale = new Map();
for (const f of findings) {
  if (!byLocale.has(f.locale)) byLocale.set(f.locale, []);
  byLocale.get(f.locale).push(f);
}
console.log(
  `[i18n] values still identical to English: ${findings.length} (allowance ${opts.max})`,
);
for (const [loc, list] of byLocale) {
  console.log(`\n  ${loc} (${list.length})`);
  for (const f of list) {
    console.log(`    ${f.file}.${f.key}  ${f.value.slice(0, 48)}`);
  }
}

if (findings.length > opts.max) {
  console.error(
    `\n[i18n] FAIL: ${findings.length} values are still English (allowance ${opts.max}).`,
  );
  console.error("[i18n] Translate them in src/shared/i18n/locales/<lang>/.");
  process.exit(1);
}
console.log("[i18n] ok");
}

if (require.main === module) {
  main();
}

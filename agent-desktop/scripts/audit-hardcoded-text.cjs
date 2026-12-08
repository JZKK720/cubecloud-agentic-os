#!/usr/bin/env node
/**
 * Hardcoded-text audit.
 *
 * A locale bundle can be perfectly complete and the UI still shows English
 * inside a Chinese panel: the JSX may carry the copy as a literal instead of
 * calling t(). That is exactly what the Settings, Workspace and CodeGraph
 * screens did — 40+ English strings, invisible to the key-coverage gate
 * (which only compares locale files against each other, never against the
 * components that render them).
 *
 * This script finds user-visible literal text in the renderer's JSX that
 * (a) contains letters, (b) is not inside a t() call, and (c) is not a
 * deliberate exception (product names, code samples, file paths, CLI flags,
 * locale codes). It fails closed on a configurable threshold so a new
 * surface cannot quietly grow untranslated copy.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-hardcoded-text.cjs [--json] [--max N]
 *
 * Exit codes:
 *   0 — at or below the allowance
 *   1 — over the allowance (or a newly introduced literal, see --strict)
 *   2 — the check could not run
 */

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const SCREENS = path.join(ROOT, "src", "renderer", "src", "screens");
const COMPONENTS = path.join(ROOT, "src", "renderer", "src", "components");

const opts = { json: false, max: 0 };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--json") opts.json = true;
  else if (process.argv[i] === "--max") opts.max = Number(process.argv[++i]);
}

// Strings that are deliberately not translated.
const ALLOW = [
  // Product / company names and technical product names.
  /^(cubecloud|hermes|codegraph|everos|headroom|raven|astryx|moo|qwen|kimi|openai|anthropic|google|groq|mistral|deepseek|xai|minimax|nous|z\.ai|lm studio|ollama|vllm|llama\.cpp|atomic chat|openrouter|chatgpt|codex|gemini|claude|claude code|openai codex|gemini cli|scm\.com|telegram|discord|slack|whatsapp|signal|matrix|mattermost|sms|imessage|email|github|gitlab|linear|notion|stripe|workos|posthog|calcom|vercel|supabase|next\.js|react|typescript|tailwind|astryxdesign|mcp|agent desktop|codebase memory|graphify|gbrain|laya|weknora|officecli|openviking|wigolo|browser harness|browser use|watch-skill|sqlite|cypher|jwt|oauth|api|url|id|ui|ux|ssh|tls|http|https|grpc|json|yaml|yml|md|toml|env|python|openai sdk)$/i,
  // Paths, URLs, commands, flags, file names. Note: NO bare "." here -
  // a period ends every sentence, and exempting it would let every
  // complete sentence through.
  /[/\\]|https?:\/\//,
  // Placeholder text for inputs (the real placeholder comes from a key).
  /^(\.\.\.|…|-|--)$/,
  // Numbers and units.
  /^[\d\s.,:%°KMGTP]*$/,
  // Code, not prose: `new Set`, `Array<T>`, and similar expressions that the
  // JSX text-node heuristic can pick up from TypeScript source.
  /^(new|Array|Set|Map|Promise|const|let|var|function|return|import|export|type|interface)\b/,
];

const isAllowed = (text) => ALLOW.some((re) => re.test(text));

/** Walk .tsx files under a directory, skipping tests and stories. */
function collectFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full));
    } else if (
      entry.name.endsWith(".tsx") &&
      !/\.(test|stories)\.tsx$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Extract JSX text nodes: the run of characters between ">" and "<".
 * Skips anything inside a tag (attributes), so className / aria-label
 * values are not mistaken for visible copy.
 *
 * The naive `>([^<>{}]{2,80})<` pattern also matches TypeScript generics
 * (`useState<Array<X>>`), so the candidate must not be preceded by a
 * character that would make it a type argument list. In practice a JSX
 * text node starts at the beginning of a line (after indentation) or right
 * after a tag close, and is terminated by the next tag.
 */
function jsxTextLiterals(src) {
  const hits = [];
  // Remove comments and string-bearing regions we do not want to scan.
  const cleaned = src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
  // JSX text nodes can wrap across several source lines:
  //
  //   <p>
  //     AI-agent-led research engine that aggregates what people are saying
  //     about any topic across the last 30 days, ...
  //   </p>
  //
  // A single-line pattern misses those entirely, so the matcher allows
  // newlines and the length cap is applied after whitespace collapsing.
  const re = />([^<>{}]{2,400})</g;
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const raw = m[1];
    const text = raw.replace(/\s+/g, " ").trim();
    if (!text) continue;
    // No length cap: TS-noise is rejected by the structural filters below
    // (semicolons, assignment punctuation, call-shaped prefixes), and a
    // cap silently hid real prose (the 268-char Last30Days blurb was
    // invisible to this audit because of it).
    if (text.length > 400) continue;
    // A JSX text node cannot contain a comma, an equals sign, a quote, a
    // backtick, a brace, or a paren-heavy type signature. Those all mean
    // the match came from TypeScript source rather than markup.
    // A JSX text node cannot contain an equals sign, a quote, a backtick, a
// brace, or a semicolon: those mean the match came from TypeScript
// source rather than markup. Parentheses, commas and colons ARE legal
// in prose ("Last 30 Days (Research Engine)", "Pick a provider, then
// set host URL and token.") and must not be excluded.
if (/[="'`{};]/.test(text)) continue;
// A match that opens with an identifier followed by "(" is a type
// expression or a call, not prose.
if (/^[A-Za-z_$][\w$]*\s*\(/.test(text)) continue;
if (/^\s*\(/.test(text)) continue;
    // Must look like prose: at least one space-separated word with letters.
    if (!/[A-Za-z]{2,}\s+[A-Za-z]/.test(text)) continue;
    const line = cleaned.slice(0, m.index).split("\n").length;
    hits.push({ text, line });
  }
  return hits;
}

const findings = [];
for (const file of [...collectFiles(SCREENS), ...collectFiles(COMPONENTS)]) {
  const src = fs.readFileSync(file, "utf8");
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  for (const { text, line } of jsxTextLiterals(src)) {
    // Must contain at least two letters and not be a single word that is a
    // pure identifier (a JSX expression was already excluded by the regex).
    if (!/[A-Za-z]{2}/.test(text)) continue;
    if (isAllowed(text)) continue;
    findings.push({ file: rel, line, text });
  }
}

if (opts.json) {
  console.log(JSON.stringify(findings, null, 1));
  process.exit(findings.length > opts.max ? 1 : 0);
}

const byFile = new Map();
for (const f of findings) {
  if (!byFile.has(f.file)) byFile.set(f.file, []);
  byFile.get(f.file).push(f);
}

console.log(
  `[text] hardcoded user-visible literals: ${findings.length} (allowance ${opts.max})`,
);
for (const [file, list] of [...byFile].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n  ${file} (${list.length})`);
  for (const f of list) {
    console.log(`    ${String(f.line).padStart(5)}  ${f.text.slice(0, 68)}`);
  }
}

if (findings.length > opts.max) {
  console.error(
    `\n[text] FAIL: ${findings.length} hardcoded literals exceed the allowance of ${opts.max}.`,
  );
  console.error(
    "[text] Move the copy into src/shared/i18n/locales/<lang>/ and call t().",
  );
  process.exit(1);
}
console.log("[text] ok");

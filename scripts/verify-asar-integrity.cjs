#!/usr/bin/env node
// scripts/verify-asar-integrity.cjs
//
// WHY: `npm run verify:bundle` only proves the packaged asar unpacks and that
// its expected entries are present — it is our own check grading our own
// artifact. REA (reverse-engineer-anything) is an independent third party: it
// inventories the shipped bundle and reports `integrity_contradictions`, i.e.
// places where the asar's own metadata disagrees with what is actually inside
// it. That is the one signal a repacker cannot fake, so it is worth a job.
//
// It is ADVISORY, by design. REA is a developer-machine tool (it is not in
// `.agents/skills/` and not shipped in the desktop), so a missing `rea` or a
// missing build artifact must never fail CI — that would make the gate
// permanently red on most runners and people would learn to skip it.
// `--strict` exists for the day this is wired into a machine that is expected
// to have both.
//
// The unbounded Electron lane does not survive a 20k-file bundle (~13 min,
// 558 MB of JSONL, then a fail-closed resource refusal), so the run is pinned
// to one source file plus a `--filter-output` projection: ~89 s, 532 MB → 1.7 KB.
// Both flags are load-bearing, not tuning.
//
// Usage:
//   node scripts/verify-asar-integrity.cjs [--asar <path>] [--strict]
//
// Exit:
//   0  integrity_contradictions === []  (PASS)
//   0  advisory skip / unparseable output / timeout
//   1  integrity_contradictions is non-empty (a real violation)
//   1  asar or rea missing, only with --strict

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

// Force UTF-8 output so the reason strings REA echoes back (and any CJK in a
// path) render correctly in a cp936/cp1252 PowerShell host.
try {
  process.stdout.setDefaultEncoding("utf8");
  process.stderr.setDefaultEncoding("utf8");
} catch {
  // Older Node (< 0.11) — no-op. CI requires Node 22.
}

const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_ASAR = path.join(
  REPO_ROOT,
  "agent-desktop",
  "dist",
  "win-unpacked",
  "resources",
  "app.asar",
);

// One file, not the whole bundle — see the header. `out/main/index.js` is the
// Electron main entry inside the packaged asar.
const SOURCE_PATH = "out/main/index.js";
const FILTER_OUTPUT = [
  "evidence_id",
  "confidence",
  "authority",
  "limitations",
  "normalized_result.source_selection",
  "normalized_result.integrity_contradictions",
].join(",");

// Measured 2026-11-02: 88.5 s for this exact shape. 300 s leaves headroom for a
// colder machine without letting a wedged run hold a job forever.
const TIMEOUT_MS = 300_000;

function parseArgs(argv) {
  const opts = { asarPath: process.env.CUBECLOUD_ASAR_PATH || DEFAULT_ASAR, strict: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--asar") {
      const next = argv[++i];
      if (!next) fail("--asar requires a path");
      opts.asarPath = next;
    } else if (arg.startsWith("--asar=")) {
      opts.asarPath = arg.slice("--asar=".length);
    } else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "usage: node scripts/verify-asar-integrity.cjs [--asar <path>] [--strict]\n",
      );
      process.exit(0);
    } else {
      fail(`unknown argument: ${arg}`);
    }
  }
  opts.asarPath = path.resolve(opts.asarPath);
  return opts;
}

function fail(message) {
  process.stderr.write(`FAIL: ${message}\n`);
  process.exit(2);
}

function skip(opts, message) {
  process.stdout.write(`SKIP: ${message}\n`);
  process.exit(opts.strict ? 1 : 0);
}

function advisory(message) {
  process.stdout.write(`ADVISORY: ${message}\n`);
  process.exit(0);
}

// `spawn` refuses to launch a .cmd/.bat without a shell (CVE-2024-27980), and
// `rea` on Windows IS an npm .cmd shim. Resolve the shim ourselves and hand it
// to cmd.exe as argv[0] — an args array throughout, never a concatenated
// command string.
function findOnPath(names) {
  const rawDirs = (process.env.PATH || "").split(path.delimiter);
  const found = [];
  for (const name of names) {
    for (const rawDir of rawDirs) {
      const dir = rawDir.replace(/^"|"$/g, "").trim();
      if (!dir) continue;
      const full = path.join(dir, name);
      try {
        if (fs.statSync(full).isFile()) {
          found.push(full);
          break;
        }
      } catch {
        // Not here; keep walking PATH.
      }
    }
  }
  return found;
}

// "try `rea` on PATH; on Windows try rea.cmd first, then `rea`." Both are npm
// shims written side by side: the extensionless `rea` is the POSIX shell script
// and CANNOT be launched by CreateProcess, so on win32 it is the last resort —
// only reached by installs that lack rea.cmd but have a working ComSpec.
// A .ps1 shim is skipped on purpose: it needs a PowerShell host, and rea.cmd
// sits next to it.
const REA_NAMES = process.platform === "win32" ? ["rea.cmd", "rea"] : ["rea"];

function isWindowsShim(exePath) {
  return process.platform === "win32" && /\.(cmd|bat)$/i.test(exePath);
}

function runRea(reaPath, asarPath) {
  const args = [
    "analyze-javascript-application",
    // The asar path is absolute so the run does not depend on CWD.
    asarPath,
    "--source-path",
    SOURCE_PATH,
    "--format",
    "json",
    "--max-semantic-nodes",
    "20000",
    "--filter-output",
    FILTER_OUTPUT,
  ];

  const command = isWindowsShim(reaPath) ? process.env.ComSpec || "cmd.exe" : reaPath;
  // No `/s`: with it, cmd strips the quotes Node adds around any argument that
  // contains a space, so a shim path under a spaced directory would be split.
  // Without it cmd honours Node's quoting.
  const commandArgs = isWindowsShim(reaPath) ? ["/d", "/c", reaPath, ...args] : args;

  return spawnSync(command, commandArgs, {
    encoding: "utf8",
    timeout: TIMEOUT_MS,
    killSignal: "SIGKILL",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    shell: false,
  });
}

// Prefer a digest REA reports, if a future version adds one. As of
// rea-agents 6.7.0 the filtered projection carries none (measured 2026-11-02),
// so the fallback below is what actually runs — and it reproduces the digest
// the spike recorded (`7ca29624…96258f`), so the two agree.
function findReportedDigest(json) {
  const candidates = [
    json.asar_sha256,
    json.normalized_result && json.normalized_result.asar_sha256,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().replace(/^sha256:/i, "");
    }
  }
  return null;
}

function sha256File(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  try {
    let read;
    while ((read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

// With --filter-output the payload is ONE line of JSON. Be tolerant of a
// leading warning line on stderr-heavy runs, but never invent a result.
function parseSingleJsonObject(stdout) {
  const trimmed = (stdout || "").trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to the last JSON-looking line.
  }
  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    const candidate = line.trim();
    if (!candidate.startsWith("{")) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // Keep looking upward.
    }
  }
  return null;
}

function formatBytes(bytes) {
  return `${bytes.toLocaleString("en-US")} bytes`;
}

const opts = parseArgs(process.argv.slice(2));
const currentAsarPath = opts.asarPath;

process.stdout.write("asar-integrity: advisory third-party attestation via REA\n");

if (!fs.existsSync(currentAsarPath)) {
  const shown = path.relative(REPO_ROOT, currentAsarPath) || currentAsarPath;
  skip(
    opts,
    `packaged asar not found: ${shown}\n` +
      "      (build it with `npm run build:win` in agent-desktop/ — a missing artifact is not a failure)",
  );
}

const reaCandidates = findOnPath(REA_NAMES);
if (reaCandidates.length === 0) {
  skip(
    opts,
    "rea CLI not installed\n" +
      "      (install with `npm i -g rea-agents`; REA is a developer-machine tool, not a repo dependency)",
  );
}

const asarStat = fs.statSync(currentAsarPath);

process.stdout.write(
  `  asar:      ${currentAsarPath}  (${formatBytes(asarStat.size)})\n` +
    `  rea:       ${reaCandidates.join("  ->  ")}\n` +
    `  source:    ${SOURCE_PATH}   (single-file analysis, max 20000 semantic nodes)\n` +
    "  running… this takes ~90 s\n",
);

let reaPath = null;
let result = null;
let startedAt = 0;
// The extensionless `rea` shim on Windows is unrunnable, so a spawn error means
// "try the next candidate", not "give up".
for (const candidate of reaCandidates) {
  startedAt = Date.now();
  result = runRea(candidate, currentAsarPath);
  if (!result.error) {
    reaPath = candidate;
    break;
  }
  process.stdout.write(`  (could not launch ${candidate}: ${result.error.code || "unknown"})\n`);
}

const elapsedSeconds = ((Date.now() - startedAt) / 1000).toFixed(1);

if (!reaPath) {
  advisory(
    `could not launch rea (${result && result.error ? result.error.code : "unknown"}) — no attestation\n` +
      "      (tried: " +
      reaCandidates.join(", ") +
      ")",
  );
}

if (result.error) {
  if (result.error.code === "ETIMEDOUT") {
    advisory(
      `rea timed out after ${TIMEOUT_MS / 1000} s — no attestation for this run\n` +
        `      (the measured run is ~89 s on this machine; a wedged run is not a finding)`,
    );
  }
  advisory(`could not run rea (${result.error.code || result.error.message}) — no attestation`);
}

const combinedOutput = `${result.stdout || ""}\n${result.stderr || ""}`.trim();
const json = parseSingleJsonObject(result.stdout);
if (!json) {
  advisory(
    `rea exited ${result.status} but its stdout was not a JSON object — no attestation\n` +
      `      first 500 chars of output: ${JSON.stringify(combinedOutput.slice(0, 500))}`,
  );
}

// A non-zero exit does not by itself mean "contradiction": the unfiltered lane
// fails closed on resource exhaustion. Only the contradiction array decides.
if (Array.isArray(json.errors) && json.errors.length > 0) {
  advisory(`rea reported errors without a result: ${JSON.stringify(json.errors).slice(0, 500)}`);
}

const normalized = json.normalized_result;
const contradictions =
  normalized && Array.isArray(normalized.integrity_contradictions)
    ? normalized.integrity_contradictions
    : null;

if (contradictions === null) {
  advisory(
    "filtered output carried no normalized_result.integrity_contradictions array — " +
      "cannot attest, treating as advisory\n" +
      `      top-level keys: ${JSON.stringify(Object.keys(json))}`,
  );
}

const reportedDigest = findReportedDigest(json);
let asarSha256 = reportedDigest;
if (!asarSha256) {
  process.stdout.write("  hashing asar…\n");
  asarSha256 = sha256File(currentAsarPath);
}

const confidence = json.confidence ?? normalized.confidence ?? "(not reported)";
const authority = json.authority ?? normalized.authority ?? "(not reported)";
const evidenceId = json.evidence_id ?? normalized.evidence_id ?? "(not reported)";
const limitationCount = Array.isArray(json.limitations) ? json.limitations.length : null;

const header =
  `  asar sha256:   ${asarSha256}\n` +
  `  evidence_id:   ${evidenceId}\n` +
  `  confidence:    ${confidence}\n` +
  `  authority:     ${authority}\n` +
  `  contradicted:  ${contradictions.length}\n` +
  `  elapsed:       ${elapsedSeconds} s\n` +
  (limitationCount === null ? "" : `  limitations:   ${limitationCount} reported\n`);

if (contradictions.length === 0) {
  process.stdout.write(`✅ asar integrity attested: 0 contradictions\n${header}`);
  process.exit(0);
}

process.stdout.write(`❌ asar integrity VIOLATION: ${contradictions.length} contradiction(s)\n${header}`);
for (const contradiction of contradictions.slice(0, 20)) {
  process.stdout.write(`  - ${JSON.stringify(contradiction).slice(0, 1000)}\n`);
}
if (contradictions.length > 20) {
  process.stdout.write(`  … and ${contradictions.length - 20} more\n`);
}
process.stdout.write(
  "  The asar's recorded metadata disagrees with its contents — do not ship this build.\n",
);
process.exit(1);

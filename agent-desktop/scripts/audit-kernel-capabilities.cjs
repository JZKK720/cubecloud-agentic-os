#!/usr/bin/env node
/**
 * Probe every registered kernel capability and classify the response.
 *
 * The kernel speaks camelCase capability names (channel -> name conversion in
 * generic-bridge.ts), not the kebab IPC channel. Probing the kebab form returns
 * 404 for everything and tells you nothing, which is how a whole class of
 * "unknown" got recorded earlier.
 *
 * Usage: node scripts/audit-kernel-capabilities.cjs [--url http://127.0.0.1:6770]
 *          [--token ...] [--json out.json] [--timeout 20000]
 *
 * Exit code is 0 unless a capability *throws* (HTTP 5xx). `notBridged` and
 * `success:false` are recorded but do not fail the run: many channels are
 * legitimately unavailable in a headless container.
 */

const fs = require("fs");
const path = require("path");

function parseArgs(argv) {
  const o = { url: "http://127.0.0.1:6770", token: null, json: null, timeout: 20000, concurrency: 4, includeMutating: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--url") o.url = argv[++i];
    else if (argv[i] === "--token") o.token = argv[++i];
    else if (argv[i] === "--json") o.json = argv[++i];
    else if (argv[i] === "--timeout") o.timeout = Number(argv[++i]);
    else if (argv[i] === "--concurrency") o.concurrency = Number(argv[++i]);
    else if (argv[i] === "--include-mutating") o.includeMutating = true;
  }
  return o;
}

/**
 * Channels that CHANGE state. Probing these with empty args is not a no-op:
 * `set-model-config` called as `() => {}` wrote model.default = "" over a live
 * "hermes-agent" at 14:15:47 on 2026-11-03, silently wiping the operator's
 * model selection and making model.default read back empty. An audit must be
 * read-only by default; these are skipped unless --include-mutating is passed.
 */
const MUTATING = new RegExp(
  "^(" +
    [
      "set", "create", "add", "remove", "delete", "update", "start", "stop",
      "restart", "clear", "install", "uninstall", "write", "save", "append",
      "commit", "apply", "revert", "promote", "provision", "generate", "run",
      "trigger", "dispatch", "send", "abort", "pause", "resume", "ingest",
      "bootstrap", "resolve", "approve", "deny", "terminate", "copy", "stage",
      "open", "quit", "toggle", "cancel", "sync", "install", "uninstall",
      "learn", "compress", "retrieve", "transcribe", "synthesize", "evaluate",
    ].join("|") +
    ")-",
);


const channelToName = (channel) => channel.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

async function call(opts, name, args) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout);
  try {
    const res = await fetch(`${opts.url}/api/console/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-console-client-id": "kernel-capability-audit",
        ...(opts.session
          ? {
              origin: opts.url,
              "sec-fetch-site": "same-origin",
              "x-console-session": opts.session,
            }
          : {}),
      },
      body: JSON.stringify(args),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    return { status: res.status, body };
  } catch (err) {
    return { status: 0, body: null, error: String(err && err.message) };
  } finally {
    clearTimeout(timer);
  }
}

function classify({ status, body, error }) {
  if (status === 0) return error && /abort/i.test(error) ? "timeout" : "transport-error";
  if (status === 401 || status === 403) return "auth-rejected";
  if (status === 404) return "not-registered";
  if (status >= 500) return "threw";
  if (body && typeof body === "object") {
    if (body.notBridged) return "not-bridged";
    if (body.desktopOnly) return "desktop-only";
    if (body.success === false) return "reported-failure";
    return "ok";
  }
  if (typeof body === "string") return "ok-text";
  return "ok-empty";
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  opts.url = opts.url.replace(/\/+$/, "");
  opts.session = null;
  if (opts.token) {
    const bootstrap = await fetch(`${opts.url}/api/console/bootstrap`, {
      method: "POST",
      headers: {
        origin: opts.url,
        "sec-fetch-site": "same-origin",
        "x-console-token": opts.token,
      },
      credentials: "omit",
      cache: "no-store",
    });
    const body = await bootstrap.json().catch(() => null);
    if (
      bootstrap.status !== 200 ||
      bootstrap.headers.get("set-cookie") ||
      typeof body?.sessionToken !== "string"
    ) {
      console.error(`[caps] console bootstrap failed: HTTP ${bootstrap.status}`);
      process.exit(2);
    }
    opts.session = body.sessionToken;
  }
  const tablePath = path.join(__dirname, "..", "console-backend", "dispatch-table.json");
  const table = JSON.parse(fs.readFileSync(tablePath, "utf8"));

  const health = await call(opts, "__health__", []);
  const healthRes = await fetch(`${opts.url}/health`).then((r) => r.json()).catch(() => null);
  if (!healthRes) {
    console.error(`[caps] kernel unreachable at ${opts.url} (probe status ${health.status})`);
    process.exit(2);
  }
  console.log(`[caps] kernel reports ${healthRes.capabilities} capabilities, ${healthRes.routes?.length ?? "?"} routes`);

  // Only probe capabilities the kernel actually exposes; anything in the
  // dispatch table but absent from /health is a registration gap worth naming.
  //
  // /health describes each route with BOTH `name` (camelCase) and `ipcChannel`
  // (the kebab channel). Matching on `name` alone missed every channel whose
  // name is not simply the camelCase of its ipcChannel, and reported
  // `workspace-sessions-list` / `workspace-agents-list` as "not registered"
  // while both answered 200. Collect both identifiers and match either.
  const routeIds = new Set();
  // channel -> the route's real registered name, for probing.
  const channelToRouteName = new Map();
  for (const r of healthRes.routes || []) {
    if (typeof r === "string") {
      routeIds.add(r);
      continue;
    }
    if (r?.name) routeIds.add(r.name);
    if (r?.ipcChannel) {
      routeIds.add(r.ipcChannel);
      if (r?.name) channelToRouteName.set(r.ipcChannel, r.name);
    }
  }
  const live = routeIds;
  const entries = table.entries.map((e) => ({
    ...e,
    // Probe the name the kernel actually registered. Deriving it from the
    // channel (`workspace-sessions-list` -> `workspaceSessionsList`) guessed
    // wrong for channels whose handler is `listWorkspaceSessions`, and the
    // audit then reported a working route as "not-registered".
    name: channelToRouteName.get(e.channel) ?? channelToName(e.channel),
  }));
  if (live.size) {
    const missing = entries.filter(
      (e) => !live.has(e.name) && !live.has(e.channel),
    );
    if (missing.length) {
      console.log(`[caps] ${missing.length} dispatch entry/entries not registered in kernel:`);
      for (const m of missing.slice(0, 30)) console.log(`        ${m.channel} -> ${m.name} (${m.kind})`);
    }
  }

  const rows = [];
  let idx = 0;
  const worker = async () => {
    while (idx < entries.length) {
      const e = entries[idx++];
      if (live.size && !live.has(e.name) && !live.has(e.channel)) {
        rows.push({ channel: e.channel, name: e.name, kind: e.kind, verdict: "not-registered", status: 404 });
        continue;
      }
      // Read-only by default. See MUTATING: probing a setter with empty args
      // writes empty values over live config.
      if (!opts.includeMutating && MUTATING.test(e.channel)) {
        rows.push({ channel: e.channel, name: e.name, kind: e.kind, verdict: "skipped-mutating" });
        continue;
      }
      const res = await call(opts, e.name, []);
      rows.push({
        channel: e.channel,
        name: e.name,
        kind: e.kind,
        verdict: classify(res),
        status: res.status,
        error: res.body && typeof res.body === "object" ? res.body.error : res.error,
      });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency) }, worker));

  const byVerdict = rows.reduce((acc, r) => ((acc[r.verdict] = (acc[r.verdict] || 0) + 1), acc), {});
  const threw = rows.filter((r) => r.verdict === "threw");

  console.log("\n=== VERDICTS ===");
  for (const [k, v] of Object.entries(byVerdict).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(v).padStart(4)}  ${k}`);
  }

  const notBridged = rows.filter((r) => r.verdict === "not-bridged");
  if (notBridged.length) {
    console.log(`\n=== NOT BRIDGED (${notBridged.length}) ===`);
    for (const r of notBridged) console.log(`  ${r.channel}`);
  }

  if (threw.length) {
    console.log(`\n=== THREW (${threw.length}) ===`);
    for (const r of threw) console.log(`  ${r.channel} -> HTTP ${r.status}: ${String(r.error).slice(0, 160)}`);
  }

  if (opts.json) {
    fs.mkdirSync(path.dirname(path.resolve(opts.json)), { recursive: true });
    fs.writeFileSync(
      path.resolve(opts.json),
      JSON.stringify({ url: opts.url, generatedAt: new Date().toISOString(), kernel: healthRes.capabilities, byVerdict, rows }, null, 2),
      "utf8",
    );
    console.log(`\n[caps] report -> ${opts.json}`);
  }

  process.exit(threw.length ? 1 : 0);
}

main().catch((e) => {
  console.error("[caps] fatal:", e);
  process.exit(2);
});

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
  const o = { url: "http://127.0.0.1:6770", token: null, json: null, timeout: 20000, concurrency: 4 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--url") o.url = argv[++i];
    else if (argv[i] === "--token") o.token = argv[++i];
    else if (argv[i] === "--json") o.json = argv[++i];
    else if (argv[i] === "--timeout") o.timeout = Number(argv[++i]);
    else if (argv[i] === "--concurrency") o.concurrency = Number(argv[++i]);
  }
  return o;
}

const channelToName = (channel) => channel.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

async function call(opts, name, args) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout);
  try {
    const res = await fetch(`${opts.url}/api/console/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(opts.token ? { "x-console-token": opts.token } : {}) },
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
  const live = new Set((healthRes.routes || []).map((r) => (typeof r === "string" ? r : r.name)));
  const entries = table.entries.map((e) => ({ ...e, name: channelToName(e.channel) }));
  if (live.size) {
    const missing = entries.filter((e) => !live.has(e.name));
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
      if (!live.has(e.name) && live.size) {
        rows.push({ channel: e.channel, name: e.name, kind: e.kind, verdict: "not-registered", status: 404 });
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

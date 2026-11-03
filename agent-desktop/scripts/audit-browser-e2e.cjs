#!/usr/bin/env node
/**
 * Browser e2e audit of the containerised console.
 *
 * Drives a real Chromium against a running stack and visits every sidebar
 * view, recording console errors, page errors, failed requests and unhandled
 * rejections per view. Exits non-zero when any view trips a hard failure.
 *
 * Why a browser: every prior "is it working" question in this repo was
 * answered with curl, and curl cannot observe the shim, React commit
 * errors, or an effect cleanup that is not a function.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-browser-e2e.cjs [--url http://127.0.0.1:6770] [--headed]
 *                                      [--only settings,tools] [--json out.json]
 */

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const VIEWS = [
  "chat",
  "sessions",
  "agents",
  "soul",
  "plans",
  "codegraph",
  "foundry",
  "everos",
  "headroom",
  "sandboxtasks",
  "swarm",
  "knowledge",
  "models",
  "providers",
  "skills",
  "memory",
  "tools",
  "workspace",
  "workspaceConsole",
  "schedules",
  "gateway",
  "mcp",
  "settings",
];

// Errors that are noise in any browser and say nothing about the app.
const IGNORE = [
  /favicon\.ico/i,
  /Download the React DevTools/i,
  /net::ERR_ABORTED.*favicon/i,
];

function parseArgs(argv) {
  const opts = { url: "http://127.0.0.1:6770", headed: false, only: null, json: null, settle: 1200 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--url") opts.url = argv[++i];
    else if (a === "--headed") opts.headed = true;
    else if (a === "--only") opts.only = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--json") opts.json = argv[++i];
    else if (a === "--settle") opts.settle = Number(argv[++i]);
  }
  return opts;
}

const isNoise = (text) => IGNORE.some((re) => re.test(text || ""));

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targets = opts.only ? VIEWS.filter((v) => opts.only.includes(v)) : VIEWS;

  const browser = await chromium.launch({ headless: !opts.headed });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  /** @type {Map<string, {console: string[], pageErrors: string[], failedRequests: string[], rejections: string[]}>} */
  const bucket = new Map();
  const current = () => bucket.get(activeView) || { console: [], pageErrors: [], failedRequests: [], rejections: [] };
  let activeView = "(boot)";
  bucket.set(activeView, { console: [], pageErrors: [], failedRequests: [], rejections: [] });

  page.on("console", (msg) => {
    if (msg.type() !== "error" && msg.type() !== "warning") return;
    const text = `${msg.type()}: ${msg.text()}`;
    if (!isNoise(text)) current().console.push(text);
  });
  page.on("pageerror", (err) => {
    const text = `${err.name}: ${err.message}`;
    if (!isNoise(text)) current().pageErrors.push(text);
  });
  page.on("requestfailed", (req) => {
    const text = `${req.method()} ${req.url()} :: ${req.failure()?.errorText || "unknown"}`;
    if (!isNoise(text)) current().failedRequests.push(text);
  });
  page.on("response", async (res) => {
    if (res.status() < 400) return;
    const text = `${res.status()} ${res.request().method()} ${res.url()}`;
    if (!isNoise(text)) current().failedRequests.push(text);
  });

  const results = [];
  let boot = { ok: false, error: null, navCount: 0 };

  try {
    console.log(`[audit] opening ${opts.url}`);
    const resp = await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 60000 });
    boot.httpStatus = resp ? resp.status() : null;

    // The shim must be present before React mounts; if it is missing the app
    // renders a shell with no backend and every panel looks "broken".
    boot.shim = await page.evaluate(() => ({
      shimPresent: typeof window.electron !== "undefined",
      hasInvoke: typeof window.electron?.invoke === "function",
      hasOn: typeof window.electron?.on === "function",
      onReturnsFunction: (() => {
        try {
          const r = window.electron?.on?.("__audit_probe__", () => {});
          return typeof r === "function";
        } catch {
          return false;
        }
      })(),
      hasInvokeAll: typeof window.electron?.invokeAll === "function",
      platform: window.electron?.platform,
      keys: Object.keys(window.electron || {}).length,
    }));

    await page.waitForSelector(".sidebar-nav-item[data-view]", { timeout: 45000 });
    boot.navCount = await page.locator(".sidebar-nav-item[data-view]").count();
    boot.ok = true;
  } catch (err) {
    boot.error = `${err.name}: ${err.message}`;
    console.log(`[audit] BOOT FAILED: ${boot.error}`);
  }

  // A fresh container lands on the first-run gate: it scans, finds the
  // workspace, and waits for a human to press Connect. Walking through it is
  // part of the audit — skipping it would silently measure only the gate.
  // It is two steps: Connect attaches the workspace, then Enter Console.
  if (boot.ok === false && /sidebar-nav-item/.test(String(boot.error))) {
    try {
      const connect = page.locator("button.firstrun-connect");
      if ((await connect.count()) > 0) {
        console.log("[audit] first-run gate detected, pressing Connect");
        await connect.first().click({ timeout: 15000 });
        boot.gate = "connect";
        // The same class is reused for the second step, so wait for the
        // sidebar and fall back to a second click rather than assuming.
        try {
          await page.waitForSelector(".sidebar-nav-item[data-view]", { timeout: 20000 });
        } catch {
          console.log("[audit] still on the gate, pressing Enter Console");
          await page
            .locator("button.firstrun-connect")
            .first()
            .click({ timeout: 15000 })
            .catch(() => {});
          boot.gate = "connect+enter";
        }
        await page.waitForSelector(".sidebar-nav-item[data-view]", { timeout: 90000 });
        boot.navCount = await page.locator(".sidebar-nav-item[data-view]").count();
        boot.ok = true;
        boot.error = null;
      } else {
        boot.gate = "unknown-gate";
        boot.gateHtml = await page.evaluate(
          () => (document.querySelector("#root")?.innerHTML || "").slice(0, 400),
        );
      }
    } catch (gateErr) {
      boot.gateHtml = await page
        .evaluate(() => (document.querySelector("#root")?.innerHTML || "").slice(0, 400))
        .catch(() => "");
      console.log(`[audit] gate walk failed: ${boot.gateError}`);
    }
  }

  if (boot.ok) {
    for (const view of targets) {
      activeView = view;
      bucket.set(view, { console: [], pageErrors: [], failedRequests: [], rejections: [] });

      const entry = { view, clicked: false, visible: false, textLen: 0, error: null };
      try {
        const btn = page.locator(`.sidebar-nav-item[data-view="${view}"]`).first();
        if ((await btn.count()) === 0) {
          entry.error = "nav item missing";
          results.push(entry);
          continue;
        }
        await btn.click({ timeout: 10000 });
        entry.clicked = true;
        await page.waitForTimeout(opts.settle);

        // The pane for this view must actually be displayed.
        entry.visible = await page.evaluate((v) => {
          const pane = document.querySelector(`[data-pane="${v}"]`);
          if (pane) {
            const s = getComputedStyle(pane);
            return s.display !== "none" && s.visibility !== "hidden";
          }
          // Fall back: the view's own root is reachable from the clicked button.
          const active = document.querySelector(`.sidebar-nav-item[data-view="${v}"].active`);
          return Boolean(active);
        }, view);

        entry.textLen = (await page.locator("main, .main-content, .pane").first().innerText().catch(() => "")).length;
      } catch (err) {
        entry.error = `${err.name}: ${err.message}`;
      }

      const b = bucket.get(view);
      entry.console = b.console;
      entry.pageErrors = b.pageErrors;
      entry.failedRequests = b.failedRequests;
      entry.hardFail = b.pageErrors.length > 0;
      results.push(entry);

      const flag = entry.hardFail ? "FAIL" : b.console.length || b.failedRequests.length ? "warn" : "ok  ";
      console.log(
        `[audit] ${flag} ${view.padEnd(16)} errors=${b.pageErrors.length} console=${b.console.length} req=${b.failedRequests.length}` +
          (entry.error ? `  <${entry.error}>` : ""),
      );
    }
  }

  await browser.close();

  const hard = results.filter((r) => r.hardFail);
  const bootBucket = bucket.get("(boot)");

  const report = {
    url: opts.url,
    generatedAt: new Date().toISOString(),
    boot,
    bootErrors: bootBucket,
    results,
    summary: {
      views: results.length,
      hardFailures: hard.length,
      failedViews: hard.map((r) => r.view),
      viewsWithConsoleNoise: results.filter((r) => r.console.length).length,
      viewsWithFailedRequests: results.filter((r) => r.failedRequests.length).length,
    },
  };

  if (opts.json) {
    fs.mkdirSync(path.dirname(path.resolve(opts.json)), { recursive: true });
    fs.writeFileSync(path.resolve(opts.json), JSON.stringify(report, null, 2), "utf8");
    console.log(`[audit] report -> ${opts.json}`);
  }

  console.log("\n=== SUMMARY ===");
  console.log(`boot: ${boot.ok ? "ok" : "FAILED"}`);
  if (boot.shim) console.log(`shim: ${JSON.stringify(boot.shim)}`);
  console.log(`nav items: ${boot.navCount}`);
  console.log(`views audited: ${results.length}, hard failures: ${hard.length}`);
  if (hard.length) console.log(`failed: ${hard.map((r) => r.view).join(", ")}`);

  const bootFailed = !boot.ok || bootBucket.pageErrors.length > 0;
  process.exit(bootFailed || hard.length ? 1 : 0);
}

main().catch((err) => {
  console.error("[audit] fatal:", err);
  process.exit(2);
});

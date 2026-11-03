#!/usr/bin/env node
/**
 * Ground-truth stylesheet coverage, measured in the live browser.
 *
 * The static audit in audit-stylesheet-coverage.cjs is fast but cannot tell a
 * class name from an interpolated value (`className={`lang-${locale}`}` yields
 * `en`, `hermes`, `null`). This script asks the rendered document instead: it
 * walks every element in a view, reads `classList`, and checks whether any rule
 * in any loaded stylesheet matches that class. A class with no rule means the
 * panel is rendering as unstyled native HTML, which is exactly what happened to
 * CodeGraph, EverOS and Headroom.
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-classes-in-dom.cjs [--url ...] [--views a,b] [--json]
 */

const { chromium } = require("playwright");

const VIEWS = [
  "chat", "sessions", "agents", "soul", "plans", "codegraph", "foundry", "everos",
  "headroom", "sandboxtasks", "swarm", "knowledge", "models", "providers",
  "skills", "memory", "tools", "workspace", "workspaceConsole", "schedules",
  "gateway", "mcp", "settings",
];

// Tokens rendered by libraries rather than our stylesheet: lucide sizes icons
// through SVG attributes, and state classes are applied programmatically.
const IGNORE = /^(dark|light|sr-only|is-|has-|lucide|animate-|group$|peer$)/;

const opts = { url: "http://127.0.0.1:6770", views: VIEWS, json: false };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--url") opts.url = process.argv[++i];
  else if (process.argv[i] === "--views") opts.views = process.argv[++i].split(",").map((s) => s.trim());
  else if (process.argv[i] === "--json") opts.json = true;
}

async function main() {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 60000 });

  for (let i = 0; i < 6; i++) {
    try {
      await page.waitForSelector(".sidebar-nav-item[data-view]", { timeout: 20000 });
      break;
    } catch {
      const btn = page.locator("button.firstrun-connect");
      if ((await btn.count()) > 0) await btn.first().click({ timeout: 10000 }).catch(() => {});
    }
  }

  // Build the set of class names that at least one rule targets. Doing this in
  // the page means we see the real cascade, not our guess at it.
  const defined = await page.evaluate(() => {
    const names = new Set();
    for (const sheet of document.styleSheets) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue; // cross-origin sheet
      }
      const visit = (list) => {
        for (const rule of list) {
          if (rule.selectorText) {
            for (const m of rule.selectorText.matchAll(/\.(-?[a-zA-Z_][\w-]*)/g)) names.add(m[1]);
          }
          if (rule.cssRules) visit(rule.cssRules); // @media / @supports
        }
      };
      visit(rules);
    }
    return [...names];
  });
  const definedSet = new Set(defined);

  const report = [];
  for (const view of opts.views) {
    const btn = page.locator(`.sidebar-nav-item[data-view="${view}"]`).first();
    if ((await btn.count()) === 0) continue;
    await btn.click({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(1200);

    const found = await page.evaluate(() => {
      // Scope to the visible pane. Panels stay mounted when hidden, so walking
      // the whole body would attribute every other view's classes to this one.
      const root =
        document.querySelector("main.content, .content, .main-pane, .app-main, main") || document.body;
      const isVisible = (el) => {
        const s = getComputedStyle(el);
        return s.display !== "none" && s.visibility !== "hidden" && el.getClientRects().length > 0;
      };
      const scope = isVisible(root) ? root : document.body;
      return [
        ...new Set(
          Array.from(scope.querySelectorAll("[class]"))
            .filter(isVisible)
            .flatMap((el) => [...el.classList]),
        ),
      ];
    });
    const missing = found.filter((c) => !definedSet.has(c) && !IGNORE.test(c)).sort();
    report.push({ view, unique: found.length, missing, ratio: found.length ? missing.length / found.length : 0 });
  }

  await browser.close();

  if (opts.json) {
    console.log(JSON.stringify(report, null, 1));
    return;
  }

  let bad = 0;
  for (const r of report) {
    const flag = r.missing.length >= 3 ? "FAIL" : "ok  ";
    if (r.missing.length >= 3) bad++;
    console.log(
      `[dom] ${flag} ${r.view.padEnd(17)} undefined=${String(r.missing.length).padStart(3)} / ${r.unique}` +
        (r.missing.length ? `  ${r.missing.slice(0, 10).join(" ")}${r.missing.length > 10 ? " ..." : ""}` : ""),
    );
  }
  console.log(`[dom] ${bad} views render 3+ classes with no stylesheet rule`);
  if (bad > 0) process.exitCode = 1;
}

main();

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

const { VIEWS, openView, maybeWalkFirstRunGate } = require("./lib-audit-nav.cjs");

// Tokens rendered by libraries rather than our stylesheet: lucide sizes icons
// through SVG attributes, and state classes are applied programmatically.
// `astryx-*` classes are Astryx's documented stable styling hooks (emitted by
// themeProps for consumers to target); Astryx styles itself with atomic
// `x…` classes and data-* attributes, so these carry no rules by design.
const IGNORE = /^(dark|light|sr-only|is-|has-|lucide|animate-|group$|peer$|astryx-)/;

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

  await maybeWalkFirstRunGate(page);
  // The shell hydrates after load; without this the audit can measure an
  // empty document and report a clean-but-meaningless zero views.
  await page
    .waitForSelector('[data-testid^="nav-"]', { timeout: 30000 })
    .catch(() => {});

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
    try {
      await openView(page, view);
    } catch (navErr) {
      console.warn(`[dom] ${view}: navigation failed: ${navErr.message}`);
      report.push({ view, error: navErr.message, unique: 0, missing: [], ratio: 0 });
      continue;
    }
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

  const failed = report.filter((r) => r.error);
  const measured = report.filter((r) => !r.error);
  let bad = 0;
  for (const r of measured) {
    const flag = r.missing.length >= 3 ? "FAIL" : "ok  ";
    if (r.missing.length >= 3) bad++;
    console.log(
      `[dom] ${flag} ${r.view.padEnd(17)} undefined=${String(r.missing.length).padStart(3)} / ${r.unique}` +
        (r.missing.length ? `  ${r.missing.slice(0, 10).join(" ")}${r.missing.length > 10 ? " ..." : ""}` : ""),
    );
  }
  for (const r of failed) {
    console.log(`[dom] ERR  ${r.view.padEnd(17)} navigation failed: ${r.error}`);
  }
  console.log(
    `[dom] measured ${measured.length}/${report.length} views; ${bad} views render 3+ classes with no stylesheet rule; ${failed.length} failed to navigate`,
  );
  // A silent pass on zero measured views is the failure mode this guard exists
  // for. Any navigation failure, or no measurable view at all, is a hard fail.
  if (measured.length === 0 || failed.length > 0 || bad > 0) process.exitCode = 1;
}

main();

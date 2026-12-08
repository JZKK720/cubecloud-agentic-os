#!/usr/bin/env node
/**
 * Layout geometry audit.
 *
 * "The surface is not balanced" is a visual claim, but it decomposes into
 * measurable defects: content that stops short of the cap with dead space
 * beside it, columns that do not fill the pane, cards in a row that are not
 * the same height, and panels whose box does not match its container.
 *
 * This audit measures the *rendered* geometry of each screen at a fixed
 * viewport and reports, per view:
 *
 *   fill        — the visible content column's left/right/bottom edges vs the
 *                 content pane's. A page that ends mid-window reports a
 *                 bottomGap that dwarfs its own content height.
 *   centering   — signed horizontal slack (left margin − right margin inside
 *                 the pane). Signals nothing about whether centering is
 *                 *correct* (design.md §4 left-aligns); it reports the number.
 *   rowEvenness — for each visible sibling group of >=3 same-class blocks,
 *                 the height spread. Card rows that are not even show up here.
 *   overflow    — elements whose scrollWidth exceeds their clientWidth
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-layout-geometry.cjs [--url ...] [--views a,b] [--json]
 *   [--viewport 1440x900] [--out path]
 *
 * Exit codes:
 *   0 — nothing over the budgets
 *   1 — at least one view exceeded a budget
 *   2 — the audit could not run
 */

const fs = require("fs");
const path = require("path");

const opts = {
  url: "http://127.0.0.1:6770",
  views: null,
  json: false,
  out: null,
  width: 1440,
  height: 900,
};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === "--url") opts.url = process.argv[++i];
  else if (a === "--views") opts.views = process.argv[++i].split(",");
  else if (a === "--json") opts.json = true;
  else if (a === "--out") opts.out = process.argv[++i];
  else if (a === "--viewport") {
    const [w, h] = String(process.argv[++i]).split("x").map(Number);
    if (w > 0) opts.width = w;
    if (h > 0) opts.height = h;
  }
}

// Budgets. Deliberately loose — this is a regression tripwire, not a pixel
// diff. It fails when a screen visibly stops early, not on a design choice.
const MAX_BOTTOM_SLACK_PX = 48; // content must reach within this of the pane bottom
const MAX_ROW_SPREAD_PX = 1; // cards in one row must be the same height
const MAX_OVERFLOW = 0;

async function main() {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch (e) {
    console.error("[geometry] playwright is not installed in agent-desktop");
    process.exit(2);
  }

  const { VIEWS, openView, maybeWalkFirstRunGate } = require("./lib-audit-nav.cjs");
  const views = opts.views && opts.views.length ? opts.views : ["home", ...VIEWS];

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    locale: "zh-CN",
  });
  const page = await ctx.newPage();

  const results = [];

  try {
    await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      try {
        localStorage.setItem("hermes-locale", "zh-CN");
        localStorage.setItem("cubecloud.locale", "zh-CN");
      } catch {
        /* ignore */
      }
    });
    await page.reload({ waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2000);
    await maybeWalkFirstRunGate(page);
    await page.waitForTimeout(800);

    for (const view of views) {
      try {
        await openView(page, view);
      } catch (e) {
        console.log(`[geometry] skip "${view}": ${e.message}`);
        continue;
      }
      await page.waitForTimeout(1200);

      const m = await page.evaluate((viewName) => {
        const visible = (el) => {
          if (!el) return false;
          const s = getComputedStyle(el);
          if (s.display === "none" || s.visibility === "hidden") return false;
          return !!(el.checkVisibility
            ? el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })
            : el.offsetParent !== null || el.getClientRects().length);
        };

        const pane = document.querySelector(`[data-pane="${viewName}"]`);
        if (!pane) return { error: `no [data-pane="${viewName}"]` };
        const paneBox = pane.getBoundingClientRect();
        const cs = getComputedStyle(pane);

        // The pane itself must fill the content area vertically.
        const paneH = paneBox.height;

        // The screen's own column: first meaningful descendant that is the
        // page's outer flex/grid box. Fall back to the pane's first child.
        let content = null;
        for (const child of pane.children) {
          if (visible(child) && child.getBoundingClientRect().width > 0) {
            content = child;
            break;
          }
        }
        const c = content ? content.getBoundingClientRect() : paneBox;

        // Row evenness: siblings that share the SAME parent AND the same
        // visual row. Two conditions must hold before unevenness is a defect:
        //   1. the parent lays children out horizontally (flex-direction: row
        //      or display: grid) — a vertical stack is supposed to vary;
        //   2. the siblings sit on the same row (same rounded top edge),
        //      otherwise a multi-row grid is reported as one giant row.
        const groups = new Map();
        for (const el of pane.querySelectorAll("*")) {
          if (!visible(el)) continue;
          const parent = el.parentElement;
          if (!parent) continue;
          const ps = getComputedStyle(parent);
          const parentLaysOutRow =
            ps.display === "grid" ||
            ps.display === "inline-grid" ||
            ((ps.display === "flex" || ps.display === "inline-flex") &&
              (ps.flexDirection === "row" || ps.flexDirection === "row-reverse"));
          if (!parentLaysOutRow) continue;
          if (parent.children.length < 3) continue;
          const cls = (el.className && el.className.baseVal !== undefined
            ? el.className.baseVal
            : (el.className || "").toString()).trim();
          if (!cls) continue;
          const r = el.getBoundingClientRect();
          const row = Math.round(r.top / 4);
          const key = `${parent.__rowKey || (parent.__rowKey = "row-" + Math.random().toString(36).slice(2))}@${row}|${el.tagName}.${cls.split(" ")[0]}`;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(r);
        }
        const uneven = [];
        for (const [key, boxes] of groups) {
          if (boxes.length < 3) continue;
          const heights = boxes.map((b) => b.height);
          const spread = Math.max(...heights) - Math.min(...heights);
          if (spread > 1) uneven.push({ group: key.split("|")[1], count: boxes.length, spread: Math.round(spread) });
        }

        // Overflow: an element whose content actually escapes its own box.
        // A scroll container (overflow-x: auto|scroll|hidden|clip) does not
        // push its neighbours, so it is not an overflow defect.
        const overflow = [];
        for (const el of pane.querySelectorAll("*")) {
          if (!visible(el)) continue;
          if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth <= 40) continue;
          const ox = getComputedStyle(el).overflowX;
          if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") continue;
          const cls = (el.className && el.className.baseVal !== undefined
            ? el.className.baseVal
            : (el.className || "").toString()).trim().split(" ")[0] || el.tagName;
          overflow.push({ cls, over: el.scrollWidth - el.clientWidth, overflowX: ox });
        }

        // Distinct buttons per view, for nav affordance sanity.
        const btns = pane.querySelectorAll("button").length;

        return {
          paneHeight: Math.round(paneH),
          paneBottom: Math.round(paneBox.bottom),
          viewportH: window.innerHeight,
          contentTop: Math.round(c.top),
          contentBottom: Math.round(c.bottom),
          contentLeft: Math.round(c.left),
          contentRight: Math.round(c.right),
          contentWidth: Math.round(c.width),
          paneLeft: Math.round(paneBox.left),
          paneWidth: Math.round(paneBox.width),
          bottomSlack: Math.round(paneBox.bottom - c.bottom),
          leftSlack: Math.round(c.left - paneBox.left),
          rightSlack: Math.round(paneBox.right - c.right),
          display: cs.display,
          buttons: btns,
          uneven: uneven.sort((a, b) => b.spread - a.spread).slice(0, 8),
          overflow: overflow.slice(0, 8),
        };
      }, view);

      results.push({ view, ...m });

      const slack = m.error ? "err" : String(m.bottomSlack).padStart(4);
      const width = m.error ? "-" : `${m.contentWidth}/${m.paneWidth}`;
      console.log(
        `  ${view.padEnd(18)} paneH=${m.paneHeight ?? "-"} bottomSlack=${slack} width=${width} overflow=${m.error ? "?" : m.overflow.length} uneven=${m.error ? "?" : m.uneven.length}`,
      );
    }
  } finally {
    await browser.close();
  }

  const payload = { generatedAt: new Date().toISOString(), viewport: opts, results };
  if (opts.out) fs.writeFileSync(opts.out, JSON.stringify(payload, null, 1));

  const failures = [];
  for (const r of results) {
    if (r.error) continue;
    // Content must fill the pane vertically (the original Home defect).
    if (r.bottomSlack > MAX_BOTTOM_SLACK_PX) {
      failures.push(`${r.view}: content stops ${r.bottomSlack}px short of the pane bottom (max ${MAX_BOTTOM_SLACK_PX})`);
    }
    if (r.overflow.length > MAX_OVERFLOW) {
      failures.push(`${r.view}: ${r.overflow.length} element(s) overflow horizontally (${r.overflow.map((o) => o.cls).join(", ")})`);
    }
    for (const u of r.uneven) {
      failures.push(`${r.view}: sibling row "${u.group}" is ${u.spread}px uneven across ${u.count} items`);
    }
  }

  if (opts.json && !opts.out) console.log(JSON.stringify(payload, null, 1));

  console.log(`\n[geometry] ${failures.length === 0 ? "ok" : "FAIL"} — ${results.filter((r) => !r.error).length} views measured`);
  for (const f of failures) console.log(`  - ${f}`);

  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error(`[geometry] FAIL: ${e.message}`);
  process.exit(2);
});

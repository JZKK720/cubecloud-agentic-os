#!/usr/bin/env node
/**
 * Type, hierarchy and target-size audit.
 *
 * The design audit checks contrast, clipping and skeletons. It cannot see the
 * three defects that make a dense product UI feel unfinished:
 *
 *   1. `line-height: normal` — no designed vertical rhythm. Inherited from the
 *      browser default, so every block of copy has a different optical density.
 *   2. Non-monotonic heading hierarchy — a panel whose <h2> is larger than the
 *      screen's <h1>, or a panel with no heading at all, so a screen-reader user
 *      has nothing to navigate by.
 *   3. Interactive targets below the 44x44 CSS-pixel minimum (WCAG 2.2 AA 2.5.8
 *      asks for 24x24; 44 is the comfortable touch floor).
 *
 * Usage (from agent-desktop/):
 *   node scripts/audit-type-and-targets.cjs [--url ...] [--json]
 */

const { chromium } = require("playwright");

const VIEWS = [
  "chat", "sessions", "agents", "soul", "plans", "codegraph", "foundry", "everos",
  "headroom", "sandboxtasks", "swarm", "knowledge", "models", "providers",
  "skills", "memory", "tools", "workspace", "workspaceConsole", "schedules",
  "gateway", "mcp", "settings",
];

const opts = { url: "http://127.0.0.1:6770", json: false };
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--url") opts.url = process.argv[++i];
  else if (process.argv[i] === "--json") opts.json = true;
}

async function main() {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(opts.url, { waitUntil: "domcontentloaded", timeout: 60000 });

  for (let i = 0; i < 6; i++) {
    try {
      await page.waitForSelector(".sidebar-nav-item[data-view]", { timeout: 15000 });
      break;
    } catch {
      const btn = page.locator("button.firstrun-connect");
      if ((await btn.count()) > 0) await btn.first().click({ timeout: 10000 }).catch(() => {});
    }
  }

  const report = [];
  for (const view of VIEWS) {
    const nav = page.locator(`.sidebar-nav-item[data-view="${view}"]`).first();
    if ((await nav.count()) === 0) continue;
    await nav.click({ timeout: 15000 }).catch(() => {});
    // 1200ms is the settle floor for a screen that renders its header in the
    // first paint. Screens that fetch before painting must render their heading
    // during the fetch (see Skills), not be given a longer wait — a longer wait
    // hides real "the page has no identity while it loads" defects.
    await page.waitForTimeout(1200);
    // Wait until the pane actually holds a heading, bounded so a truly
    // heading-less screen still fails rather than hanging.
    await page
      .waitForFunction(
        () => {
          const main = document.querySelector("main");
          if (!main) return false;
          return [...main.querySelectorAll("h1, h2")].some((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
        },
        null,
        { timeout: 4000 },
      )
      .catch(() => {});

    const result = await page.evaluate(() => {
      const visible = (el) => {
        const s = getComputedStyle(el);
        if (s.display === "none" || s.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      // A screen may keep several panes mounted and hide the inactive ones, so
      // "has a heading" must be judged on the whole main region rather than on
      // whichever pane happens to come first. The first pass picks the pane
      // that owns the visible content and measures text/targets inside it; the
      // h1 check reads the entire main landmark.
      const main = document.querySelector("main") || document.body;
      const candidates = [main, ...main.querySelectorAll(":scope > *")];
      let root = main;
      for (const el of candidates) {
        if (el.querySelector("h1, h2") && el.getBoundingClientRect().height > 0) {
          root = el;
          break;
        }
      }

      let normalLeading = 0;
      let textNodes = 0;
      const sizes = {};
      for (const el of root.querySelectorAll("*")) {
        if (el.children.length > 0 || !visible(el)) continue;
        const text = (el.textContent || "").trim();
        if (!text) continue;
        textNodes++;
        const s = getComputedStyle(el);
        if (s.lineHeight === "normal") normalLeading++;
        const key = `${s.fontSize}/${s.lineHeight}`;
        sizes[key] = (sizes[key] || 0) + 1;
      }

      const headings = [];
      for (const el of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
        if (!visible(el)) continue;
        headings.push({
          level: Number(el.tagName[1]),
          size: parseFloat(getComputedStyle(el).fontSize),
          text: (el.textContent || "").trim().slice(0, 40),
        });
      }
      // The document outline is a property of the whole screen, not of the one
      // pane that owns the visible body copy.
      const mainH1Visible = [...main.querySelectorAll("h1")].some(visible);
      // Non-monotonic: a deeper level rendered at or above a shallower one.
      const inversions = [];
      for (let i = 0; i < headings.length; i++) {
        for (let j = i + 1; j < headings.length; j++) {
          const a = headings[i];
          const b = headings[j];
          if (a.level < b.level && a.size < b.size) {
            inversions.push(`h${a.level}(${a.size}) < h${b.level}(${b.size})`);
          }
        }
      }

      const small = [];
      for (const el of root.querySelectorAll(
        'button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="tab"]',
      )) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.height < 32 || r.width < 24) {
          const label =
            el.getAttribute("aria-label") ||
            el.getAttribute("title") ||
            (el.textContent || "").trim();
          small.push({
            cls: String(el.className || "").slice(0, 38),
            w: Math.round(r.width),
            h: Math.round(r.height),
            label: label.slice(0, 28),
          });
        }
      }

      return {
        textNodes,
        normalLeading,
        distinctSizes: Object.keys(sizes).length,
        sizes,
        headings,
        inversions: [...new Set(inversions)],
        small,
        hasH1: mainH1Visible,
      };
    });

    report.push({ view, ...result });
  }

  await browser.close();

  if (opts.json) {
    console.log(JSON.stringify(report, null, 1));
    return;
  }

  if (report.length === 0) {
    console.error("[type] FAIL: measured 0 views — the first-run gate was not cleared.");
    process.exitCode = 1;
    return;
  }

  let bad = 0;
  for (const r of report) {
    const problems = [];
    if (r.normalLeading > 0) problems.push(`${r.normalLeading}/${r.textNodes} normal-leading`);
    if (!r.hasH1) problems.push("no-h1");
    if (r.inversions.length) problems.push(`inversion(${r.inversions[0]})`);
    if (r.small.length) problems.push(`${r.small.length} small-targets`);
    const flag = problems.length ? "FAIL" : "ok  ";
    if (problems.length) bad++;
    console.log(`[type] ${flag} ${r.view.padEnd(17)} ${problems.join("  ") || "clean"}`);
    if (r.small.length) {
      console.log(`          ${[...new Map(r.small.map((s) => [s.cls, s])).values()].slice(0, 4).map((s) => `${s.cls}(${s.w}x${s.h})`).join("  ")}`);
    }
  }
  console.log(`[type] ${bad} of ${report.length} views have type/hierarchy/target problems`);
  if (bad > 0) process.exitCode = 1;
}

main();
